'use strict';

import fs from 'node:fs';
import path from 'node:path';

export class GuildConfigStore {
    constructor(filePath = './config/guild_configs.json') {
        this.filePath = filePath;
        this.data = { guilds: {} };
        this.load();
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) {
                this.data = { guilds: {} };
                return;
            }
            const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            this.data = raw && typeof raw === 'object'
                ? { guilds: raw.guilds && typeof raw.guilds === 'object' ? raw.guilds : {} }
                : { guilds: {} };
        } catch (err) {
            console.error('[GuildConfigStore] load error:', err.message);
            this.data = { guilds: {} };
        }
    }

    save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
        } catch (err) {
            console.error('[GuildConfigStore] save error:', err.message);
        }
    }

    getGuildRoutes(guildId) {
        if (!guildId) return [];
        const routes = this.data.guilds[guildId]?.routes;
        return Array.isArray(routes) ? routes : [];
    }

    getAllRoutes() {
        const result = [];
        for (const [guildId, guildCfg] of Object.entries(this.data.guilds || {})) {
            const routes = Array.isArray(guildCfg?.routes) ? guildCfg.routes : [];
            for (const route of routes) {
                result.push({ guildId, ...route });
            }
        }
        return result;
    }

    upsertRoute(guildId, route) {
        if (!guildId || !route?.channelId) return;
        if (!this.data.guilds[guildId]) {
            this.data.guilds[guildId] = { routes: [] };
        }
        const routes = this.data.guilds[guildId].routes;
        const type = route.type || 'VPWW';
        if (type === 'WARNING') {
            this.data.guilds[guildId].routes = routes.filter(existing =>
                existing.channelId !== String(route.channelId)
                || !['VPWW', 'VXKO', 'WARNING'].includes(existing.type || 'VPWW')
            );
        }
        const currentRoutes = this.data.guilds[guildId].routes;
        const idx = currentRoutes.findIndex(r =>
            r.channelId === String(route.channelId) && (r.type || 'VPWW') === type
        );

        const normalized = {
            channelId: String(route.channelId),
            type,
            mode: ['all', 'details'].includes(route.mode) ? route.mode : 'normal',
            prefs: Array.isArray(route.prefs) ? [...new Set(route.prefs.filter(Boolean))] : [],
            areas: Array.isArray(route.areas) ? [...new Set(route.areas.filter(Boolean))] : [],
            updatedAt: new Date().toISOString()
        };

        if (idx >= 0) {
            currentRoutes[idx] = normalized;
        } else {
            currentRoutes.push(normalized);
        }
        this.save();
        return normalized;
    }

    removeRoute(guildId, channelId, type = null) {
        const routes = this.getGuildRoutes(guildId);
        const filtered = routes.filter(r => {
            if (r.channelId !== String(channelId)) return true;
            if (type && (r.type || 'VPWW') !== type) return true;
            return false;
        });
        if (!this.data.guilds[guildId]) this.data.guilds[guildId] = { routes: [] };
        this.data.guilds[guildId].routes = filtered;
        this.save();
        return routes.length - filtered.length;
    }
}