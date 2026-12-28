'use strict';

import { getPrefectureFromAreaCode } from '../../utils/prefectureResolver.js';

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function normalizeAreas(areas) {
    return asArray(areas)
        .filter(area => area?.Name)
        .map(area => ({
            name: String(area.Name),
            code: area.Code ? String(area.Code) : null
        }));
}

function getAreasFromInformation(information) {
    return asArray(information).flatMap(info =>
        asArray(info?.Item).flatMap(item => normalizeAreas(item?.Areas?.Area))
    );
}

function getPdfUrl(entry) {
    const links = asArray(entry?.link);
    const pdfLink = links.find(link => {
        const href = link?.['@_href'] || link?.href;
        const type = String(link?.['@_type'] || link?.type || '');
        return href && (type.includes('pdf') || /\.pdf(?:$|[?#])/i.test(href));
    });
    return String(pdfLink?.['@_href'] || pdfLink?.href || '');
}

function getKind(item) {
    return asArray(item?.Kind).find(kind => kind?.Name || kind?.Code || kind?.Property) || {};
}

function normalizeFloodArea(area) {
    if (!area?.City && !area?.SubCityList) return [];
    return [{
        name: String(area.Name || ''),
        prefecture: String(area.Prefecture || ''),
        city: String(area.City || ''),
        cityCode: String(area.CityCode || ''),
        subCityList: String(area.SubCityList || '')
    }];
}

function getProperties(kind) {
    return asArray(kind?.Property);
}

export class VxkoHandler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const headline = head.Headline || {};
        const information = asArray(headline.Information);
        const forecastInfo = information.filter(
            info => info?.['@_type'] === '指定河川洪水予報（予報区域）'
        );
        const forecasts = forecastInfo.flatMap(info => asArray(info.Item)).flatMap(item => {
            const kind = getKind(item);
            const kindCode = Number(kind.Code || 0);
            return normalizeAreas(item?.Areas?.Area).map(area => ({
                ...area,
                name: area.name,
                kind: String(kind.Name || ''),
                condition: String(kind.Condition || ''),
                kindCode,
                level: kindCode >= 20 ? Math.floor(kindCode / 10) : 0
            }));
        });

        const riverInfo = information.filter(
            info => info?.['@_type'] === '指定河川洪水予報（河川）'
        );
        const rivers = getAreasFromInformation(riverInfo);
        const prefectureInfo = information.filter(
            info => info?.['@_type'] === '指定河川洪水予報（府県予報区等）'
        );
        const prefectureAreas = getAreasFromInformation(prefectureInfo);
        const prefs = [...new Set(prefectureAreas
            .map(area => getPrefectureFromAreaCode(area.code) || area.name)
            .filter(Boolean))];

        const warningBlocks = asArray(report.Body?.Warning);
        const warningItems = warningBlocks.flatMap(block => asArray(block?.Item));
        const mainMessages = warningItems.flatMap(item =>
            getProperties(getKind(item))
                .filter(property => property?.Type === '主文' && property.Text)
                .map(property => ({
                    text: String(property.Text),
                    rivers: normalizeAreas(item?.Areas?.Area),
                    stations: asArray(item?.Stations?.Station).map(station => ({
                        name: String(station?.Name || ''),
                        location: String(station?.Location || '')
                    })).filter(station => station.name || station.location)
                }))
        );
        const floodAreas = warningItems
            .filter(item => /浸水想定地区/.test(String(getKind(item).Name || '')))
            .flatMap(item => asArray(item?.Areas?.Area))
            .flatMap(normalizeFloodArea);

        const activeForecasts = forecasts.filter(forecast => forecast.level > 0);
        const maxLevel = Math.max(0, ...activeForecasts.map(forecast => forecast.level));
        const title = String(head.Title || entry?.title || '指定河川洪水予報');
        const infoType = String(head.InfoType || '');
        const infoKind = String(activeForecasts[0]?.kind || '');

        return {
            type: 'VXKO',
            title,
            infoType,
            infoKind,
            level: maxLevel,
            isHigh: maxLevel >= 4 && infoType !== '取消',
            prefName: prefs.length === 1 ? prefs[0] : (prefs.length > 1 ? '複数府県' : '対象地域'),
            prefs,
            headline: String(headline.Text || '詳細情報なし'),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            eventId: String(head.EventID || ''),
            serial: String(head.Serial || ''),
            forecasts,
            rivers,
            prefectureAreas,
            mainMessages,
            floodAreas,
            pdfUrl: getPdfUrl(entry),
            url: String(entry?.id || '')
        };
    }
}
