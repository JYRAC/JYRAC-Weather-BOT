'use strict';

import { getModuleByType } from '../registry.js';

export class NotificationRouter {
    constructor({
        activeCache,
        guildConfigStore,
        channelConfig,
        discordService
    }) {
        this.activeCache = activeCache;
        this.guildConfigStore = guildConfigStore;
        this.channelConfig = channelConfig;
        this.discordService = discordService;
    }

    setDiscordService(discordService) {
        this.discordService = discordService;
    }

    async route(batchList) {
        const routes = this.guildConfigStore.getAllRoutes();

        for (const item of batchList) {
            const module = getModuleByType(item.type);
            const formatter = module?.formatter;
            if (!formatter) continue;

            let activeWarnings = [];
            let previousActiveWarnings = [];
            if (item.type === 'VPWW') {
                previousActiveWarnings = this.activeCache.getActiveByPref(item.prefName);
                try {
                    this.activeCache.applyItem(item);
                } catch (err) {
                    console.error('[ActiveCache] applyItem error:', err);
                }
                activeWarnings = this.activeCache.getActiveByPref(item.prefName);
            }
            const itemRoutes = routes.filter(route => (route.type || 'VPWW') === item.type);

            await this.notifyGuildRoutes(item, itemRoutes, formatter, activeWarnings, previousActiveWarnings);
            await this.notifyFallbackChannels(item, itemRoutes, formatter, activeWarnings, previousActiveWarnings);
        }
    }

    async notifyGuildRoutes(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        for (const route of routes) {
            const itemPrefs = item.prefs?.length ? item.prefs : [item.prefName];
            if (Array.isArray(route.prefs) && route.prefs.length > 0
                && !route.prefs.some(pref => itemPrefs.includes(pref))) {
                continue;
            }

            const targetItem = this.filterItemByAreas(item, route.areas);
            if (!targetItem) continue;

            if (!this.shouldNotifyMode(targetItem, route.mode)) continue;
            const highOnly = route.mode === 'all';
            if (highOnly && !this.shouldNotifyAll(formatter, targetItem)) continue;

            const embed = formatter.toEmbed(targetItem, { highOnly, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(route.channelId, [embed]);
        }
    }

    async notifyFallbackChannels(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        if (this.channelConfig.allChannelId
            && this.shouldNotifyMode(item, 'all')
            && this.shouldNotifyAll(formatter, item)) {
            const embed = formatter.toEmbed(item, { highOnly: true, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(this.channelConfig.allChannelId, [embed]);
        }

        const normalChannelHasRoute = routes.some(
            route => String(route.channelId) === String(this.channelConfig.normalChannelId)
                && route.mode !== 'all'
        );
        if (this.channelConfig.normalChannelId && !normalChannelHasRoute
            && this.shouldNotifyMode(item, 'normal')) {
            const embed = formatter.toEmbed(item, { highOnly: false, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(this.channelConfig.normalChannelId, [embed]);
        }
    }

    filterItemByAreas(item, areas) {
        if (!Array.isArray(areas) || areas.length === 0) return item;
        const areaSet = new Set(areas);
        if (item.type === 'VPBS50' || item.type === 'VPHW51') {
            const matchedAreas = (item.areas || []).filter(area => areaSet.has(area.name));
            if (matchedAreas.length === 0) return null;

            if (item.type === 'VPHW51') {
                const matchedSightingAreas = (item.sightingAreas || []).filter(area => areaSet.has(area.name));
                return {
                    ...item,
                    areas: matchedAreas,
                    sightingAreas: matchedSightingAreas
                };
            }

            const infoTags = item.infoTags
                .map(tag => ({ ...tag, areas: tag.areas.filter(area => areaSet.has(area.name)) }))
                .filter(tag => tag.areas.length > 0);
            return { ...item, areas: matchedAreas, infoTags };
        }
        const warningItems = (item.warningItems || []).filter(w => areaSet.has(w.areaName));
        return warningItems.length === 0 ? null : { ...item, warningItems };
    }

    shouldNotifyAll(formatter, item) {
        return typeof formatter.shouldNotifyAll === 'function'
            ? formatter.shouldNotifyAll(item)
            : item.maxRank === 'HIGH';
    }

    shouldNotifyMode(item, mode) {
        if (item.type !== 'VPHW51') return true;
        const hasSighting = (item.sightingAreas || []).length > 0;
        return mode === 'all' ? hasSighting : true;
    }
}
