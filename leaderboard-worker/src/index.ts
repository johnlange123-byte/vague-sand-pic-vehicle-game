import {
  MAX_BODY_BYTES,
  buildCorsHeaders,
  handleGetLeaderboard,
  handlePatchProfile,
  handlePostScore,
  resolveCorsOrigin,
  resolveMaxCampaignLevel,
  type WorkerEnv,
} from './logic';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

async function readBoundedJson(
  req: Request
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const lenHeader = req.headers.get('content-length');
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'payload_too_large' };
    }
  }

  const reader = req.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: 'empty_body' };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, status: 413, error: 'payload_too_large' };
    }
    chunks.push(value);
  }

  if (total === 0) {
    return { ok: false, status: 400, error: 'empty_body' };
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: 'invalid_json' };
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const reqOrigin = request.headers.get('Origin');
    const allowedOrigin = resolveCorsOrigin(reqOrigin, env.EXTRA_ALLOWED_ORIGINS ?? '');
    const cors = buildCorsHeaders(allowedOrigin);

    if (request.method === 'OPTIONS') {
      if (reqOrigin && !allowedOrigin) {
        return jsonResponse(403, { ok: false, error: 'origin_not_allowed' }, cors);
      }
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const clientIp = request.headers.get('CF-Connecting-IP');
    const salt = env.RATE_LIMIT_SALT ?? '';
    const maxCampaignLevel = resolveMaxCampaignLevel(env.MAX_CAMPAIGN_LEVEL);

    try {
      if (url.pathname === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
        if (request.method === 'HEAD') {
          return new Response(null, { status: 200, headers: cors });
        }
        return jsonResponse(200, { ok: true, service: 'vspvg-leaderboard' }, cors);
      }

      if (url.pathname === '/v1/leaderboard' && request.method === 'GET') {
        const res = await handleGetLeaderboard(env.DB, url.searchParams, Date.now(), maxCampaignLevel);
        return jsonResponse(res.status, res.body, { ...cors, ...res.headers });
      }

      if (url.pathname === '/v1/score' && request.method === 'POST') {
        const bodyRes = await readBoundedJson(request);
        if (!bodyRes.ok) {
          return jsonResponse(bodyRes.status, { ok: false, error: bodyRes.error }, cors);
        }
        const res = await handlePostScore(env.DB, bodyRes.data, clientIp, salt, Date.now(), maxCampaignLevel);
        return jsonResponse(res.status, res.body, { ...cors, ...res.headers });
      }

      if (url.pathname === '/v1/profile' && request.method === 'PATCH') {
        const bodyRes = await readBoundedJson(request);
        if (!bodyRes.ok) {
          return jsonResponse(bodyRes.status, { ok: false, error: bodyRes.error }, cors);
        }
        const res = await handlePatchProfile(env.DB, bodyRes.data, clientIp, salt);
        return jsonResponse(res.status, res.body, { ...cors, ...res.headers });
      }

      return jsonResponse(404, { ok: false, error: 'not_found' }, cors);
    } catch {
      return jsonResponse(500, { ok: false, error: 'internal_error' }, cors);
    }
  },
};
