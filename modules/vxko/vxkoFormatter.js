'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

const MAX_FIELD_VALUE_LENGTH = 1000;

function formatUnique(values) {
    return [...new Set(values.filter(Boolean))].join('、');
}

function formatFloodAreas(areas) {
    const byPrefecture = new Map();
    for (const area of areas) {
        const key = area.prefecture || '';
        const cities = byPrefecture.get(key) || new Set();
        if (area.city) cities.add(area.city);
        byPrefecture.set(key, cities);
    }

    return [...byPrefecture.entries()]
        .map(([prefecture, cities]) => `${prefecture ? `${prefecture} ` : ''}${[...cities].join('、')}`)
        .filter(Boolean)
        .join('\n');
}

export class VxkoFormatter {
    static shouldNotifyAll(item) {
        return item.notifyAll ?? item.isHigh;
    }

    static toEmbed(item, { highOnly = false } = {}) {
        const forecasts = highOnly
            ? item.forecasts.filter(forecast =>
                item.allForecastCodes
                    ? item.allForecastCodes.includes(forecast.code)
                    : forecast.level >= 4
            )
            : item.forecasts;
        const fields = [];
        const levelLabel = item.level > 0
            ? `警戒レベル${item.level}`
            : (item.infoType === '取消' ? '取消' : 'レベル情報なし');
        fields.push({
            name: '警戒レベル',
            value: levelLabel,
            inline: true
        });

        const forecastNames = formatUnique(forecasts.map(forecast => forecast.name));
        if (forecastNames) {
            fields.push({
                name: '予報区域',
                value: BaseFormatter.truncateText(forecastNames, MAX_FIELD_VALUE_LENGTH),
                inline: false
            });
        }

        const forecastNameSet = new Set(forecasts.map(forecast => forecast.name));
        const riverNames = formatUnique(item.rivers
            .filter(river => !highOnly || forecastNameSet.has(river.name))
            .map(river => river.name));
        if (riverNames) {
            fields.push({
                name: '対象河川',
                value: BaseFormatter.truncateText(riverNames, MAX_FIELD_VALUE_LENGTH),
                inline: false
            });
        }

        if (!highOnly) {
            const affectedCities = formatFloodAreas(item.floodAreas);
            if (affectedCities) {
                fields.push({
                    name: '浸水想定地域',
                    value: BaseFormatter.truncateText(affectedCities, MAX_FIELD_VALUE_LENGTH),
                    inline: false
                });
            }
        }

        if (item.pdfUrl) {
            fields.push({
                name: '洪水予報文',
                value: `[PDFを開く](${item.pdfUrl})`,
                inline: false
            });
        }

        return BaseFormatter.buildBaseEmbed({
            title: `【${item.prefName}】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: BaseFormatter.truncateText(item.headline || '詳細情報なし', 4000),
            color: item.level >= 5 ? 0x8B0000 : item.level >= 4 ? 0xE67E22 : 0x3498DB,
            url: item.pdfUrl || item.url,
            reportDateTime: item.reportDateTime,
            fields: fields.slice(0, 25)
        });
    }
}
