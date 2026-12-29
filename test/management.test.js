'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ManagementStore } from '../services/managementStore.js';
import { createManagementServer } from '../services/managementServer.js';
import { DiscordService } from '../services/discordService.js';
import { NotificationRouter } from '../services/notificationRouter.js';
import { WarningBatchBuilder } from '../services/warningBatchBuilder.js';
import { ChangedNotificationCache } from '../cache/changedNotificationCache.js';
import { WeatherLatestService } from '../services/weatherLatestService.js';
import { weatherLatestCommand } from '../commands/commandDefinitions.js';
import { CommandService } from '../services/commandService.js';
import { REGIONS } from '../commands/configRegions.js';

function temporaryStore(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jma-management-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    return new ManagementStore(path.join(directory, 'state.json'));
}

async function withServer(t, managementStore, options = {}) {
    const server = createManagementServer({
        managementStore,
        password: 'test-password',
        secureCookies: false,
        ...options
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('stores normalized incoming information and emergency operations across reloads', t => {
    const store = temporaryStore(t);
    store.recordFeedEntries([{
        sourceId: 'https://example.test/entry/unsupported',
        type: 'VGSK50',
        title: '火山に関する対応していない情報',
        status: 'UNSUPPORTED'
    }]);
    store.recordReceived([{
        type: 'VPWW',
        title: '大雨警報',
        headline: '大雨に警戒してください',
        prefName: '東京都',
        reportDateTime: '2026-12-29T00:00:00+09:00',
        url: 'https://example.test/entry/1',
        warningItems: [{ areaName: '千代田区' }]
    }]);

    store.setEmergencyStop(true, '広報担当');
    const restored = new ManagementStore(store.filePath);
    const overview = restored.getOverview();

    assert.equal(overview.emergencyStopEnabled, true);
    assert.equal(overview.eventCount, 2);
    assert.equal(overview.events[0].prefName, '東京都');
    assert.deepEqual(overview.events[0].areas, ['千代田区']);
    assert.equal(overview.events[1].status, 'UNSUPPORTED');
    assert.equal(restored.data.operations[0].actor, '広報担当');
});

test('stores the formatted Discord embed with received event details', t => {
    const store = temporaryStore(t);
    store.recordReceived([{
        type: 'COMMENTARY',
        title: '気象解説情報',
        prefName: '東京都',
        headline: '雨に注意',
        bodyText: '雨が降る見込みです。',
        infoType: '発表',
        areas: [{ name: '東京地方' }],
        infoTags: [],
        reportDateTime: '2026-12-29T00:00:00+09:00',
        url: 'https://example.test/20261229000100_VPZJ51.xml'
    }, {
        type: 'EARLY_WARNING',
        code: 'VPFD60',
        title: '早期注意情報（警報級の可能性）',
        prefName: '東京都',
        infoType: '発表',
        highItems: [{
            areaName: '東京地方',
            element: '大雨の警報級の可能性',
            periods: ['12月29日夜']
        }],
        reportDateTime: '2026-12-29T00:00:00+09:00',
        url: 'https://example.test/20261229000100_VPFD60.xml'
    }]);

    const events = store.getEvents().events;
    const commentaryEvent = events.find(event => event.type === 'COMMENTARY');
    const earlyWarningEvent = events.find(event => event.type === 'EARLY_WARNING');
    assert.match(commentaryEvent.formattedEmbed.title, /気象解説情報/);
    assert.equal(commentaryEvent.formattedEmbed.description, '雨が降る見込みです。');
    assert.equal(commentaryEvent.formattedEmbed.fields[0].name, '対象地域');
    assert.match(earlyWarningEvent.formattedEmbed.fields[0].value, /12月29日夜/);
});

test('aggregates event statuses and applies list filters and pagination', t => {
    const store = temporaryStore(t);
    store.recordFeedEntries([
        {
            sourceId: 'https://example.test/entry/one',
            type: 'VPTI50',
            title: '地震に関する情報',
            status: 'UNSUPPORTED'
        },
        {
            sourceId: 'https://example.test/entry/two',
            type: 'VXKO',
            title: '河川情報',
            status: 'WAITING'
        }
    ]);

    const data = store.data.events;
    data[0].receivedAt = '2026-12-28T10:00:00.000Z';
    data[1].receivedAt = '2026-12-29T10:00:00.000Z';
    store.recordFeedHealth([{
        feedUrl: 'https://example.test/feed.xml',
        ok: false,
        checkedAt: '2026-12-29T10:01:00.000Z',
        error: 'HTTP 503'
    }]);

    const overview = store.getOverview();
    assert.deepEqual(overview.statusCounts, { UNSUPPORTED: 1, WAITING: 1 });
    assert.equal(overview.lastReceivedAt, '2026-12-29T10:00:00.000Z');
    assert.equal(overview.feedHealth[0].error, 'HTTP 503');

    const filtered = store.getEvents({
        type: 'VPTI50',
        from: '2026-12-29',
        query: '地震',
        pageSize: 1
    });
    assert.equal(filtered.total, 0);

    const oneDay = store.getEvents({ from: '2026-12-28', to: '2026-12-28', status: 'UNSUPPORTED' });
    assert.equal(oneDay.total, 1);
    assert.equal(oneDay.events[0].title, '地震に関する情報');
});

test('resolves prefectures from normalized areas and preserves multiple target regions', t => {
    const store = temporaryStore(t);
    store.recordReceived([
        {
            url: 'https://example.test/event/tokyo-area-code',
            type: 'VPWW',
            title: '警報',
            prefName: '対象地域',
            warningItems: [{ areaName: '千代田区', areaCode: '13101' }]
        },
        {
            url: 'https://example.test/event/multiple-prefectures',
            type: 'VPBS50',
            title: '気象情報',
            prefName: '複数府県',
            prefs: ['東京都', '神奈川県'],
            areas: [{ name: '東京地方' }, { name: '神奈川県東部' }]
        }
    ]);

    const tokyo = store.data.events.find(event => event.id.endsWith('tokyo-area-code'));
    const multiple = store.data.events.find(event => event.id.endsWith('multiple-prefectures'));
    assert.equal(tokyo.prefName, '東京都');
    assert.deepEqual(tokyo.regions, ['東京都']);
    assert.equal(multiple.prefName, '複数地域');
    assert.deepEqual(multiple.regions, ['東京都', '神奈川県']);
});

test('enriches processed VPWW events with XML regions without rebuilding a notification batch', async t => {
    const store = temporaryStore(t);
    const sourceId = 'https://example.test/data/20261229000100_VPWW56.xml';
    const entry = {
        id: sourceId,
        title: '気象警報・注意報',
        updated: '2026-12-29T00:00:00+09:00'
    };
    const parsedDetail = {
        Report: {
            Head: {
                Title: '宗谷地方気象警報・注意報',
                Headline: {
                    Text: '宗谷地方に警報を発表しています。',
                    Information: [{
                        '@_type': '気象警報・注意報（府県予報区等）',
                        Item: {
                            Areas: {
                                Area: { Name: '宗谷地方', Code: '011000' }
                            }
                        }
                    }]
                }
            },
            Body: {
                Warning: [{
                    '@_type': '気象警報・注意報（市町村等）',
                    Item: [{
                        Area: { Name: '稚内市', Code: '0121400' },
                        Kind: [{
                            Name: '大雨警報',
                            Code: '03',
                            Status: '発表'
                        }]
                    }]
                }]
            }
        }
    };
    store.recordFeedEntries([{
        sourceId,
        type: 'VPWW',
        title: entry.title,
        status: 'ALREADY_PROCESSED'
    }]);

    let fetchCount = 0;
    const builder = new WarningBatchBuilder({
        async fetchEntries() { return [entry]; },
        async fetchDocument() {
            fetchCount += 1;
            return parsedDetail;
        }
    }, { has: () => true }, store);

    const batch = await builder.build();
    assert.deepEqual(batch, []);
    assert.equal(fetchCount, 1);
    assert.deepEqual(store.data.events[0].regions, ['宗谷地方']);
    assert.equal(store.data.events[0].prefName, '宗谷地方');
    assert.equal(store.needsVpwwRegionEnrichment(sourceId), false);

    await builder.build();
    assert.equal(fetchCount, 1);
});

test('enriches processed VPWW events with prefecture names from XML', t => {
    const store = temporaryStore(t);
    const sourceId = 'https://example.test/data/20261229000100_VPWW55.xml';
    store.recordFeedEntries([{
        sourceId,
        type: 'VPWW',
        title: '気象警報・注意報',
        status: 'ALREADY_PROCESSED'
    }]);

    store.updateVpwwRegions(sourceId, { regions: ['島根県'] });

    assert.deepEqual(store.data.events[0].regions, ['島根県']);
    assert.equal(store.data.events[0].prefName, '島根県');
});

test('keeps unsupported volcano and earthquake entries but removes unrelated unsupported entries', t => {
    const store = temporaryStore(t);
    store.recordFeedEntries([
        {
            sourceId: 'https://example.test/data/20261229000100_unknown_VXXX99.xml',
            type: 'VXXX99',
            title: '対応していない情報',
            status: 'UNSUPPORTED'
        },
        {
            sourceId: 'https://example.test/data/20261229000200_unknown_VGSK50.xml',
            type: 'VGSK50',
            title: '火山の状況に関する情報',
            status: 'UNSUPPORTED'
        },
        {
            sourceId: 'https://example.test/data/20261229000300_unknown_VXXX98.xml',
            type: 'VXXX98',
            title: '震度に関する情報',
            status: 'UNSUPPORTED'
        }
    ]);

    assert.deepEqual(store.data.events.map(event => event.type), ['VGSK50', 'VXXX98']);
    assert.equal(store.getOverview().statusCounts.UNSUPPORTED, 2);

    store.data.events.push({
        id: 'legacy-unrelated',
        sourceId: 'https://example.test/legacy',
        type: 'UNKNOWN',
        title: '古い未対応情報',
        headline: '',
        prefName: '地域未判定',
        areas: [],
        receivedAt: '2026-12-29T00:00:00.000Z',
        status: 'UNSUPPORTED'
    });
    store.save();

    const restored = new ManagementStore(store.filePath);
    assert.equal(restored.data.events.some(event => event.id === 'legacy-unrelated'), false);
    const savedAgain = JSON.parse(fs.readFileSync(store.filePath, 'utf8'));
    assert.equal(savedAgain.events.some(event => event.id === 'legacy-unrelated'), false);
});

test('records Discord delivery results with pagination and status filters', t => {
    const store = temporaryStore(t);
    store.recordReceived([{
        url: 'https://example.test/event/2',
        type: 'VPWW',
        title: '河川情報',
        headline: '河川水位が上昇しています',
        prefName: '東京都'
    }]);
    store.recordDelivery({
        sourceId: 'https://example.test/event/1',
        type: 'VPWW',
        title: '大雨警報',
        headline: '大雨に警戒してください',
        channelId: 'channel-1',
        destination: '通常通知',
        status: 'FAILED',
        attemptedAt: '2026-12-29T00:01:00Z',
        messagesSent: 0,
        messageCount: 1,
        error: 'Missing Permissions'
    });
    store.recordDelivery({
        sourceId: 'https://example.test/event/2',
        type: 'VXKO',
        title: '通知結果側のタイトル',
        headline: '通知結果側のheadline',
        channelId: 'channel-2',
        destination: '全体重要通知',
        status: 'SENT',
        attemptedAt: '2026-12-29T00:02:00Z',
        messagesSent: 1,
        messageCount: 1
    });

    assert.deepEqual(store.getOverview().deliveryCounts, { FAILED: 1, SENT: 1 });
    const failures = store.getDeliveries({ status: 'FAILED', page: 1, pageSize: 1 });
    assert.equal(failures.total, 1);
    assert.equal(failures.deliveries[0].error, 'Missing Permissions');
    assert.equal(failures.deliveries[0].headline, '大雨に警戒してください');
    assert.equal(store.getDeliveries({ page: 1, pageSize: 1 }).totalPages, 2);
    const latestDelivery = store.getDeliveries({ page: 1, pageSize: 1 }).deliveries[0];
    assert.equal(latestDelivery.title, '通知結果側のタイトル');
    assert.equal(latestDelivery.headline, '通知結果側のheadline');

    const restored = new ManagementStore(store.filePath);
    assert.equal(restored.getDeliveries().deliveries.length, 2);
});

test('creates stable publication candidates and records one-way approval decisions', t => {
    const store = temporaryStore(t);
    const item = {
        url: 'https://example.test/event/publication-1',
        type: 'VPWW',
        title: '大雨警報',
        headline: '大雨に警戒してください',
        prefName: '東京都',
        warningItems: [{ areaName: '千代田区' }],
        maxRank: 'HIGH',
        reportDateTime: '2026-12-29T00:00:00Z'
    };

    store.recordCandidates([item]);
    store.recordCandidates([item]);
    const pending = store.getCandidates({ status: 'PENDING' });
    assert.equal(pending.total, 1);
    assert.equal(pending.candidates[0].severity, 'HIGH');
    assert.deepEqual(pending.candidates[0].areas, ['千代田区']);
    assert.ok(pending.candidates[0].formattedEmbed);
    assert.equal(store.getOverview().candidateCounts.PENDING, 1);

    const approved = store.decideCandidate(pending.candidates[0].id, 'APPROVED', '広報担当');
    assert.equal(approved.candidate.status, 'APPROVED');
    assert.equal(store.getOverview().candidateCounts.PENDING || 0, 0);
    assert.equal(store.data.operations.at(-1).action, 'CANDIDATE_APPROVED');
    assert.equal(store.data.operations.at(-1).actor, '広報担当');
    assert.equal(store.decideCandidate(pending.candidates[0].id, 'REJECTED', '広報担当').error, 'not_pending');

    const restored = new ManagementStore(store.filePath);
    assert.equal(restored.getCandidates({ status: 'APPROVED' }).total, 1);
});

test('stores formatted EarlyWarning content for candidate details', t => {
    const store = temporaryStore(t);
    store.recordCandidates([{
        url: 'https://example.test/data/20261228115603_0_VPFD61_060000.xml',
        type: 'EARLY_WARNING',
        code: 'VPFD61',
        title: '山形県早期注意情報（明後日まで）',
        prefName: '山形県',
        infoType: '発表',
        reportDateTime: '2026-12-28T21:00:00+09:00',
        highItems: [{
            areaName: '山形県',
            element: '大雪',
            periods: ['12月30日夜']
        }]
    }]);

    const candidate = store.getCandidates().candidates[0];
    assert.equal(candidate.type, 'EARLY_WARNING');
    assert.match(candidate.formattedEmbed.fields[0].value, /12月30日夜/);
    assert.deepEqual(candidate.highItems[0].periods, ['12月30日夜']);
});

test('offers general commentary directly and fetches only national commentary documents', async () => {
    const globalEntry = {
        id: 'https://example.test/data/20261228064027_0_VPZJ51_010000.xml',
        title: '全般気象解説情報',
        updated: '2026-12-28T06:40:27Z'
    };
    const regionalEntry = {
        id: 'https://example.test/data/20261228064028_0_VPCJ51_130000.xml',
        title: '気象解説情報',
        updated: '2026-12-28T06:40:28Z'
    };
    const fetched = [];
    const service = new WeatherLatestService({
        fetchEntries: async () => [globalEntry, regionalEntry],
        fetchDocument: async url => {
            fetched.push(url);
            return {
                Report: {
                    Head: {
                        Title: url === globalEntry.id ? '全般気象解説情報' : '東京都気象解説情報',
                        Headline: { Text: '解説見出し' },
                        ReportDateTime: '2026-12-28T06:40:27Z'
                    },
                    Body: { Comment: { Text: '全国の気象状況を解説します。' } }
                }
            };
        }
    }, null);

    const embeds = await service.getLatest('commentary_general', '');
    const options = weatherLatestCommand.toJSON().options;
    const categories = options.find(option => option.name === 'category').choices;
    const prefecture = options.find(option => option.name === 'prefecture');

    assert.equal(embeds.length, 1);
    assert.match(embeds[0].toJSON().title, /全般気象解説情報/);
    assert.deepEqual(fetched, [globalEntry.id]);
    assert.ok(categories.some(choice => choice.value === 'commentary_general'));
    assert.equal(prefecture.required, false);
    assert.equal(categories.length <= 25, true);
});

test('all prefectures remain searchable despite the 25-choice autocomplete limit', async () => {
    const service = new CommandService({});
    const prefectures = REGIONS.flatMap(region => region.prefs);

    for (const prefecture of prefectures) {
        let choices = [];
        await service.handleAutocomplete({
            commandName: 'weather-latest',
            options: { getFocused: () => prefecture },
            respond: async results => { choices = results; }
        });

        assert.ok(choices.some(choice => choice.value === prefecture), prefecture);
        assert.ok(choices.length <= 25);
    }
});

test('DiscordService reports successful chunks and partial send failures', async () => {
    let sendCount = 0;
    const service = new DiscordService({
        channels: {
            fetch: async () => ({
                send: async () => {
                    sendCount += 1;
                    if (sendCount === 2) throw new Error('Missing Permissions');
                }
            })
        }
    }, 1);

    const result = await service.sendEmbeds('channel-1', [{}, {}]);
    assert.equal(result.status, 'FAILED');
    assert.equal(result.messagesSent, 1);
    assert.equal(result.messageCount, 2);
    assert.equal(result.error, 'Missing Permissions');

    const successService = new DiscordService({
        channels: { fetch: async () => ({ send: async () => {} }) }
    });
    assert.deepEqual(await successService.sendEmbeds('channel-1', [{}]), {
        status: 'SENT',
        messagesSent: 1,
        messageCount: 1,
        error: ''
    });
});

test('records feed entries even when their product type has no handler', async t => {
    const store = temporaryStore(t);
    const builder = new WarningBatchBuilder({
        fetchEntries: async () => [{
            id: 'https://example.test/data/20261229000100_unknown_VXXX99.xml',
            title: '火山に関する新しい形式の電文',
            updated: '2026-12-29T00:01:00Z'
        }],
        fetchDocument: async () => {
            throw new Error('Unsupported entries should not be fetched');
        }
    }, { has: () => false, add: () => {} }, store);

    assert.deepEqual(await builder.build(), []);
    const event = store.getOverview().events[0];
    assert.equal(event.type, 'VXXX99');
    assert.equal(event.title, '火山に関する新しい形式の電文');
    assert.equal(event.prefName, '地域未判定');
    assert.equal(event.status, 'UNSUPPORTED');

    store.recordFeedEntries([{
        sourceId: 'https://example.test/data/20261229000200_unknown_VXXX97.xml',
        type: 'VXXX97',
        title: '東京都に関する火山情報',
        status: 'UNSUPPORTED'
    }]);
    const titleResolved = store.data.events.find(item => item.type === 'VXXX97');
    assert.equal(titleResolved.prefName, '東京都');
    assert.deepEqual(titleResolved.regions, ['東京都']);
});

test('requires authentication and same-origin requests for emergency controls', async t => {
    const store = temporaryStore(t);
    store.recordDelivery({
        type: 'VPWW',
        title: '大雨警報',
        channelId: 'channel-1',
        status: 'FAILED',
        error: 'Missing Permissions'
    });
    store.recordCandidates([{
        url: 'https://example.test/event/candidate-api',
        type: 'VPWW',
        title: 'API承認テスト',
        prefName: '全国'
    }]);
    const baseUrl = await withServer(t, store);

    const dashboard = await fetch(baseUrl);
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /受信情報一覧/);
    assert.equal(dashboard.headers.get('content-security-policy')?.includes("script-src 'self'"), true);

    const anonymous = await fetch(`${baseUrl}/api/management/overview`);
    assert.equal(anonymous.status, 401);

    const invalidLogin = await fetch(`${baseUrl}/api/management/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'null'
    });
    assert.equal(invalidLogin.status, 400);

    const login = await fetch(`${baseUrl}/api/management/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: 'test-password' })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];

    const denied = await fetch(`${baseUrl}/api/management/emergency-stop`, {
        method: 'POST',
        headers: { Cookie: cookie }
    });
    assert.equal(denied.status, 403);
    assert.equal(store.isEmergencyStopEnabled(), false);

    const stopped = await fetch(`${baseUrl}/api/management/emergency-stop`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: baseUrl }
    });
    assert.equal(stopped.status, 200);
    assert.equal(store.isEmergencyStopEnabled(), true);

    const invalidDate = await fetch(`${baseUrl}/api/management/events?from=yesterday`, {
        headers: { Cookie: cookie }
    });
    assert.equal(invalidDate.status, 400);

    const eventList = await fetch(`${baseUrl}/api/management/events?page=0`, {
        headers: { Cookie: cookie }
    });
    assert.equal(eventList.status, 400);

    const failures = await fetch(`${baseUrl}/api/management/deliveries?status=FAILED`, {
        headers: { Cookie: cookie }
    });
    assert.equal(failures.status, 200);
    assert.equal((await failures.json()).deliveries[0].error, 'Missing Permissions');
    const invalidDeliveryStatus = await fetch(`${baseUrl}/api/management/deliveries?status=UNKNOWN`, {
        headers: { Cookie: cookie }
    });
    assert.equal(invalidDeliveryStatus.status, 400);

    const candidates = await fetch(`${baseUrl}/api/management/candidates?status=PENDING`, {
        headers: { Cookie: cookie }
    });
    assert.equal(candidates.status, 200);
    const candidateId = (await candidates.json()).candidates[0].id;
    const approvedCandidate = await fetch(
        `${baseUrl}/api/management/candidates/${candidateId}/approve`,
        { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}' }
    );
    assert.equal(approvedCandidate.status, 200);
    assert.equal((await approvedCandidate.json()).candidate.status, 'APPROVED');
    const duplicateDecision = await fetch(
        `${baseUrl}/api/management/candidates/${candidateId}/reject`,
        { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}' }
    );
    assert.equal(duplicateDecision.status, 409);

    const logout = await fetch(`${baseUrl}/api/management/logout`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: baseUrl }
    });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${baseUrl}/api/management/overview`, {
        headers: { Cookie: cookie }
    });
    assert.equal(afterLogout.status, 401);
});

test('rejects password login over plain HTTP when Secure cookies are enabled', async t => {
    const baseUrl = await withServer(t, temporaryStore(t), { secureCookies: true });
    const response = await fetch(`${baseUrl}/api/management/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: 'test-password' })
    });

    assert.equal(response.status, 426);
});

