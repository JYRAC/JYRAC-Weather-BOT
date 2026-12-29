'use strict';

const loginPanel = document.querySelector('#login-panel');
const dashboard = document.querySelector('#dashboard');
const eventsBody = document.querySelector('#events-body');
const typeFilter = document.querySelector('#type-filter');
const statusFilter = document.querySelector('#status-filter');
const searchFilter = document.querySelector('#search-filter');
const fromFilter = document.querySelector('#from-filter');
const toFilter = document.querySelector('#to-filter');
let events = [];
let candidateItems = [];
let currentPage = 1;
let totalPages = 1;
let deliveryPage = 1;
let deliveryTotalPages = 1;
let candidatePage = 1;
let candidateTotalPages = 1;
const statusLabels = {
    WAITING: '対応待ち',
    UNSUPPORTED: '未対応種別',
    ALREADY_PROCESSED: '処理済み',
    FETCH_FAILED: '取得失敗',
    UNPARSED: '内容なし',
    HANDLER_ERROR: '解析失敗',
    PARSED: '解析済み'
};
const deliveryStatusLabels = {
    SENT: '送信成功',
    FAILED: '失敗',
    STOPPED: '緊急停止で未送信'
};
const candidateStatusLabels = {
    PENDING: '承認待ち',
    APPROVED: '承認済み',
    REJECTED: '却下'
};

async function api(path, options = {}) {
    const response = await fetch(path, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers }
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'リクエストに失敗しました。');
    return result;
}

function formatDate(value) {
    if (!value) return '未受信';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ja-JP');
}

