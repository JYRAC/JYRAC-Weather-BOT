'use strict';

import http from 'node:http'; //Mr. Kombu need this code to set up a simple HTTP server for health checks or keep-alive purposes.

import 'dotenv/config';
import { Client, GatewayIntentBits } from 'discord.js';

import { ProcessedIdCache } from './cache/processedIdCache.js';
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

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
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

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const cache = new ProcessedIdCache('./cache/processed_ids.json', 5000);
const activeCache = new ActiveWarningCache('./cache/active_warnings.json');
const vxkoLevelCache = new VxkoLevelCache('./cache/vxko_levels.json');
const guildConfigStore = new GuildConfigStore('./config/guild_configs.json');
const vpwwInitializer = new VpwwInitializer(FEED_URLS, activeCache, cache);

const feedFetcher = new JmaFeedFetcher(FEED_URLS);
const batchBuilder = new WarningBatchBuilder(feedFetcher, cache);
const notificationRouter = new NotificationRouter({
    activeCache,
    vxkoLevelCache,
    guildConfigStore,
    channelConfig: CHANNEL_CONFIG
});
const jmaFeedService = new JmaFeedService({
    batchBuilder,
    notificationRouter,
    cache,
    activeCache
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

//Mr. Kombu need this code to set up a simple HTTP server for health checks or keep-alive purposes.
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
}).listen(process.env.PORT || 10000, '0.0.0.0');

client.login(BOT_TOKEN);