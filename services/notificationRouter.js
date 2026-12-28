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
        const routes = this.guildConfigStore.getAllRoutes()
            .filter(route => (route.type || 'VPWW') === 'VPWW');

        for (const item of batchList) {
            const module = getModuleByType(item.type);
            const formatter = module?.formatter;
            if (!formatter) continue;

            const previousActiveWarnings = this.activeCache.getActiveByPref(item.prefName);
            try {
                this.activeCache.applyItem(item);
            } catch (err) {
                console.error('[ActiveCache] applyItem error:', err);
            }
            const activeWarnings = this.activeCache.getActiveByPref(item.prefName);

            await this.notifyGuildRoutes(item, routes, formatter, activeWarnings, previousActiveWarnings);
            await this.notifyFallbackChannels(item, routes, formatter, activeWarnings, previousActiveWarnings);
        }
    }

    async notifyGuildRoutes(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        for (const route of routes) {
            if (route.type && route.type !== item.type) continue;
            if (Array.isArray(route.prefs) && route.prefs.length > 0 && !route.prefs.includes(item.prefName)) {
                continue;
            }

            const targetItem = this.filterItemByAreas(item, route.areas);
            if (!targetItem) continue;

            const highOnly = route.mode === 'all';
            if (highOnly && !this.shouldNotifyAll(formatter, targetItem)) continue;

            const embed = formatter.toEmbed(targetItem, { highOnly, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(route.channelId, [embed]);
        }
    }

    async notifyFallbackChannels(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        if (this.channelConfig.allChannelId && this.shouldNotifyAll(formatter, item)) {
            const embed = formatter.toEmbed(item, { highOnly: true, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(this.channelConfig.allChannelId, [embed]);
        }

        const normalChannelHasRoute = routes.some(
            route => String(route.channelId) === String(this.channelConfig.normalChannelId)
        );
        if (this.channelConfig.normalChannelId && !normalChannelHasRoute) {
            const embed = formatter.toEmbed(item, { highOnly: false, activeWarnings, previousActiveWarnings });
            if (embed) await this.discordService.sendEmbeds(this.channelConfig.normalChannelId, [embed]);
        }
    }

    filterItemByAreas(item, areas) {
        if (!Array.isArray(areas) || areas.length === 0) return item;
        const areaSet = new Set(areas);
        const warningItems = (item.warningItems || []).filter(w => areaSet.has(w.areaName));
        return warningItems.length === 0 ? null : { ...item, warningItems };
    }

    shouldNotifyAll(formatter, item) {
        return typeof formatter.shouldNotifyAll === 'function'
            ? formatter.shouldNotifyAll(item)
            : item.maxRank === 'HIGH';
    }
}
