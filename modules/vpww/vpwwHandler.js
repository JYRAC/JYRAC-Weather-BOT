'use strict';

const HIGH_RANK_KEYWORDS = ['危険警報', '特別警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];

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

        const title = head?.Title || entry.title || `${prefName}気象警報・注意報`;
        const reportDateTime = head?.ReportDateTime || entry.updated || '';
        const headline = head?.Headline?.Text || '詳細情報なし';

        const warningBlocks = Array.isArray(body?.Warning) ? body.Warning : (body?.Warning ? [body.Warning] : []);
        const targetBlocks = warningBlocks.filter(w => w?.['@_type'] === '気象警報・注意報（市町村等）');
        const items = targetBlocks.flatMap(block =>
            block?.Item ? (Array.isArray(block.Item) ? block.Item : [block.Item]) : []
        );

        const reportKinds = new Map();
        for (const item of items) {
            const kinds = item?.Kind ? (Array.isArray(item.Kind) ? item.Kind : [item.Kind]) : [];
            for (const kind of kinds) {
                if (kind?.Name) {
                    reportKinds.set(kind.Name, Number(kind?.Code ?? 0));
                }
                if (kind?.LastKind?.Name) {
                    reportKinds.set(kind.LastKind.Name, Number(kind?.LastKind?.Code ?? 0));
                }
            }
        }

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
                    if (reportKinds.size > 0) {
                        for (const [rName, rCode] of reportKinds.entries()) {
                            warningItems.push({
                                areaName,
                                areaCode,
                                prefName,
                                warningName: rName,
                                code: rCode,
                                status: '解除',
                                statusLabel: '解除',
                                lastKindName: null,
                                isHigh: false
                            });
                        }
                    } else {
                        // 万が一、全種別解除（旧形式等）でreportKindsが空の場合のフォールバック
                        warningItems.push({
                            areaName,
                            areaCode,
                            prefName,
                            warningName: null,
                            code: 0,
                            status: '解除',
                            statusLabel: '解除',
                            lastKindName: null,
                            isHigh: false
                        });
                    }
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
                    isHigh
                });
            }
        }

        if (warningItems.length === 0) return null;

        return {
            type: 'VPWW',
            title,
            prefName,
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
            existing.warningItems.map(w => [`${w.areaCode || w.areaName}::${w.warningName}`, w])
        );
        for (const w of incoming.warningItems) {
            map.set(`${w.areaCode || w.areaName}::${w.warningName}`, w);
        }
        existing.warningItems = [...map.values()];

        if (incoming.maxRank === 'HIGH') existing.maxRank = 'HIGH';
        if (incoming.reportDateTime) existing.reportDateTime = incoming.reportDateTime;
        if (incoming.url) existing.url = incoming.url;
        return existing;
    }
}