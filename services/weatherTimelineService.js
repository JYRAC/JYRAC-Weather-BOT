'use strict';

import { REGIONS } from '../commands/configRegions.js';
import { BaseFormatter } from '../formatters/baseFormatter.js';
import { getPrefectureFromAreaCode } from '../utils/prefectureResolver.js';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function getPrefectureCode(prefecture) {
    const prefectures = REGIONS.flatMap(region => region.prefs);
    const index = prefectures.indexOf(prefecture);
    return index < 0 ? '' : String(index + 1).padStart(2, '0');
}

function getSignificancies(property) {
    const significancePart = property?.SignificancyPart;
    const base = significancePart?.Base;
    const values = asArray(base?.Significancy);
    const localValues = asArray(base?.Local)
        .flatMap(local => asArray(local?.Significancy));
    return [...values, ...localValues];
}

function getRiskOrder(name) {
    const level = Number(String(name).match(/警戒レベル([５5４4３3２2１1])/u)?.[1]
        ?.replace('５', '5').replace('４', '4').replace('３', '3')
        .replace('２', '2').replace('１', '1'));
    if (Number.isFinite(level)) return 10 + level;
    if (name.includes('警報級')) return 3;
    if (name.includes('注意報級')) return 1;
    return 0;
}

function isNoteworthyRisk(name) {
    return Boolean(name)
        && !name.includes('未満')
        && !name.includes('値なし')
        && !['なし', '解除'].includes(name);
}

function formatPeriods(periods) {
    const ordered = [...periods]
        .sort((a, b) => Number(a.id) - Number(b.id));
    const ranges = [];
    for (const period of ordered) {
        const previous = ranges.at(-1);
        if (previous && Number(period.id) === Number(previous.end.id) + 1) {
            previous.end = period;
        } else {
            ranges.push({ start: period, end: period });
        }
    }

    return ranges.map(({ start, end }) => start.id === end.id
        ? start.name
        : `${start.name}〜${end.name}`);
}

function getRiskSummaries(report, prefecture) {
    const summaries = new Map();
    const areaNames = new Set();
    for (const infos of asArray(report?.Body?.MeteorologicalInfos)) {
        for (const series of asArray(infos?.TimeSeriesInfo)) {
            const times = new Map(asArray(series?.TimeDefines?.TimeDefine)
                .map(time => [String(time?.['@_timeId'] || ''), String(time?.Name || '')]));
            for (const item of asArray(series?.Item)) {
                const area = asArray(item?.Area)[0] || {};
                const areaName = String(area.Name || '');
                const areaCode = String(area.Code || '');
                if (!areaName || getPrefectureFromAreaCode(areaCode) !== prefecture) continue;
                areaNames.add(areaName);

                for (const kind of asArray(item?.Kind)) {
                    if (String(kind?.Status || '') === '解除') continue;
                    const property = kind?.Property || {};
                    const element = String(property.Type || '');
                    if (!element.includes('危険度')) continue;

                    for (const significance of getSignificancies(property)) {
                        const riskName = String(significance?.Name || '');
                        if (!isNoteworthyRisk(riskName)) continue;
                        const period = times.get(String(significance?.['@_refID'] || '')) || '';
                        const key = `${areaCode}:${areaName}`;
                        let summary = summaries.get(key);
                        if (!summary) {
                            summary = { areaName, areaCode, risks: [] };
                            summaries.set(key, summary);
                        }
                        let risk = summary.risks.find(entry => entry.element === element && entry.name === riskName);
                        if (!risk) {
                            risk = { element, name: riskName, order: getRiskOrder(riskName), periods: [] };
                            summary.risks.push(risk);
                        }
                        const periodId = String(significance?.['@_refID'] || '');
                        if (period && !risk.periods.some(value => value.id === periodId)) {
                            risk.periods.push({ id: periodId, name: period });
                        }
                    }
                }
            }
        }
    }

    return {
        summaries: [...summaries.values()]
        .map(summary => ({
            ...summary,
            risks: summary.risks.sort((a, b) => b.order - a.order)
        }))
        .sort((a, b) =>
            Math.max(...b.risks.map(risk => risk.order))
            - Math.max(...a.risks.map(risk => risk.order))
            || a.areaName.localeCompare(b.areaName, 'ja')
        ),
        areaNames
    };
}

