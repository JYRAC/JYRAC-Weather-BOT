'use strict';

function asArray(value) {
    if (value == null) return [];
    return Array.isArray(value) ? value : [value];
}

function text(value) {
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (typeof value === 'object') {
        if (typeof value['#text'] === 'string') return value['#text'].trim();
        if (typeof value._ === 'string') return value._.trim();
    }
    return '';
}

function findKey(value, suffix) {
    if (!value || typeof value !== 'object') return null;
    for (const [key, child] of Object.entries(value)) {
        if (key === suffix || key.endsWith(`:${suffix}`) || key.endsWith(suffix)) return child;
    }
    return null;
}

function descendants(value, suffix, output = []) {
    if (!value || typeof value !== 'object') return output;
    for (const [key, child] of Object.entries(value)) {
        if (key === suffix || key.endsWith(`:${suffix}`) || key.endsWith(suffix)) {
            output.push(...asArray(child));
        }
        if (child && typeof child === 'object') descendants(child, suffix, output);
    }
    return output;
}

function extractCoordinate(coordinates) {
    const coordinate = asArray(coordinates).find(value =>
        text(value).includes('+') || text(value).includes('-')
    ) || asArray(coordinates)[0];
    if (!coordinate) return '';
    return text(coordinate) || coordinate?.['@_description'] || '';
}

function extractWind(part) {
    if (!part) return {};
    const speeds = asArray(descendants(part, 'WindSpeed'));
    const byType = {};
    for (const speed of speeds) {
        const node = typeof speed === 'object' ? speed : { '#text': speed };
        const type = node['@_type'] || '';
        if (!type) continue;
        byType[type] = {
            value: text(node),
            unit: node['@_unit'] || '',
            condition: node['@_condition'] || '',
            description: node['@_description'] || ''
        };
    }
    return byType;
}

function extractWarningAreas(property) {
    const areas = descendants(property, 'WarningAreaPart');
    return asArray(areas).map(area => {
        const node = typeof area === 'object' ? area : {};
        const windSpeeds = asArray(descendants(node, 'WindSpeed'));
        const radiusNodes = asArray(descendants(node, 'Radius'));
        const radii = {};
        for (const radius of radiusNodes) {
            if (!radius || typeof radius !== 'object') continue;
            const unit = radius['@_unit'] || '';
            const radiusType = radius['@_type'] || '半径';
            radii[unit || radiusType] = {
                value: text(radius),
                description: radius['@_description'] || '',
                condition: radius['@_condition'] || ''
            };
        }
        return {
            type: node['@_type'] || '',
            windSpeeds: windSpeeds.map(speed => ({
                value: text(speed),
                unit: speed?.['@_unit'] || '',
                condition: speed?.['@_condition'] || '',
                description: speed?.['@_description'] || ''
            })),
            radii
        };
    });
}

function extractCenter(part) {
    if (!part) return null;
    const coordinates = descendants(part, 'Coordinate');
    const coordinatesWithDescription = asArray(coordinates).map(value => ({
        value: text(value),
        type: value?.['@_type'] || '',
        condition: value?.['@_condition'] || '',
        description: value?.['@_description'] || ''
    }));
    const probabilityCircle = findKey(part, 'ProbabilityCircle');
    const probabilityNodes = probabilityCircle
        ? asArray(descendants(probabilityCircle, 'Radius'))
        : [];
    const probabilityRadius = probabilityNodes.find(radius =>
        radius?.['@_type']?.includes('確率半径')
    ) || probabilityNodes[0];

    const directionNodes = descendants(part, 'Direction');
    const speedNodes = descendants(part, 'Speed');
    const pressureNodes = descendants(part, 'Pressure');

    return {
        coordinates: coordinatesWithDescription,
        coordinate: extractCoordinate(coordinates),
        location: text(findKey(part, 'Location')),
        direction: text(asArray(directionNodes)[0]),
        speeds: asArray(speedNodes).map(value => ({
            value: text(value),
            unit: value?.['@_unit'] || '',
            description: value?.['@_description'] || ''
        })),
        pressure: text(asArray(pressureNodes)[0]),
        pressureDescription: asArray(pressureNodes)[0]?.['@_description'] || '',
        probabilityCircle: probabilityCircle ? {
            basePoint: text(findKey(probabilityCircle, 'BasePoint')),
            basePointDescription: findKey(probabilityCircle, 'BasePoint')?.['@_description'] || '',
            radius: probabilityRadius ? text(probabilityRadius) : '',
            radiusUnit: probabilityRadius?.['@_unit'] || '',
            radiusDescription: probabilityRadius?.['@_description'] || ''
        } : null
    };
}

