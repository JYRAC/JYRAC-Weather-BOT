'use strict';

import fs from 'node:fs';
import path from 'node:path';

export class VxkoLevelCache {
    constructor(filePath = './cache/vxko_levels.json') {
        this.filePath = filePath;
        this.levels = new Map();
        this.load();
    }

    load() {
        try {
            if (!fs.existsSync(this.filePath)) return;
            const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            for (const [key, state] of Object.entries(saved || {})) {
                if (Number.isFinite(Number(state?.level))) {
                    this.levels.set(key, {
                        level: Number(state.level),
                        reportDateTime: String(state.reportDateTime || ''),
                        serial: Number(state.serial || 0)
                    });
                }
            }
        } catch (err) {
            console.error('[VXKO Cache] load error:', err.message);
        }
    }

    clear() {
        this.levels.clear();
    }

    save() {
        try {
            fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
            fs.writeFileSync(
                this.filePath,
                JSON.stringify(Object.fromEntries(this.levels), null, 2),
                'utf8'
            );
        } catch (err) {
            console.error('[VXKO Cache] save error:', err.message);
        }
    }

    isOlder(item, previous) {
        const incomingTime = Date.parse(item.reportDateTime || '');
        const previousTime = Date.parse(previous.reportDateTime || '');
        if (Number.isFinite(incomingTime) && Number.isFinite(previousTime)) {
            if (incomingTime < previousTime) return true;
            if (incomingTime > previousTime) return false;
        }

        const incomingSerial = Number(item.serial || 0);
        return incomingSerial > 0 && previous.serial > 0 && incomingSerial < previous.serial;
    }

    applyItem(item) {
        let notifyAll = false;
        let currentCount = 0;
        let staleCount = 0;
        const allForecastCodes = [];

        for (const forecast of item.forecasts || []) {
            const key = String(forecast.code || item.eventId || forecast.name || '');
            if (!key) continue;

            const previous = this.levels.get(key);
            if (previous && this.isOlder(item, previous)) {
                staleCount++;
                continue;
            }

            const level = item.infoType === '取消' ? 0 : Number(forecast.level || 0);
            if (level >= 4 || (previous?.level >= 4 && level < 4)) {
                notifyAll = true;
                allForecastCodes.push(forecast.code);
            }

            this.levels.set(key, {
                level,
                reportDateTime: item.reportDateTime || '',
                serial: Number(item.serial || 0)
            });
            currentCount++;
        }

        return {
            ...item,
            notifyAll,
            allForecastCodes,
            isStale: currentCount === 0 && staleCount > 0
        };
    }
}
