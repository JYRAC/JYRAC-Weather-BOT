'use strict';

const HIGH_RANK_KEYWORDS = ['危険警報', '特別警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];

export class VpwwHandler {
    static isHighWarningName(warningName = '') {
        return HIGH_RANK_KEYWORDS.some(keyword => warningName.includes(keyword));
    }

    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        if (!report) return null;

        const head = report.Head;
        const body = report.Body;
        if (!body) return null;

        const areaNodes = body.MeteorologicalInfos?.Item;

        // 都道府県名の取得（1. Head.Area の Name を優先 -> 2. Title からフォールバック判定）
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

        const title = head?.Title || entry.title || `${prefName}気象警報・注意報`;
        const reportDateTime = head?.ReportDateTime || entry.updated || '';
        const headline = head?.Headline?.Text || '詳細情報なし';

        const warningBlocks = Array.isArray(body.Warning) ? body.Warning : (body.Warning ? [body.Warning] : []);
        const targetBlock = warningBlocks.find(w => w?.['@_type'] === '気象警報・注意報（市町村等）');
        const items = targetBlock?.Item ? (Array.isArray(targetBlock.Item) ? targetBlock.Item : [targetBlock.Item]) : [];

        const warningItems = [];
        let hasHighEmergency = false;

        for (const item of items) {
            const areaName = item?.Area?.Name;
            const kinds = item?.Kind ? (Array.isArray(item.Kind) ? item.Kind : [item.Kind]) : [];

            for (const kind of kinds) {
                const status = kind?.Status;
                const warningName = kind?.Name;

                if (!areaName || !warningName || status === '発表警報・注意報はなし' || status === '解除') continue;

                const isHigh = this.isHighWarningName(warningName);
                if (isHigh) {
                    hasHighEmergency = true;
                }

                warningItems.push({
                    areaName,
                    warningName,
                    status,
                    isHigh
                });
            }
        }

        if (warningItems.length === 0 && !areaNodes) return null;
        if (warningItems.length === 0) return null;

        return {
            type: 'VPWW',
            title,
            prefName,
            reportDateTime,
            headline,
            url: entry.id,
            maxRank: hasHighEmergency ? 'HIGH' : 'NORMAL',
            warningItems
        };
    }

    static merge(existing, incoming) {
        const seen = new Set(existing.warningItems.map(w => `${w.areaName}::${w.warningName}`));
        for (const w of incoming.warningItems) {
            const key = `${w.areaName}::${w.warningName}`;
            if (!seen.has(key)) {
                existing.warningItems.push(w);
                seen.add(key);
            }
        }
        if (incoming.maxRank === 'HIGH') existing.maxRank = 'HIGH';
        if (incoming.reportDateTime) existing.reportDateTime = incoming.reportDateTime;
        if (incoming.url) existing.url = incoming.url;
        return existing;
    }
}