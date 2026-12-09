const cleanCode = raw => String(raw || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);

function mergeHistory(a = {}, b = {}) {
  const out = { ...a };
  for (const [day, v] of Object.entries(b)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !v || typeof v !== 'object') continue;
    const cur = out[day] || { count: 0, mins: 0 };
    out[day] = {
      count: Math.max(Number(cur.count) || 0, Number(v.count) || 0),
      mins: Math.max(Number(cur.mins) || 0, Number(v.mins) || 0)
    };
  }
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 同期API (/api/sync)
    if (url.pathname === '/api/sync') {
      if (!env.POMO_KV) {
        return Response.json({ ok: false, error: 'KV_NOT_BOUND' }, { status: 500 });
      }

      if (request.method === 'GET') {
        const code = cleanCode(url.searchParams.get('code'));
        if (code.length < 6) {
          return Response.json({ ok: false, error: 'INVALID_CODE' }, { status: 400 });
        }
        const data = await env.POMO_KV.get(code, 'json');
        if (!data) {
          return Response.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
        }
        return Response.json({ ok: true, history: data.history || {}, updatedAt: data.updatedAt || 0 });
      }

      if (request.method === 'POST') {
        let body;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: 'BAD_JSON' }, { status: 400 });
        }

        const code = cleanCode(body.code);
        if (code.length < 6) {
          return Response.json({ ok: false, error: 'INVALID_CODE' }, { status: 400 });
        }

        const existing = await env.POMO_KV.get(code, 'json');
        if (!existing && !body.create) {
          return Response.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
        }

        const merged = mergeHistory(existing?.history, body.history);
        const payload = { history: merged, updatedAt: Date.now() };
        await env.POMO_KV.put(code, JSON.stringify(payload));

        return Response.json({ ok: true, history: merged, updatedAt: payload.updatedAt });
      }

      return new Response('Method Not Allowed', { status: 405 });
    }

    // 通常アクセスは静的ファイルを返す
    return env.ASSETS.fetch(request);
  }
};