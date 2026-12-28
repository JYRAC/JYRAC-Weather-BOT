'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

const MAX_FIELD_VALUE_LENGTH = 1000;

export class VpwwFieldBuilder {
    static formatAreaList(areas, maxLength = MAX_FIELD_VALUE_LENGTH) {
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

    static buildComboFields(items, formatter, prefix = '', maxFields = 25) {
        const byArea = new Map();
        for (const warning of items) {
            if (!warning.areaName || !warning.warningName) continue;
            const key = warning.areaCode || warning.areaName;
            const entry = byArea.get(key) || { areaName: warning.areaName, kinds: new Map() };
            entry.kinds.set(warning.warningName, Number(warning.code ?? 0));
            byArea.set(key, entry);
        }

        const byCombo = new Map();
        for (const { areaName, kinds } of byArea.values()) {
            const sorted = [...kinds.entries()].sort((a, b) =>
                formatter.getCodeRank(b[1]) - formatter.getCodeRank(a[1])
            );
            const combo = sorted.map(([name]) => name).join(' / ');
            const areas = byCombo.get(combo) || [];
            areas.push(areaName);
            byCombo.set(combo, areas);
        }

        return [...byCombo.entries()]
            .sort((a, b) => {
                const aMin = Math.min(...a[0].split(' / ').map(name => formatter.getPriority(name)));
                const bMin = Math.min(...b[0].split(' / ').map(name => formatter.getPriority(name)));
                if (aMin !== bMin) return aMin - bMin;
                return b[1].length - a[1].length;
            })
            .slice(0, maxFields)
            .map(([combo, areas]) => ({
                name: BaseFormatter.truncateText(prefix ? `${prefix}${combo}` : combo, 256),
                value: this.formatAreaList(areas, MAX_FIELD_VALUE_LENGTH),
                inline: false
            }));
    }
}
