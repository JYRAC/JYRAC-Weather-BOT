'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

const MAX_FIELD_VALUE_LENGTH = 1000;

export class VpwwFormatter {
    static getPriority(warningName = '') {
        if (warningName.includes('特別警報')) return 1;
        if (warningName.includes('危険警報') || warningName.includes('レベル４') || warningName.includes('レベル4')) return 2;
        if (warningName.includes('警報')) return 3;
        if (warningName.includes('注意報')) return 4;
        return 9;
    }

    static getColor(warningNames = []) {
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

    static toEmbed(item, { highOnly = false } = {}) {
        let targetWarnings = [...item.warningItems];
        if (highOnly) {
            const filtered = targetWarnings.filter(w => w.isHigh);
            if (filtered.length > 0) targetWarnings = filtered;
        }

        const grouped = new Map();
        for (const w of targetWarnings) {
            const list = grouped.get(w.areaName) || [];
            if (!list.includes(w.warningName)) list.push(w.warningName);
            grouped.set(w.areaName, list);
        }

        // 1. 市町村ごとに有効な警報・注意報を優先度順でまとめる
        const byArea = new Map();
        for (const w of targetWarnings) {
            if (!w.areaName || !w.warningName) continue;
            const set = byArea.get(w.areaName) || new Set();
            set.add(w.warningName);
            byArea.set(w.areaName, set);
        }

        // 2. 「警報・注意報の組み合わせ」をキーにして市町村をグループ化
        const byWarningCombo = new Map();
        for (const [areaName, warningSet] of byArea.entries()) {
            const sortedNames = [...warningSet].sort((a, b) => this.getPriority(a) - this.getPriority(b));
            const label = sortedNames.join(' / ');
            const areas = byWarningCombo.get(label) || [];
            areas.push(areaName);
            byWarningCombo.set(label, areas);
        }

        // 3. 重大度の高い組み合わせから順にフィールド化（最大25件）
        const sortedEntries = [...byWarningCombo.entries()].sort((a, b) => {
            const aMin = Math.min(...a[0].split(' / ').map(name => this.getPriority(name)));
            const bMin = Math.min(...b[0].split(' / ').map(name => this.getPriority(name)));
            if (aMin !== bMin) return aMin - bMin;
            return b[1].length - a[1].length;
        });

        const fields = sortedEntries.slice(0, 25).map(([label, areas]) => ({
            name: BaseFormatter.truncateText(label, 256),
            value: this.formatAreaListWithOverflow(areas, MAX_FIELD_VALUE_LENGTH),
            inline: false
        }));

        const warningNames = targetWarnings.map(w => w.warningName);
        const titleText = highOnly ? `${item.title}（重要抜粋）` : item.title;
        const timeSuffix = BaseFormatter.formatDateSuffix(item.reportDateTime);

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${titleText}${timeSuffix}`,
            description: item.headline,
            color: this.getColor(warningNames),
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields: fields.slice(0, 25)
        });
    }
}