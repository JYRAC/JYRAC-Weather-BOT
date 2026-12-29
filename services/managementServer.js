'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const PUBLIC_DIR = fileURLToPath(new URL('../management/public/', import.meta.url));
const SESSION_COOKIE = 'management_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;

function sendJson(response, status, data, headers = {}) {
    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...headers
    });
    response.end(JSON.stringify(data));
}

function readBody(request, maxBytes = 16 * 1024) {
    return new Promise((resolve, reject) => {
        let body = '';
        let bodyBytes = 0;
        let tooLarge = false;
        request.setEncoding('utf8');
        request.on('data', chunk => {
            bodyBytes += Buffer.byteLength(chunk);
            if (bodyBytes > maxBytes) {
                tooLarge = true;
                return;
            }
            if (!tooLarge) body += chunk;
        });
        request.on('end', () => {
            if (tooLarge) {
                reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
                return;
            }
            resolve(body);
        });
        request.on('error', reject);
    });
}

function parseCookies(header = '') {
    try {
        return Object.fromEntries(header.split(';').map(part => {
            const separator = part.indexOf('=');
            if (separator < 0) return ['', ''];
            return [
                part.slice(0, separator).trim(),
                decodeURIComponent(part.slice(separator + 1).trim())
            ];
        }).filter(([key]) => key));
    } catch {
        return {};
    }
}

function isSameOrigin(request) {
    try {
        const origin = request.headers.origin;
        return Boolean(origin && new URL(origin).host === request.headers.host);
    } catch {
        return false;
    }
}

function expiredCookie(secure) {
    return [
        `${SESSION_COOKIE}=`,
        'Path=/',
        'HttpOnly',
        'SameSite=Strict',
        'Max-Age=0',
        ...(secure ? ['Secure'] : [])
    ].join('; ');
}

function secureEqual(left, right) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return leftBuffer.length === rightBuffer.length
        && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function setSecurityHeaders(response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    );
}

