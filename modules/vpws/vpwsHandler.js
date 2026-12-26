'use strict';

const PREF_NAME_BY_CODE = new Map([
    ['010000', '北海道'], ['020000', '青森県'], ['030000', '岩手県'], ['040000', '宮城県'],
    ['050000', '秋田県'], ['060000', '山形県'], ['070000', '福島県'], ['080000', '茨城県'],
    ['090000', '栃木県'], ['100000', '群馬県'], ['110000', '埼玉県'], ['120000', '千葉県'],
    ['130000', '東京都'], ['140000', '神奈川県'], ['150000', '新潟県'], ['160000', '富山県'],
    ['170000', '石川県'], ['180000', '福井県'], ['190000', '山梨県'], ['200000', '長野県'],
    ['210000', '岐阜県'], ['220000', '静岡県'], ['230000', '愛知県'], ['240000', '三重県'],
    ['250000', '滋賀県'], ['260000', '京都府'], ['270000', '大阪府'], ['280000', '兵庫県'],
    ['290000', '奈良県'], ['300000', '和歌山県'], ['310000', '鳥取県'], ['320000', '島根県'],
    ['330000', '岡山県'], ['340000', '広島県'], ['350000', '山口県'], ['360000', '徳島県'],
    ['370000', '香川県'], ['380000', '愛媛県'], ['390000', '高知県'], ['400000', '福岡県'],
    ['410000', '佐賀県'], ['420000', '長崎県'], ['430000', '熊本県'], ['440000', '大分県'],
    ['450000', '宮崎県'], ['460000', '鹿児島県'], ['460100', '鹿児島県'], ['470000', '沖縄県']
]);

const HIGH_RANK_KEYWORDS = ['危険警報', '特別警報', 'レベル４', 'レベル4', 'レベル５', 'レベル5'];

export class VpwsHandler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        if (!report) return null;

        const head = report.Head;
        const reportDateTime = head?.ReportDateTime || entry.updated || '';
        const informations = head?.Headline?.Information
            ? (Array.isArray(head.Headline.Information) ? head.Headline.Information : [head.Headline.Information])
            : [];
        const information = informations.find(info =>
            info?.['@_type'] === '気象警報・注意報（府県予報区等）'
        );
        const items = information?.Item
            ? (Array.isArray(information.Item) ? information.Item : [information.Item])
            : [];

        const warningItems = [];
        for (const item of items) {
            const areas = item?.Areas?.Area
                ? (Array.isArray(item.Areas.Area) ? item.Areas.Area : [item.Areas.Area])
                : [];
            const kinds = item?.Kind
                ? (Array.isArray(item.Kind) ? item.Kind : [item.Kind])
                : [];

            for (const kind of kinds) {
                const warningName = kind?.Name;
                if (!warningName) continue;

                for (const area of areas) {
                    const areaName = area?.Name;
                    const areaCode = area?.Code ? String(area.Code) : null;
                    if (!areaName) continue;

                    const prefCode = String(areaCode || '').slice(0, 2).padEnd(6, '0');
                    const prefName = PREF_NAME_BY_CODE.get(areaCode)
                        || PREF_NAME_BY_CODE.get(prefCode)
                        || '対象地域';

                    warningItems.push({
                        areaName,
                        areaCode,
                        prefName,
                        warningName,
                        code: Number(kind?.Code ?? 0),
                        status: '継続',
                        statusLabel: '継続',
                        lastKindName: null,
                        isHigh: HIGH_RANK_KEYWORDS.some(keyword => warningName.includes(keyword))
                    });
                }
            }
        }

        if (warningItems.length === 0) return null;

        return {
            type: 'VPWS',
            reportDateTime,
            url: entry.id,
            warningItems
        };
    }
}
