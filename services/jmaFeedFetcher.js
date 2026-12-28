'use strict';

import fetch from 'node-fetch';
import { XMLParser } from 'fast-xml-parser';

import { normalizeVpwwXmlText } from '../utils/xmlTextNormalizer.js';

export class JmaFeedFetcher {
    constructor(feedUrls) {
        this.feedUrls = feedUrls;
        this.xmlParser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
            parseTagValue: false
        });
    }

    async fetchEntries() {
        const entriesById = new Map();

        for (const feedUrl of this.feedUrls) {
            try {
                const response = await fetch(feedUrl);
                if (!response.ok) continue;

                const parsedData = this.xmlParser.parse(await response.text());
                const rawEntries = parsedData.feed?.entry;
                const entries = rawEntries
                    ? (Array.isArray(rawEntries) ? rawEntries : [rawEntries])
                    : [];

                for (const entry of entries) {
                    const xmlUrl = String(entry.id || '');
                    if (xmlUrl) entriesById.set(xmlUrl, entry);
                }
            } catch (err) {
                console.error(`Feed Error (${feedUrl}):`, err.message);
            }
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