function escapeText(value) {
    return String(value || '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function renderEvents() {
    eventsBody.innerHTML = events.map(event => `
        <tr>
            <td>${escapeText(formatDate(event.receivedAt))}</td>
            <td><span class="type-chip">${escapeText(event.type)}</span></td>
            <td class="information">
                <strong>${escapeText(event.title)}</strong>
            </td>
            <td class="information"><span>${escapeText(event.headline || '詳細なし')}</span></td>
            <td><span class="status-chip status-${escapeText(event.status)}">${escapeText(statusLabels[event.status] || event.status)}</span></td>
            <td><button class="details-button secondary" data-event-id="${escapeText(event.id)}">詳細</button></td>
        </tr>
    `).join('');
    document.querySelector('#empty-state').hidden = events.length !== 0;
    document.querySelector('#page-label').textContent = `${currentPage} / ${totalPages}`;
    document.querySelector('#previous-page').disabled = currentPage <= 1;
    document.querySelector('#next-page').disabled = currentPage >= totalPages;
}

function renderStatusSummary(counts) {
    const summary = document.querySelector('#status-summary');
    const knownStatuses = Object.keys(statusLabels);
    const statuses = [...new Set([...knownStatuses, ...Object.keys(counts || {})])]
        .filter(status => counts?.[status]);
    summary.innerHTML = statuses.map(status => `
        <button class="status-card ${statusFilter.value === status ? 'selected' : ''}"
            data-status="${escapeText(status)}">
            <span>${escapeText(statusLabels[status] || status)}</span>
            <strong>${Number(counts[status])}</strong>
        </button>
    `).join('');
}

function renderFeedHealth(feeds) {
    const health = document.querySelector('#feed-health');
    const checkedAt = feeds.reduce((latest, feed) =>
        !latest || feed.checkedAt > latest ? feed.checkedAt : latest, '');
    document.querySelector('#feed-checked-at').textContent =
        checkedAt ? `最終確認: ${formatDate(checkedAt)}` : 'まだ取得確認がありません';
    health.innerHTML = feeds.length ? feeds.map(feed => `
        <article class="feed-item ${feed.ok ? 'feed-ok' : 'feed-error'}">
            <span class="feed-indicator" aria-hidden="true"></span>
            <div>
                <strong>${escapeText(feed.ok ? '正常' : '取得エラー')}</strong>
                <span>${escapeText(feed.feedUrl)}</span>
                ${feed.error ? `<span class="feed-error-message">${escapeText(feed.error)}</span>` : ''}
                ${feed.ok ? `<span>${Number(feed.entryCount || 0)}件を確認</span>` : ''}
            </div>
        </article>
    `).join('') : '<p class="muted">まだ取得結果がありません。</p>';
}

function renderDeliveries(deliveries) {
    const body = document.querySelector('#deliveries-body');
    body.innerHTML = deliveries.map(delivery => `
        <tr>
            <td>${escapeText(formatDate(delivery.attemptedAt))}</td>
            <td><span class="type-chip">${escapeText(delivery.type)}</span></td>
            <td class="information"><strong>${escapeText(delivery.title)}</strong></td>
            <td class="information"><span>${escapeText(delivery.headline || '詳細なし')}</span></td>
            <td class="delivery-target">${escapeText(delivery.destination)}<span>${escapeText(delivery.channelId)}</span></td>
            <td>
                <span class="status-chip delivery-${escapeText(delivery.status)}">${escapeText(deliveryStatusLabels[delivery.status] || delivery.status)}</span>
                ${delivery.error ? `<span class="delivery-error">${escapeText(delivery.error)}</span>` : ''}
            </td>
            <td>${Number(delivery.messagesSent)}/${Number(delivery.messageCount)}</td>
        </tr>
    `).join('');
    document.querySelector('#deliveries-empty').hidden = deliveries.length !== 0;
    document.querySelector('#delivery-page-label').textContent = `${deliveryPage} / ${deliveryTotalPages}`;
    document.querySelector('#delivery-previous').disabled = deliveryPage <= 1;
    document.querySelector('#delivery-next').disabled = deliveryPage >= deliveryTotalPages;
}

function renderCandidates(candidates) {
    candidateItems = candidates;
    const body = document.querySelector('#candidates-body');
    body.innerHTML = candidates.map(candidate => `
        <tr>
            <td>${escapeText(formatDate(candidate.createdAt))}</td>
            <td class="information">
                <strong>${escapeText(candidate.title)}</strong>
                ${candidate.reportDateTime ? `<span>発表: ${escapeText(candidate.reportDateTime)}</span>` : ''}
            </td>
            <td><span class="type-chip">${escapeText(candidate.type)}</span><span class="candidate-rank">${escapeText(candidate.severity)}</span></td>
            <td class="information"><span>${escapeText(candidate.headline || '詳細なし')}</span></td>
            <td><span class="status-chip candidate-${escapeText(candidate.status)}">${escapeText(candidateStatusLabels[candidate.status] || candidate.status)}</span></td>
            <td class="candidate-actions">
                <button class="secondary details-button candidate-action" data-candidate-detail-id="${escapeText(candidate.id)}">詳細</button>
                ${candidate.status === 'PENDING' ? `
                    <button class="primary candidate-action" data-candidate-id="${escapeText(candidate.id)}" data-decision="approve">承認</button>
                    <button class="danger candidate-action" data-candidate-id="${escapeText(candidate.id)}" data-decision="reject">却下</button>
                ` : `<span class="muted">${escapeText(candidate.operatedBy || '')}</span>`}
            </td>
        </tr>
    `).join('');
    document.querySelector('#candidates-empty').hidden = candidates.length !== 0;
    document.querySelector('#candidate-page-label').textContent = `${candidatePage} / ${candidateTotalPages}`;
    document.querySelector('#candidate-previous').disabled = candidatePage <= 1;
    document.querySelector('#candidate-next').disabled = candidatePage >= candidateTotalPages;
}

function renderOverview(data) {
    document.querySelector('#connection-status').textContent = `接続中 · ${data.actor}`;
    document.querySelector('#logout-button').hidden = false;
    document.querySelector('#automation-state').textContent = data.emergencyStopEnabled ? '緊急停止中' : '稼働中';
    document.querySelector('#event-count').textContent = String(data.eventCount);
    document.querySelector('#last-received').textContent = formatDate(data.lastReceivedAt);
    document.querySelector('#delivery-failures').textContent = String(data.deliveryCounts?.FAILED || 0);
    document.querySelector('#candidate-pending').textContent = String(data.candidateCounts?.PENDING || 0);
    document.querySelector('#stop-banner').hidden = !data.emergencyStopEnabled;
    document.querySelector('#stop-button').hidden = data.emergencyStopEnabled;
    document.querySelector('#resume-button').hidden = !data.emergencyStopEnabled;

    const selectedType = typeFilter.value;
    const types = Object.keys(data.typeCounts || {}).sort();
    typeFilter.innerHTML = '<option value="">すべて</option>'
        + types.map(type => `<option value="${escapeText(type)}">${escapeText(type)}</option>`).join('');
    typeFilter.value = types.includes(selectedType) ? selectedType : '';
    renderStatusSummary(data.statusCounts || {});
    renderFeedHealth(data.feedHealth || []);
}

async function loadEvents() {
    const params = new URLSearchParams({ page: String(currentPage) });
    if (typeFilter.value) params.set('type', typeFilter.value);
    if (statusFilter.value) params.set('status', statusFilter.value);
    if (fromFilter.value) params.set('from', fromFilter.value);
    if (toFilter.value) params.set('to', toFilter.value);
    if (searchFilter.value.trim()) params.set('q', searchFilter.value.trim());

    const result = await api(`/api/management/events?${params}`);
    events = result.events;
    totalPages = result.totalPages;
    document.querySelector('#result-count').textContent = `${result.total}件`;
    renderEvents();
}

async function loadDeliveries() {
    const params = new URLSearchParams({ page: String(deliveryPage) });
    if (document.querySelector('#delivery-filter').value) {
        params.set('status', document.querySelector('#delivery-filter').value);
    }
    const result = await api(`/api/management/deliveries?${params}`);
    deliveryTotalPages = result.totalPages;
    document.querySelector('#delivery-count').textContent = `${result.total}件`;
    renderDeliveries(result.deliveries);
}

async function loadCandidates() {
    const params = new URLSearchParams({ page: String(candidatePage) });
    const status = document.querySelector('#candidate-filter').value;
    if (status) params.set('status', status);
    const result = await api(`/api/management/candidates?${params}`);
    candidateTotalPages = result.totalPages;
    document.querySelector('#candidate-count').textContent = `${result.total}件`;
    renderCandidates(result.candidates);
}

async function loadOverview() {
    try {
        const data = await api('/api/management/overview');
        loginPanel.hidden = true;
        dashboard.hidden = false;
        document.querySelector('#dashboard-error').textContent = '';
        renderOverview(data);
        await Promise.all([loadEvents(), loadDeliveries(), loadCandidates()]);
    } catch (error) {
        if (error.message === 'ログインしてください。') {
            dashboard.hidden = true;
            loginPanel.hidden = false;
            document.querySelector('#logout-button').hidden = true;
            document.querySelector('#connection-status').textContent = '未ログイン';
            return;
        }
        document.querySelector('#dashboard-error').textContent = error.message;
    }
}

document.querySelector('#login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const errorNode = document.querySelector('#login-error');
    errorNode.textContent = '';
    try {
        await api('/api/management/login', {
            method: 'POST',
            body: JSON.stringify({
                username: form.get('username'),
                password: form.get('password')
            })
        });
        formElement.reset();
        await loadOverview();
    } catch (error) {
        errorNode.textContent = error.message;
    }
});

