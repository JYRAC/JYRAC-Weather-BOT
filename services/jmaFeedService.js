'use strict';

import { exportBatchDebugLog } from '../utils/debugExporter.js';

export class JmaFeedService {
    constructor({
        batchBuilder,
        notificationRouter,
        cache,
        activeCache,
        discordService = null
    }) {
        this.batchBuilder = batchBuilder;
        this.notificationRouter = notificationRouter;
        this.cache = cache;
        this.activeCache = activeCache;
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
            await this.notificationRouter.route(batchList);

            this.cache.save();
            this.activeCache.save();
        } finally {
            this.isChecking = false;
        }
    }
}