export function createManagementServer({
    managementStore,
    isReady = () => true,
    trusted = false,
    password = process.env.MANAGEMENT_PASSWORD || '',
    secureCookies = process.env.MANAGEMENT_COOKIE_SECURE !== 'false',
    trustProxy = process.env.MANAGEMENT_TRUST_PROXY === 'true'
}) {
    const sessions = new Map();
    const loginAttempts = new Map();

    const server = http.createServer(async (request, response) => {
        setSecurityHeaders(response);

        try {
            const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

            if (request.method === 'GET' && url.pathname === '/healthz') {
                response.writeHead(isReady() ? 200 : 503, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end(isReady() ? 'OK' : 'NOT READY');
                return;
            }

            if (request.method === 'GET' && url.pathname === '/') {
                response.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store'
                });
                response.end(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')));
                return;
            }

            if (request.method === 'GET' && url.pathname.startsWith('/assets/')) {
                const assetName = url.pathname.slice('/assets/'.length);
                if (!['app.js', 'styles.css'].includes(assetName)) {
                    sendJson(response, 404, { error: 'Not found' });
                    return;
                }
                const contentType = assetName.endsWith('.js')
                    ? 'text/javascript; charset=utf-8'
                    : 'text/css; charset=utf-8';
                response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
                response.end(fs.readFileSync(path.join(PUBLIC_DIR, assetName)));
                return;
            }

            if (request.method === 'POST' && url.pathname === '/api/management/login') {
                if (!password) {
                    sendJson(response, 503, { error: '管理画面のパスワードが設定されていません。' });
                    return;
                }
                const isHttps = Boolean(request.socket.encrypted)
                    || (trustProxy && request.headers['x-forwarded-proto'] === 'https');
                if (secureCookies && !isHttps) {
                    sendJson(response, 426, { error: 'HTTPSで管理画面へ接続してください。' });
                    return;
                }
                if (!request.headers['content-type']?.startsWith('application/json')) {
                    sendJson(response, 415, { error: 'JSON形式でログイン情報を送信してください。' });
                    return;
                }

                const clientKey = request.socket.remoteAddress || 'unknown';
                const attempt = loginAttempts.get(clientKey) || { count: 0, resetAt: Date.now() + LOGIN_WINDOW_MS };
                if (attempt.resetAt <= Date.now()) {
                    attempt.count = 0;
                    attempt.resetAt = Date.now() + LOGIN_WINDOW_MS;
                }
                if (attempt.count >= MAX_LOGIN_ATTEMPTS) {
                    sendJson(response, 429, { error: 'ログイン試行が多すぎます。しばらくしてから再試行してください。' });
                    return;
                }

                const body = await readBody(request);
                let credentials;
                try {
                    credentials = JSON.parse(body);
                } catch {
                    sendJson(response, 400, { error: 'ログイン情報の形式が正しくありません。' });
                    return;
                }
                if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
                    sendJson(response, 400, { error: 'ログイン情報の形式が正しくありません。' });
                    return;
                }

                if (!secureEqual(String(credentials.password || ''), password)) {
                    attempt.count += 1;
                    loginAttempts.set(clientKey, attempt);
                    sendJson(response, 401, { error: 'ユーザー名またはパスワードが違います。' });
                    return;
                }

                loginAttempts.delete(clientKey);
                const sessionId = crypto.randomBytes(32).toString('base64url');
                const actor = String(credentials.username || '').trim().slice(0, 80) || 'operator';
                sessions.set(sessionId, { actor, expiresAt: Date.now() + SESSION_TTL_MS });
                const cookieParts = [
                    `${SESSION_COOKIE}=${sessionId}`,
                    'Path=/',
                    'HttpOnly',
                    'SameSite=Strict',
                    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
                ];
                if (secureCookies) cookieParts.push('Secure');
                sendJson(response, 200, { actor }, { 'Set-Cookie': cookieParts.join('; ') });
                return;
            }

            if (request.url?.startsWith('/api/')) {
                const sessionId = parseCookies(request.headers.cookie)[SESSION_COOKIE];
                const session = trusted
                    ? { actor: decodeURIComponent(request.headers['x-actor'] || 'operator'), expiresAt: Infinity }
                    : sessions.get(sessionId);
                if (!session || session.expiresAt <= Date.now()) {
                    if (sessionId) sessions.delete(sessionId);
                    sendJson(response, 401, { error: 'ログインしてください。' });
                    return;
                }

                if (request.method === 'POST' && url.pathname === '/api/management/logout') {
                    if (!isSameOrigin(request)) {
                        sendJson(response, 403, { error: 'リクエスト元を確認できません。' });
                        return;
                    }
                    sessions.delete(sessionId);
                    sendJson(response, 200, { ok: true }, { 'Set-Cookie': expiredCookie(secureCookies) });
                    return;
                }

                if (request.method === 'GET' && url.pathname === '/api/management/overview') {
                    sendJson(response, 200, { ...managementStore.getOverview(), actor: session.actor });
                    return;
                }

                if (request.method === 'GET' && url.pathname === '/api/management/events') {
                    const from = url.searchParams.get('from') || '';
                    const to = url.searchParams.get('to') || '';
                    if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from))
                        || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))) {
                        sendJson(response, 400, { error: '期間はYYYY-MM-DD形式で指定してください。' });
                        return;
                    }
                    const page = Number(url.searchParams.get('page') || 1);
                    if (!Number.isInteger(page) || page < 1) {
                        sendJson(response, 400, { error: 'ページ番号が正しくありません。' });
                        return;
                    }
                    sendJson(response, 200, managementStore.getEvents({
                        type: url.searchParams.get('type') || '',
                        status: url.searchParams.get('status') || '',
                        from,
                        to,
                        query: url.searchParams.get('q') || '',
                        page
                    }));
                    return;
                }

                if (request.method === 'GET' && url.pathname === '/api/management/deliveries') {
                    const status = url.searchParams.get('status') || '';
                    if (status && !['SENT', 'FAILED', 'STOPPED'].includes(status)) {
                        sendJson(response, 400, { error: '通知結果の状態が正しくありません。' });
                        return;
                    }
                    const page = Number(url.searchParams.get('page') || 1);
                    if (!Number.isInteger(page) || page < 1) {
                        sendJson(response, 400, { error: 'ページ番号が正しくありません。' });
                        return;
                    }
                    sendJson(response, 200, managementStore.getDeliveries({ status, page }));
                    return;
                }

                if (request.method === 'GET' && url.pathname === '/api/management/candidates') {
                    const status = url.searchParams.get('status') || '';
                    if (status && !['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
                        sendJson(response, 400, { error: '候補の状態が正しくありません。' });
                        return;
                    }
                    const page = Number(url.searchParams.get('page') || 1);
                    if (!Number.isInteger(page) || page < 1) {
                        sendJson(response, 400, { error: 'ページ番号が正しくありません。' });
                        return;
                    }
                    sendJson(response, 200, managementStore.getCandidates({ status, page }));
                    return;
                }

                const candidateAction = url.pathname.match(
                    /^\/api\/management\/candidates\/([a-f0-9]{64})\/(approve|reject)$/
                );
                if (request.method === 'POST' && candidateAction) {
                    if (!isSameOrigin(request)) {
                        sendJson(response, 403, { error: 'リクエスト元を確認できません。' });
                        return;
                    }
                    const decision = candidateAction[2] === 'approve' ? 'APPROVED' : 'REJECTED';
                    const result = managementStore.decideCandidate(
                        candidateAction[1],
                        decision,
                        session.actor
                    );
                    if (result.error === 'not_found') {
                        sendJson(response, 404, { error: '投稿候補が見つかりません。' });
                        return;
                    }
                    if (result.error === 'not_pending') {
                        sendJson(response, 409, {
                            error: 'この候補はすでに処理済みです。',
                            candidate: result.candidate
                        });
                        return;
                    }
                    if (result.error) {
                        sendJson(response, 400, { error: '候補の操作を確認してください。' });
                        return;
                    }
                    sendJson(response, 200, result);
                    return;
                }

                if (request.method === 'POST'
                    && ['/api/management/emergency-stop', '/api/management/emergency-resume'].includes(url.pathname)) {
                    if (!isSameOrigin(request)) {
                        sendJson(response, 403, { error: 'リクエスト元を確認できません。' });
                        return;
                    }
                    const enabled = url.pathname.endsWith('emergency-stop');
                    sendJson(response, 200, managementStore.setEmergencyStop(enabled, session.actor));
                    return;
                }

                sendJson(response, 404, { error: 'Not found' });
                return;
            }

            sendJson(response, 404, { error: 'Not found' });
        } catch (error) {
            if (response.headersSent || response.destroyed) return;
            if (error.statusCode === 413) {
                sendJson(response, 413, { error: 'リクエストが大きすぎます。' });
                return;
            }
            console.error('[ManagementServer] request error:', error.message);
            sendJson(response, 500, { error: '管理画面の処理に失敗しました。' });
        }
    });

    const sessionCleanup = setInterval(() => {
        const now = Date.now();
        for (const [id, session] of sessions) {
            if (session.expiresAt <= now) sessions.delete(id);
        }
        for (const [key, attempt] of loginAttempts) {
            if (attempt.resetAt <= now) loginAttempts.delete(key);
        }
    }, 60 * 1000);
    sessionCleanup.unref();
    server.on('close', () => clearInterval(sessionCleanup));
    return server;
}
