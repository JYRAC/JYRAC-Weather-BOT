'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

const MAX_FIELD_VALUE_LENGTH = 1000;
const MAX_EMBED_TOTAL_CHARS = 5800;

const CODE_RANK_MAP = new Map([
    [32, 432], [33, 433], [35, 435], [36, 436], [37, 437], [38, 438], [39, 439],
    [42, 342], [43, 343], [45, 345], [48, 348], [49, 349],
    [2, 202], [3, 203], [4, 204], [5, 205], [6, 206], [7, 207], [8, 208], [9, 209],
    [10, 110], [12, 112], [13, 113], [14, 114], [15, 115], [16, 116], [17, 117],
    [18, 118], [19, 119], [20, 120], [21, 121], [22, 122], [23, 123], [24, 124],
    [25, 125], [26, 126], [27, 127], [29, 129],
    [0, 0]
]);

export class VpwwFormatter {
    static getCodeRank(code) {
        const num = Number(code);
        return Number.isFinite(num) && CODE_RANK_MAP.has(num) ? CODE_RANK_MAP.get(num) : 0;
    }

    static getPriority(warningName = '') {
        if (warningName.includes('特別警報')) return 1;
        if (warningName.includes('危険警報') || warningName.includes('レベル４') || warningName.includes('レベル4')) return 2;
        if (warningName.includes('警報')) return 3;
        if (warningName.includes('注意報')) return 4;
        return 9;
    }

    static getColor(warningNames = [], codes = []) {
        const maxRank = Math.max(0, ...codes.map(c => this.getCodeRank(c)));
        if (maxRank >= 400) return 0x1A1A1A;
        if (maxRank >= 300) return 0x800080;
        if (maxRank >= 200) return 0xFF0000;
        if (maxRank >= 100) return 0xFEE75C;

        const joined = warningNames.join(' ');
        if (joined.includes('特別警報')) return 0x1A1A1A;
        if (joined.includes('危険警報') || joined.includes('レベル４') || joined.includes('レベル4')) return 0x800080;
        if (joined.includes('警報')) return 0xFF0000;
        if (joined.includes('注意報')) return 0xFEE75C;
        return 0x5865F2;
    }

    static shouldNotifyAll(item) {
        return item.maxRank === 'HIGH' || item.warningItems.some(w => w.isHigh);
    }

