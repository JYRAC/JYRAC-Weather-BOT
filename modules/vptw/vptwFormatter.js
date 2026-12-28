'use strict';

import { BaseFormatter } from '../../formatters/baseFormatter.js';

function speedText(wind, type) {
    const node = wind?.[type];
    if (!node) return '';
    return node.description || (node.value ? `${node.value}${node.unit === 'm/s' ? 'メートル' : node.unit}` : '');
}

function formatForecast(forecast) {
    const center = forecast.center;
    const parts = [];
    if (forecast.dateTime) parts.push(forecast.dateTime);
    if (forecast.classInfo?.typhoonClass) parts.push(forecast.classInfo.typhoonClass);
    if (center?.location) parts.push(center.location);
    if (center?.pressure) parts.push(`中心気圧${center.pressureDescription ? center.pressureDescription.replace('中心気圧', '') : `${center.pressure}hPa`}`);
    if (center?.pressureDescription) parts.push(center.pressureDescription);
    if (center?.probabilityCircle?.radius) {
        parts.push(`予報円${center.probabilityCircle.radius}${center.probabilityCircle.radiusUnit === 'km' ? 'km' : '海里'}`);
    }
    const maxWind = speedText(forecast.wind, '最大風速');
    const gust = speedText(forecast.wind, '最大瞬間風速');
    if (maxWind) parts.push(maxWind);
    if (gust) parts.push(gust);
    return parts.join('　');
}

export class VptwFormatter {
    static shouldNotifyAll() {
        return true;
    }

    static toEmbed(item) {
        const fields = [];
        const name = item.name;
        const nameParts = [];
        if (name?.nameKana) nameParts.push(name.nameKana);
        if (name?.name) nameParts.push(name.name);
        if (name?.number) nameParts.push(`台風第${name.number.slice(-2)}号（${name.number}）`);
        if (name?.remark) nameParts.push(name.remark);
        if (nameParts.length > 0) {
            fields.push({
                name: '台風情報',
                value: BaseFormatter.truncateText(nameParts.join('　'), 1000),
                inline: false
            });
        }

        const current = item.current;
        if (current) {
            const currentParts = [];
            if (current.dateTime) currentParts.push(`時刻: ${current.dateTime}`);
            if (current.classInfo?.typhoonClass) currentParts.push(`階級: ${current.classInfo.typhoonClass}`);
            if (current.center?.location) currentParts.push(`位置: ${current.center.location}`);
            if (current.center?.pressureDescription) currentParts.push(current.center.pressureDescription);
            if (current.center?.direction) currentParts.push(`移動: ${current.center.direction}`);
            const maxWind = speedText(current.wind, '最大風速');
            const gust = speedText(current.wind, '最大瞬間風速');
            if (maxWind) currentParts.push(maxWind);
            if (gust) currentParts.push(gust);
            if (currentParts.length > 0) {
                fields.push({
                    name: '実況・推定',
                    value: BaseFormatter.truncateText(currentParts.join('\n'), 1000),
                    inline: false
                });
            }
        }

        const forecastFields = (item.forecasts || []).slice(0, 20).map(forecast => ({
            name: BaseFormatter.truncateText(forecast.dateType || '予報', 256),
            value: BaseFormatter.truncateText(formatForecast(forecast) || '詳細情報なし', 1000),
            inline: false
        }));
        fields.push(...forecastFields);

        const cancelColor = item.infoType === '取消';
        return BaseFormatter.buildBaseEmbed({
            title: `【全国】${item.title}${BaseFormatter.formatDateSuffix(item.reportDateTime)}`,
            description: BaseFormatter.truncateText(item.headline || '台風解析・予報情報', 4000),
            color: cancelColor ? 0x95A5A6 : 0x5865F2,
            url: item.url,
            reportDateTime: item.reportDateTime,
            fields
        });
    }
}
