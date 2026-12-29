'use strict';

import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType
} from 'discord.js';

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
            .setDescription('送信モード（normal: 全般 / all: 重要抜粋 / details: 詳細情報）')
            .addChoices(
                { name: 'normal（全般）', value: 'normal' },
                { name: 'all（重要抜粋）', value: 'all' },
                { name: 'details（詳細情報）', value: 'details' }
            )
            .setRequired(false)
    );

export const resetCacheCommand = new SlashCommandBuilder()
    .setName('reset')
    .setDescription('キャッシュをリセットします')
    .addSubcommand(sub => sub
        .setName('cache')
        .setDescription('警報キャッシュと処理済みIDをクリアし、VPWWから再構築します')
    );

export const notifyListCommand = new SlashCommandBuilder()
    .setName('notify-list')
    .setDescription('このサーバーの通知設定一覧を表示します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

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

export const weatherTimelineCommand = new SlashCommandBuilder()
    .setName('weather-timeline')
    .setDescription('指定した都道府県の最新VPWP50危険度時系列を表示します')
    .addStringOption(opt =>
        opt.setName('prefecture')
            .setDescription('都道府県名を入力して検索（候補は最大25件）')
            .setRequired(true)
            .setAutocomplete(true)
    )
    .addStringOption(opt =>
        opt.setName('area')
            .setDescription('市町村名で絞り込み（任意）')
            .setRequired(false)
    );

export const weatherLatestCommand = new SlashCommandBuilder()
    .setName('weather-latest')
    .setDescription('対応している気象情報の最新電文をEmbedで表示します')
    .addStringOption(opt =>
        opt.setName('category')
            .setDescription('取得する情報の種類')
            .setRequired(true)
            .addChoices(
                { name: '気象警報・注意報', value: 'warning' },
                { name: '台風解析・予報情報', value: 'typhoon' },
                { name: '指定河川洪水予報', value: 'flood' },
                { name: '気象防災速報', value: 'disaster_flash' },
                { name: '竜巻注意情報', value: 'tornado' },
                { name: '地域別の気象解説情報', value: 'commentary' },
                { name: '全般気象解説情報', value: 'commentary_general' },
                { name: '警報級の可能性「高」', value: 'early_warning' },
                { name: '警戒・注意事項の時系列（VPWP50）', value: 'timeline' }
            )
    )
    .addStringOption(opt =>
        opt.setName('prefecture')
            .setDescription('都道府県名を入力して検索（候補は最大25件）')
            .setRequired(false)
            .setAutocomplete(true)
    )
    .addStringOption(opt =>
        opt.setName('area')
            .setDescription('市町村・地域名で絞り込み（任意）')
            .setRequired(false)
    );
