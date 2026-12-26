'use strict';

import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ChannelType
} from 'discord.js';

export const REGIONS = [
    { key: 'hokkaido_tohoku', label: '北海道・東北', prefs: ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'] },
    { key: 'kanto', label: '関東', prefs: ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県'] },
    { key: 'chubu', label: '中部', prefs: ['新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県'] },
    { key: 'kinki', label: '近畿', prefs: ['三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'] },
    { key: 'chugoku_shikoku', label: '中国・四国', prefs: ['鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県'] },
    { key: 'kyushu_okinawa', label: '九州・沖縄', prefs: ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'] }
];

export const setChannelCommand = new SlashCommandBuilder()
    .setName('set-channel')
    .setDescription('気象通知の送信先チャンネルと条件を設定します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(opt =>
        opt.setName('channel')
            .setDescription('通知を送信するチャンネル')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
    )
    .addStringOption(opt =>
        opt.setName('mode')
            .setDescription('送信モード（normal: 全般 / all: 重要抜粋）')
            .addChoices(
                { name: 'normal（全般）', value: 'normal' },
                { name: 'all（重要抜粋）', value: 'all' }
            )
            .setRequired(false)
    );

export const notifyListCommand = new SlashCommandBuilder()
    .setName('notify-list')
    .setDescription('このサーバーの通知設定一覧を表示します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

export const resetCacheCommand = new SlashCommandBuilder()
    .setName('reset')
    .setDescription('キャッシュをリセットします')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub => sub
        .setName('cache')
        .setDescription('警報キャッシュと処理済みIDをクリアし、VPWWから再構築します')
    );

export const notifyClearCommand = new SlashCommandBuilder()
    .setName('notify-clear')
    .setDescription('指定チャンネルの通知設定を削除します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(opt =>
        opt.setName('channel')
            .setDescription('設定を削除するチャンネル')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
    );

export function buildConfigPanel(draftId, draft) {
    const prefsText = draft.prefs.length > 0 ? draft.prefs.join('、') : '全域（指定なし）';
    const areasText = draft.prefs.length === 1
        ? (draft.areas.length > 0 ? draft.areas.join('、') : '県全域（指定なし）')
        : '単一県選択時のみ指定可';

    const typeSelect = new StringSelectMenuBuilder()
        .setCustomId(`cfg:type:${draftId}`)
        .setPlaceholder('1. 警報種別を選択')
        .addOptions(
            { label: 'VPWW（気象警報・注意報）', value: 'VPWW', default: draft.type === 'VPWW' }
        );

    const regionSelect = new StringSelectMenuBuilder()
        .setCustomId(`cfg:region:${draftId}`)
        .setPlaceholder('2. 地方を選択（都道府県絞り込み用）')
        .addOptions(
            { label: '全域（都道府県指定なし）', value: '__ALL__', default: draft.regionKey === '__ALL__' },
            ...REGIONS.map(r => ({
                label: r.label,
                value: r.key,
                default: draft.regionKey === r.key
            }))
        );

    const rows = [
        new ActionRowBuilder().addComponents(typeSelect),
        new ActionRowBuilder().addComponents(regionSelect)
    ];

    const region = REGIONS.find(r => r.key === draft.regionKey);
    if (region) {
        const prefSelect = new StringSelectMenuBuilder()
            .setCustomId(`cfg:prefs:${draftId}`)
            .setPlaceholder('2-b. 都道府県を選択（複数可・未選択で地方内/全域扱い）')
            .setMinValues(0)
            .setMaxValues(Math.min(region.prefs.length, 25))
            .addOptions(
                region.prefs.map(p => ({
                    label: p,
                    value: p,
                    default: draft.prefs.includes(p)
                }))
            );
        rows.push(new ActionRowBuilder().addComponents(prefSelect));
    }

    const canInputAreas = draft.prefs.length === 1;
    rows.push(
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`cfg:areas_modal:${draftId}`)
                .setLabel('市区町村を入力（追記）')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!canInputAreas),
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
        )
    );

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

export function buildAreasModal(draftId, currentAreas = []) {
    const modal = new ModalBuilder()
        .setCustomId(`cfg:areas_submit:${draftId}`)
        .setTitle('市区町村の指定（追記）');

    const input = new TextInputBuilder()
        .setCustomId('areas_text')
        .setLabel('市・区・町・村（読点・カンマ・改行区切り）')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setPlaceholder('例: 札幌市、江別市、千歳市')
        .setValue(currentAreas.slice(0, 40).join('、'));

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return modal;
}

export function parseAreasInput(rawText = '') {
    return [...new Set(
        String(rawText)
            .split(/[\n、,，]+/)
            .map(s => s.trim())
            .filter(Boolean)
    )];
}