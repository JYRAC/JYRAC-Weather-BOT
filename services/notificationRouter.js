'use strict';

import { getModuleByType } from '../registry.js';
import { ActiveWarningCache } from '../cache/activeWarningCache.js';

const WARNING_ROUTE_TYPES = new Set(['VPWW', 'VXKO']);
const DETAILS_ROUTE_TYPES = new Set(['COMMENTARY', 'VPTW']);

export class NotificationRouter {
    constructor({
        activeCache,
        vxkoLevelCache = null,
        guildConfigStore,
        channelConfig,
        discordService,
        managementStore = null
    }) {
        this.activeCache = activeCache;
        this.vxkoLevelCache = vxkoLevelCache;
        this.guildConfigStore = guildConfigStore;
        this.channelConfig = channelConfig;
        this.discordService = discordService;
        this.managementStore = managementStore;
    }

    setDiscordService(discordService) {
        this.discordService = discordService;
    }

    async sendEmbeds(channelId, embeds, item, destination) {
        const attemptedAt = new Date().toISOString();
        let result;
        if (this.managementStore?.isEmergencyStopEnabled()) {
            result = {
                status: 'STOPPED',
                messagesSent: 0,
                messageCount: Math.ceil(embeds.length / 5),
                error: '緊急停止中のため送信していません。'
            };
        } else {
            try {
                result = await this.discordService.sendEmbeds(channelId, embeds);
                if (!result) {
                    result = { status: 'SENT', messagesSent: 0, messageCount: 0, error: '' };
                }
            } catch (error) {
                result = {
                    status: 'FAILED',
                    messagesSent: 0,
                    messageCount: Math.ceil(embeds.length / 5),
                    error: String(error.message || 'Discordへの送信に失敗しました。').slice(0, 500)
                };
            }
        }

        try {
            this.managementStore?.recordDelivery({
                sourceId: item?.url || '',
                type: item?.type || 'UNKNOWN',
                title: item?.title || item?.headline || 'タイトルなし',
                channelId,
                destination,
                attemptedAt,
                ...result
            });
        } catch (error) {
            console.error('[Management] Failed to record Discord delivery:', error.message);
        }

        return result;
    }

    async route(batchList) {
        const routes = this.guildConfigStore.getAllRoutes();

        try {
            for (const originalItem of batchList) {
                let item = originalItem;
                if (item.type === 'VXKO' && this.vxkoLevelCache) {
                    item = this.vxkoLevelCache.applyItem(item);
                    if (item.isStale) continue;
                }

                const module = getModuleByType(item.type);
                const formatter = module?.formatter;
                if (!formatter) continue;

                let activeWarnings = [];
                let previousActiveWarnings = [];
                if (item.type === 'VPWW') {
                    previousActiveWarnings = this.activeCache.getActiveByPref(item.prefName);
                    try {
                        const result = this.activeCache.applyItem(item);
                        item = {
                            ...item,
                            highDowngrade: result?.highDowngrade || false,
                            highDowngradeAreas: result?.highDowngradeAreas || []
                        };
                    } catch (err) {
                        console.error('[ActiveCache] applyItem error:', err);
                    }
                    activeWarnings = this.activeCache.getActiveByPref(item.prefName);
                }
                const itemRoutes = routes.filter(route => {
                    const routeType = route.type || 'VPWW';
                    return routeType === item.type
                        || (routeType === 'WARNING' && WARNING_ROUTE_TYPES.has(item.type));
                });

                await this.notifyGuildRoutes(item, itemRoutes, formatter, activeWarnings, previousActiveWarnings);
                await this.notifyFallbackChannels(item, itemRoutes, formatter, activeWarnings, previousActiveWarnings);
                await this.notifyDetailsChannel(item, formatter, itemRoutes);
            }
        } finally {
            this.vxkoLevelCache?.save();
        }
    }

    async notifyDetailsChannel(item, formatter, routes) {
        const hasDetailsRoute = routes.some(route => route.mode === 'details');
        if (!DETAILS_ROUTE_TYPES.has(item.type) || hasDetailsRoute || !this.channelConfig.detailsChannelId) return;
        const embed = formatter.toEmbed(item);
        if (embed) {
            await this.sendEmbeds(this.channelConfig.detailsChannelId, [embed], item, '詳細通知');
        }
    }

