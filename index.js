'use strict';

import http from 'node:http'; //Mr. Kombu need this code to set up a simple HTTP server for health checks or keep-alive purposes.

import 'dotenv/config';
import fetch from 'node-fetch';
import cron from 'node-cron';
import { XMLParser } from 'fast-xml-parser';
import { Client, GatewayIntentBits } from 'discord.js';

import { ProcessedIdCache } from './cache/processedIdCache.js';
import { ActiveWarningCache } from './cache/activeWarningCache.js';
import { resolveModuleByUrl, getModuleByType } from './registry.js';
import { VpwwInitializer } from './modules/vpww/vpwwInitializer.js';
import { DiscordService } from './services/discordService.js';
import { exportBatchDebugLog } from './utils/debugExporter.js';

import { GuildConfigStore } from './config/guildConfigStore.js';
import { CommandService } from './services/commandService.js';

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const CHANNEL_CONFIG = {
    normalChannelId: process.env.NORMAL_CHANNEL_ID,
    allChannelId: process.env.ALL_CHANNEL_ID
};

const FEED_URLS = [
    'https://www.data.jma.go.jp/developer/xml/feed/extra.xml',
    'https://www.data.jma.go.jp/developer/xml/feed/regular.xml',
    'https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml'
];

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false });
const cache = new ProcessedIdCache('./cache/processed_ids.json', 500);
const activeCache = new ActiveWarningCache('./cache/active_warnings.json');
let discordService = null;

const guildConfigStore = new GuildConfigStore('./config/guild_configs.json');
const vpwwInitializer = new VpwwInitializer(FEED_URLS, activeCache, cache);

async function resetCaches() {
    cache.clear();
    cache.save();
    activeCache.clear();
    activeCache.save();
    await vpwwInitializer.initialize();
    await sendInitialActiveWarningStatus({ includeAllChannel: false });
}

const commandService = new CommandService(guildConfigStore, resetCaches);

async function initializeActiveWarningCache() {
    await vpwwInitializer.initialize();
    await sendInitialActiveWarningStatus();
}

function getActivePrefNames() {
    const prefNames = new Set();
    for (const map of activeCache.byArea.values()) {
        for (const info of map.values()) {
            if (info.prefName) prefNames.add(info.prefName);
        }
    }
    return [...prefNames];
}

async function sendInitialActiveWarningStatus({ includeAllChannel = true } = {}) {
    if (!discordService) return;

    const routes = guildConfigStore.getAllRoutes().filter(r => (r.type || 'VPWW') === 'VPWW');
    const formatter = getModuleByType('VPWW')?.formatter;
    if (!formatter) return;

    for (const route of routes) {
        if (!includeAllChannel && route.channelId === CHANNEL_CONFIG.allChannelId) continue;

        const prefNames = Array.isArray(route.prefs) && route.prefs.length > 0
            ? route.prefs
            : getActivePrefNames();

        for (const prefName of prefNames) {
            const activeWarnings = activeCache.getActiveByPref(prefName);
            if (activeWarnings.length === 0) continue;

            const areaSet = Array.isArray(route.areas) && route.areas.length > 0
                ? new Set(route.areas)
                : null;
            const filteredWarnings = areaSet
                ? activeWarnings.filter(w => areaSet.has(w.areaName))
                : activeWarnings;
            if (filteredWarnings.length === 0) continue;

            const item = {
                prefName,
                title: '現在の発令状況',
                headline: '現在の発令状況を表示しています',
                reportDateTime: filteredWarnings[0]?.reportDateTime || ''
            };
            const embed = formatter.toEmbed(item, { activeOnly: true, activeWarnings: filteredWarnings });
            if (embed) await discordService.sendEmbeds(route.channelId, [embed]);
        }
    }

    if (CHANNEL_CONFIG.normalChannelId) {
        for (const prefName of getActivePrefNames()) {
            const activeWarnings = activeCache.getActiveByPref(prefName);
            if (activeWarnings.length === 0) continue;
            const item = { prefName, title: '現在の発令状況', reportDateTime: activeWarnings[0]?.reportDateTime || '' };
            const embed = formatter.toEmbed(item, { activeOnly: true, activeWarnings });
            if (embed) await discordService.sendEmbeds(CHANNEL_CONFIG.normalChannelId, [embed]);
        }
    }

    if (includeAllChannel && CHANNEL_CONFIG.allChannelId) {
        for (const prefName of getActivePrefNames()) {
            const activeWarnings = activeCache.getActiveByPref(prefName);
            if (activeWarnings.length === 0) continue;
            const item = { prefName, title: '現在の発令状況', reportDateTime: activeWarnings[0]?.reportDateTime || '' };
            const embed = formatter.toEmbed(item, { activeOnly: true, activeWarnings });
            if (embed) await discordService.sendEmbeds(CHANNEL_CONFIG.allChannelId, [embed]);
        }
    }
}

