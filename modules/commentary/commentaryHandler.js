'use strict';

import { getPrefectureFromAreaCode } from '../../utils/prefectureResolver.js';
import { REGIONS } from '../../commands/configRegions.js';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function getPrefFromTitle(title = '') {
    const match = String(title).match(/(?:東京都|北海道|(?:京都|大阪)府|.{2,3}?県)/);
    return match?.[0] || '';
}

function collectText(value) {
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(collectText).filter(Boolean).join('\n');

    if (typeof value === 'object') {
        if (typeof value.Text === 'string') return value.Text.trim();
        if (value.Text && typeof value.Text === 'object') return collectText(value.Text);
        return Object.values(value).map(collectText).filter(Boolean).join('\n');
    }
    return '';
}

function extractStructuredBody(body) {
    const sections = asArray(body?.MeteorologicalInfos).map(section => {
        const type = String(section?.['_@_type'] || section?.['@_type'] || '');
        const entries = [
            ...asArray(section?.MeteorologicalInfo),
            ...asArray(section?.TimeSeriesInfo)
        ];
        const textParts = entries.flatMap(entry => asArray(entry?.Item).map(item =>
            collectText(item?.Kind?.Property?.Text ?? item?.Kind?.Property ?? item?.Text)
        ));
        if (textParts.length === 0) {
            textParts.push(...entries.map(collectText).filter(Boolean));
        }
        const text = textParts.filter(Boolean).join('\n\n').trim();
        return text ? `${type ? `［${type}］\n` : ''}${text}` : '';
    });
    return sections.filter(Boolean).join('\n\n');
}

const PREFECTURES = REGIONS.flatMap(region => region.prefs);
const COMMENTARY_REGIONAL_PREFS = {
    '北海道地方': ['北海道'],
    '東北地方': REGIONS.find(region => region.key === 'hokkaido_tohoku').prefs.slice(1),
    '関東甲信地方': [
        ...REGIONS.find(region => region.key === 'kanto').prefs,
        '山梨県',
        '長野県'
    ],
    '北陸地方': ['新潟県', '富山県', '石川県', '福井県'],
    '東海地方': ['岐阜県', '静岡県', '愛知県', '三重県'],
    '近畿地方': ['滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
    '中国地方': ['鳥取県', '島根県', '岡山県', '広島県', '山口県'],
    '四国地方': ['徳島県', '香川県', '愛媛県', '高知県'],
    '九州北部地方': ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県'],
    '九州南部・奄美地方': ['宮崎県', '鹿児島県'],
    '沖縄地方': ['沖縄県']
};

function getTargetPrefectures(areas, title) {
    const prefs = new Set();
    for (const area of areas) {
        if (area.name === '全国' || area.code === '010000') {
            PREFECTURES.forEach(pref => prefs.add(pref));
            continue;
        }

        const regionalPrefs = COMMENTARY_REGIONAL_PREFS[area.name];
        if (regionalPrefs) {
            regionalPrefs.forEach(pref => prefs.add(pref));
            continue;
        }

        const pref = getPrefectureFromAreaCode(area.code);
        if (pref) prefs.add(pref);
    }

    if (prefs.size === 0) {
        if (/全般|全国/.test(title)) {
            PREFECTURES.forEach(pref => prefs.add(pref));
        }
        const titlePref = getPrefFromTitle(title);
        if (titlePref) prefs.add(titlePref);
        else {
            const regionName = String(title).match(/(?:北海道|東北|関東甲信|北陸|東海|近畿|中国|四国|九州北部|九州南部・奄美|沖縄)地方/)?.[0];
            COMMENTARY_REGIONAL_PREFS[regionName]?.forEach(pref => prefs.add(pref));
        }
    }
    return [...prefs];
}

export class CommentaryHandler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const title = String(head.Title || entry?.title || '気象解説情報');
        const headline = String(head.Headline?.Text || '詳細情報なし');
        const informationItems = asArray(head.Headline?.Information)
            .filter(info => info?.['@_type'] === '情報タグ')
            .flatMap(info => asArray(info.Item));

        const infoTags = informationItems.flatMap(item => {
            const tagName = asArray(item?.Kind)
                .find(kind => kind?.Name === '情報タグ')?.Condition;
            if (!tagName) return [];
            const areas = asArray(item?.Areas?.Area)
                .filter(area => area?.Name)
                .map(area => ({
                    name: String(area.Name),
                    code: area.Code ? String(area.Code) : null,
                    codeType: String(item?.Areas?.['@_codeType'] || '')
                }));
            return [{ name: String(tagName), areas }];
        });

        const areas = [...new Map(
            infoTags.flatMap(tag => tag.areas)
                .map(area => [`${area.code || ''}:${area.name}`, area])
        ).values()];
        const prefs = getTargetPrefectures(areas, title);
        const titlePref = getPrefFromTitle(title);
        const prefName = prefs.length === 1
            ? prefs[0]
            : (titlePref || title.match(/.+?地方/)?.[0] || '全国');

        const plainText = collectText(report?.Body?.Comment?.Text);
        const structuredText = extractStructuredBody(report?.Body);
        const bodyText = structuredText || plainText;

        return {
            type: 'COMMENTARY',
            title,
            prefName,
            prefs: prefs.length > 0 ? prefs : (titlePref ? [titlePref] : []),
            headline,
            bodyText,
            infoTags,
            areas,
            infoType: String(head.InfoType || ''),
            serial: String(head.Serial || ''),
            eventId: String(head.EventID || ''),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            url: String(entry?.id || '')
        };
    }
}
