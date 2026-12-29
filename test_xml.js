'use strict';

import 'dotenv/config';
import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';
import { Client, GatewayIntentBits } from 'discord.js';
import fs from 'fs';

import { VptwHandler } from './modules/vptw/vptwHandler.js';
import { VptwFormatter } from './modules/vptw/vptwFormatter.js';
import { DiscordService } from './services/discordService.js';

// === 設定項目 ===
const TEST_XML_URL = '';
const LOCAL_XML_PATH = process.argv[2] || 'testfiles/10_03_01_171016_VPTW60.xml';

const CHANNEL_CONFIG = {
    normalChannelId: process.env.NORMAL_CHANNEL_ID,
    allChannelId: process.env.ALL_CHANNEL_ID,
    detailsChannelId: process.env.DETAILS_CHANNEL_ID
};

const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function runXmlTest(discordService) {
    console.log('=== 過去XMLデータによる動作テスト開始 ===');
    let xmlText = '';

    try {
        // 1. ローカルファイルがあれば優先読み込み、無ければURLから取得
        if (fs.existsSync(LOCAL_XML_PATH)) {
            console.log(`[Source] ローカルファイルから読み込み: ${LOCAL_XML_PATH}`);
            xmlText = fs.readFileSync(LOCAL_XML_PATH, 'utf-8');
        } else if (TEST_XML_URL) {
            console.log(`[Source] URLから取得: ${TEST_XML_URL}`);
            const res = await fetch(TEST_XML_URL);
            if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
            xmlText = await res.text();
        } else {
            console.error('ERROR: LOCAL_XML_PATH または TEST_XML_URL を指定してください。');
            process.exit(1);
        }

        // 2. XMLパース処理
        const parsedDetail = xmlParser.parse(xmlText);

        // Atomフィードのダミーentry構造を作成（Handlerが必要とするため）
        const dummyEntry = {
            id: TEST_XML_URL || `https://example.invalid/testfiles/${LOCAL_XML_PATH.split(/[\\\\/]/).pop()}`,
            title: 'テスト用電文',
            updated: new Date().toISOString()
        };

        // 3. VptwHandlerに通してデータ抽出
        const result = VptwHandler.handle(dummyEntry, parsedDetail);
        
        if (!result) {
            console.log('-> VptwHandler からの出力結果が null でした。（対象外の電文かパース失敗）');
            return;
        }

        console.log('\n--- [抽出成功データ] ---');
        console.log(`台風名: ${result.nameLabel || '名称なし'}`);
        console.log(`識別番号: ${result.eventId}`);
        console.log(`発表日時: ${result.reportDateTime}`);
        console.log(`予報時系列: ${result.forecasts.length} 件`);
        console.log('------------------------\n');

        // 4. Discordサービスへ送って実際の表示を確認
        console.log('-> Discordへテスト送信中...');
        const embed = VptwFormatter.toEmbed(result);
        const destination = CHANNEL_CONFIG.detailsChannelId || CHANNEL_CONFIG.normalChannelId;
        await discordService.sendEmbeds(destination, embed ? [embed] : []);
        console.log('-> 送信完了！Discordのチャンネルをご確認ください。');

    } catch (err) {
        console.error('テスト実行エラー:', err);
    } finally {
        client.destroy(); // テスト終了後にBotをログアウト
    }
}

// Botログイン後にテスト実行
client.once('clientReady', (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag}`);
    const discordService = new DiscordService(readyClient);
    runXmlTest(discordService);
});

client.login(process.env.DISCORD_BOT_TOKEN);