async function checkJMAFeeds() {
    console.log(`\n[${new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}] Checking JMA Feeds...`);
    const batchMap = new Map();

    for (const feedUrl of FEED_URLS) {
        try {
            const response = await fetch(feedUrl);
            if (!response.ok) continue;

            const parsedData = xmlParser.parse(await response.text());
            const rawEntries = parsedData.feed?.entry;
            if (!rawEntries) continue;

            const entries = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
            for (const entry of entries) {
                const xmlUrl = entry.id || '';
                if (!xmlUrl || cache.has(xmlUrl)) continue;
                const matched = resolveModuleByUrl(xmlUrl);
                if (!matched) continue;

                const detailRes = await fetch(xmlUrl);
                if (!detailRes.ok) continue;

                const parsedDetail = xmlParser.parse(await detailRes.text());
                const { type, handler } = matched;
                const result = handler.handle(entry, parsedDetail);
                if (!result) continue;

                const normalized = { ...result, type: result.type || type };
                const areaKey = (normalized.prefName && normalized.prefName !== '対象地域') ? normalized.prefName : normalized.url;
                const mapKey = `${normalized.type}:${areaKey}`;
                if (batchMap.has(mapKey) && typeof handler.merge === 'function') {
                    handler.merge(batchMap.get(mapKey), normalized);
                } else {
                    batchMap.set(mapKey, normalized);
                }
                cache.add(xmlUrl);
            }
        } catch (err) {
            console.error(`Feed Error (${feedUrl}):`, err.message);
        }
    }

    const batchList = Array.from(batchMap.values());
    if (batchList.length === 0 || !discordService) {
        console.log('[JMA Feed] 新しい更新電文はありません。');
        return;
    }

    exportBatchDebugLog(batchList);

    const routes = guildConfigStore.getAllRoutes().filter(r => (r.type || 'VPWW') === 'VPWW');

    for (const item of batchList) {
        const mod = getModuleByType(item.type);
        const formatter = mod?.formatter;
        if (!formatter) continue;

        try {
            activeCache.applyItem(item);
        } catch (err) {
            console.error('[ActiveCache] applyItem error:', err);
        }
        const activeWarnings = activeCache.getActiveByPref(item.prefName);

        // 1. ギルド設定ルート（VPWW）
        for (const route of routes) {
            if (route.type && route.type !== item.type) continue;
            if (Array.isArray(route.prefs) && route.prefs.length > 0 && !route.prefs.includes(item.prefName)) {
                continue;
            }

            let targetItem = item;
            if (Array.isArray(route.areas) && route.areas.length > 0) {
                const areaSet = new Set(route.areas);
                const filteredWarnings = (item.warningItems || []).filter(w => areaSet.has(w.areaName));
                if (filteredWarnings.length === 0) continue;
                targetItem = { ...item, warningItems: filteredWarnings };
            }

            const highOnly = route.mode === 'all';
            if (highOnly) {
                const shouldSendAll = typeof formatter.shouldNotifyAll === 'function'
                    ? formatter.shouldNotifyAll(targetItem)
                    : targetItem.maxRank === 'HIGH';
                if (!shouldSendAll) continue;
            }

            const embed = formatter.toEmbed(targetItem, { highOnly, activeWarnings });
            if (embed) {
                await discordService.sendEmbeds(route.channelId, [embed]);
            }
        }

        // 2. 既存環境変数フォールバック（未移行ギルド/単体運用向け）
        if (CHANNEL_CONFIG.allChannelId) {
            const shouldSendAll = typeof formatter.shouldNotifyAll === 'function'
                ? formatter.shouldNotifyAll(item)
                : item.maxRank === 'HIGH';
            if (shouldSendAll) {
                const embed = formatter.toEmbed(item, { highOnly: true, activeWarnings });
                if (embed) {
                    await discordService.sendEmbeds(CHANNEL_CONFIG.allChannelId, [embed]);
                }
            }
        }

        if (CHANNEL_CONFIG.normalChannelId) {
            try {
                const embed = formatter.toEmbed(item, { highOnly: false, activeWarnings });
                if (embed) {
                    await discordService.sendEmbeds(CHANNEL_CONFIG.normalChannelId, [embed]);
                }
            } catch (err) {
                console.error('[DEBUG] toEmbed error=', err);
            }
        }
    }

    cache.save();
    activeCache.save();
}

client.on('interactionCreate', async (interaction) => {
    try {
        await commandService.handleInteraction(interaction);
    } catch (err) {
        console.error('[Interaction Error]', err);
    }
});

client.once('clientReady', async (readyClient) => {
    console.log(`=== Logged in as ${readyClient.user.tag} ===`);
    discordService = new DiscordService(readyClient, 5);
    await commandService.registerAllGuildCommands(readyClient);
    await initializeActiveWarningCache();
    cron.schedule('* * * * *', checkJMAFeeds);
    console.log('JMA Feed Monitor Cron Started.');
});

//Mr. Kombu need this code to set up a simple HTTP server for health checks or keep-alive purposes.
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
}).listen(process.env.PORT || 10000, '0.0.0.0');

client.login(BOT_TOKEN);