'use strict';

import { getModuleByType, resolveModuleByUrl } from '../registry.js';
import { REGIONS } from '../commands/configRegions.js';
import { BaseFormatter } from '../formatters/baseFormatter.js';

const CATEGORY_TYPES = {
    warning: ['VPWW'],
    typhoon: ['VPTW'],
    flood: ['VXKO'],
    disaster_flash: ['VPBS50'],
    tornado: ['VPHW51'],
    commentary: ['COMMENTARY'],
    commentary_general: ['COMMENTARY'],
    early_warning: ['EARLY_WARNING']
};

function getPrefectureCode(prefecture) {
    const prefectures = REGIONS.flatMap(region => region.prefs);
    const index = prefectures.indexOf(prefecture);
    return index < 0 ? '' : String(index + 1).padStart(2, '0');
}

function entryMetadata(entry) {
    const url = String(entry?.id || '');
    const match = url.match(/_([A-Z]{4}\d{2})_(\d{6})\.xml$/);
    return match ? { url, code: match[1], areaCode: match[2] } : null;
}

function filterItemByArea(item, areaName) {
    if (!areaName) return item;
    if (item.type === 'VPWW') {
        const warningItems = (item.warningItems || []).filter(warning => warning.areaName === areaName);
        return warningItems.length > 0
            ? {
                ...item,
                warningItems,
                maxRank: warningItems.some(warning => warning.isHigh) ? 'HIGH' : 'NORMAL'
            }
            : null;
    }

    if (item.type === 'VXKO') {
        const floodAreas = (item.floodAreas || []).filter(area =>
            area.city === areaName
            || area.name === areaName
            || String(area.subCityList || '').split(/[、,\s　]+/).includes(areaName)
        );
        const forecasts = (item.forecasts || []).filter(forecast => forecast.name === areaName);
        const rivers = (item.rivers || []).filter(river => river.name === areaName);
        const mainMessages = (item.mainMessages || []).filter(message =>
            message.text.includes(areaName)
            || message.rivers.some(river => river.name === areaName)
            || message.stations.some(station => station.location.includes(areaName))
        );
        if ([...floodAreas, ...forecasts, ...rivers, ...mainMessages].length === 0) return null;
        return { ...item, floodAreas, forecasts, rivers, mainMessages };
    }

    if (item.type === 'EARLY_WARNING') {
        const highItems = (item.highItems || []).filter(entry => entry.areaName === areaName);
        return highItems.length > 0 ? { ...item, highItems } : null;
    }

    if (['VPBS50', 'VPHW51', 'COMMENTARY'].includes(item.type)) {
        const areas = (item.areas || []).filter(area => area.name === areaName);
        if (item.areas?.length > 0 && areas.length === 0) return null;
        return { ...item, areas };
    }

    return item;
}

function noResultsEmbed(category, prefecture, requestedArea) {
    const categoryNames = {
        warning: '気象警報・注意報',
        typhoon: '台風解析・予報情報',
        flood: '指定河川洪水予報',
        disaster_flash: '気象防災速報',
        tornado: '竜巻注意情報',
        commentary: '気象解説情報',
        commentary_general: '全般気象解説情報',
        early_warning: '警報級の可能性「高」'
    };
    const title = category === 'timeline'
        ? '気象警報・注意報時系列情報'
        : categoryNames[category] || '気象情報';
    const filter = requestedArea ? `（${requestedArea}）` : '';
    return BaseFormatter.buildBaseEmbed({
        title: `【${prefecture}】${title}`,
        description: `${prefecture}${filter}に該当する最新電文が見つかりませんでした。`,
        color: 0x7F8C8D
    });
}

export class WeatherLatestService {
    constructor(feedFetcher, weatherTimelineService) {
        this.feedFetcher = feedFetcher;
        this.weatherTimelineService = weatherTimelineService;
    }

    async getLatest(category, prefecture, requestedArea = '') {
        if (category === 'timeline') {
            return [await this.weatherTimelineService.getSummary(prefecture, requestedArea)];
        }

        const types = CATEGORY_TYPES[category];
        const isGeneralCommentary = category === 'commentary_general';
        const targetPrefecture = isGeneralCommentary ? '全国' : prefecture;
        const prefectureCode = getPrefectureCode(prefecture);
        if (!types || (!isGeneralCommentary && !prefectureCode)) {
            throw new Error('カテゴリまたは都道府県名が正しくありません。');
        }

        const candidatesByKey = new Map();
        for (const entry of await this.feedFetcher.fetchEntries()) {
            const metadata = entryMetadata(entry);
            if (!metadata) continue;

            const matched = resolveModuleByUrl(metadata.url);
            if (!matched || !types.includes(matched.type)) continue;
            if (isGeneralCommentary
                ? metadata.areaCode !== '010000'
                : !metadata.areaCode.startsWith(prefectureCode) && metadata.areaCode !== '010000') {
                continue;
            }

            const key = `${metadata.code}:${metadata.areaCode}`;
            const current = candidatesByKey.get(key);
            if (!current || new Date(entry.updated || 0) > new Date(current.updated || 0)) {
                candidatesByKey.set(key, entry);
            }
        }

        const entries = [...candidatesByKey.values()]
            .sort((a, b) => new Date(b.updated || 0) - new Date(a.updated || 0))
            .slice(0, 40);
        const embeds = [];

        for (const entry of entries) {
            const matched = resolveModuleByUrl(String(entry.id || ''));
            if (!matched) continue;
            const parsed = await this.feedFetcher.fetchDocument(entry.id);
            if (!parsed) throw new Error(`Latest document could not be fetched: ${entry.id}`);

            const item = matched.handler.handle(entry, parsed);
            if (!item) continue;
            if (isGeneralCommentary && !item.title.includes('全般気象解説情報')) continue;
            const itemPrefs = item.prefs?.length
                ? item.prefs
                : (item.prefName ? [item.prefName] : []);
            const metadata = entryMetadata(entry);
            const entryTargetsPrefecture = isGeneralCommentary
                ? metadata?.areaCode === '010000'
                : metadata?.areaCode.startsWith(prefectureCode);
            if (!entryTargetsPrefecture
                && !itemPrefs.includes(prefecture)
                && item.prefName !== '全国') {
                continue;
            }
            if (category === 'early_warning' && item.highItems.length === 0) continue;

            const selectedItem = filterItemByArea(item, requestedArea);
            if (!selectedItem) continue;
            const module = getModuleByType(selectedItem.type);
            const embed = module?.formatter?.toEmbed(selectedItem);
            if (embed) embeds.push(embed);
        }

        if (embeds.length === 0) return [noResultsEmbed(category, targetPrefecture, requestedArea)];
        return embeds.slice(0, 10);
    }
}
