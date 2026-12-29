'use strict';

import { startWorkerLink } from './services/workerLink.js';
import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';

import { ProcessedIdCache } from './cache/processedIdCache.js';
import { ChangedNotificationCache } from './cache/changedNotificationCache.js';
import { ActiveWarningCache } from './cache/activeWarningCache.js';
import { VxkoLevelCache } from './cache/vxkoLevelCache.js';
import { VpwwInitializer } from './modules/vpww/vpwwInitializer.js';
import { DiscordService } from './services/discordService.js';
import { JmaFeedService } from './services/jmaFeedService.js';
import { JmaFeedFetcher } from './services/jmaFeedFetcher.js';
import { WarningBatchBuilder } from './services/warningBatchBuilder.js';
import { NotificationRouter } from './services/notificationRouter.js';
import { BotLifecycleService } from './services/botLifecycleService.js';

import { GuildConfigStore } from './config/guildConfigStore.js';
import { CommandService } from './services/commandService.js';
import { WeatherTimelineService } from './services/weatherTimelineService.js';
import { WeatherLatestService } from './services/weatherLatestService.js';
import { ManagementStore } from './services/managementStore.js';
import { createManagementServer } from './services/managementServer.js';

const BOT_TOKEN = process.env.DISCORD_TOKEN;
const CHANNEL_CONFIG = {
    normalChannelId: process.env.NORMAL_CHANNEL_ID,
    allChannelId: process.env.ALL_CHANNEL_ID,
    detailsChannelId: process.env.DETAILS_CHANNEL_ID
};

const FEED_URLS = [
    'https://www.data.jma.go.jp/developer/xml/feed/extra.xml',
    'https://www.data.jma.go.jp/developer/xml/feed/regular.xml',
    'https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml'
];

const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    rest: process.env.DISCORD_API_BASE ? { api: process.env.DISCORD_API_BASE } : {}
});
const cache = new ProcessedIdCache('./cache/processed_ids.json', 5000);
const changedNotificationCache = new ChangedNotificationCache('./cache/changed_notifications.json');
const activeCache = new ActiveWarningCache('./cache/active_warnings.json');
const vxkoLevelCache = new VxkoLevelCache('./cache/vxko_levels.json');
const guildConfigStore = new GuildConfigStore('./config/guild_configs.json');
const managementStore = new ManagementStore('./data/management-state.json');
const vpwwInitializer = new VpwwInitializer(FEED_URLS, activeCache, cache);

const feedFetcher = new JmaFeedFetcher(FEED_URLS, managementStore);
const batchBuilder = new WarningBatchBuilder(feedFetcher, cache, managementStore);
const notificationRouter = new NotificationRouter({
    activeCache,
    vxkoLevelCache,
    guildConfigStore,
    channelConfig: CHANNEL_CONFIG,
    managementStore,
    changedNotificationCache
});
const jmaFeedService = new JmaFeedService({
    batchBuilder,
    notificationRouter,
    cache,
    activeCache,
    managementStore
});
const lifecycleService = new BotLifecycleService({
    client,
    vpwwInitializer,
    guildConfigStore,
    channelConfig: CHANNEL_CONFIG,
    processedCache: cache,
    activeCache,
    vxkoLevelCache,
    jmaFeedService,
    discordServiceFactory: (readyClient) => new DiscordService(readyClient, 5)
});
const weatherTimelineService = new WeatherTimelineService(feedFetcher);
const weatherLatestService = new WeatherLatestService(feedFetcher, weatherTimelineService);
const commandService = new CommandService(
    guildConfigStore,
    () => lifecycleService.resetCaches(),
    weatherTimelineService,
    weatherLatestService
);
lifecycleService.commandService = commandService;

client.on('interactionCreate', async (interaction) => {
    try {
        await commandService.handleInteraction(interaction);
    } catch (err) {
        console.error('[Interaction Error]', err);
    }
});

lifecycleService.registerReadyHandler();

if (!process.env.MANAGEMENT_PASSWORD) {
    console.error('[Management] MANAGEMENT_PASSWORD is not set; management login is disabled.');
}
const managementHost = process.env.MANAGEMENT_HOST || '127.0.0.1';
const isLoopbackHost = ['127.0.0.1', '::1', 'localhost'].includes(managementHost);
const secureCookies = process.env.MANAGEMENT_COOKIE_SECURE === 'true'
    || (process.env.MANAGEMENT_COOKIE_SECURE !== 'false' && !isLoopbackHost);
createManagementServer({ managementStore, secureCookies, isReady: () => client.isReady() }).listen(
    process.env.PORT || 10000,
    managementHost
);

if (process.env.WORKER_WS_URL) {
    // 緊急停止の状態を受け取ってから Discord にログインする（最大15秒待つ）
    await startWorkerLink({
        url: process.env.WORKER_WS_URL,
        server: createManagementServer({ managementStore, trusted: true }),
        store: managementStore
    });
}
client.login(BOT_TOKEN);