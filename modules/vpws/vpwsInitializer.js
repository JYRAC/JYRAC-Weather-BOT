'use strict';

import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';
import { VpwsHandler } from './vpwsHandler.js';

export class VpwsInitializer {
    constructor(feedUrls, activeCache) {
        this.feedUrls = feedUrls;
        this.activeCache = activeCache;
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
            parseTagValue: false
        });
    }

    async initialize() {
        const latestByAreaCode = await this.findLatestEntries();
        if (latestByAreaCode.size === 0) {
            console.log('[Startup] VPWS50集約通報が見つかりません。キャッシュを更新できませんでした。');
            return;
        }

        this.activeCache.clear();
        let updatedCount = 0;

        for (const latestEntry of latestByAreaCode.values()) {
            try {
                const response = await fetch(latestEntry.id);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const parsedDetail = this.xmlParser.parse(await response.text());
                const item = VpwsHandler.handle(latestEntry, parsedDetail);
                if (item) {
                    this.activeCache.applyItem(item);
                    updatedCount++;
                }
            } catch (err) {
                console.error(`[VPWS50] cache initialization error (${latestEntry.id}):`, err.message);
            }
        }

        this.activeCache.save();
        console.log(`[VPWS50] 現在の発令キャッシュを再構築しました (${updatedCount}件)`);
    }

    async findLatestEntries() {
        const latestByAreaCode = new Map();

        for (const feedUrl of this.feedUrls) {
            try {
                const response = await fetch(feedUrl);
                if (!response.ok) continue;

                const parsedData = this.xmlParser.parse(await response.text());
                const rawEntries = parsedData.feed?.entry;
                const entries = rawEntries
                    ? (Array.isArray(rawEntries) ? rawEntries : [rawEntries])
                    : [];

                for (const entry of entries) {
                    const xmlUrl = String(entry.id || '');
                    if (!xmlUrl.includes('VPWS50')) continue;

                    const codeMatch = xmlUrl.match(/VPWS50_([0-9]+)\.xml/i);
                    const areaCode = codeMatch?.[1] || xmlUrl;
                    const latestEntry = latestByAreaCode.get(areaCode);
                    const currentTime = new Date(latestEntry?.updated || 0).getTime();
                    const candidateTime = new Date(entry.updated || 0).getTime();
                    if (!latestEntry || candidateTime > currentTime) {
                        latestByAreaCode.set(areaCode, entry);
                    }
                }
            } catch (err) {
                console.error(`[VPWS50] feed read error (${feedUrl}):`, err.message);
            }
        }

        return latestByAreaCode;
    }
}
