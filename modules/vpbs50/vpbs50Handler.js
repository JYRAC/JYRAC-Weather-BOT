'use strict';

import { getPrefectureFromAreaCode } from '../../utils/prefectureResolver.js';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function getPrefFromTitle(title = '') {
    const match = String(title).match(/(?:東京都|北海道|(?:京都|大阪)府|.{2,3}?県)/);
    return match?.[0] || '';
}

export class Vpbs50Handler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const title = String(head.Title || entry?.title || '気象防災速報');
        const informationItems = asArray(head.Headline?.Information)
            .filter(info => info?.['@_type'] === '情報タグ')
            .flatMap(info => asArray(info.Item));

        const infoTags = informationItems.flatMap(item => {
            const tagName = asArray(item?.Kind)
                .find(kind => kind?.Name === '情報タグ')?.Condition;
            if (!tagName) return [];

            const areas = asArray(item.Areas?.Area)
                .filter(area => area?.Name)
                .map(area => ({
                    name: String(area.Name),
                    code: area.Code ? String(area.Code) : null
                }));
            return [{ name: String(tagName), areas }];
        });

        const areas = [...new Map(
            infoTags.flatMap(tag => tag.areas)
                .map(area => [`${area.code || ''}:${area.name}`, area])
        ).values()];
        const prefs = [...new Set(areas
            .map(area => getPrefectureFromAreaCode(area.code))
            .filter(Boolean))];
        const prefName = prefs.length === 1
            ? prefs[0]
            : (getPrefFromTitle(title) || title.match(/.+?地方/)?.[0] || '全国');
        const headline = String(head.Headline?.Text || '詳細情報なし');

        return {
            type: 'VPBS50',
            title,
            prefName,
            prefs: prefs.length > 0 ? prefs : (getPrefFromTitle(title) ? [getPrefFromTitle(title)] : []),
            infoType: String(head.InfoType || ''),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            headline,
            infoTags,
            areas,
            url: String(entry?.id || '')
        };
    }
}
