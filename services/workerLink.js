// 管理 Worker へ外向き WebSocket でつなぎ、操作を内部の管理 API へ中継する。
export function startWorkerLink({ url, server, store, bao = 'http://127.0.0.1:8200' }) {
    let delay = 1000;
    let ready;
    const first = new Promise(resolve => { ready = resolve; setTimeout(resolve, 15000); });
    server.listen(0, '127.0.0.1', () => connect(`http://127.0.0.1:${server.address().port}`));

    async function sign(nonce) {
        const input = Buffer.from(`jyrac-weather-ws/v1\n${nonce}`).toString('base64');
        const res = await fetch(`${bao}/v1/transit/sign/jyrac-weather-ws`, {
            method: 'POST', body: JSON.stringify({ input }), signal: AbortSignal.timeout(10000)
        });
        if (!res.ok) throw new Error(`transit sign HTTP ${res.status}`);
        return (await res.json()).data.signature.split(':')[2];
    }

    function connect(base) {
        const ws = new WebSocket(url);
        ws.onmessage = async ({ data }) => {
            try {
                const m = JSON.parse(data);
                if (m.type === 'challenge') ws.send(JSON.stringify({ type: 'auth', sig: await sign(m.nonce) }));
                if (m.type === 'state') {
                    delay = 1000;
                    if (m.stop) store.setEmergencyStop(true, 'worker');
                    ready();
                }
                if (m.type === 'req') {
                    const res = await fetch(base + m.path, {
                        method: m.method,
                        headers: { origin: base, 'x-actor': encodeURIComponent(m.actor) }
                    });
                    ws.send(JSON.stringify({ id: m.id, status: res.status, body: await res.json() }));
                }
            } catch (error) {
                console.error('[WorkerLink]', error.message);
                ws.close();
            }
        };
        ws.onclose = () => {
            setTimeout(() => connect(base), delay);
            delay = Math.min(delay * 2, 60000);
        };
        const ping = setInterval(() => { if (ws.readyState > 1) clearInterval(ping); else if (ws.readyState === 1) ws.send('{}'); }, 30000);
    }
    return first;
}
