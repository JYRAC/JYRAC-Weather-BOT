'use strict';

import {
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle
} from 'discord.js';
import { REGIONS } from './configRegions.js';

export function buildConfigPanel(draftId, draft) {
    const prefsText = draft.prefs.length > 0 ? draft.prefs.join('、') : '全域（指定なし）';
    const areasText = draft.prefs.length === 1
        ? (draft.areas.length > 0 ? draft.areas.join('、') : '県全域（指定なし）')
        : '単一県選択時のみ指定可';

    const typeOptions = draft.mode === 'details'
        ? [
            {
                label: '台風解析・予報情報（VPTW60～85）',
                value: 'VPTW',
                default: draft.type === 'VPTW'
            },
            {
                label: '気象解説情報（VPZJ/VPCJ/VPFJ51、VPZI/VPCI50）',
                value: 'COMMENTARY',
                default: draft.type === 'COMMENTARY'
            }
        ]
        : [
            {
                label: '警報系（気象警報・河川洪水予報）',
                value: 'WARNING',
                default: draft.type === 'WARNING'
            },
            { label: 'VPBS50（府県気象防災速報）', value: 'VPBS50', default: draft.type === 'VPBS50' },
            { label: 'VPHW51（竜巻注意情報）', value: 'VPHW51', default: draft.type === 'VPHW51' },
            { label: 'VPFD60/61（警報級の可能性「高」）', value: 'EARLY_WARNING', default: draft.type === 'EARLY_WARNING' }
        ];

    if (draft.mode !== 'details') {
        typeOptions.push({
            label: '気象解説情報（VPZJ/VPCJ/VPFJ51、VPZI/VPCI50）',
            value: 'COMMENTARY',
            default: draft.type === 'COMMENTARY'
        });
        typeOptions.push({
            label: 'VPFD60/61（警報級の可能性「高」）',
            value: 'EARLY_WARNING',
            default: draft.type === 'EARLY_WARNING'
        });
    }

    const typeSelect = new StringSelectMenuBuilder()
        .setCustomId(`cfg:type:${draftId}`)
        .setPlaceholder('1. 情報種別を選択')
        .addOptions(...typeOptions);

    const regionSelect = new StringSelectMenuBuilder()
        .setCustomId(`cfg:region:${draftId}`)
        .setPlaceholder('2. 地方を選択（都道府県絞り込み用）')
        .addOptions(
            { label: '全域（都道府県指定なし）', value: '__ALL__', default: draft.regionKey === '__ALL__' },
            ...REGIONS.map(region => ({
                label: region.label,
                value: region.key,
                default: draft.regionKey === region.key
            }))
        );

    const rows = [
        new ActionRowBuilder().addComponents(typeSelect),
        new ActionRowBuilder().addComponents(regionSelect)
    ];

    const region = REGIONS.find(item => item.key === draft.regionKey);
    if (region) {
        const prefSelect = new StringSelectMenuBuilder()
            .setCustomId(`cfg:prefs:${draftId}`)
            .setPlaceholder('2-b. 都道府県を選択（複数可・未選択で地方内/全域扱い）')
            .setMinValues(0)
            .setMaxValues(Math.min(region.prefs.length, 25))
            .addOptions(region.prefs.map(pref => ({
                label: pref,
                value: pref,
                default: draft.prefs.includes(pref)
            })));
        rows.push(new ActionRowBuilder().addComponents(prefSelect));
    }

    rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`cfg:areas_modal:${draftId}`)
            .setLabel('市区町村を入力（追記）')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(draft.prefs.length !== 1),
        new ButtonBuilder()
            .setCustomId(`cfg:areas_clear:${draftId}`)
            .setLabel('市区町村クリア')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(draft.areas.length === 0),
        new ButtonBuilder()
            .setCustomId(`cfg:save:${draftId}`)
            .setLabel('保存する')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`cfg:cancel:${draftId}`)
            .setLabel('キャンセル')
            .setStyle(ButtonStyle.Danger)
    ));

    return {
        content: [
            `**通知設定パネル**（<#${draft.channelId}>）`,
            `• 種別: **${draft.type}**`,
            `• モード: **${draft.mode}**`,
            `• 都道府県: **${prefsText}**`,
            `• 市区町村: **${areasText}**`
        ].join('\n'),
        components: rows
    };
}
