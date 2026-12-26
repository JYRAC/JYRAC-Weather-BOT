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
import { normalizeVpwwXmlText } from './utils/xmlTextNormalizer.js';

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
const cache = new ProcessedIdCache('./cache/processed_ids.json', 1000);
const activeCache = new ActiveWarningCache('./cache/active_warnings.json');
let discordService = null;

const guildConfigStore = new GuildConfigStore('./config/guild_configs.json');
const vpwwInitializer = new VpwwInitializer(FEED_URLS, activeCache, cache);

let isCacheReady = false; // ★ キャッシュ構築完了フラグ（完了するまで新規フィード処理をブロック）
let isCheckingFeeds = false; // 定期フィード監視の実行中フラグ

// 進行中の処理が終わるまで待機するヘルパー
const waitUntil = (conditionFn, intervalMs = 200) => new Promise((resolve) => {
    if (conditionFn()) return resolve();
    const timer = setInterval(() => {
        if (conditionFn()) {
            clearInterval(timer);
            resolve();
        }
    }, intervalMs);
});

async function resetCaches() {
    if (!isCacheReady) {
        console.log('[Cache] すでにキャッシュ構築中のためリクエストをスキップしました。');
        return;
    }

    // 1. 先にフラグを落として、これ以降の新しい cron 実行をブロックする
    isCacheReady = false;

    try {
        // 2. もし今まさに checkJMAFeeds() が実行中なら、完全に終わるまで待つ
        if (isCheckingFeeds) {
            console.log('[Cache] 定期フィード監視の完了を待機してからリセットを開始します...');
            await waitUntil(() => !isCheckingFeeds);
        }

        // 3. 安全な状態でキャッシュをクリア＆再構築
        cache.clear();
        cache.save();
        activeCache.clear();
        activeCache.save();
        await vpwwInitializer.initialize();
    } catch (err) {
        console.error('[Cache] resetCaches error:', err);
    } finally {
        isCacheReady = true;
    }
}

const commandService = new CommandService(guildConfigStore, resetCaches);

async function initializeActiveWarningCache() {
    isCacheReady = false;
    try {
        await vpwwInitializer.initialize();
    } catch (err) {
        console.error('[Startup] initializeActiveWarningCache error:', err);
    } finally {
        isCacheReady = true;
    }
}

async function sendStartupNotice() {
    const channelIds = new Set([
        ...guildConfigStore.getAllRoutes().map(route => route.channelId),
        CHANNEL_CONFIG.normalChannelId,
        CHANNEL_CONFIG.allChannelId
    ].filter(Boolean));

    for (const channelId of channelIds) {
        await discordService.sendMessage(channelId, 'Botを再起動しました。');
    }
}

async function checkJMAFeeds() {
    if (!isCacheReady || isCheckingFeeds) {
        console.log('[JMA Feed] キャッシュ構築中または前回処理が実行中のためスキップします。');
        return;
    }

    isCheckingFeeds = true;
    try {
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
                
                    const xmlText = normalizeVpwwXmlText(await detailRes.text());
                    const parsedDetail = xmlParser.parse(xmlText);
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
        
            const prevActiveWarnings = activeCache.getActiveByPref(item.prefName);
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
            
                const embed = formatter.toEmbed(targetItem, { highOnly, activeWarnings, previousActiveWarnings: prevActiveWarnings });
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
                    const embed = formatter.toEmbed(item, { highOnly: true, activeWarnings, previousActiveWarnings: prevActiveWarnings });
                    if (embed) {
                        await discordService.sendEmbeds(CHANNEL_CONFIG.allChannelId, [embed]);
                    }
                }
            }
        
            const normalChannelHasRoute = routes.some(
                route => String(route.channelId) === String(CHANNEL_CONFIG.normalChannelId)
            );
            if (CHANNEL_CONFIG.normalChannelId && !normalChannelHasRoute) {
                try {
                    const embed = formatter.toEmbed(item, { highOnly: false, activeWarnings, previousActiveWarnings: prevActiveWarnings });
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
    } finally {
        isCheckingFeeds = false; // 完了・エラー問わず必ずフラグを戻す
    }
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
    await sendStartupNotice();
    cron.schedule('* * * * *', checkJMAFeeds);
    console.log('JMA Feed Monitor Cron Started.');
});

//Mr. Kombu need this code to set up a simple HTTP server for health checks or keep-alive purposes.
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
}).listen(process.env.PORT || 10000, '0.0.0.0');

client.login(BOT_TOKEN);