    async notifyGuildRoutes(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        for (const route of routes) {
            if (DETAILS_ROUTE_TYPES.has(item.type) !== (route.mode === 'details')) continue;

            if (DETAILS_ROUTE_TYPES.has(item.type) && route.mode === 'all') continue;

            const itemPrefs = item.prefs?.length ? item.prefs : [item.prefName];
            if (item.type !== 'VPTW' && Array.isArray(route.prefs) && route.prefs.length > 0
                && !route.prefs.some(pref => itemPrefs.includes(pref))) {
                continue;
            }

            const targetItem = this.filterItemByAreas(item, route.areas);
            if (!targetItem) continue;

            if (!this.shouldNotifyMode(targetItem, route.mode)) continue;
            const highOnly = route.mode === 'all';
            if (highOnly && !this.shouldNotifyAll(formatter, targetItem)) continue;

            const embed = formatter.toEmbed(targetItem, { highOnly, activeWarnings, previousActiveWarnings });
            if (embed) await this.sendEmbeds(route.channelId, [embed], targetItem, `サーバー設定 (${route.mode || 'normal'})`);
        }
    }

    async notifyFallbackChannels(item, routes, formatter, activeWarnings, previousActiveWarnings) {
        if (DETAILS_ROUTE_TYPES.has(item.type)) return;

        if (this.channelConfig.allChannelId
            && this.shouldNotifyMode(item, 'all')
            && this.shouldNotifyAll(formatter, item)) {
            const embed = formatter.toEmbed(item, { highOnly: true, activeWarnings, previousActiveWarnings });
            if (embed) await this.sendEmbeds(this.channelConfig.allChannelId, [embed], item, '全体重要通知');
        }

        const normalChannelHasRoute = routes.some(
            route => String(route.channelId) === String(this.channelConfig.normalChannelId)
                && route.mode !== 'all'
        );
        if (this.channelConfig.normalChannelId && !normalChannelHasRoute
            && this.shouldNotifyMode(item, 'normal')) {
            const embed = formatter.toEmbed(item, { highOnly: false, activeWarnings, previousActiveWarnings });
            if (embed) await this.sendEmbeds(this.channelConfig.normalChannelId, [embed], item, '通常通知');
        }
    }

    filterItemByAreas(item, areas) {
        if (!Array.isArray(areas) || areas.length === 0) return item;
        const areaSet = new Set(areas);
        if (item.type === 'COMMENTARY') {
            const matchedAreas = (item.areas || []).filter(area => areaSet.has(area.name));
            if (item.areas?.length > 0 && matchedAreas.length === 0) return null;
            if (matchedAreas.length === 0) return item;
            const infoTags = (item.infoTags || [])
                .map(tag => ({ ...tag, areas: tag.areas.filter(area => areaSet.has(area.name)) }))
                .filter(tag => tag.areas.length > 0);
            return { ...item, areas: matchedAreas, infoTags };
        }
        if (item.type === 'EARLY_WARNING') {
            const highItems = (item.highItems || []).filter(highItem =>
                areaSet.has(highItem.areaName)
            );
            return highItems.length === 0 ? null : { ...item, highItems };
        }
        if (item.type === 'VPWW') {
            const warningItems = (item.warningItems || []).filter(w => areaSet.has(w.areaName));
            if (warningItems.length === 0) return null;
            const highDowngradeAreas = (item.highDowngradeAreas || []).filter(area =>
                areaSet.has(area.areaName)
            );
            return {
                ...item,
                warningItems,
                highDowngrade: highDowngradeAreas.length > 0,
                highDowngradeAreas
            };
        }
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
        if (item.type === 'VXKO') {
            if (item.floodAreas.length === 0 && item.mainMessages.length === 0) return item;

            const matchedFloodAreas = item.floodAreas.filter(floodArea =>
                areas.some(area =>
                    floodArea.city === area
                    || floodArea.subCityList.split(/[、,\s　]+/).includes(area)
                )
            );
            if (item.floodAreas.length > 0 && matchedFloodAreas.length === 0) return null;

            const matchedMessages = item.mainMessages.filter(message =>
                message.stations.some(station =>
                    areas.some(area => station.location.includes(area))
                )
                || areas.some(area => message.text.includes(area))
            );
            if (item.floodAreas.length === 0 && item.mainMessages.length > 0 && matchedMessages.length === 0) {
                return null;
            }
            return {
                ...item,
                floodAreas: matchedFloodAreas.length > 0 ? matchedFloodAreas : item.floodAreas,
                mainMessages: matchedMessages.length > 0
                    ? matchedMessages
                    : (item.floodAreas.length > 0 ? [] : item.mainMessages)
            };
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
