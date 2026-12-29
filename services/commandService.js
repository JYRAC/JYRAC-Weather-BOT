'use strict';

import crypto from 'node:crypto';
import { MessageFlags } from 'discord.js';
import {
    REGIONS,
    setChannelCommand,
    resetCacheCommand,
    notifyListCommand,
    notifyClearCommand,
    weatherTimelineCommand,
    weatherLatestCommand,
    buildConfigPanel,
    buildAreasModal,
    parseAreasInput
} from '../commands/notifyConfig.js';

const DRAFT_TTL_MS = 15 * 60 * 1000;

export class CommandService {
    constructor(
        guildConfigStore,
        resetCacheCallback = null,
        weatherTimelineService = null,
        weatherLatestService = null
    ) {
        this.store = guildConfigStore;
        this.resetCacheCallback = resetCacheCallback;
        this.weatherTimelineService = weatherTimelineService;
        this.weatherLatestService = weatherLatestService;
        this.drafts = new Map();
    }

    getCommandDefinitions() {
        return [
            setChannelCommand.toJSON(),
            resetCacheCommand.toJSON(),
            notifyListCommand.toJSON(),
            notifyClearCommand.toJSON(),
            weatherTimelineCommand.toJSON(),
            weatherLatestCommand.toJSON()
        ];
    }

    async registerGuildCommands(client, guildId) {
        const guild = await client.guilds.fetch(guildId);
        await guild.commands.set(this.getCommandDefinitions());
    }

    async registerAllGuildCommands(client) {
        for (const [, guild] of client.guilds.cache) {
            await guild.commands.set(this.getCommandDefinitions());
        }
    }

    cleanupDrafts() {
        const now = Date.now();
        for (const [id, draft] of this.drafts.entries()) {
            if (now - draft.updatedAt > DRAFT_TTL_MS) {
                this.drafts.delete(id);
            }
        }
    }

    async handleInteraction(interaction) {
        this.cleanupDrafts();

        if (interaction.replied || interaction.deferred) return;

        if (interaction.isAutocomplete()) {
            return this.handleAutocomplete(interaction);
        }
        if (interaction.isChatInputCommand()) {
            return this.handleSlashCommand(interaction);
        }
        if (interaction.isStringSelectMenu() || interaction.isButton()) {
            return this.handleComponent(interaction);
        }
        if (interaction.isModalSubmit()) {
            return this.handleModalSubmit(interaction);
        }
    }

    async handleSlashCommand(interaction) {
        const { commandName, guildId } = interaction;
        if (!guildId) {
            return interaction.reply({ content: 'サーバー内でのみ実行できます。', flags: MessageFlags.Ephemeral });
        }

        if (commandName === 'set-channel') {
            const channel = interaction.options.getChannel('channel', true);
            const mode = interaction.options.getString('mode') || 'normal';
            const channelRoutes = this.store.getGuildRoutes(guildId)
                .filter(route => route.channelId === channel.id);
            const existing = mode === 'details'
                ? channelRoutes.find(route => ['COMMENTARY', 'VPTW'].includes(route.type))
                : channelRoutes.find(route => route.type === 'WARNING')
                    || channelRoutes.find(route => ['VPWW', 'VXKO'].includes(route.type || 'VPWW'))
                    || channelRoutes.find(route => route.type !== 'COMMENTARY');
            const existingType = existing?.type || 'VPWW';

            const draftId = crypto.randomBytes(6).toString('hex');
            const prefs = existing?.prefs || [];
            const matchedRegion = prefs.length === 1
                ? REGIONS.find(r => r.prefs.includes(prefs[0]))?.key || '__ALL__'
                : (prefs.length > 0 ? REGIONS.find(r => r.prefs.includes(prefs[0]))?.key || '__ALL__' : '__ALL__');

            const draft = {
                guildId,
                userId: interaction.user.id,
                channelId: channel.id,
                type: existing
                    ? (['VPWW', 'VXKO', 'WARNING'].includes(existingType) ? 'WARNING' : existingType)
                    : (mode === 'details' ? 'VPTW' : 'WARNING'),
                mode,
                regionKey: matchedRegion,
                prefs,
                areas: existing?.areas || [],
                updatedAt: Date.now()
            };
            this.drafts.set(draftId, draft);

            return interaction.reply({
                ...buildConfigPanel(draftId, draft),
                flags: MessageFlags.Ephemeral
            });
        }

        if (commandName === 'weather-timeline' || commandName === 'weather-latest') {
            const isLatest = commandName === 'weather-latest';
            const service = isLatest ? this.weatherLatestService : this.weatherTimelineService;
            if (!service) {
                return interaction.reply({
                    content: '気象情報の取得機能が利用できません。'
                });
            }

            const prefecture = interaction.options.getString('prefecture') || '';
            const area = interaction.options.getString('area')?.trim() || '';
            await interaction.deferReply();

            try {
                const embeds = isLatest
                    ? await service.getLatest(
                        interaction.options.getString('category', true),
                        prefecture,
                        area
                    )
                    : [await service.getSummary(prefecture, area)];
                return interaction.editReply({ embeds });
            } catch (err) {
                console.error(`[${commandName}] error:`, err);
                return interaction.editReply({
                    content: '気象情報を取得できませんでした。時間をおいて再度お試しください。'
                });
            }
        }

        if (commandName === 'reset') {
            const target = interaction.options.getSubcommand(false);
            if (target !== 'cache') {
                return interaction.reply({ content: 'リセット対象を指定してください。', flags: MessageFlags.Ephemeral });
            }

            try {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            } catch (err) {
                if (err?.code === 40060) return;
                throw err;
            }

            if (!this.resetCacheCallback) {
                return interaction.editReply({ content: 'キャッシュリセット処理が設定されていません。' });
            }

            try {
                await this.resetCacheCallback();
                return interaction.editReply({ content: 'キャッシュを再構築しました。' });
            } catch (err) {
                console.error('[ResetCache] error:', err);
                return interaction.editReply({ content: 'キャッシュのリセット中にエラーが発生しました。' });
            }
        }

        if (commandName === 'notify-list') {
            const routes = this.store.getGuildRoutes(guildId);
            if (routes.length === 0) {
                return interaction.reply({ content: 'このサーバーの通知設定はまだありません。', flags: MessageFlags.Ephemeral });
            }
            const lines = routes.map(r => {
                const prefs = r.prefs?.length ? r.prefs.join('、') : '全域';
                const areas = r.areas?.length ? `（市町村: ${r.areas.join('、')}）` : '';
                const typeLabel = ['VPWW', 'VXKO', 'WARNING'].includes(r.type || 'VPWW')
                    ? '警報系'
                    : r.type;
                return `• <#${r.channelId}> | ${typeLabel} | ${r.mode} | ${prefs}${areas}`;
            });
            return interaction.reply({ content: lines.join('\n'), flags: MessageFlags.Ephemeral });
        }

        if (commandName === 'notify-clear') {
            const channel = interaction.options.getChannel('channel', true);
            const removed = this.store.removeRoute(guildId, channel.id);
            return interaction.reply({
                content: removed > 0 ? `<#${channel.id}> の通知設定を削除しました。` : `<#${channel.id}> の設定は見つかりませんでした。`,
                flags: MessageFlags.Ephemeral
            });
        }
    }

