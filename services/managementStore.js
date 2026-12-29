'use strict';

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getPrefectureFromAreaCode } from '../utils/prefectureResolver.js';
import { getModuleByType } from '../registry.js';

const MAX_EVENTS = 1000;
const MAX_OPERATIONS = 500;
const MAX_DELIVERIES = 2000;
const MAX_CANDIDATES = 1000;
const VOLCANO_EARTHQUAKE_CODE_PREFIXES = ['VXSE', 'VZSE', 'VPTI', 'VGSK', 'VFVO', 'VZVO', 'VTSU'];
const VOLCANO_EARTHQUAKE_TITLE = /地震|震度|震源|火山|噴火|津波|長周期地震動|火山灰/;
const PREFECTURES = [
    '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
    '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
    '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県',
    '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県',
    '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県',
    '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県',
    '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'
];
const BROAD_REGIONS = [
    '北海道地方', '東北地方', '関東地方', '甲信地方', '北陸地方', '東海地方',
    '近畿地方', '中国地方', '四国地方', '九州地方', '沖縄地方', '全国'
];
const NAMED_REGIONS_PATTERN = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々・ー]{1,12}地方)/gu;
const GENERIC_REGIONS = new Set(['', '対象地域', '地域未判定', '複数府県', '複数地域']);

function text(value, maxLength = 500) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function inferRegionsFromTitle(title) {
    const source = text(title, 1000);
    const namedRegions = [...source.matchAll(NAMED_REGIONS_PATTERN)]
        .map(match => match[1]);
    const specificRegions = namedRegions
        .filter(region => !BROAD_REGIONS.includes(region));
    if (specificRegions.length > 0) return [...new Set(specificRegions)];
    const prefectures = PREFECTURES.filter(prefecture => source.includes(prefecture));
    if (prefectures.length > 0) return [...new Set(prefectures)];
    if (namedRegions.length > 0) return [...new Set(namedRegions)];
    return [...new Set(BROAD_REGIONS.filter(region => source.includes(region)))];
}

function regionsFor(item) {
    const explicitRegions = Array.isArray(item.regions)
        ? item.regions.map(region => text(region, 100))
            .filter(region => !GENERIC_REGIONS.has(region))
        : [];
    if (explicitRegions.length > 0) return [...new Set(explicitRegions)].slice(0, 100);

    const regions = Array.isArray(item.prefs) ? [...item.prefs] : [];
    if (regions.length === 0 && !GENERIC_REGIONS.has(text(item.prefName, 100))) {
        regions.push(item.prefName);
    }
    regions.push(
        ...(Array.isArray(item.areas) ? item.areas : [])
            .flatMap(area => [
                area?.prefName,
                area?.prefecture,
                getPrefectureFromAreaCode(area?.code || area?.areaCode)
            ]),
        ...(Array.isArray(item.warningItems) ? item.warningItems : [])
            .flatMap(area => [
                area?.prefName,
                getPrefectureFromAreaCode(area?.areaCode || area?.code)
            ]),
        ...(Array.isArray(item.highItems) ? item.highItems : [])
            .flatMap(area => [
                area?.prefName,
                getPrefectureFromAreaCode(area?.areaCode || area?.code)
            ]),
        ...(Array.isArray(item.floodAreas) ? item.floodAreas : [])
            .map(area => area?.prefecture),
        ...inferRegionsFromTitle(item.title || item.headline)
    );
    return [...new Set(regions.map(region => text(region, 100))
        .filter(region => !GENERIC_REGIONS.has(region)))].slice(0, 100);
}

function displayRegion(regions, fallback = '') {
    if (regions.length === 1) return regions[0];
    if (regions.length > 1) return '複数地域';
    const normalizedFallback = text(fallback, 100);
    return GENERIC_REGIONS.has(normalizedFallback) ? '地域未判定' : normalizedFallback;
}

function isVolcanoOrEarthquake(event) {
    const productCode = `${event.type || ''} ${event.sourceId || ''}`
        .match(/V[A-Z]{3}\d{2}/)?.[0] || '';
    return VOLCANO_EARTHQUAKE_CODE_PREFIXES.some(prefix => productCode.startsWith(prefix))
        || VOLCANO_EARTHQUAKE_TITLE.test(`${event.title || ''} ${event.headline || ''}`);
}

function isUnrelatedUnsupported(event) {
    return event.status === 'UNSUPPORTED' && !isVolcanoOrEarthquake(event);
}

