'use strict';

import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';
import { VpwwHandler } from './vpwwHandler.js';
import { normalizeVpwwXmlText } from '../../utils/xmlTextNormalizer.js';

export class VpwwInitializer {
    constructor(feedUrls, activeCache, processedCache) {
        this.feedUrls = feedUrls;
        this.activeCache = activeCache;
        this.processedCache = processedCache;
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
            parseTagValue: false
        });
    }

    async initialize() {
        const entries = await this.findVpwwEntries();
        if (entries.length === 0) {
            console.log('[Startup] VPWW初期キャッシュ用のエントリーが見つかりません。');
            return;
        }

        this.activeCache.clear();
        let processedCount = 0;

        for (const entry of entries) {
            const xmlUrl = entry.id || '';
            if (!xmlUrl) continue;

            try {
                const response = await fetch(xmlUrl);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const xmlText = normalizeVpwwXmlText(await response.text());
                const parsedDetail = this.xmlParser.parse(xmlText);
                const item = VpwwHandler.handle(entry, parsedDetail);
                if (item) {
                    this.activeCache.applyItem(item);
                    processedCount++;
                }
                this.processedCache.add(xmlUrl);
            } catch (err) {
                console.error(`[Startup] VPWW cache initialization error (${xmlUrl}):`, err.message);
            }
        }

        this.activeCache.save();
        this.processedCache.save();
        console.log(`[Startup] VPWWから市町村レベルの初期キャッシュを再構築しました (${processedCount}件)`);
    }

    async findVpwwEntries() {
        const entriesById = new Map();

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
                    if (!/VPWW(?:53|54|55|56|57|58|59|60|61)/.test(xmlUrl)) continue;
                    entriesById.set(xmlUrl, entry);
                }
            } catch (err) {
                console.error(`[Startup] VPWW feed read error (${feedUrl}):`, err.message);
            }
        }

        return [...entriesById.values()].sort((a, b) => {
            const aTime = new Date(a.updated || 0).getTime();
            const bTime = new Date(b.updated || 0).getTime();
            return aTime - bTime;
        });
    }
}
