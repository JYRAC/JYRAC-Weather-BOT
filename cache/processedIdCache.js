'use strict';

import fs from 'fs';

export class ProcessedIdCache {
    constructor(filePath = './cache/processed_ids.json', maxKeep = 1000) {
        this.filePath = filePath;
        this.maxKeep = maxKeep;
        this.ids = new Set();
        this._load();
    }

    _load() {
        if (!fs.existsSync(this.filePath)) return;
        try {
            const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
            if (Array.isArray(saved)) {
                this.ids = new Set(saved.slice(-this.maxKeep));
                console.log(`[Cache] Loaded ${this.ids.size} processed IDs.`);
            }
        } catch (e) {
            console.error('[Cache] Failed to load:', e.message);
        }
    }

    has(id) {
        return this.ids.has(id);
    }

    clear() {
        this.ids.clear();
    }

    add(id) {
        this.ids.add(id);
        if (this.ids.size > this.maxKeep * 2) {
            this.ids = new Set(Array.from(this.ids).slice(-this.maxKeep));
        }
    }

    save() {
        try {
            const trimmed = Array.from(this.ids).slice(-this.maxKeep);
            this.ids = new Set(trimmed);
            fs.writeFileSync(this.filePath, JSON.stringify(trimmed), 'utf-8');
        } catch (e) {
            console.error('[Cache] Failed to save:', e.message);
        }
    }
}