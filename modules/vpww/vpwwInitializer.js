'use strict';

import { VpwwHandler } from './vpwwHandler.js';
import { JmaFeedFetcher } from '../../services/jmaFeedFetcher.js';
import { resolveModuleByUrl } from '../../registry.js';

export class VpwwInitializer {
    constructor(feedUrls, activeCache, processedCache) {
        this.feedUrls = feedUrls;
        this.activeCache = activeCache;
        this.processedCache = processedCache;
        this.feedFetcher = new JmaFeedFetcher(feedUrls);
    }

    async initialize() {
        const entries = await this.feedFetcher.fetchEntries();
        const vpwwEntries = [];
        let cachedCount = 0;
        for (const entry of entries) {
            const xmlUrl = String(entry.id || '');
            const module = resolveModuleByUrl(xmlUrl);
            if (!xmlUrl || !module) continue;

            if (module.type === 'VPWW') vpwwEntries.push(entry);
            else {
                this.processedCache.add(xmlUrl);
                cachedCount++;
            }
        }

        if (vpwwEntries.length === 0) {
            console.log('[Startup] VPWW初期キャッシュ用のエントリーが見つかりません。');
            this.processedCache.save();
            return;
        }

        this.activeCache.clear();
        let processedCount = 0;

        for (const entry of this.sortByUpdated(vpwwEntries)) {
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
            } catch (err) {
                console.error(`[Startup] VPWW cache initialization error (${xmlUrl}):`, err.message);
            } finally {
                this.processedCache.add(xmlUrl);
            }
        }

        this.activeCache.save();
        this.processedCache.save();
        console.log(`[Startup] VPWW警報キャッシュを再構築しました (${processedCount}件)、他の対応電文を処理済みに設定しました (${cachedCount}件)`);
    }

    sortByUpdated(entries) {
        return [...entries].sort((a, b) => {
            const aTime = new Date(a.updated || 0).getTime();
            const bTime = new Date(b.updated || 0).getTime();
            return aTime - bTime;
        });
    }
}
