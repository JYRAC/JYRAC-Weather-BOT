'use strict';

import fs from 'node:fs';
import path from 'node:path';

// R06仕様書 別表3・2-8-2-1-1-1 [解説]3 に基づく同一現象グループ
const PHENOMENON_GROUPS = [
    new Array(33, 43, 3, 10), // 大雨（特別・危険・警報・注意報）
    new Array(39, 49, 9, 29), // 土砂災害（特別・危険・警報・注意報）
    new Array(38, 48, 8, 19), // 高潮（特別・危険・警報・注意報）
    new Array(32, 42, 2, 13), // 暴風雪・風雪（特別・予約・警報・注意報）
    new Array(35, 45, 5, 15), // 暴風・強風（特別・予約・警報・注意報）
    new Array(36, 46, 6, 12), // 大雪（特別・予約・警報・注意報）
    new Array(37, 47, 7, 16)  // 波浪（特別・予約・警報・注意報）
];

const CODE_TO_GROUP = new Map();
for (const group of PHENOMENON_GROUPS) {
    for (const code of group) {
        CODE_TO_GROUP.set(code, group);
    }
}

const HIGH_RANK_KEYWORDS = ['危険警報', '特別警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];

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

    static parseTimestamp(value) {
        if (!value) return null;
        const ts = Date.parse(String(value));
        return Number.isFinite(ts) ? ts : null;
    }

    static isOlder(incomingTime, existingTime) {
        const incTs = ActiveWarningCache.parseTimestamp(incomingTime);
        const curTs = ActiveWarningCache.parseTimestamp(existingTime);
        if (incTs === null || curTs === null) return false;
        return incTs < curTs;
    }

    static isHighWarning(info) {
        return HIGH_RANK_KEYWORDS.some(keyword => String(info?.warningName || '').includes(keyword));
    }

    static isSamePhenomenon(codeA, codeB) {
        const groupA = CODE_TO_GROUP.get(Number(codeA));
        return groupA ? groupA.includes(Number(codeB)) : Number(codeA) === Number(codeB);
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) return;
            const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            for (const [areaKey, entries] of Object.entries(raw || {})) {
                const map = new Map();
                for (const [kindKey, info] of Object.entries(entries || {})) {
                    const codeNum = Number(info?.code ?? 0);
                    const key = codeNum > 0 ? `code:${codeNum}` : kindKey;
                    map.set(key, { ...info, code: codeNum });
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
        const highDowngradeAreas = new Map();

        for (const w of item?.warningItems || []) {
            if (!w?.areaName) continue;
            const areaKey = ActiveWarningCache.makeAreaKey(w.areaCode, w.areaName);
            const codeNum = Number(w.code ?? 0);
            const kindKey = codeNum > 0
                ? `code:${codeNum}`
                : (w.warningName ? `name:${w.warningName}` : null);

            if (w.status === '解除' || w.status === '発表警報・注意報はなし') {
                const existingMap = this.byArea.get(areaKey);
                const resolvedHigh = existingMap
                    ? [...existingMap.values()].some(info =>
                        ActiveWarningCache.isHighWarning(info)
                        && (!codeNum || ActiveWarningCache.isSamePhenomenon(info.code, codeNum))
                        && !ActiveWarningCache.isOlder(reportDateTime, info.reportDateTime)
                    )
                    : false;
                if (resolvedHigh) highDowngradeAreas.set(areaKey, {
                    areaCode: w.areaCode || null,
                    areaName: w.areaName,
                    code: codeNum
                });

                if (!kindKey) {
                    if (!existingMap) continue;
                    const hasNewer = [...existingMap.values()].some(
                        info => ActiveWarningCache.isOlder(reportDateTime, info?.reportDateTime)
                    );
                    if (!hasNewer) this.byArea.delete(areaKey);
                    continue;
                }

                const map = this.byArea.get(areaKey);
                if (!map) continue;

                const existing = map.get(kindKey);
                if (existing && ActiveWarningCache.isOlder(reportDateTime, existing.reportDateTime)) {
                    continue;
                }

                map.delete(kindKey);
                if (map.size === 0) this.byArea.delete(areaKey);
                continue;
            }

            if (!w.warningName || !kindKey) continue;

            let map = this.byArea.get(areaKey);
            if (!map) {
                map = new Map();
                this.byArea.set(areaKey, map);
            }

            const sameGroup = CODE_TO_GROUP.get(codeNum);
            if (sameGroup) {
                const groupEntries = [...map.values()].filter(info =>
                    sameGroup.includes(Number(info.code))
                );
                if (groupEntries.some(info => ActiveWarningCache.isOlder(reportDateTime, info.reportDateTime))) {
                    continue;
                }
            }

            const existing = map.get(kindKey);
            if (existing && ActiveWarningCache.isOlder(reportDateTime, existing.reportDateTime)) {
                continue;
            }

            // 同一現象グループ（例: 波浪特別警報・波浪警報・波浪注意報）の他階級が残っていれば削除する
            if (sameGroup) {
                const previousHigh = [...map.values()].filter(info =>
                    ActiveWarningCache.isHighWarning(info)
                    && sameGroup.includes(Number(info.code))
                );
                if (!ActiveWarningCache.isHighWarning(w) && previousHigh.length > 0) {
                    highDowngradeAreas.set(areaKey, {
                        areaCode: w.areaCode || null,
                        areaName: w.areaName,
                        code: codeNum
                    });
                }
                for (const groupCode of sameGroup) {
                    if (groupCode !== codeNum) {
                        map.delete(`code:${groupCode}`);
                    }
                }
            }

            map.set(kindKey, {
                areaKey,
                areaCode: w.areaCode || null,
                areaName: w.areaName,
                prefName: w.prefName || prefName,
                warningName: w.warningName,
                code: codeNum,
                reportDateTime
            });
        }

        return {
            highDowngrade: highDowngradeAreas.size > 0,
            highDowngradeAreas: [...highDowngradeAreas.values()]
        };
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
