'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

export class EarlyWarningFormatter {
    static shouldNotifyAll(item) {
        return item.highItems.length > 0;
    }

    static toEmbed(item) {
        if (item.highItems.length === 0) return null;

        const grouped = new Map();
        for (const highItem of item.highItems) {
            const line = `・${highItem.element.replace(/の警報級の可能性$/, '')}`
                + `${highItem.periods.length > 0 ? `（${highItem.periods.join('、')}）` : ''}`;
            const areas = grouped.get(highItem.areaName) || [];
            areas.push(line);
            grouped.set(highItem.areaName, areas);
        }

        const fields = [...grouped].map(([areaName, lines]) => ({
            name: areaName || '対象地域',
            value: BaseFormatter.truncateText(lines.join('\n'), 1000),
            inline: false
        }));

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: item.infoType === '取消'
                ? '警報級の可能性が取り消されました。'
                : '警報級の可能性「高」が予想されています。',
            color: item.infoType === '取消' ? 0x95A5A6 : 0xE74C3C,
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields
        });
    }
}