async function changeEmergencyState(path, message) {
    if (!window.confirm(message)) return;
    try {
        await api(path, { method: 'POST', body: '{}' });
        await loadOverview();
    } catch (error) {
        document.querySelector('#dashboard-error').textContent = error.message;
    }
}

document.querySelector('#stop-button').addEventListener('click', () =>
    changeEmergencyState('/api/management/emergency-stop', 'すべての気象情報Discord自動通知を停止しますか？')
);
document.querySelector('#resume-button').addEventListener('click', () =>
    changeEmergencyState('/api/management/emergency-resume', '気象情報Discord自動通知を再開しますか？')
);
document.querySelector('#refresh-button').addEventListener('click', loadOverview);
document.querySelector('#events-body').addEventListener('click', event => {
    const button = event.target.closest('[data-event-id]');
    if (!button) return;
    const item = events.find(candidate => candidate.id === button.dataset.eventId);
    if (item) showEventDetails(item);
});
document.querySelector('#status-summary').addEventListener('click', event => {
    const button = event.target.closest('[data-status]');
    if (!button) return;
    statusFilter.value = statusFilter.value === button.dataset.status ? '' : button.dataset.status;
    currentPage = 1;
    loadEvents().catch(showDashboardError);
});
document.querySelector('#previous-page').addEventListener('click', () => {
    currentPage = Math.max(1, currentPage - 1);
    loadEvents().catch(showDashboardError);
});
document.querySelector('#next-page').addEventListener('click', () => {
    currentPage = Math.min(totalPages, currentPage + 1);
    loadEvents().catch(showDashboardError);
});
document.querySelector('#delivery-filter').addEventListener('change', () => {
    deliveryPage = 1;
    loadDeliveries().catch(showDashboardError);
});
document.querySelector('#delivery-previous').addEventListener('click', () => {
    deliveryPage = Math.max(1, deliveryPage - 1);
    loadDeliveries().catch(showDashboardError);
});
document.querySelector('#delivery-next').addEventListener('click', () => {
    deliveryPage = Math.min(deliveryTotalPages, deliveryPage + 1);
    loadDeliveries().catch(showDashboardError);
});
document.querySelector('#candidate-filter').addEventListener('change', () => {
    candidatePage = 1;
    loadCandidates().catch(showDashboardError);
});
document.querySelector('#candidate-previous').addEventListener('click', () => {
    candidatePage = Math.max(1, candidatePage - 1);
    loadCandidates().catch(showDashboardError);
});
document.querySelector('#candidate-next').addEventListener('click', () => {
    candidatePage = Math.min(candidateTotalPages, candidatePage + 1);
    loadCandidates().catch(showDashboardError);
});
document.querySelector('#candidates-body').addEventListener('click', async event => {
    const detailButton = event.target.closest('[data-candidate-detail-id]');
    if (detailButton) {
        const candidate = candidateItems.find(item => item.id === detailButton.dataset.candidateDetailId);
        if (candidate) showCandidateDetails(candidate);
        return;
    }
    const button = event.target.closest('[data-candidate-id]');
    if (!button) return;
    const approve = button.dataset.decision === 'approve';
    const prompt = approve
        ? 'この候補を承認済みにしますか？（実際の投稿は行われません）'
        : 'この候補を却下しますか？';
    if (!window.confirm(prompt)) return;
    button.disabled = true;
    try {
        await api(`/api/management/candidates/${button.dataset.candidateId}/${approve ? 'approve' : 'reject'}`, {
            method: 'POST',
            body: '{}'
        });
        await loadOverview();
    } catch (error) {
        showDashboardError(error);
        button.disabled = false;
    }
});
document.querySelector('#close-details').addEventListener('click', () =>
    document.querySelector('#event-details').close()
);
document.querySelector('#logout-button').addEventListener('click', async () => {
    try {
        await api('/api/management/logout', { method: 'POST', body: '{}' });
    } catch (error) {
        document.querySelector('#dashboard-error').textContent = error.message;
        return;
    }
    dashboard.hidden = true;
    loginPanel.hidden = false;
    document.querySelector('#logout-button').hidden = true;
});
for (const filter of [typeFilter, statusFilter, fromFilter, toFilter]) {
    filter.addEventListener('change', () => {
        currentPage = 1;
        loadEvents().catch(showDashboardError);
    });
}
searchFilter.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        currentPage = 1;
        loadEvents().catch(showDashboardError);
    }
});

