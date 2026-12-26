import {
  isOriginAllowed,
  MAX_ROOMS_PER_IP_PER_MINUTE,
  parseAllowedOrigins,
  randomBase64Url,
  randomHex,
  ROOM_ID_RE,
  ROOM_TTL_MS,
  SlidingWindowRateLimiter,
} from './roomLogic.js';
import { SignalingRoom } from './signalingRoom.js';

export { SignalingRoom };

export interface Env {
  SIGNALING_ROOMS: DurableObjectNamespace;
  ALLOWED_ORIGINS?: string;
}

const roomIpLimiter = new SlidingWindowRateLimiter(MAX_ROOMS_PER_IP_PER_MINUTE, 60_000);

function corsHeaders(origin: string | null, allowed: boolean): Record<string, string> {
  if (!origin || !allowed) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowlist = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const originOk = isOriginAllowed(origin, allowlist);

    if (request.method === 'OPTIONS') {
      if (!originOk) {
        return new Response('Origin not allowed', { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin, true) });
    }

    if (request.method === 'GET' && url.pathname === '/api/health') {
      return Response.json({ ok: true }, { headers: corsHeaders(origin, originOk) });
    }

    if (request.method === 'POST' && url.pathname === '/api/rooms') {
      if (origin && !originOk) {
        return Response.json({ error: 'Origin not allowed' }, { status: 403 });
      }

      const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
      if (!roomIpLimiter.allow(ip)) {
        return Response.json(
          { error: 'Too many rooms created. Please wait a minute.' },
          { status: 429, headers: corsHeaders(origin, originOk) }
        );
      }

      const roomId = randomHex(16); // 128-bit room ID
      const hostToken = randomBase64Url(24); // 192-bit host token
      const expiresAt = Date.now() + ROOM_TTL_MS;

      const id = env.SIGNALING_ROOMS.idFromName(roomId);
      const stub = env.SIGNALING_ROOMS.get(id);
      await stub.fetch(
        new Request('https://do.internal/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostToken, expiresAt }),
        })
      );

      return Response.json(
        {
          roomId,
          hostToken,
          expiresAt: new Date(expiresAt).toISOString(),
        },
        { headers: corsHeaders(origin, originOk) }
      );
    }

    const wsMatch = /^\/ws\/rooms\/([0-9a-f]{32})$/.exec(url.pathname);
    if (request.method === 'GET' && wsMatch) {
      const roomId = wsMatch[1];
      if (!ROOM_ID_RE.test(roomId)) {
        return new Response('Invalid room ID', { status: 400 });
      }
      if (origin && !originOk) {
        return new Response('Origin not allowed', { status: 403 });
      }

      const role = url.searchParams.get('role');
      if (role !== 'host' && role !== 'phone') {
        return new Response('Invalid role', { status: 400 });
      }

      const id = env.SIGNALING_ROOMS.idFromName(roomId);
      const stub = env.SIGNALING_ROOMS.get(id);
      const doUrl = new URL('https://do.internal/ws');
      doUrl.searchParams.set('role', role);
      const hostToken = url.searchParams.get('hostToken');
      if (hostToken) doUrl.searchParams.set('hostToken', hostToken);

      return stub.fetch(
        new Request(doUrl.toString(), {
          method: 'GET',
          headers: request.headers,
        })
      );
    }

    return new Response('Not found', { status: 404 });
  },
};
