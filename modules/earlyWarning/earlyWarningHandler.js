'use strict';

import { getPrefectureFromAreaCode } from '../../utils/prefectureResolver.js';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function getNodeText(value) {
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (Array.isArray(value)) return value.map(getNodeText).filter(Boolean).join('');
    if (value && typeof value === 'object') {
        return getNodeText(value['#text'] ?? value['#text:'] ?? '');
    }
    return '';
}

function getPossibilityRanks(property) {
    const part = property?.['jmx_eb:PossibilityRankOfWarningPart']
        ?? property?.PossibilityRankOfWarningPart;
    const ranks = part?.['jmx_eb:PossibilityRankOfWarning']
        ?? part?.PossibilityRankOfWarning;
    return asArray(ranks);
}

function formatPeriod(timeDefine) {
    if (timeDefine?.Name) return String(timeDefine.Name);
    if (!timeDefine?.DateTime) return '';

    const date = new Date(timeDefine.DateTime);
    if (Number.isNaN(date.getTime())) return String(timeDefine.DateTime);
    const format = value => new Intl.DateTimeFormat('ja-JP', {
        timeZone: 'Asia/Tokyo',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit'
    }).format(value);
    const duration = String(timeDefine.Duration || '');
    const hours = Number(duration.match(/PT(\d+)H/)?.[1] || 0);
    const days = Number(duration.match(/P(\d+)D/)?.[1] || 0);
    if (!hours && !days) return format(date);
    const end = new Date(date.getTime() + (hours * 60 + days * 24 * 60) * 60 * 1000);
    return `${format(date)}〜${format(end)}`;
}

function extractHighItems(body) {
    const highItems = [];
    for (const infos of asArray(body?.MeteorologicalInfos)) {
        for (const series of asArray(infos?.TimeSeriesInfo)) {
            const timeDefines = new Map(asArray(series?.TimeDefines?.TimeDefine)
                .map(time => [String(time?.['@_timeId'] || ''), formatPeriod(time)]));

            for (const item of asArray(series?.Item)) {
                const area = asArray(item?.Area)[0] || {};
                for (const kind of asArray(item?.Kind)) {
                    for (const property of asArray(kind?.Property)) {
                        const element = String(property?.Type || '');
                        for (const rank of getPossibilityRanks(property)) {
                            if (getNodeText(rank) !== '高') continue;
                            const period = timeDefines.get(String(rank?.['@_refID'] || '')) || '';
                            const key = `${area.Code || ''}:${area.Name || ''}:${element}`;
                            let highItem = highItems.find(candidate => candidate.key === key);
                            if (!highItem) {
                                highItem = {
                                    key,
                                    areaName: String(area.Name || ''),
                                    areaCode: String(area.Code || ''),
                                    prefName: getPrefectureFromAreaCode(area.Code),
                                    element,
                                    periods: []
                                };
                                highItems.push(highItem);
                            }
                            if (period && !highItem.periods.includes(period)) {
                                highItem.periods.push(period);
                            }
                        }
                    }
                }
            }
        }
    }
    return highItems;
}

export class EarlyWarningHandler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const xmlUrl = String(entry?.id || '');
        const code = xmlUrl.match(/_(VPFD(?:60|61))_/)?.[1];
        if (!code) return null;

        const highItems = extractHighItems(report.Body);
        const prefs = [...new Set(highItems.map(item => item.prefName).filter(Boolean))];
        const title = String(head.Title || entry?.title || '早期注意情報');
        const titlePref = title.match(/(?:東京都|北海道|(?:京都|大阪)府|.{2,3}?県)/)?.[0] || '';

        return {
            type: 'EARLY_WARNING',
            code,
            title,
            prefName: prefs.length === 1 ? prefs[0] : (titlePref || '全国'),
            prefs: prefs.length > 0 ? prefs : (titlePref ? [titlePref] : []),
            infoType: String(head.InfoType || ''),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            highItems,
            url: xmlUrl
        };
    }
}