loadOverview();
window.setInterval(() => loadOverview().catch(showDashboardError), 30_000);

function showEventDetails(item) {
    const fields = [
        ['種別', item.type],
        ['処理状態', statusLabels[item.status] || item.status],
        ['受信時刻', formatDate(item.receivedAt)],
        ['最終確認', formatDate(item.lastSeenAt)],
        ['発表時刻', item.reportDateTime || '不明'],
        ['Description', item.headline || '詳細なし']
    ];
    showDetails(item.title, fields, item.formattedEmbed, item.sourceId);
}

function showCandidateDetails(candidate) {
    const fields = [
        ['種別', candidate.type],
        ['コード', candidate.code || '不明'],
        ['候補状態', candidateStatusLabels[candidate.status] || candidate.status],
        ['重要度', candidate.severity || '未分類'],
        ['情報種別', candidate.infoType || '不明'],
        ['発表時刻', candidate.reportDateTime || '不明'],
        ['対象地域', (candidate.areas || []).join('、') || '不明'],
        ...(candidate.type === 'EARLY_WARNING'
            ? [['警報級の可能性', candidate.highItems?.length
                ? candidate.highItems.map(item => `${item.areaName}: ${item.element}${item.periods?.length ? `（${item.periods.join('、')}）` : ''}`).join('\n')
                : '高の対象なし']]
            : []),
        ['概要', candidate.headline || '詳細なし']
    ];
    showDetails(candidate.title, fields, candidate.formattedEmbed, candidate.sourceId);
}

