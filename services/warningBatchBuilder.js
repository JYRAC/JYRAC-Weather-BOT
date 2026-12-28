'use strict';

import { resolveModuleByUrl } from '../registry.js';

export class WarningBatchBuilder {
    constructor(feedFetcher, processedCache, managementStore = null) {
        this.feedFetcher = feedFetcher;
        this.processedCache = processedCache;
        this.managementStore = managementStore;
    }

    async build() {
        const batchMap = new Map();
        const managementUpdates = new Map();
        const entries = await this.feedFetcher.fetchEntries();
        let canRecord = Boolean(this.managementStore);
        if (canRecord) {
            try {
                this.managementStore.recordFeedEntries(entries
                    .filter(entry => entry.id)
                    .map(entry => {
                        const matched = resolveModuleByUrl(entry.id);
                        const productCode = String(entry.id).match(/_(V[A-Z]{3}\d{2})(?:_|\.|$)/)?.[1];
                        return {
                            sourceId: String(entry.id),
                            type: matched?.type || productCode || 'UNKNOWN',
                            title: typeof entry.title === 'string' ? entry.title : '',
                            reportDateTime: typeof entry.updated === 'string' ? entry.updated : '',
                            status: matched ? 'WAITING' : 'UNSUPPORTED'
                        };
                    }));
            } catch (err) {
                canRecord = false;
                console.error('[Management] Failed to record JMA feed entries:', err.message);
            }
        }

        for (const entry of entries) {
            const xmlUrl = entry.id || '';
            if (!xmlUrl) continue;

            const matched = resolveModuleByUrl(xmlUrl);
            if (!matched) continue;
            if (this.processedCache.has(xmlUrl)) {
                if (canRecord) managementUpdates.set(xmlUrl, 'ALREADY_PROCESSED');
                if (matched.type === 'VPWW'
                    && canRecord
                    && this.managementStore.needsVpwwRegionEnrichment?.(xmlUrl)) {
                    try {
                        const parsedDetail = await this.feedFetcher.fetchDocument(xmlUrl);
                        const result = parsedDetail
                            ? matched.handler.handle(entry, parsedDetail)
                            : null;
                        this.managementStore.updateVpwwRegions?.(xmlUrl, result);
                    } catch (err) {
                        this.managementStore.updateVpwwRegions?.(xmlUrl);
                        console.error(`[Management] Failed to enrich VPWW region (${xmlUrl}):`, err.message);
                    }
                }
                continue;
            }

            try {
                const parsedDetail = await this.feedFetcher.fetchDocument(xmlUrl);
                if (!parsedDetail) {
                    if (canRecord) managementUpdates.set(xmlUrl, 'FETCH_FAILED');
                    continue;
                }

                const { type, handler } = matched;
                const result = handler.handle(entry, parsedDetail);
                if (!result) {
                    if (canRecord) managementUpdates.set(xmlUrl, 'UNPARSED');
                    continue;
                }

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
                if (canRecord) managementUpdates.set(xmlUrl, 'PARSED');
            } catch (err) {
                if (canRecord) managementUpdates.set(xmlUrl, 'HANDLER_ERROR');
                console.error(`Feed Document Error (${xmlUrl}):`, err.message);
            }
        }

        if (canRecord && managementUpdates.size > 0) {
            try {
                this.managementStore.updateFeedEntries(managementUpdates);
            } catch (err) {
                console.error('[Management] Failed to update JMA feed entries:', err.message);
            }
        }
        return [...batchMap.values()];
    }
}
