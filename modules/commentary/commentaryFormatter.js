'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

function formatAreaNames(areas) {
    return [...new Set((areas || []).map(area => area.name).filter(Boolean))].join('、');
}

export class CommentaryFormatter {
    static shouldNotifyAll() {
        return true;
    }

    static toEmbed(item) {
        const fields = [];
        if (item.areas.length > 0) {
            fields.push({
                name: '対象地域',
                value: BaseFormatter.truncateText(formatAreaNames(item.areas), 1000),
                inline: false
            });
        }
        if (item.infoTags.length > 0) {
            fields.push({
                name: '情報タグ',
                value: BaseFormatter.truncateText(
                    item.infoTags.map(tag => tag.name).filter(Boolean).join('、'),
                    1000
                ),
                inline: true
            });
        }

        const description = item.bodyText
            ? BaseFormatter.truncateText(item.bodyText, 4000)
            : item.headline;

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: BaseFormatter.truncateText(description || '詳細情報なし', 4000),
            color: item.infoType === '取消' ? 0x95A5A6 : 0x5865F2,
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields
        });
    }
}
