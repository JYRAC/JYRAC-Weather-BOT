'use strict';

import fs from 'fs';

export class ProcessedIdCache {
    constructor(filePath = './cache/processed_ids.json', maxKeep = 5000) {
        this.filePath = filePath;
        this.maxKeep = maxKeep;
        this.idsByCode = new Map();
        this.order = new Map();
        this._load();
    }

    static getProductCode(id) {
        const match = String(id || '').match(/(?:^|\/)[^/]*?_(V[A-Z]{3}\d{2})_/);
        return match?.[1] || 'UNKNOWN';
    }

    getCodeSet(code) {
        let ids = this.idsByCode.get(code);
        if (!ids) {
            ids = new Set();
            this.idsByCode.set(code, ids);
        }
        return ids;
    }

    remember(id, code) {
        if (this.order.has(id)) return;
        this.getCodeSet(code).add(id);
        this.order.set(id, code);
    }

    sortByMessageTime(entries) {
        return entries
            .map((entry, index) => {
                const match = String(entry.id).match(/\/data\/(\d{14})_/);
                return { ...entry, index, timestamp: match ? Number(match[1]) : null };
            })
            .sort((a, b) => {
                if (a.timestamp !== null && b.timestamp !== null && a.timestamp !== b.timestamp) {
                    return a.timestamp - b.timestamp;
                }
                return a.index - b.index;
            });
    }

    trimToLimit() {
        while (this.order.size > this.maxKeep) {
            const oldestId = this.order.keys().next().value;
            const code = this.order.get(oldestId);
            this.order.delete(oldestId);
            const ids = this.idsByCode.get(code);
            ids?.delete(oldestId);
            if (ids?.size === 0) this.idsByCode.delete(code);
        }
    }

    _load() {
        if (!fs.existsSync(this.filePath)) return;
        try {
            const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
            if (Array.isArray(saved)) {
                for (const id of saved) {
                    const code = ProcessedIdCache.getProductCode(id);
                    this.remember(id, code);
                }
            } else if (saved?.version === 2 && saved.byCode && Array.isArray(saved.order)) {
                const knownIds = new Set();
                for (const [code, ids] of Object.entries(saved.byCode)) {
                    if (Array.isArray(ids)) {
                        for (const id of ids) knownIds.add(String(id));
                    }
                }
                for (const entry of saved.order) {
                    const id = String(entry?.id || '');
                    if (id && knownIds.has(id)) {
                        this.remember(id, entry.code || ProcessedIdCache.getProductCode(id));
                    }
                }
                const missingEntries = [];
                for (const [code, ids] of Object.entries(saved.byCode)) {
                    if (!Array.isArray(ids)) continue;
                    for (const id of ids) {
                        if (!this.order.has(String(id))) missingEntries.push({ id: String(id), code });
                    }
                }
                for (const entry of this.sortByMessageTime(missingEntries)) {
                    this.remember(entry.id, entry.code);
                }
            } else if (saved && typeof saved === 'object') {
                const entries = [];
                for (const [code, ids] of Object.entries(saved)) {
                    if (!Array.isArray(ids)) continue;
                    for (const id of ids) entries.push({ id: String(id), code });
                }
                for (const entry of this.sortByMessageTime(entries)) {
                    this.remember(entry.id, entry.code);
                }
            }
            this.trimToLimit();
            const total = [...this.idsByCode.values()].reduce((count, ids) => count + ids.size, 0);
            console.log(`[Cache] Loaded ${total} processed IDs across ${this.idsByCode.size} message codes.`);
        } catch (e) {
            console.error('[Cache] Failed to load:', e.message);
        }
    }

    has(id, code = ProcessedIdCache.getProductCode(id)) {
        return this.idsByCode.get(code)?.has(String(id)) || false;
    }

    clear() {
        this.idsByCode.clear();
        this.order.clear();
    }

    add(id, code = ProcessedIdCache.getProductCode(id)) {
        this.remember(String(id), code);
        this.trimToLimit();
    }

    save() {
        try {
            const saved = {
                version: 2,
                byCode: Object.fromEntries(
                    [...this.idsByCode].map(([code, ids]) => [code, [...ids]])
                ),
                order: [...this.order].map(([id, code]) => ({ id, code }))
            };
            fs.writeFileSync(this.filePath, JSON.stringify(saved), 'utf-8');
        } catch (e) {
            console.error('[Cache] Failed to save:', e.message);
        }
    }
}