    async handleAutocomplete(interaction) {
        if (!['weather-timeline', 'weather-latest'].includes(interaction.commandName)) return;

        const focused = interaction.options.getFocused().toLocaleLowerCase('ja');
        const prefectures = REGIONS.flatMap(region => region.prefs);
        const matchingPrefectures = prefectures
            .filter(prefecture => prefecture.toLocaleLowerCase('ja').includes(focused))
            .sort((left, right) => Number(right.toLocaleLowerCase('ja').startsWith(focused))
                - Number(left.toLocaleLowerCase('ja').startsWith(focused)));
        const choices = matchingPrefectures
            .slice(0, 25)
            .map(prefecture => ({ name: prefecture, value: prefecture }));
        return interaction.respond(choices);
    }

    async handleComponent(interaction) {
        const [prefix, action, draftId] = interaction.customId.split(':');
        if (prefix !== 'cfg') return;

        const draft = this.drafts.get(draftId);
        if (!draft) {
            return interaction.reply({ content: '設定パネルの有効期限が切れました。`/set-channel` からやり直してください。', flags: MessageFlags.Ephemeral });
        }
        if (draft.userId !== interaction.user.id) {
            return interaction.reply({ content: '操作した本人のみ設定できます。', flags: MessageFlags.Ephemeral });
        }

        draft.updatedAt = Date.now();

        if (action === 'type') {
            draft.type = interaction.values[0] || 'WARNING';
            return interaction.update(buildConfigPanel(draftId, draft));
        }

        if (action === 'region') {
            const selected = interaction.values[0];
            draft.regionKey = selected;
            if (selected === '__ALL__') {
                draft.prefs = [];
                draft.areas = [];
            }
            return interaction.update(buildConfigPanel(draftId, draft));
        }

        if (action === 'prefs') {
            draft.prefs = interaction.values || [];
            if (draft.prefs.length !== 1) {
                draft.areas = [];
            }
            return interaction.update(buildConfigPanel(draftId, draft));
        }

        if (action === 'areas_modal') {
            return interaction.showModal(buildAreasModal(draftId, draft.areas));
        }

        if (action === 'areas_clear') {
            draft.areas = [];
            return interaction.update(buildConfigPanel(draftId, draft));
        }

        if (action === 'save') {
            const saved = this.store.upsertRoute(draft.guildId, {
                channelId: draft.channelId,
                type: draft.type,
                mode: draft.mode,
                prefs: draft.prefs,
                areas: draft.areas
            });
            this.drafts.delete(draftId);
            const prefsText = saved.prefs.length ? saved.prefs.join('、') : '全域';
            const areasText = saved.areas.length ? ` / 市町村: ${saved.areas.join('、')}` : '';
            const typeText = saved.type === 'WARNING' ? '警報系' : saved.type;
            return interaction.update({
                content: `保存しました: <#${saved.channelId}>（${typeText} / ${saved.mode} / ${prefsText}${areasText}）`,
                components: []
            });
        }

        if (action === 'cancel') {
            this.drafts.delete(draftId);
            return interaction.update({ content: '設定をキャンセルしました。', components: [] });
        }
    }

    async handleModalSubmit(interaction) {
        const [prefix, action, draftId] = interaction.customId.split(':');
        if (prefix !== 'cfg' || action !== 'areas_submit') return;

        const draft = this.drafts.get(draftId);
        if (!draft) {
            return interaction.reply({ content: '設定パネルの有効期限が切れました。', flags: MessageFlags.Ephemeral });
        }

        const raw = interaction.fields.getTextInputValue('areas_text') || '';
        const parsed = parseAreasInput(raw);
        draft.areas = [...new Set([...draft.areas, ...parsed])];
        draft.updatedAt = Date.now();

        return interaction.update(buildConfigPanel(draftId, draft));
    }
}