test('emergency stop blocks Discord embeds at the send boundary', async t => {
    const store = temporaryStore(t);
    const sent = [];
    const router = new NotificationRouter({
        activeCache: {},
        guildConfigStore: {},
        channelConfig: {},
        managementStore: store,
        discordService: {
            sendEmbeds: async (...args) => {
                sent.push(args);
                return { status: 'SENT', messagesSent: 1, messageCount: 1, error: '' };
            }
        }
    });

    store.setEmergencyStop(true, 'operator');
    const blocked = await router.sendEmbeds('channel-1', [{ title: 'test' }], {
        url: 'https://example.test/event/1',
        type: 'VPWW',
        title: '大雨警報',
        headline: '大雨に警戒してください'
    }, '通常通知');
    assert.equal(sent.length, 0);
    assert.equal(blocked.status, 'STOPPED');
    assert.equal(store.getDeliveries().deliveries[0].status, 'STOPPED');
    assert.equal(store.getDeliveries().deliveries[0].headline, '大雨に警戒してください');

    store.setEmergencyStop(false, 'operator');
    const delivered = await router.sendEmbeds('channel-1', [{ title: 'test' }], {
        url: 'https://example.test/event/1',
        type: 'VPWW',
        title: '大雨警報',
        headline: '大雨に警戒してください'
    }, '通常通知');
    assert.equal(sent.length, 1);
    assert.equal(delivered.status, 'SENT');
    assert.equal(store.getDeliveries().deliveries[0].status, 'SENT');
});

