'use strict';

import fs from 'node:fs';
import path from 'node:path';

export class ActiveWarningCache {
    constructor(filePath = './cache/active_warnings.json') {
        this.filePath = filePath;
        this.byArea = new Map();
        this.load();
    }

    static makeAreaKey(areaCode, areaName) {
        if (areaCode) return `code:${String(areaCode).trim()}`;
        return `name:${String(areaName || '').trim()}`;
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) return;
            const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            for (const [areaKey, entries] of Object.entries(raw || {})) {
                const map = new Map();
                for (const [warningName, info] of Object.entries(entries || {})) {
                    map.set(warningName, info);
                }
                this.byArea.set(areaKey, map);
            }
        } catch (err) {
            console.error('[ActiveWarningCache] load error:', err.message);
        }
    }

    clear() {
        this.byArea.clear();
    }

    save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            const obj = {};
            for (const [areaKey, map] of this.byArea.entries()) {
                obj[areaKey] = Object.fromEntries(map.entries());
            }
            fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2), 'utf8');
        } catch (err) {
            console.error('[ActiveWarningCache] save error:', err.message);
        }
    }

    applyItem(item) {
        const reportDateTime = item?.reportDateTime || '';
        const prefName = item?.prefName || '';

        for (const w of item?.warningItems || []) {
            if (!w?.areaName) continue;
            const areaKey = ActiveWarningCache.makeAreaKey(w.areaCode, w.areaName);

            if (w.status === '解除' || w.status === '発表警報・注意報はなし') {
                if (!w.warningName) {
                    this.byArea.delete(areaKey);
                } else if (this.byArea.has(areaKey)) {
                    const map = this.byArea.get(areaKey);
                    map.delete(w.warningName);
                    if (map.size === 0) this.byArea.delete(areaKey);
                }
                continue;
            }

            if (!w.warningName) continue;
            let map = this.byArea.get(areaKey);

            if (!map) {
                map = new Map();
                this.byArea.set(areaKey, map);
            }

            map.set(w.warningName, {
                areaKey,
                areaCode: w.areaCode || null,
                areaName: w.areaName,
                prefName: w.prefName || prefName,
                warningName: w.warningName,
                code: Number(w.code ?? 0),
                reportDateTime
            });
        }
    }

    getActiveByPref(prefName) {
        const results = [];
        for (const map of this.byArea.values()) {
            for (const info of map.values()) {
                if (!prefName || info.prefName === prefName) {
                    results.push(info);
                }
            }
        }
        return results;
    }
}