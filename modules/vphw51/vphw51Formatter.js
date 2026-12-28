'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

function formatAreaNames(areas) {
    return [...new Set((areas || []).map(area => area.name).filter(Boolean))].join('、');
}

export class Vphw51Formatter {
    static shouldNotifyAll() {
        return true;
    }

    static toEmbed(item) {
        const activeAreas = item.areas.filter(area => area.active);
        const inactiveAreas = item.areas.filter(area => !area.active);
        const fields = [];

        if (activeAreas.length > 0) {
            fields.push({
                name: '竜巻注意情報の発表地域',
                value: BaseFormatter.truncateText(formatAreaNames(activeAreas), 1000),
                inline: false
            });
        }
        if (inactiveAreas.length > 0) {
            fields.push({
                name: '今回、発表のない地域',
                value: BaseFormatter.truncateText(formatAreaNames(inactiveAreas), 1000),
                inline: false
            });
        }
        if (item.sightingAreas.length > 0) {
            fields.push({
                name: '竜巻などの目撃地域',
                value: BaseFormatter.truncateText(formatAreaNames(item.sightingAreas), 1000),
                inline: false
            });
        }
        const validTimestamp = Date.parse(item.validDateTime);
        if (Number.isFinite(validTimestamp)) {
            fields.push({
                name: '有効期限',
                value: `<t:${Math.floor(validTimestamp / 1000)}:F>`,
                inline: true
            });
        }

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: BaseFormatter.truncateText(item.headline || '詳細情報なし', 4000),
            color: item.sightingAreas.length > 0 ? 0x800080 : 0xFF0000,
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields
        });
    }
}
