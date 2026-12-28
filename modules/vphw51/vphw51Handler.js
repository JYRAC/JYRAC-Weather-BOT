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

function normalizeAreas(areas) {
    return asArray(areas)
        .filter(area => area?.Name)
        .map(area => ({
            name: String(area.Name),
            code: area.Code ? String(area.Code) : null
        }));
}

const AREA_LEVEL_PRIORITY = [
        '竜巻注意情報（市町村等をまとめた地域等）',
        '竜巻注意情報（一次細分区域等）',
        '竜巻注意情報（発表細分）'
];

function selectPreferredBlock(blocks) {
        for (const type of AREA_LEVEL_PRIORITY) {
            const block = blocks.find(value => value?.['@_type'] === type);
            if (block) return block;
        }
        return blocks[0] || null;
}

export class Vphw51Handler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const title = String(head.Title || entry?.title || '竜巻注意情報');
        const information = asArray(head.Headline?.Information);
        const targetInfo = selectPreferredBlock(information);
        const targetAreas = asArray(targetInfo?.Item)
            .flatMap(item => normalizeAreas(item?.Areas?.Area));

        const sightingAreas = information
            .filter(info => String(info?.['@_type'] || '').includes('目撃情報あり'))
            .flatMap(info => asArray(info.Item))
            .flatMap(item => normalizeAreas(item?.Areas?.Area));

        const warningBlocks = asArray(report.Body?.Warning);
        const selectedWarningBlock = selectPreferredBlock(warningBlocks);
        const warningItems = asArray(selectedWarningBlock?.Item).flatMap(item => {
            const areas = normalizeAreas(item?.Area);
            const kinds = asArray(item?.Kind);
            return areas.map(area => {
                const kind = kinds.find(value => value?.Name === '竜巻注意情報') || kinds[0] || {};
                const active = kind?.Status === '発表'
                    && kind?.Name !== 'なし'
                    && String(kind?.Code ?? '') !== '0';
                return { ...area, active, status: String(kind?.Status || '') };
            });
        });

        const areas = warningItems.length > 0
            ? warningItems
            : targetAreas.map(area => ({ ...area, active: true, status: '発表' }));
        const prefs = [...new Set(areas
            .map(area => getPrefectureFromAreaCode(area.code))
            .filter(Boolean))];
        const titlePref = getPrefFromTitle(title);
        const prefName = prefs.length === 1
            ? prefs[0]
            : (titlePref || title.match(/.+?地方/)?.[0] || '全国');

        return {
            type: 'VPHW51',
            title,
            prefName,
            prefs: prefs.length > 0 ? prefs : (titlePref ? [titlePref] : []),
            headline: String(head.Headline?.Text || '詳細情報なし'),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            validDateTime: String(head.ValidDateTime || ''),
            areas,
            targetAreas,
            sightingAreas,
            url: String(entry?.id || '')
        };
    }
}
