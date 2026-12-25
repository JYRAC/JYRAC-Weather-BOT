'use strict';

import 'dotenv/config';
import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';
import { Client, GatewayIntentBits } from 'discord.js';
import fs from 'fs';

import { VpwwHandler } from './handlers/vpwwHandler.js';
import { DiscordService } from './services/discordServices.js';

// === 設定項目 ===
// URLでテストする場合はこちらに直リンクを設定
const TEST_XML_URL = 'https://www.data.jma.go.jp/developer/xml/data/20261104223919_0_VPWW56_130000.xml'; 

// ローカルに保存したXMLファイルでテストする場合はこちら（URLより優先されます）
const LOCAL_XML_PATH = ''; 

const CHANNEL_CONFIG = {
    normalChannelId: process.env.NORMAL_CHANNEL_ID,
    allChannelId: process.env.ALL_CHANNEL_ID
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
            id: TEST_XML_URL || 'local_test_id',
            title: 'テスト用電文',
            updated: new Date().toISOString()
        };

        // 3. VpwwHandlerに通してデータ抽出
        const result = VpwwHandler.handle(dummyEntry, parsedDetail);
        
        if (!result) {
            console.log('-> VpwwHandler からの出力結果が null でした。（対象外の電文かパース失敗）');
            return;
        }

        console.log('\n--- [抽出成功データ] ---');
        console.log(`都道府県/地方: ${result.prefName}`);
        console.log(`判定ランク: ${result.maxRank}`);
        console.log(`発表日時: ${result.reportDateTime}`);
        console.log(`抽出警報数: ${result.warningItems.length} 件`);
        console.log('------------------------\n');

        // 4. Discordサービスへ送って実際の表示を確認
        console.log('-> Discordへテスト送信中...');
        await discordService.sendBatchedNotifications([result], CHANNEL_CONFIG);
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