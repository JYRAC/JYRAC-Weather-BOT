'use strict';

import { VpwwHandler } from './vpwwHandler.js';
import { JmaFeedFetcher } from '../../services/jmaFeedFetcher.js';

export class VpwwInitializer {
    constructor(feedUrls, activeCache, processedCache) {
        this.feedUrls = feedUrls;
        this.activeCache = activeCache;
        this.processedCache = processedCache;
        this.feedFetcher = new JmaFeedFetcher(feedUrls);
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
                const parsedDetail = await this.feedFetcher.fetchDocument(xmlUrl);
                if (!parsedDetail) throw new Error('XML document could not be fetched');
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
        for (const entry of await this.feedFetcher.fetchEntries()) {
            const xmlUrl = String(entry.id || '');
            if (!/VPWW(?:53|54|55|56|57|58|59|60|61)/.test(xmlUrl)) continue;
            entriesById.set(xmlUrl, entry);
        }

        return [...entriesById.values()].sort((a, b) => {
            const aTime = new Date(a.updated || 0).getTime();
            const bTime = new Date(b.updated || 0).getTime();
            return aTime - bTime;
        });
    }
}