function extractMeteorologicalInfo(info) {
    const dateNode = info?.DateTime;
    const dateTime = text(dateNode);
    const dateType = typeof dateNode === 'object'
        ? String(dateNode['@_type'] || '').replace(/[　\s]/g, '')
        : '';

    const kinds = asArray(info?.Item).flatMap(item => asArray(item?.Kind));
    let name = null;
    let classInfo = null;
    let center = null;
    let wind = null;
    let warningAreas = [];

    for (const kind of kinds) {
        const property = kind?.Property;
        const type = text(property?.Type);
        if (type === '呼称') {
            const namePart = findKey(property, 'TyphoonNamePart');
            name = {
                name: text(findKey(namePart, 'Name')),
                nameKana: text(findKey(namePart, 'NameKana')),
                number: text(findKey(namePart, 'Number')),
                remark: text(findKey(namePart, 'Remark'))
            };
        } else if (type === '階級') {
            const classPart = findKey(property, 'ClassPart');
            classInfo = {
                typhoonClass: text(findKey(classPart, 'TyphoonClass')),
                typhoonClassType: findKey(classPart, 'TyphoonClass')?.['@_type'] || '',
                areaClass: text(findKey(classPart, 'AreaClass')),
                intensityClass: text(findKey(classPart, 'IntensityClass'))
            };
        } else if (type === '中心') {
            center = extractCenter(findKey(property, 'CenterPart'));
        } else if (type === '風') {
            wind = extractWind(findKey(property, 'WindPart'));
            warningAreas = extractWarningAreas(property);
        }
    }

    return {
        dateTime,
        dateType,
        name,
        classInfo,
        center,
        wind,
        warningAreas
    };
}

export class VptwHandler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const meteorologicalSections = asArray(report?.Body?.MeteorologicalInfos);
        const infos = meteorologicalSections.flatMap(section =>
            asArray(section?.MeteorologicalInfo).map(extractMeteorologicalInfo)
        );

        const nameInfo = infos.map(info => info.name).find(Boolean) || null;
        const current = infos.find(info =>
            info.dateType === '実況'
            || info.dateType.startsWith('推定')
        ) || infos[0] || null;
        const forecasts = infos.filter(info =>
            info.dateType.includes('予報')
            || info.dateType.includes('延長')
        );

        const nameLabel = nameInfo?.nameKana
            || nameInfo?.name
            || (nameInfo?.number ? `台風第${nameInfo.number.slice(-2)}号` : '');
        const title = String(head.Title || '台風解析・予報情報');

        return {
            type: 'VPTW',
            title,
            prefName: '全国',
            prefs: [],
            headline: String(head.Headline?.Text || '').trim() || '台風解析・予報情報',
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            targetDateTime: String(head.TargetDateTime || ''),
            targetDuration: String(head.TargetDuration || ''),
            eventId: String(head.EventID || ''),
            serial: String(head.Serial || ''),
            infoType: String(head.InfoType || ''),
            name: nameInfo,
            nameLabel,
            current,
            forecasts,
            meteorologicalInfos: infos,
            sourceCode: String(entry?.id || '').match(/VPTW\d+/)?.[0] || '',
            url: String(entry?.id || '')
        };
    }
}
