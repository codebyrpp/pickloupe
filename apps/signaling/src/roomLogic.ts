export const ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_SIGNALING_FRAME_BYTES = 16 * 1024; // 16 KB
export const MAX_MSGS_PER_MINUTE = 60;
export const MAX_ROOMS_PER_IP_PER_MINUTE = 10;

export const ALLOWED_SIGNALING_TYPES = new Set([
  'auth_challenge',
  'auth_response',
  'offer',
  'answer',
  'ice',
  'bye',
  'ping',
]);

export const ROOM_ID_RE = /^[0-9a-f]{32}$/;

const textEncoder = new TextEncoder();

export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length > 0) set.add(trimmed);
  }
  return set;
}

export function isOriginAllowed(origin: string | null, allowlist: Set<string>): boolean {
  if (allowlist.size === 0) return false;
  if (!origin) return false;
  if (allowlist.has('*')) return true;
  return allowlist.has(origin);
}

export interface FrameValidationResult {
  ok: boolean;
  reason?: string;
  parsed?: Record<string, unknown>;
}

export function validateSignalingFrame(raw: string | ArrayBuffer): FrameValidationResult {
  let text: string;
  let byteLength: number;
  if (typeof raw === 'string') {
    byteLength = textEncoder.encode(raw).byteLength;
    text = raw;
  } else {
    byteLength = raw.byteLength;
    if (byteLength > MAX_SIGNALING_FRAME_BYTES) {
      return { ok: false, reason: 'Frame exceeds 16 KB limit' };
    }
    text = new TextDecoder().decode(raw);
  }

  if (byteLength > MAX_SIGNALING_FRAME_BYTES) {
    return { ok: false, reason: 'Frame exceeds 16 KB limit' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'Invalid JSON frame' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Signaling frame must be a JSON object' };
  }

  const obj = parsed as Record<string, unknown>;
  const type = obj.type;
  if (typeof type !== 'string' || !ALLOWED_SIGNALING_TYPES.has(type)) {
    return { ok: false, reason: 'Disallowed signaling message type' };
  }

  return { ok: true, parsed: obj };
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests: number, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const kept = existing.filter((ts) => ts > cutoff);
    if (kept.length >= this.maxRequests) {
      this.buckets.set(key, kept);
      return false;
    }
    kept.push(now);
    this.buckets.set(key, kept);
    return true;
  }

  prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of Array.from(this.buckets.entries())) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) this.buckets.delete(key);
      else this.buckets.set(key, kept);
    }
  }
}

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
