'use strict';

const HIGH_RANK_KEYWORDS = ['危険警報', '特別警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];
const REGION_INFORMATION_TYPES = [
    '気象警報・注意報（府県予報区等）',
    '気象警報・注意報（一次細分区域等）'
];
const PREFECTURE_AREA_CODE_TYPE = '気象情報／府県予報区・細分区域等';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function extractAreaNames(areas) {
    return asArray(areas)
        .map(area => String(area?.Name || '').trim())
        .filter(Boolean);
}

function extractRegions(head) {
    const information = asArray(head?.Headline?.Information);
    const prefectureAreas = information
        .flatMap(info => asArray(info.Item))
        .map(item => item?.Areas)
        .filter(areas => areas?.['@_codeType'] === PREFECTURE_AREA_CODE_TYPE)
        .flatMap(areas => extractAreaNames(areas.Area));
    if (prefectureAreas.length > 0) return [...new Set(prefectureAreas)];

    for (const type of REGION_INFORMATION_TYPES) {
        const regions = information
            .filter(info => info?.['@_type'] === type)
            .flatMap(info => asArray(info.Item))
            .flatMap(item => asArray(item?.Areas?.Area))
            .flatMap(area => extractAreaNames(area));
        if (regions.length > 0) return [...new Set(regions)];
    }

    return [...new Set([
        ...extractAreaNames(head?.Area),
        ...extractAreaNames(head?.Headline?.Area)
    ])];
}

export class VpwwHandler {
    static isHighWarningName(warningName = '') {
        return HIGH_RANK_KEYWORDS.some(keyword => warningName.includes(keyword));
    }

    static toStatusLabel(status, lastKindName, changeStatus, warningName) {
        if (status === '解除' || String(status || '').includes('解除')) return '解除';

        const hasKindChange = String(changeStatus || '').includes('警報・注意報種別に変化有');
        if (hasKindChange && lastKindName && lastKindName !== warningName) return '切替';
        if (status === '発表') return '新規';
        if (String(status || '').includes('から') && lastKindName) return '切替';
        return '継続';
    }

    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        if (!report) return null;
        const sourceCode = String(entry?.id || '').match(/VPWW\d+/)?.[0] || '';

        const head = report.Head;
        const body = report.Body;

        let prefName = '';
        const rawHeadAreas = head?.Area;
        const headAreaList = Array.isArray(rawHeadAreas) ? rawHeadAreas : (rawHeadAreas ? [rawHeadAreas] : []);
        const matchedAreaNode = headAreaList.find(a => a?.Name);

        if (matchedAreaNode?.Name) {
            prefName = matchedAreaNode.Name;
        } else {
            const rawTitle = head?.Title || entry.title || '';
            const prefMatch = rawTitle.match(/(東京都|北海道|(?:京都|大阪)府|.{2,3}?県|.+?地方)/);
            prefName = prefMatch ? prefMatch[1] : '対象地域';
        }

        const reportDateTime = head?.ReportDateTime || entry.updated || '';
        const headlineData = head?.Headline || {};
        const headline = headlineData.Text || '詳細情報なし';
        const regions = extractRegions(head);
        if (prefName === '対象地域' && regions.length > 0) {
            prefName = regions[0];
        }
        const title = `${prefName}警報・注意報`;

        const warningBlocks = Array.isArray(body?.Warning) ? body.Warning : (body?.Warning ? [body.Warning] : []);
        const targetBlocks = warningBlocks.filter(w => w?.['@_type'] === '気象警報・注意報（市町村等）');
        const items = targetBlocks.flatMap(block =>
            block?.Item ? (Array.isArray(block.Item) ? block.Item : [block.Item]) : []
        );

        const warningItems = [];
        let hasHighEmergency = false;

        for (const item of items) {
            const areaName = item?.Area?.Name;
            const areaCode = item?.Area?.Code ? String(item.Area.Code) : null;
            const kinds = item?.Kind ? (Array.isArray(item.Kind) ? item.Kind : [item.Kind]) : [];

            for (const kind of kinds) {
                const status = kind?.Status;
                const warningName = kind?.Name;
                const code = Number(kind?.Code ?? 0);
                const lastKindName = kind?.LastKind?.Name || null;

                if (!areaName) continue;

                // ★ 「発表警報・注意報はなし」の場合、この電文で扱っている種別のみを解除対象にする
                if (status === '発表警報・注意報はなし') {
                    const resolvedName = kind?.LastKind?.Name || warningName || null;
                    const resolvedCode = Number(kind?.LastKind?.Code ?? code);
                    warningItems.push({
                        areaName,
                        areaCode,
                        prefName,
                        warningName: resolvedName,
                        code: resolvedName ? resolvedCode : 0,
                        status: '解除',
                        statusLabel: '解除',
                        lastKindName: null,
                        isHigh: false,
                        sourceCode
                    });
                    continue;
                }

                if (!warningName) continue;

                const isHigh = status !== '解除' && this.isHighWarningName(warningName);
                if (isHigh) hasHighEmergency = true;

                warningItems.push({
                    areaName,
                    areaCode,
                    prefName,
                    warningName,
                    code,
                    status,
                    statusLabel: this.toStatusLabel(status, lastKindName, item?.ChangeStatus, warningName),
                    lastKindName,
                    isHigh,
                    sourceCode
                });
            }
        }

        if (warningItems.length === 0) return null;

        return {
            type: 'VPWW',
            title,
            prefName,
            regions,
            reportDateTime,
            headline,
            headlines: [headline],
            url: entry.id,
            maxRank: hasHighEmergency ? 'HIGH' : 'NORMAL',
            warningItems
        };
    }

    static merge(existing, incoming) {
        const mergedHeadlines = [
            ...(existing.headlines || [existing.headline]).filter(Boolean),
            ...(incoming.headlines || [incoming.headline]).filter(Boolean)
        ];
        existing.headlines = [...new Set(mergedHeadlines)];
        existing.headline = existing.headlines.length > 1
            ? existing.headlines.map((t, i) => `${i + 1}. ${t}`).join('\n')
            : (existing.headlines[0] || '詳細情報なし');

        const map = new Map(
            existing.warningItems.map(w => [`${w.areaCode || w.areaName}::${w.warningName || ''}::${w.sourceCode || ''}`, w])
        );
        for (const w of incoming.warningItems) {
            map.set(`${w.areaCode || w.areaName}::${w.warningName || ''}::${w.sourceCode || ''}`, w);
        }
        existing.warningItems = [...map.values()];
        existing.regions = [...new Set([
            ...(existing.regions || []),
            ...(incoming.regions || [])
        ])];

        if (incoming.maxRank === 'HIGH') existing.maxRank = 'HIGH';
        if (incoming.reportDateTime) existing.reportDateTime = incoming.reportDateTime;
        if (incoming.url) existing.url = incoming.url;
        return existing;
    }
}