function areasFor(item) {
    // 各ハンドラーで地域情報のプロパティ名が異なるため、共通形式に寄せて表示する。
    const areaNames = values => Array.isArray(values)
        ? values.flatMap(area => {
            if (typeof area === 'string') return [area];
            if (!area || typeof area !== 'object') return [];
            return [
                area.name,
                area.areaName,
                area.area,
                area.city,
                area.river,
                area.prefecture
            ];
        })
        : [];
    const areas = [
        ...areaNames(item.areas),
        ...areaNames(item.warningItems),
        ...areaNames(item.highItems),
        ...areaNames(item.floodAreas),
        ...areaNames(item.forecasts),
        ...areaNames(item.prefectureAreas),
        ...areaNames(item.rivers)
    ];
    return [...new Set(areas.map(area => text(area, 100)).filter(Boolean))].slice(0, 100);
}

function formattedEmbedFor(item) {
    try {
        const embed = getModuleByType(item.type)?.formatter?.toEmbed(item);
        return embed?.toJSON?.() || null;
    } catch {
        return null;
    }
}

function eventFromItem(item, receivedAt) {
    const sourceId = text(item.url, 2000);
    if (!sourceId) return null;
    const regions = regionsFor(item);
    const formattedEmbed = formattedEmbedFor(item);

    return {
        id: sourceId,
        sourceId,
        type: text(item.type, 50) || 'UNKNOWN',
        title: text(item.title, 300) || text(item.headline, 300) || 'タイトルなし',
        headline: text(item.headline, 2000),
        prefName: displayRegion(regions, item.prefName),
        regions,
        areas: areasFor(item),
        formattedEmbed,
        reportDateTime: text(item.reportDateTime, 100),
        receivedAt,
        status: 'PARSED'
    };
}

export class ManagementStore {
    constructor(filePath = './data/management-state.json') {
        this.filePath = filePath;
        this.data = {
            version: 1,
            emergencyStopEnabled: false,
            events: [],
            operations: [],
            feedHealth: [],
            deliveries: [],
            candidates: []
        };
        this.load();
    }

    load() {
        if (!fs.existsSync(this.filePath)) return;

        const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (saved?.version !== 1
            || typeof saved.emergencyStopEnabled !== 'boolean'
            || !Array.isArray(saved.events)
            || !Array.isArray(saved.operations)
            || (saved.feedHealth !== undefined && !Array.isArray(saved.feedHealth))
            || (saved.deliveries !== undefined && !Array.isArray(saved.deliveries))
            || (saved.candidates !== undefined && !Array.isArray(saved.candidates))) {
            throw new Error(`[ManagementStore] Invalid state file: ${this.filePath}`);
        }

        const events = saved.events
            .filter(event => !isUnrelatedUnsupported(event))
            .map(event => {
                const regions = regionsFor(event);
                return {
                    ...event,
                    regions,
                    prefName: displayRegion(regions, event.prefName)
                };
            })
            .slice(-MAX_EVENTS);
        const candidates = (saved.candidates || []).map(candidate => {
            const regions = regionsFor(candidate);
            return {
                ...candidate,
                regions,
                prefName: displayRegion(regions, candidate.prefName)
            };
        }).slice(-MAX_CANDIDATES);
        this.data = {
            version: 1,
            emergencyStopEnabled: saved.emergencyStopEnabled,
            events,
            operations: saved.operations.slice(-MAX_OPERATIONS),
            feedHealth: (saved.feedHealth || []).slice(-20),
            deliveries: (saved.deliveries || []).slice(-MAX_DELIVERIES),
            candidates
        };
        if (events.length !== saved.events.length
            || JSON.stringify(events) !== JSON.stringify(saved.events)
            || JSON.stringify(candidates) !== JSON.stringify((saved.candidates || []).slice(-MAX_CANDIDATES))) {
            this.save();
        }
    }

    save() {
        const directory = path.dirname(this.filePath);
        fs.mkdirSync(directory, { recursive: true });
        const temporaryPath = `${this.filePath}.tmp`;
        fs.writeFileSync(temporaryPath, JSON.stringify(this.data, null, 2), 'utf8');
        fs.renameSync(temporaryPath, this.filePath);
    }

    isEmergencyStopEnabled() {
        return this.data.emergencyStopEnabled;
    }

