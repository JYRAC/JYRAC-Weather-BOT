'use strict';

import cron from 'node-cron';

export class BotLifecycleService {
    constructor({
        client,
        commandService,
        vpwwInitializer,
        guildConfigStore,
        channelConfig,
        processedCache,
        activeCache,
        vxkoLevelCache = null,
        jmaFeedService,
        discordServiceFactory
    }) {
        this.client = client;
        this.commandService = commandService;
        this.vpwwInitializer = vpwwInitializer;
        this.guildConfigStore = guildConfigStore;
        this.channelConfig = channelConfig;
        this.processedCache = processedCache;
        this.activeCache = activeCache;
        this.vxkoLevelCache = vxkoLevelCache;
        this.jmaFeedService = jmaFeedService;
        this.discordServiceFactory = discordServiceFactory;
        this.discordService = null;
        this.isCacheReady = false;
    }

    waitUntil(conditionFn, intervalMs = 200) {
        return new Promise(resolve => {
            if (conditionFn()) return resolve();
            const timer = setInterval(() => {
                if (conditionFn()) {
                    clearInterval(timer);
                    resolve();
                }
            }, intervalMs);
        });
    }

    registerReadyHandler() {
        this.client.once('clientReady', async readyClient => {
            console.log(`=== Logged in as ${readyClient.user.tag} ===`);
            this.discordService = this.discordServiceFactory(readyClient);
            this.jmaFeedService.setDependencies({ discordService: this.discordService });
            await this.commandService.registerAllGuildCommands(readyClient);
            await this.initializeActiveWarningCache();
            await this.sendStartupNotice();
            cron.schedule('* * * * *', () => this.checkJmaFeeds());
            console.log('JMA Feed Monitor Cron Started.');
        });
    }

    async resetCaches() {
        if (!this.isCacheReady) {
            console.log('[Cache] すでにキャッシュ構築中のためリクエストをスキップしました。');
            return;
        }

        this.isCacheReady = false;
        try {
            if (this.jmaFeedService.isChecking) {
                console.log('[Cache] 定期フィード監視の完了を待機してからリセットを開始します...');
                await this.waitUntil(() => !this.jmaFeedService.isChecking);
            }

            this.processedCache.clear();
            this.processedCache.save();
            this.activeCache.clear();
            this.activeCache.save();
            this.vxkoLevelCache?.clear();
            this.vxkoLevelCache?.save();
            await this.vpwwInitializer.initialize();
        } catch (err) {
            console.error('[Cache] resetCaches error:', err);
        } finally {
            this.isCacheReady = true;
        }
    }

    async initializeActiveWarningCache() {
        this.isCacheReady = false;
        try {
            await this.vpwwInitializer.initialize();
        } catch (err) {
            console.error('[Startup] initializeActiveWarningCache error:', err);
        } finally {
            this.isCacheReady = true;
        }
    }

    async sendStartupNotice() {
        const channelIds = new Set([
            ...this.guildConfigStore.getAllRoutes().map(route => route.channelId),
            this.channelConfig.normalChannelId,
            this.channelConfig.allChannelId
        ].filter(Boolean));

        for (const channelId of channelIds) {
            await this.discordService.sendMessage(channelId, 'Botを再起動しました。');
        }
    }

    async checkJmaFeeds() {
        if (!this.isCacheReady || this.jmaFeedService.isChecking) {
            console.log('[JMA Feed] キャッシュ構築中または前回処理が実行中のためスキップします。');
            return;
        }
        await this.jmaFeedService.check();
    }
}
