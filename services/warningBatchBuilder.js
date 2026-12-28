'use strict';

import { resolveModuleByUrl } from '../registry.js';

export class WarningBatchBuilder {
    constructor(feedFetcher, processedCache) {
        this.feedFetcher = feedFetcher;
        this.processedCache = processedCache;
    }

    async build() {
        const batchMap = new Map();

        for (const entry of await this.feedFetcher.fetchEntries()) {
            const xmlUrl = entry.id || '';
            if (!xmlUrl || this.processedCache.has(xmlUrl)) continue;

            const matched = resolveModuleByUrl(xmlUrl);
            if (!matched) continue;

            try {
                const parsedDetail = await this.feedFetcher.fetchDocument(xmlUrl);
                if (!parsedDetail) continue;

                const { type, handler } = matched;
                const result = handler.handle(entry, parsedDetail);
                if (!result) continue;

                const normalized = { ...result, type: result.type || type };
                const areaKey = (normalized.prefName && normalized.prefName !== '対象地域')
                    ? normalized.prefName
                    : normalized.url;
                const mapKey = typeof handler.merge === 'function'
                    ? `${normalized.type}:${areaKey}`
                    : `${normalized.type}:${normalized.url || xmlUrl}`;

                if (batchMap.has(mapKey) && typeof handler.merge === 'function') {
                    handler.merge(batchMap.get(mapKey), normalized);
                } else {
                    batchMap.set(mapKey, normalized);
                }
                this.processedCache.add(xmlUrl);
            } catch (err) {
                console.error(`Feed Document Error (${xmlUrl}):`, err.message);
            }
        }

        return [...batchMap.values()];
    }
}
