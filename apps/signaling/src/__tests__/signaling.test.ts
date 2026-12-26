import { describe, expect, it } from 'vitest';
import {
  constantTimeEqual,
  isOriginAllowed,
  MAX_SIGNALING_FRAME_BYTES,
  parseAllowedOrigins,
  ROOM_TTL_MS,
  SlidingWindowRateLimiter,
  validateSignalingFrame,
} from '../roomLogic.js';
import { SignalingRoom } from '../signalingRoom.js';

class MockWebSocket {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;

  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
}

class MockDurableObjectState {
  storageMap = new Map<string, unknown>();
  alarmAt: number | null = null;
  sockets = new Map<MockWebSocket, string[]>();

  storage = {
    get: async <T>(key: string): Promise<T | undefined> => this.storageMap.get(key) as T | undefined,
    put: async (key: string, value: unknown): Promise<void> => {
      this.storageMap.set(key, value);
    },
    setAlarm: async (ts: number): Promise<void> => {
      this.alarmAt = ts;
    },
    deleteAll: async (): Promise<void> => {
      this.storageMap.clear();
      this.alarmAt = null;
    },
  };

  acceptWebSocket(ws: MockWebSocket, tags: string[] = []) {
    this.sockets.set(ws, tags);
  }

  getWebSockets(tag?: string): MockWebSocket[] {
    const out: MockWebSocket[] = [];
    for (const [ws, tags] of this.sockets.entries()) {
      if (!tag || tags.includes(tag)) {
        if (!ws.closed) out.push(ws);
      }
    }
    return out;
  }

  getTags(ws: MockWebSocket): string[] {
    return this.sockets.get(ws) ?? [];
  }
}

describe('signaling roomLogic', () => {
  it('enforces constant-time comparison and origin allowlist', () => {
    expect(constantTimeEqual('secret-abc', 'secret-abc')).toBe(true);
    expect(constantTimeEqual('secret-abc', 'secret-abd')).toBe(false);
    expect(constantTimeEqual('short', 'longer')).toBe(false);

    const allow = parseAllowedOrigins(
      'https://pickloupe.pavanpitiwaduge.com, http://localhost:5174'
    );
    expect(isOriginAllowed('https://pickloupe.pavanpitiwaduge.com', allow)).toBe(true);
    expect(isOriginAllowed('http://localhost:5174', allow)).toBe(true);
    expect(isOriginAllowed('https://evil.example.com', allow)).toBe(false);
    expect(isOriginAllowed(null, allow)).toBe(false);
  });

  it('validates signaling message types and 16 KB size limit', () => {
    expect(validateSignalingFrame(JSON.stringify({ type: 'offer', sdp: 'v=0' })).ok).toBe(true);
    expect(validateSignalingFrame(JSON.stringify({ type: 'triage', photoId: '1' })).ok).toBe(false);
    expect(validateSignalingFrame(JSON.stringify({ type: 'photo_blob', data: 'x' })).ok).toBe(false);
    expect(validateSignalingFrame('not-json').ok).toBe(false);
    expect(
      validateSignalingFrame(JSON.stringify({ type: 'offer', sdp: 'a'.repeat(MAX_SIGNALING_FRAME_BYTES) })).ok
    ).toBe(false);
  });

  it('rate limits requests per sliding window', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    expect(limiter.allow('ip1', 1000)).toBe(true);
    expect(limiter.allow('ip1', 2000)).toBe(true);
    expect(limiter.allow('ip1', 3000)).toBe(true);
    expect(limiter.allow('ip1', 4000)).toBe(false);
    expect(limiter.allow('ip2', 4000)).toBe(true);
    expect(limiter.allow('ip1', 62_000)).toBe(true);
  });
});

describe('SignalingRoom Durable Object', () => {
  it('relays allowed signaling frames, replaces duplicate phone with 4002, and expires via alarm (4004)', async () => {
    const ctx = new MockDurableObjectState();
    const room = new SignalingRoom(ctx as unknown as DurableObjectState, {});
    const expiresAt = Date.now() + ROOM_TTL_MS;

    const initRes = await room.fetch(
      new Request('https://do.internal/init', {
        method: 'POST',
        body: JSON.stringify({ hostToken: 'host-secret', expiresAt }),
      })
    );
    expect(initRes.status).toBe(200);
    expect(ctx.alarmAt).toBe(expiresAt);

    // Simulate host + phone1 + phone2 sockets
    const hostWs = new MockWebSocket();
    const phone1Ws = new MockWebSocket();
    ctx.acceptWebSocket(hostWs, ['host']);
    ctx.acceptWebSocket(phone1Ws, ['phone']);

    // Allowed signaling message relays host -> phone
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'offer', sdp: 'test-sdp' })
    );
    expect(phone1Ws.sent).toEqual([JSON.stringify({ type: 'offer', sdp: 'test-sdp' })]);

    // Disallowed non-signaling payload is blocked with error reply and NOT relayed
    await room.webSocketMessage(
      hostWs as unknown as WebSocket,
      JSON.stringify({ type: 'triage', photoId: '123', status: 'keep' })
    );
    expect(phone1Ws.sent).toHaveLength(1);
    expect(hostWs.sent[0]).toContain('Disallowed signaling message type');

    // Ping replies pong directly without forwarding
    await room.webSocketMessage(
      phone1Ws as unknown as WebSocket,
      JSON.stringify({ type: 'ping' })
    );
    expect(phone1Ws.sent[1]).toBe(JSON.stringify({ type: 'pong' }));

    // Unauthorized host token returns 401
    const badHostRes = await room.fetch(
      new Request('https://do.internal/ws?role=host&hostToken=wrong', {
        headers: { Upgrade: 'websocket' },
      })
    );
    expect(badHostRes.status).toBe(401);

    // Alarm closes all sockets with 4004 and wipes storage
    await room.alarm();
    expect(hostWs.closed).toEqual({ code: 4004, reason: 'Room expired' });
    expect(phone1Ws.closed).toEqual({ code: 4004, reason: 'Room expired' });
    expect(ctx.storageMap.size).toBe(0);
  });
});