test('suppresses identical Commentary notifications and sends content changes', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jma-changes-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const sent = [];
    const router = new NotificationRouter({
        activeCache: {},
        guildConfigStore: {
            getAllRoutes: () => [
                { type: 'COMMENTARY', channelId: 'channel-1', mode: 'details' },
                { type: 'EARLY_WARNING', channelId: 'channel-2', mode: 'normal' }
            ]
        },
        channelConfig: {},
        changedNotificationCache: new ChangedNotificationCache(path.join(directory, 'changes.json')),
        discordService: {
            sendEmbeds: async (channelId, embeds) => {
                sent.push({ channelId, embeds });
                return { status: 'SENT', messagesSent: 1, messageCount: 1, error: '' };
            }
        }
    });
    const commentary = {
        type: 'COMMENTARY',
        code: 'VPZJ51',
        title: '気象解説情報',
        prefName: '東京都',
        headline: '雨に注意',
        bodyText: '雨が降る見込みです。',
        infoType: '発表',
        areas: [{ name: '東京地方' }],
        infoTags: [],
        url: 'https://example.test/20261229000100_VPZJ51.xml'
    };
    const earlyWarning = {
        type: 'EARLY_WARNING',
        code: 'VPFD60',
        title: '早期注意情報（警報級の可能性）',
        prefName: '東京都',
        infoType: '発表',
        highItems: [{ areaName: '東京地方', element: '大雨', periods: ['12月29日夜'] }],
        url: 'https://example.test/20261229000100_VPFD60.xml'
    };

    await router.route([commentary]);
    await router.route([{ ...commentary, url: 'https://example.test/20261229000200_VPZJ51.xml' }]);
    await router.route([{ ...commentary, bodyText: '雨が強まる見込みです。' }]);
    await router.route([earlyWarning]);
    await router.route([{ ...earlyWarning, url: 'https://example.test/20261229000200_VPFD60.xml' }]);
    await router.route([{
        ...earlyWarning,
        highItems: [{ areaName: '東京地方', element: '大雨', periods: ['12月30日朝'] }]
    }]);

    assert.equal(sent.length, 4);
    assert.equal(sent[0].channelId, 'channel-1');
    assert.equal(sent[2].channelId, 'channel-2');
});