function showDetails(title, fields, formattedEmbed, sourceId) {
    const detailContent = document.querySelector('#detail-content');
    detailContent.replaceChildren();
    for (const [label, value] of fields) {
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        description.textContent = value;
        detailContent.append(term, description);
    }
    const preview = document.querySelector('#formatted-preview');
    const embedPreview = document.querySelector('#formatted-embed');
    embedPreview.replaceChildren();
    const embed = formattedEmbed;
    preview.hidden = !embed;
    if (embed) {
        const color = Number.isInteger(embed.color)
            ? `#${embed.color.toString(16).padStart(6, '0').slice(-6)}`
            : '#5865f2';
        embedPreview.style.borderLeftColor = color;
        if (embed.title) {
            const title = document.createElement('h4');
            title.textContent = embed.title;
            embedPreview.append(title);
        }
        if (embed.description) {
            const description = document.createElement('p');
            description.textContent = embed.description;
            embedPreview.append(description);
        }
        for (const field of embed.fields || []) {
            const fieldNode = document.createElement('div');
            fieldNode.className = 'formatted-embed-field';
            const name = document.createElement('strong');
            name.textContent = field.name;
            const value = document.createElement('p');
            value.textContent = field.value;
            fieldNode.append(name, value);
            embedPreview.append(fieldNode);
        }
        if (embed.timestamp) {
            const timestamp = document.createElement('small');
            timestamp.textContent = formatDate(embed.timestamp);
            embedPreview.append(timestamp);
        }
    }
    const link = document.querySelector('#source-link');
    try {
        const source = new URL(sourceId);
        if (source.protocol === 'https:') {
            link.href = source.href;
            link.hidden = false;
        } else {
            link.removeAttribute('href');
            link.hidden = true;
        }
    } catch {
        link.removeAttribute('href');
        link.hidden = true;
    }
    document.querySelector('#detail-title').textContent = title;
    document.querySelector('#event-details').showModal();
}

function showDashboardError(error) {
    document.querySelector('#dashboard-error').textContent = error.message || '読み込みに失敗しました。';
}
