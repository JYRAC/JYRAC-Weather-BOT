'use strict';

import { EmbedBuilder } from 'discord.js';
import { BaseFormatter } from '../../formatters/baseFormatter.js';

const MAX_FIELD_VALUE_LENGTH = 1000;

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

    static getColorByCodes(codes = [], warningNames = []) {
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

    static buildComboFields(items, maxFields = 25) {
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
                const aMax = Math.max(...a[0].split(' / ').map(n => this.getPriority(n)));
                const bMax = Math.max(...b[0].split(' / ').map(n => this.getPriority(n)));
                if (aMax !== bMax) return aMax - bMax;
                return b[1].length - a[1].length;
            })
            .slice(0, maxFields)
            .map(([combo, areas]) => ({
                name: BaseFormatter.truncateText(combo, 256),
                value: this.formatAreaListWithOverflow(areas, MAX_FIELD_VALUE_LENGTH),
                inline: false
            }));
    }

    static toEmbeds(item, { activeWarnings = [], maxEmbeds = 20 } = {}) {
        const embeds = [];
        const warnings = item.warningItems || [];
        const allCodes = [...warnings.map(w => w.code), ...activeWarnings.map(w => w.code)];
        const color = this.getColorByCodes(allCodes, warnings.map(w => w.warningName));

        // 1. Embed 1: タイトルなし・複数 headline を 1, 2, ... で表示
        const rawHeadlines = Array.isArray(item.headlines) && item.headlines.length > 0
            ? item.headlines
            : [item.headline].filter(Boolean);
        const uniqueHeadlines = [...new Set(rawHeadlines.map(s => String(s).trim()).filter(Boolean))];
        const headlineDesc = uniqueHeadlines.length > 0
            ? uniqueHeadlines.map((t, i) => `${i + 1}. ${t}`).join('\n')
            : '詳細情報なし';

        const overviewEmbed = new EmbedBuilder()
            .setDescription(BaseFormatter.truncateText(headlineDesc, 4096))
            .setColor(color);
        if (item.url) overviewEmbed.setURL(item.url);
        embeds.push(overviewEmbed);

        // 2. マーカー別 Embed（[新規] / [切替] / [解除]）
        const byStatus = (label) => warnings.filter(w => (w.statusLabel || w.status) === label);

        const newItems = byStatus('新規');
        if (newItems.length > 0 && embeds.length < maxEmbeds - 1) {
            embeds.push(BaseFormatter.buildBaseEmbed({
                title: `[新規] ${newItems[0].warningName}`,
                description: '\u200B',
                color,
                url: item.url,
                fields: this.buildComboFields(newItems, 25)
            }));
        }

        const switchItems = byStatus('切替');
        if (switchItems.length > 0 && embeds.length < maxEmbeds - 1) {
            const label = switchItems[0].lastKindName
                ? `[切替] ${switchItems[0].warningName}（前: ${switchItems[0].lastKindName}）`
                : `[切替] ${switchItems[0].warningName}`;
            embeds.push(BaseFormatter.buildBaseEmbed({
                title: label,
                description: '\u200B',
                color,
                url: item.url,
                fields: this.buildComboFields(switchItems, 25)
            }));
        }

        const resolvedItems = byStatus('解除');
        if (resolvedItems.length > 0 && embeds.length < maxEmbeds - 1) {
            const areas = [...new Set(resolvedItems.map(w => w.areaName).filter(Boolean))];
            embeds.push(BaseFormatter.buildBaseEmbed({
                title: '[解除]',
                description: this.formatAreaListWithOverflow(areas, 4000),
                color: 0x95A5A6,
                url: item.url,
                fields: []
            }));
        }

        // 3. 残り枠でマーカーなしの「現在の発令状況」（同じ組み合わせで集約）
        const activeSource = activeWarnings.length > 0
            ? activeWarnings
            : warnings.filter(w => w.status !== '解除');

        if (embeds.length < maxEmbeds && activeSource.length > 0) {
            const fields = this.buildComboFields(activeSource, 25);
            embeds.push(BaseFormatter.buildBaseEmbed({
                title: `${item.prefName} 現在の発令状況`,
                description: '\u200B',
                color,
                url: item.url,
                fields
            }));

            if (fields.length >= 25) {
                const top = [...activeSource].sort((a, b) => this.getCodeRank(b.code) - this.getCodeRank(a.code))[0];
                const notice = `市町村は継続して「${top?.warningName || '警報・注意報'}」等が発令されています（一部地域は省略）`;
                embeds[0].setDescription(BaseFormatter.truncateText(`${headlineDesc}\n${notice}`, 4096));
            }
        }

        return embeds.slice(0, maxEmbeds);
    }

    static toEmbed(item, options = {}) {
        return this.toEmbeds(item, options)[0] || null;
    }
}