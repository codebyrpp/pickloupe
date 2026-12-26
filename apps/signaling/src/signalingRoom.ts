import {
  constantTimeEqual,
  MAX_MSGS_PER_MINUTE,
  SlidingWindowRateLimiter,
  validateSignalingFrame,
} from './roomLogic.js';

interface RoomMeta {
  hostToken: string;
  expiresAt: number;
}

type Role = 'host' | 'phone';

const ROOM_META_KEY = 'meta';

export class SignalingRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly rateLimiter = new SlidingWindowRateLimiter(MAX_MSGS_PER_MINUTE, 60_000);

  constructor(ctx: DurableObjectState, _env: unknown) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/init') {
      const body = (await request.json()) as Partial<RoomMeta>;
      if (typeof body.hostToken !== 'string' || typeof body.expiresAt !== 'number') {
        return Response.json({ error: 'Invalid room metadata' }, { status: 400 });
      }
      const meta: RoomMeta = {
        hostToken: body.hostToken,
        expiresAt: body.expiresAt,
      };
      await this.ctx.storage.put(ROOM_META_KEY, meta);
      await this.ctx.storage.setAlarm(meta.expiresAt);
      return Response.json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }

      const meta = await this.ctx.storage.get<RoomMeta>(ROOM_META_KEY);
      if (!meta || Date.now() >= meta.expiresAt) {
        return new Response('Room expired or not found', { status: 404 });
      }

      const roleParam = url.searchParams.get('role');
      if (roleParam !== 'host' && roleParam !== 'phone') {
        return new Response('Invalid role', { status: 400 });
      }
      const role: Role = roleParam;

      if (role === 'host') {
        const candidate = url.searchParams.get('hostToken') ?? '';
        if (!candidate || !constantTimeEqual(candidate, meta.hostToken)) {
          return new Response('Unauthorized host token', { status: 401 });
        }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      // Replace any existing socket for the same role (enforces max 1 host + 1 phone)
      const existing = this.ctx.getWebSockets(role);
      for (const old of existing) {
        try {
          old.close(4002, role === 'phone' ? 'Replaced by newer phone' : 'Replaced by newer host');
        } catch {
          // ignore
        }
      }

      this.ctx.acceptWebSocket(server, [role]);

      // Notify peer if both roles are present
      const peerRole: Role = role === 'host' ? 'phone' : 'host';
      const peers = this.ctx.getWebSockets(peerRole);
      if (peers.length > 0) {
        const joinedPayload = JSON.stringify({ type: 'peer_joined', role });
        for (const peer of peers) {
          this.safeSend(peer, joinedPayload);
        }
        this.safeSend(server, JSON.stringify({ type: 'peer_joined', role: peerRole }));
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const meta = await this.ctx.storage.get<RoomMeta>(ROOM_META_KEY);
    if (!meta || Date.now() >= meta.expiresAt) {
      try {
        ws.close(4004, 'Room expired');
      } catch {
        // ignore
      }
      return;
    }

    const tags = this.ctx.getTags(ws);
    const role: Role = tags.includes('host') ? 'host' : 'phone';

    if (!this.rateLimiter.allow(role)) {
      this.safeSend(ws, JSON.stringify({ type: 'error', message: 'Rate limit exceeded' }));
      return;
    }

    const validation = validateSignalingFrame(message);
    if (!validation.ok || !validation.parsed) {
      this.safeSend(
        ws,
        JSON.stringify({ type: 'error', message: validation.reason ?? 'Invalid signaling frame' })
      );
      return;
    }

    if (validation.parsed.type === 'ping') {
      this.safeSend(ws, JSON.stringify({ type: 'pong' }));
      return;
    }

    const peerRole: Role = role === 'host' ? 'phone' : 'host';
    const peers = this.ctx.getWebSockets(peerRole);
    const text =
      typeof message === 'string' ? message : new TextDecoder().decode(message);

    for (const peer of peers) {
      this.safeSend(peer, text);
    }
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    const tags = this.ctx.getTags(ws);
    const role: Role = tags.includes('host') ? 'host' : 'phone';
    const peerRole: Role = role === 'host' ? 'phone' : 'host';
    const peers = this.ctx.getWebSockets(peerRole);
    const leftPayload = JSON.stringify({ type: 'peer_left', role });
    for (const peer of peers) {
      this.safeSend(peer, leftPayload);
    }
  }

  async alarm(): Promise<void> {
    const all = this.ctx.getWebSockets();
    for (const ws of all) {
      try {
        ws.close(4004, 'Room expired');
      } catch {
        // ignore
      }
    }
    await this.ctx.storage.deleteAll();
  }

  private safeSend(ws: WebSocket, payload: string): void {
    try {
      ws.send(payload);
    } catch {
      // ignore closed socket errors
    }
  }
}
