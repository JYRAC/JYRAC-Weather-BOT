'use strict';

import { exportBatchDebugLog } from '../utils/debugExporter.js';

export class JmaFeedService {
    constructor({
        batchBuilder,
        notificationRouter,
        cache,
        activeCache,
        managementStore = null,
        discordService = null
    }) {
        this.batchBuilder = batchBuilder;
        this.notificationRouter = notificationRouter;
        this.cache = cache;
        this.activeCache = activeCache;
        this.managementStore = managementStore;
        this.notificationRouter.setDiscordService(discordService);
        this.isChecking = false;
    }

    setDependencies({ discordService }) {
        this.notificationRouter.setDiscordService(discordService);
    }

    async check() {
        if (this.isChecking) {
            console.log('[JMA Feed] 前回処理が実行中のためスキップします。');
            return;
        }

        this.isChecking = true;
        try {
            console.log(`\n[${new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}] Checking JMA Feeds...`);
            const batchList = await this.batchBuilder.build();

            if (batchList.length === 0) {
                console.log('[JMA Feed] 新しい更新電文はありません。');
                return;
            }

            exportBatchDebugLog(batchList);
            try {
                this.managementStore?.recordReceived(batchList);
            } catch (err) {
                console.error('[Management] Failed to record received information:', err.message);
            }
            try {
                this.managementStore?.recordCandidates(batchList);
            } catch (err) {
                console.error('[Management] Failed to record publication candidates:', err.message);
            }
            await this.notificationRouter.route(batchList);

            this.cache.save();
            this.activeCache.save();
        } finally {
            this.isChecking = false;
        }
    }
}
