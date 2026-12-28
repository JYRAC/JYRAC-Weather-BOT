'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

export class Vpbs50Formatter {
    static shouldNotifyAll() {
        return true;
    }

    static toEmbed(item) {
        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: BaseFormatter.truncateText(item.headline || '詳細情報なし', 4000),
            color: 0x5865F2,
            url: item.url,
            reportDateTime: item.reportDateTime
        });
    }
}
