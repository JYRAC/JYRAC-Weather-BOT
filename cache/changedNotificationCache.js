'use strict';

import fs from 'node:fs';
import path from 'node:path';

export class ChangedNotificationCache {
    constructor(filePath = './cache/changed_notifications.json') {
        this.filePath = filePath;
        this.signatures = new Map();
        this.load();
    }

    load() {
        if (!fs.existsSync(this.filePath)) return;
        try {
            const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
                this.signatures = new Map(Object.entries(saved)
                    .filter(([, signature]) => typeof signature === 'string'));
            }
        } catch (error) {
            console.error('[ChangedNotificationCache] Failed to load:', error.message);
        }
    }

    hasChanged(key, signature) {
        return this.signatures.get(key) !== signature;
    }

    set(key, signature) {
        this.signatures.set(key, signature);
        try {
            const directory = path.dirname(this.filePath);
            fs.mkdirSync(directory, { recursive: true });
            const temporaryPath = `${this.filePath}.tmp`;
            fs.writeFileSync(temporaryPath, JSON.stringify(Object.fromEntries(this.signatures)), 'utf8');
            fs.renameSync(temporaryPath, this.filePath);
        } catch (error) {
            console.error('[ChangedNotificationCache] Failed to save:', error.message);
        }
    }
}