    getOverview() {
        const statusCounts = {};
        const typeCounts = {};
        const deliveryCounts = {};
        const candidateCounts = {};
        for (const event of this.data.events) {
            statusCounts[event.status] = (statusCounts[event.status] || 0) + 1;
            typeCounts[event.type] = (typeCounts[event.type] || 0) + 1;
        }
        for (const delivery of this.data.deliveries) {
            deliveryCounts[delivery.status] = (deliveryCounts[delivery.status] || 0) + 1;
        }
        for (const candidate of this.data.candidates) {
            candidateCounts[candidate.status] = (candidateCounts[candidate.status] || 0) + 1;
        }

        return {
            emergencyStopEnabled: this.data.emergencyStopEnabled,
            eventCount: this.data.events.length,
            lastReceivedAt: this.data.events
                .map(event => event.receivedAt)
                .filter(Boolean)
                .sort()
                .at(-1) || null,
            statusCounts,
            typeCounts,
            deliveryCounts,
            candidateCounts,
            feedHealth: this.data.feedHealth,
            events: [...this.data.events].reverse().slice(0, 100)
        };
    }

    getEvents({ type = '', status = '', from = '', to = '', query = '', page = 1, pageSize = 50 } = {}) {
        const normalizedQuery = text(query, 200).toLocaleLowerCase();
        const filtered = this.data.events
            .filter(event => {
                if (type && event.type !== type) return false;
                if (status && event.status !== status) return false;
                const receivedDate = text(event.receivedAt, 30).slice(0, 10);
                if (from && receivedDate < from) return false;
                if (to && receivedDate > to) return false;
                if (normalizedQuery) {
                    const searchable = [
                        event.title,
                        event.headline,
                        event.prefName,
                        ...(event.regions || []),
                        ...(event.areas || [])
                    ].join(' ').toLocaleLowerCase();
                    if (!searchable.includes(normalizedQuery)) return false;
                }
                return true;
            })
            .sort((left, right) => String(right.receivedAt).localeCompare(String(left.receivedAt)));
        const safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 50));
        const safePage = Math.max(1, Number(page) || 1);
        const start = (safePage - 1) * safePageSize;

        return {
            events: filtered.slice(start, start + safePageSize),
            total: filtered.length,
            page: safePage,
            pageSize: safePageSize,
            totalPages: Math.max(1, Math.ceil(filtered.length / safePageSize))
        };
    }

    recordFeedHealth(feedHealth) {
        this.data.feedHealth = feedHealth.slice(-20);
        this.save();
    }

    recordDelivery(delivery) {
        const record = {
            id: text(delivery.id, 100) || crypto.randomUUID(),
            sourceId: text(delivery.sourceId, 2000),
            type: text(delivery.type, 50) || 'UNKNOWN',
            title: text(delivery.title, 300) || 'タイトルなし',
            headline: text(delivery.headline, 2000),
            channelId: text(delivery.channelId, 100),
            destination: text(delivery.destination, 80) || 'Discord',
            status: ['SENT', 'FAILED', 'STOPPED'].includes(delivery.status)
                ? delivery.status
                : 'FAILED',
            attemptedAt: text(delivery.attemptedAt, 50) || new Date().toISOString(),
            messagesSent: Math.max(0, Number(delivery.messagesSent) || 0),
            messageCount: Math.max(0, Number(delivery.messageCount) || 0),
            error: text(delivery.error, 500)
        };
        this.data.deliveries.push(record);
        this.data.deliveries = this.data.deliveries.slice(-MAX_DELIVERIES);
        this.save();
        return record;
    }

    recordCandidates(items) {
        const byId = new Map(this.data.candidates.map(candidate => [candidate.id, candidate]));
        let changed = false;
        const now = new Date().toISOString();

        for (const item of items) {
            const sourceId = text(item.url, 2000);
            if (!sourceId) continue;
            const id = crypto.createHash('sha256').update(sourceId).digest('hex');
            const existing = byId.get(id);
            const regions = regionsFor(item);
            const candidate = {
                id,
                sourceId,
                type: text(item.type, 50) || 'UNKNOWN',
                code: text(item.code, 20),
                title: text(item.title, 300) || text(item.headline, 300) || 'タイトルなし',
                headline: text(item.headline, 2000),
                formattedEmbed: formattedEmbedFor(item),
                infoType: text(item.infoType, 50),
                highItems: Array.isArray(item.highItems) ? item.highItems : [],
                prefName: displayRegion(regions, item.prefName),
                regions,
                areas: areasFor(item),
                reportDateTime: text(item.reportDateTime, 100),
                severity: text(item.maxRank, 40) || '未分類',
                status: existing?.status || 'PENDING',
                createdAt: existing?.createdAt || now,
                updatedAt: now
            };
            if (!existing
                || existing.title !== candidate.title
                || existing.headline !== candidate.headline
                || JSON.stringify(existing.formattedEmbed || null) !== JSON.stringify(candidate.formattedEmbed)
                || existing.infoType !== candidate.infoType
                || JSON.stringify(existing.highItems || []) !== JSON.stringify(candidate.highItems)
                || existing.prefName !== candidate.prefName
                || JSON.stringify(existing.regions || []) !== JSON.stringify(candidate.regions)
                || existing.reportDateTime !== candidate.reportDateTime
                || existing.severity !== candidate.severity
                || JSON.stringify(existing.areas) !== JSON.stringify(candidate.areas)) {
                changed = true;
            }
            byId.set(id, candidate);
        }

        if (changed) {
            this.data.candidates = [...byId.values()].slice(-MAX_CANDIDATES);
            this.save();
        }
    }

    getCandidates({ status = '', page = 1, pageSize = 50 } = {}) {
        const filtered = this.data.candidates
            .filter(candidate => !status || candidate.status === status)
            .slice()
            .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
        const safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 50));
        const safePage = Math.max(1, Number(page) || 1);
        const start = (safePage - 1) * safePageSize;
        return {
            candidates: filtered.slice(start, start + safePageSize),
            total: filtered.length,
            page: safePage,
            pageSize: safePageSize,
            totalPages: Math.max(1, Math.ceil(filtered.length / safePageSize))
        };
    }

    decideCandidate(id, decision, actor) {
        if (!['APPROVED', 'REJECTED'].includes(decision)) {
            return { error: 'invalid_decision' };
        }
        const candidate = this.data.candidates.find(item => item.id === id);
        if (!candidate) return { error: 'not_found' };
        if (candidate.status !== 'PENDING') return { error: 'not_pending', candidate };

        const previousData = this.data;
        const updatedCandidate = {
            ...candidate,
            status: decision,
            updatedAt: new Date().toISOString(),
            operatedBy: text(actor, 80) || 'unknown'
        };
        this.data = {
            ...this.data,
            candidates: this.data.candidates.map(item => item.id === id ? updatedCandidate : item),
            operations: [
                ...this.data.operations,
                {
                    actor: updatedCandidate.operatedBy,
                    action: decision === 'APPROVED' ? 'CANDIDATE_APPROVED' : 'CANDIDATE_REJECTED',
                    target: id,
                    beforeState: 'PENDING',
                    afterState: decision,
                    occurredAt: updatedCandidate.updatedAt
                }
            ].slice(-MAX_OPERATIONS)
        };

        try {
            this.save();
        } catch (error) {
            this.data = previousData;
            throw error;
        }
        return { candidate: updatedCandidate };
    }

    getDeliveries({ status = '', page = 1, pageSize = 50 } = {}) {
        const eventsBySourceId = new Map(this.data.events
            .map(event => [event.sourceId, event]));
        const filtered = this.data.deliveries
            .filter(delivery => !status || delivery.status === status)
            .slice()
            .reverse();
        const safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 50));
        const safePage = Math.max(1, Number(page) || 1);
        const start = (safePage - 1) * safePageSize;
        return {
            deliveries: filtered.slice(start, start + safePageSize).map(delivery => {
                const receivedEvent = eventsBySourceId.get(delivery.sourceId);
                return {
                    ...delivery,
                    title: delivery.title || receivedEvent?.title || 'タイトルなし',
                    headline: delivery.headline || receivedEvent?.headline || ''
                };
            }),
            total: filtered.length,
            page: safePage,
            pageSize: safePageSize,
            totalPages: Math.max(1, Math.ceil(filtered.length / safePageSize))
        };
    }

    recordReceived(items) {
        const now = new Date().toISOString();
        const byId = new Map(this.data.events.map(event => [event.id, event]));

        for (const item of items) {
            const event = eventFromItem(item, now);
            if (!event) continue;
            const existing = byId.get(event.id);
            byId.set(event.id, {
                ...existing,
                ...event,
                receivedAt: existing?.receivedAt || event.receivedAt,
                lastSeenAt: now
            });
        }

        this.data.events = [...byId.values()].slice(-MAX_EVENTS);
        this.save();
    }

    recordFeedEntries(entries) {
        const now = new Date().toISOString();
        const byId = new Map(this.data.events.map(event => [event.id, event]));

        for (const entry of entries) {
            const sourceId = text(entry.sourceId, 2000);
            if (!sourceId) continue;
            const regions = inferRegionsFromTitle(entry.title);
            const candidate = {
                sourceId,
                type: text(entry.type, 50),
                title: text(entry.title, 300),
                status: text(entry.status, 50)
            };
            if (isUnrelatedUnsupported(candidate)) {
                byId.delete(sourceId);
                continue;
            }
            const existing = byId.get(sourceId);
            if (existing) {
                existing.title = text(entry.title, 300) || existing.title;
                existing.type = text(entry.type, 50) || existing.type;
                existing.reportDateTime = text(entry.reportDateTime, 100) || existing.reportDateTime;
                if (regions.length > 0) {
                    existing.regions = regions;
                    existing.prefName = displayRegion(regions, existing.prefName);
                }
                existing.lastSeenAt = now;
                continue;
            }
            byId.set(sourceId, {
                id: sourceId,
                sourceId,
                type: text(entry.type, 50) || 'UNKNOWN',
                title: text(entry.title, 300) || 'タイトルなし',
                headline: '',
                prefName: displayRegion(regions),
                regions,
                areas: [],
                reportDateTime: text(entry.reportDateTime, 100),
                receivedAt: now,
                lastSeenAt: now,
                status: text(entry.status, 50) || 'WAITING'
            });
        }

        this.data.events = [...byId.values()].slice(-MAX_EVENTS);
        this.save();
    }

    updateFeedEntry(sourceId, status) {
        const event = this.data.events.find(item => item.sourceId === sourceId);
        if (!event) return;
        event.status = status;
        this.save();
    }

    needsVpwwRegionEnrichment(sourceId) {
        const event = this.data.events.find(item => item.sourceId === sourceId);
        if (!event || event.type !== 'VPWW') return false;
        const hasSpecificRegion = (event.regions || []).some(region =>
            !PREFECTURES.includes(region) && !BROAD_REGIONS.includes(region)
        );
        if (hasSpecificRegion) return false;

        const lastAttempt = Date.parse(event.regionEnrichmentAttemptedAt || '');
        return !Number.isFinite(lastAttempt) || Date.now() - lastAttempt >= 6 * 60 * 60 * 1000;
    }

    updateVpwwRegions(sourceId, item = null) {
        const event = this.data.events.find(record => record.sourceId === sourceId);
        if (!event || event.type !== 'VPWW') return;

        event.regionEnrichmentAttemptedAt = new Date().toISOString();
        const regions = item ? regionsFor(item) : [];
        const specificRegions = regions.filter(region =>
            !PREFECTURES.includes(region) && !BROAD_REGIONS.includes(region)
        );
        const hasExistingSpecificRegion = (event.regions || []).some(region =>
            !PREFECTURES.includes(region) && !BROAD_REGIONS.includes(region)
        );
        const resolvedRegions = specificRegions.length > 0
            ? specificRegions
            : (!hasExistingSpecificRegion ? regions : []);
        if (resolvedRegions.length > 0) {
            event.regions = resolvedRegions;
            event.prefName = displayRegion(resolvedRegions, event.prefName);
        }

        const candidate = this.data.candidates.find(record => record.sourceId === sourceId);
        if (candidate && resolvedRegions.length > 0) {
            candidate.regions = resolvedRegions;
            candidate.prefName = displayRegion(resolvedRegions, candidate.prefName);
            candidate.updatedAt = event.regionEnrichmentAttemptedAt;
        }
        this.save();
    }

    updateFeedEntries(statusBySourceId) {
        const updates = statusBySourceId instanceof Map
            ? statusBySourceId
            : new Map(Object.entries(statusBySourceId));
        if (updates.size === 0) return;

        let changed = false;
        for (const event of this.data.events) {
            const status = updates.get(event.sourceId);
            if (status && event.status !== status) {
                event.status = status;
                changed = true;
            }
        }
        if (changed) this.save();
    }

    setEmergencyStop(enabled, actor) {
        if (this.data.emergencyStopEnabled === enabled) {
            return this.getOverview();
        }

        const previous = this.data;
        this.data = {
            ...this.data,
            emergencyStopEnabled: enabled,
            operations: [
                ...this.data.operations,
                {
                    actor: text(actor, 80) || 'unknown',
                    action: enabled ? 'EMERGENCY_STOP' : 'EMERGENCY_RESUME',
                    occurredAt: new Date().toISOString()
                }
            ].slice(-MAX_OPERATIONS)
        };

        try {
            this.save();
        } catch (error) {
            this.data = previous;
            throw error;
        }

        return this.getOverview();
    }
}
