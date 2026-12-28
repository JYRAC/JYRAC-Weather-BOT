'use strict';

import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';

import { normalizeVpwwXmlText } from '../utils/xmlTextNormalizer.js';

export class JmaFeedFetcher {
    constructor(feedUrls, managementStore = null) {
        this.feedUrls = feedUrls;
        this.managementStore = managementStore;
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
            parseTagValue: false
        });
    }

    async fetchEntries() {
        const entriesById = new Map();
        const feedHealth = [];

        for (const feedUrl of this.feedUrls) {
            try {
                const response = await fetch(feedUrl);
                if (!response.ok) {
                    feedHealth.push({
                        feedUrl,
                        ok: false,
                        checkedAt: new Date().toISOString(),
                        error: `HTTP ${response.status}`
                    });
                    continue;
                }

                const parsedData = this.xmlParser.parse(await response.text());
                const rawEntries = parsedData.feed?.entry;
                const entries = rawEntries
                    ? (Array.isArray(rawEntries) ? rawEntries : [rawEntries])
                    : [];

                for (const entry of entries) {
                    const xmlUrl = String(entry.id || '');
                    if (xmlUrl) entriesById.set(xmlUrl, entry);
                }
                feedHealth.push({
                    feedUrl,
                    ok: true,
                    checkedAt: new Date().toISOString(),
                    entryCount: entries.length
                });
            } catch (err) {
                console.error(`Feed Error (${feedUrl}):`, err.message);
                feedHealth.push({
                    feedUrl,
                    ok: false,
                    checkedAt: new Date().toISOString(),
                    error: String(err.message || '取得に失敗しました').slice(0, 300)
                });
            }
        }

        try {
            this.managementStore?.recordFeedHealth(feedHealth);
        } catch (err) {
            console.error('[Management] Failed to record feed health:', err.message);
        }
        return [...entriesById.values()];
    }

    async fetchDocument(xmlUrl) {
        const response = await fetch(xmlUrl);
        if (!response.ok) return null;

        const xmlText = normalizeVpwwXmlText(await response.text());
        return this.xmlParser.parse(xmlText);
    }
}
