'use strict';

const PREFECTURES_BY_CODE = new Map([
    ['01', '北海道'], ['02', '青森県'], ['03', '岩手県'], ['04', '宮城県'],
    ['05', '秋田県'], ['06', '山形県'], ['07', '福島県'], ['08', '茨城県'],
    ['09', '栃木県'], ['10', '群馬県'], ['11', '埼玉県'], ['12', '千葉県'],
    ['13', '東京都'], ['14', '神奈川県'], ['15', '新潟県'], ['16', '富山県'],
    ['17', '石川県'], ['18', '福井県'], ['19', '山梨県'], ['20', '長野県'],
    ['21', '岐阜県'], ['22', '静岡県'], ['23', '愛知県'], ['24', '三重県'],
    ['25', '滋賀県'], ['26', '京都府'], ['27', '大阪府'], ['28', '兵庫県'],
    ['29', '奈良県'], ['30', '和歌山県'], ['31', '鳥取県'], ['32', '島根県'],
    ['33', '岡山県'], ['34', '広島県'], ['35', '山口県'], ['36', '徳島県'],
    ['37', '香川県'], ['38', '愛媛県'], ['39', '高知県'], ['40', '福岡県'],
    ['41', '佐賀県'], ['42', '長崎県'], ['43', '熊本県'], ['44', '大分県'],
    ['45', '宮崎県'], ['46', '鹿児島県'], ['47', '沖縄県']
]);

function asArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function getPrefFromTitle(title = '') {
    const match = String(title).match(/(?:東京都|北海道|(?:京都|大阪)府|.{2,3}?県)/);
    return match?.[0] || '';
}

export class Vpbs50Handler {
    static handle(entry, parsedXml) {
        const report = parsedXml?.Report;
        const head = report?.Head;
        if (!head) return null;

        const title = String(head.Title || entry?.title || '気象防災速報');
        const informationItems = asArray(head.Headline?.Information)
            .filter(info => info?.['@_type'] === '情報タグ')
            .flatMap(info => asArray(info.Item));

        const infoTags = informationItems.flatMap(item => {
            const tagName = asArray(item?.Kind)
                .find(kind => kind?.Name === '情報タグ')?.Condition;
            if (!tagName) return [];

            const areas = asArray(item.Areas?.Area)
                .filter(area => area?.Name)
                .map(area => ({
                    name: String(area.Name),
                    code: area.Code ? String(area.Code) : null
                }));
            return [{ name: String(tagName), areas }];
        });

        const areas = [...new Map(
            infoTags.flatMap(tag => tag.areas)
                .map(area => [`${area.code || ''}:${area.name}`, area])
        ).values()];
        const prefs = [...new Set(areas
            .map(area => area.code?.match(/^\d{2}/)?.[0])
            .map(code => PREFECTURES_BY_CODE.get(code))
            .filter(Boolean))];
        const prefName = prefs.length === 1
            ? prefs[0]
            : (getPrefFromTitle(title) || title.match(/.+?地方/)?.[0] || '全国');
        const headline = String(head.Headline?.Text || '詳細情報なし');

        return {
            type: 'VPBS50',
            title,
            prefName,
            prefs: prefs.length > 0 ? prefs : (getPrefFromTitle(title) ? [getPrefFromTitle(title)] : []),
            infoType: String(head.InfoType || ''),
            reportDateTime: String(head.ReportDateTime || entry?.updated || ''),
            headline,
            infoTags,
            areas,
            url: String(entry?.id || '')
        };
    }
}