    static filterHighHeadlines(headlines = [], fallbackHeadline = '') {
        const list = Array.isArray(headlines) && headlines.length > 0
            ? headlines
            : [fallbackHeadline].filter(Boolean);
        const unique = [...new Set(list.map(s => String(s).trim()).filter(Boolean))];
        const highKeywords = ['特別警報', '危険警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];
        const matched = unique.filter(text => highKeywords.some(k => text.includes(k)));
        return matched.length > 0 ? matched : unique.slice(0, 1);
    }

    static formatAreaListWithOverflow(areas = [], maxLength = MAX_FIELD_VALUE_LENGTH) {
        const uniqueAreas = [...new Set(areas.filter(Boolean))];
        if (uniqueAreas.length === 0) return '対象地域なし';

        const accepted = [];
        for (let i = 0; i < uniqueAreas.length; i++) {
            const candidate = [...accepted, uniqueAreas[i]].join('、');
            const remaining = uniqueAreas.length - (i + 1);
            const suffix = remaining > 0 ? `…ほか${remaining}件` : '';

            if ((candidate + suffix).length <= maxLength) {
                accepted.push(uniqueAreas[i]);
            } else {
                const restCount = uniqueAreas.length - accepted.length;
                const base = accepted.length > 0 ? accepted.join('、') : uniqueAreas[0];
                const tail = restCount > 0 ? `…ほか${restCount}件` : '';
                return BaseFormatter.truncateText(`${base}${tail}`, maxLength);
            }
        }
        return accepted.join('、');
    }

    static buildComboFields(items, prefix = '', maxFields = 25) {
        const byArea = new Map();
        for (const w of items) {
            if (!w.areaName || !w.warningName) continue;
            const key = w.areaCode || w.areaName;
            const entry = byArea.get(key) || { areaName: w.areaName, kinds: new Map() };
            entry.kinds.set(w.warningName, Number(w.code ?? 0));
            byArea.set(key, entry);
        }

        const byCombo = new Map();
        for (const { areaName, kinds } of byArea.values()) {
            const sorted = [...kinds.entries()].sort((a, b) => this.getCodeRank(b[1]) - this.getCodeRank(a[1]));
            const combo = sorted.map(([name]) => name).join(' / ');
            const list = byCombo.get(combo) || [];
            list.push(areaName);
            byCombo.set(combo, list);
        }

        return [...byCombo.entries()]
            .sort((a, b) => {
                const aMin = Math.min(...a[0].split(' / ').map(n => this.getPriority(n)));
                const bMin = Math.min(...b[0].split(' / ').map(n => this.getPriority(n)));
                if (aMin !== bMin) return aMin - bMin;
                return b[1].length - a[1].length;
            })
            .slice(0, maxFields)
            .map(([combo, areas]) => ({
                name: BaseFormatter.truncateText(prefix ? `${prefix}${combo}` : combo, 256),
                value: this.formatAreaListWithOverflow(areas, MAX_FIELD_VALUE_LENGTH),
                inline: false
            }));
    }

    static toEmbed(item, { highOnly = false, activeOnly = false, activeWarnings = [], previousActiveWarnings = [] } = {}) {
        if (activeOnly) {
            const activeSource = (activeWarnings || []).filter(w =>
                w.status !== '解除' && w.statusLabel !== '解除'
            );
            const fields = activeSource.length > 0
                ? this.buildComboFields(activeSource, '', 25)
                : [];

            if (fields.length > 0) {
                const [first, ...rest] = fields;
                fields.splice(0, fields.length, {
                    name: '<現在の発令状況>',
                    value: BaseFormatter.truncateText(`**${first.name}**\n${first.value}`, MAX_FIELD_VALUE_LENGTH),
                    inline: false
                }, ...rest);
            }

            return BaseFormatter.buildBaseEmbed({
                title: `【${item.prefName}】現在の発令状況${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
                description: activeSource.length > 0
                    ? '市町村レベルの現在の発令状況です。'
                    : '現在、発令中の警報・注意報はありません。',
                color: this.getColor(activeSource.map(w => w.warningName), activeSource.map(w => w.code)),
                reportDateTime: item.reportDateTime,
                fields
            });
        }

        let targetWarnings = [...(item.warningItems || [])];
        if (highOnly) {
            const filtered = targetWarnings.filter(w => w.isHigh);
            if (filtered.length > 0) targetWarnings = filtered;
        }

        const fields = [];
        let truncated = false;

        const addFieldSafely = (field) => {
            if (fields.length >= 25) {
                truncated = true;
                return false;
            }
            const currentLen = fields.reduce((acc, f) => acc + f.name.length + f.value.length, 0);
            if (currentLen + field.name.length + field.value.length > MAX_EMBED_TOTAL_CHARS - 800) {
                truncated = true;
                return false;
            }
            fields.push(field);
            return true;
        };

        const byStatus = (label) => targetWarnings.filter(w => (w.statusLabel || w.status) === label);

        // 1. 変化系セクション（[新規] / [切替] / [解除]）
        const newItems = byStatus('新規');
        if (newItems.length > 0) {
            for (const f of this.buildComboFields(newItems, '[新規] ', 10)) {
                addFieldSafely(f);
            }
        }

        const switchItems = byStatus('切替');
        if (switchItems.length > 0) {
            const byPrev = new Map();
            for (const w of switchItems) {
                const hasDiffPrev = w.lastKindName && w.lastKindName !== w.warningName;
                const key = hasDiffPrev ? `${w.warningName}（前: ${w.lastKindName}）` : w.warningName;
                const list = byPrev.get(key) || [];
                list.push(w.areaName);
                byPrev.set(key, list);
            }
            for (const [label, areas] of byPrev.entries()) {
                addFieldSafely({
                    name: BaseFormatter.truncateText(`[切替] ${label}`, 256),
                    value: this.formatAreaListWithOverflow(areas, MAX_FIELD_VALUE_LENGTH),
                    inline: false
                });
            }
        }

        const resolvedItems = byStatus('解除');
        if (resolvedItems.length > 0) {
            const resolvedByArea = new Map();
            for (const w of resolvedItems) {
                const areaKey = w.areaCode || w.areaName;
                const items = resolvedByArea.get(areaKey) || [];
                items.push(w);
                resolvedByArea.set(areaKey, items);
            }

            const areasByKind = new Map();
            for (const [areaKey, items] of resolvedByArea) {
                const namedItems = items.filter(w => w.warningName);
                let warningNames = [...new Set(namedItems.map(w => w.warningName))];
                for (const unnamedItem of items.filter(w => !w.warningName)) {
                    const areaNames = new Set(items.map(w => w.areaName).filter(Boolean));
                    const candidates = previousActiveWarnings
                        .filter(w => (w.areaCode || w.areaName) === areaKey || areaNames.has(w.areaName))
                        .map(w => w.warningName)
                        .filter(Boolean);
                    const sourceCode = unnamedItem.sourceCode || '';
                    const matchesSource = candidates.filter(name => {
                        if (sourceCode.includes('VPWW58')) return /暴風|強風|風雪/.test(name);
                        if (sourceCode.includes('VPWW59')) return /波浪/.test(name);
                        if (sourceCode.includes('VPWW60')) return /大雪|着雪|風雪/.test(name);
                        if (sourceCode.includes('VPWW61')) return /雷|着雪|霧|乾燥|低温|なだれ|融雪/.test(name);
                        return true;
                    });
                    warningNames.push(...matchesSource);
                }
                warningNames = [...new Set(warningNames)];
                const kinds = warningNames;
                const areaName = items.find(w => w.areaName)?.areaName;

                for (const kind of kinds) {
                    const areas = areasByKind.get(kind) || new Map();
                    if (areaName) areas.set(areaKey, areaName);
                    areasByKind.set(kind, areas);
                }
            }

            for (const [warningName, areaMap] of areasByKind.entries()) {
                const fieldName = warningName
                    ? `[解除] ${warningName}`
                    : '[解除]';
                addFieldSafely({
                    name: BaseFormatter.truncateText(fieldName, 256),
                    value: this.formatAreaListWithOverflow([...areaMap.values()], MAX_FIELD_VALUE_LENGTH),
                    inline: false
                });
            }
        }

        // 2. 現在の発令状況セクション（他種別は維持しつつ、今回解除されたものは除外）
        const resolvedSet = new Set(
            resolvedItems.map(w => `${w.areaCode || w.areaName}::${w.warningName}`)
        );
        const rawActive = activeWarnings.length > 0
            ? activeWarnings
            : targetWarnings.filter(w => w.status !== '解除' && w.statusLabel !== '解除');

        const activeSource = rawActive.filter(w => {
            if (w.status === '解除' || w.statusLabel === '解除') return false;
            return !resolvedSet.has(`${w.areaCode || w.areaName}::${w.warningName}`);
        });

        if (activeSource.length > 0) {
            const activeFields = this.buildComboFields(activeSource, '', 25);
            if (activeFields.length > 0) {
                const [first, ...rest] = activeFields;
                addFieldSafely({
                    name: `<現在の発令状況>`,
                    value: BaseFormatter.truncateText(`**${first.name}**\n${first.value}`, MAX_FIELD_VALUE_LENGTH),
                    inline: false
                });
                for (const f of rest) {
                    addFieldSafely(f);
                }
            }
        }

        // ★ 3. 概要（highOnly 時は重要対象のみに絞る）
        const sourceHeadlines = highOnly
            ? this.filterHighHeadlines(item.headlines, item.headline)
            : (Array.isArray(item.headlines) && item.headlines.length > 0
                ? item.headlines
                : [item.headline].filter(Boolean));
        const uniqueHeadlines = [...new Set(sourceHeadlines.map(s => String(s).trim()).filter(Boolean))];
        let description = uniqueHeadlines.length > 1
            ? uniqueHeadlines.map((t, i) => `${i + 1}. ${t}`).join('\n')
            : (uniqueHeadlines[0] || '詳細情報なし');
        if (truncated) {
            description = `${description}\n※文字数・項目数上限のため一部地域や種別を省略しています。`;
        }

        const titleText = highOnly
            ? `${item.prefName}警報・注意報（重要抜粋）`
            : `${item.prefName}警報・注意報`;
        const timeSuffix = BaseFormatter.formatDateSuffix(item.reportDateTime);
        const activeCodes = activeSource.map(w => w.code);
        const warningNames = [...targetWarnings.map(w => w.warningName), ...activeSource.map(w => w.warningName)];

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${titleText}${timeSuffix}`,
            description: BaseFormatter.truncateText(description, 4000),
            color: this.getColor(warningNames, activeCodes),
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields
        });
    }
}