function formatSummary(prefecture, reportDateTime, summaries, requestedArea, areaExists, sourceUrl) {
    const fields = [];
    let description = '警報・注意報の発表状況ではなく、予測情報です。';
    if (summaries.length === 0) {
        if (requestedArea && !areaExists) {
            description += `\n\n「${requestedArea}」は最新電文の対象地域に見つかりませんでした。市町村名を確認してください。`;
        } else {
            description += `\n\n${requestedArea
                ? `「${requestedArea}」に注意報級以上の危険度予測は見つかりませんでした。`
                : '注意報級以上の危険度予測は見つかりませんでした。'}`;
        }
    } else {
        const shown = summaries.slice(0, 25);
        for (const summary of shown) {
            const lines = [];
            for (const risk of summary.risks.slice(0, 8)) {
                const periods = formatPeriods(risk.periods);
                const period = periods.length > 0 ? `（${periods.join('、')}）` : '';
                lines.push(`・${risk.element}: ${risk.name}${period}`);
            }
            fields.push({
                name: BaseFormatter.truncateText(summary.areaName || '対象地域', 256),
                value: BaseFormatter.truncateText(lines.join('\n') || '顕著な危険度予測なし', 1024),
                inline: false
            });
        }
        if (summaries.length > shown.length) {
            fields.push({
                name: 'その他',
                value: `ほか ${summaries.length - shown.length} 地域。市町村名を指定すると絞り込めます。`,
                inline: false
            });
        }
    }

    return BaseFormatter.buildBaseEmbed({
        title: `【${prefecture}】気象警報・注意報時系列情報${BaseFormatter.formatDateSuffix(reportDateTime)}`,
        description,
        color: 0x3498DB,
        url: sourceUrl,
        reportDateTime,
        fields
    });
}

export class WeatherTimelineService {
    constructor(feedFetcher) {
        this.feedFetcher = feedFetcher;
    }

    async getSummary(prefecture, requestedArea = '') {
        const prefectureCode = getPrefectureCode(prefecture);
        if (!prefectureCode) throw new Error('都道府県名が正しくありません。');

        const entries = await this.feedFetcher.fetchEntries();
        const latestByAreaCode = new Map();
        for (const entry of entries) {
            const xmlUrl = String(entry?.id || '');
            const match = xmlUrl.match(/_VPWP50_(\d{6})\.xml$/);
            if (!match || match[1].slice(0, 2) !== prefectureCode) continue;

            const areaCode = match[1];
            const current = latestByAreaCode.get(areaCode);
            if (!current || new Date(entry.updated || 0) > new Date(current.updated || 0)) {
                latestByAreaCode.set(areaCode, entry);
            }
        }

        const latestEntries = [...latestByAreaCode.values()];
        if (latestEntries.length === 0) {
            return BaseFormatter.buildBaseEmbed({
                title: `【${prefecture}】気象警報・注意報時系列情報`,
                description: 'VPWP50の最新電文がfeedに見つかりませんでした。',
                color: 0x3498DB
            });
        }

        const documents = await Promise.all(latestEntries.map(async entry => ({
            entry,
            parsed: await this.feedFetcher.fetchDocument(entry.id)
        })));
        const reports = documents.filter(document => document.parsed?.Report);
        if (reports.length === 0) {
            throw new Error('VPWP50のXML電文を取得できませんでした。');
        }

        const areaSummaries = reports.map(({ parsed }) =>
            getRiskSummaries(parsed.Report, prefecture)
        );
        const availableAreas = new Set(areaSummaries.flatMap(result => [...result.areaNames]));
        const summariesByCode = new Map();
        for (const summary of areaSummaries.flatMap(result => result.summaries)) {
            const existing = summariesByCode.get(summary.areaCode);
            if (!existing) {
                summariesByCode.set(summary.areaCode, summary);
                continue;
            }
            for (const risk of summary.risks) {
                const existingRisk = existing.risks.find(candidate =>
                    candidate.element === risk.element && candidate.name === risk.name
                );
                if (!existingRisk) existing.risks.push(risk);
                else {
                existingRisk.periods = [
                    ...existingRisk.periods,
                    ...risk.periods.filter(period =>
                        !existingRisk.periods.some(existingPeriod => existingPeriod.id === period.id)
                    )
                ];
                }
            }
            existing.risks.sort((a, b) => b.order - a.order);
        }
        const selected = [...summariesByCode.values()]
            .filter(summary => !requestedArea || summary.areaName === requestedArea);
        const latest = reports
            .map(({ entry, parsed }) => ({
                entry,
                reportDateTime: String(parsed.Report.Head?.ReportDateTime || entry.updated || '')
            }))
            .sort((a, b) => new Date(b.reportDateTime).getTime() - new Date(a.reportDateTime).getTime())[0];

        return formatSummary(
            prefecture,
            latest.reportDateTime,
            selected,
            requestedArea,
            !requestedArea || availableAreas.has(requestedArea),
            latest.entry.id
        );
    }
}
