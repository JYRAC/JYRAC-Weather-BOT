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
            .setDescription('対象の都道府県')
            .setRequired(true)
            .setAutocomplete(true)
    )
    .addStringOption(opt =>
        opt.setName('area')
            .setDescription('市町村名で絞り込み（任意）')
            .setRequired(false)
    );
