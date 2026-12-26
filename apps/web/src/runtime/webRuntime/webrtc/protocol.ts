import type { ImageSize } from '@pickloupe/shared';

export const MEDIA_CHUNK_SIZE = 16_384; // 16 KB (safe across Chrome/Safari/Firefox SCTP)
export const MEDIA_HIGH_WATERMARK = 262_144; // 256 KB bufferedAmount pause threshold
export const MEDIA_LOW_THRESHOLD = 65_536; // 64 KB resume threshold
export const P2P_CONNECT_TIMEOUT_MS = 12_000;

export const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

export function resolveIceServers(): RTCIceServer[] {
  const override = import.meta.env.VITE_WEBRTC_ICE_SERVERS as string | undefined;
  if (override !== undefined) {
    if (override.trim() === '' || override.trim() === 'none') {
      return [];
    }
    return override
      .split(',')
      .map((u) => u.trim())
      .filter((u) => u.startsWith('stun:')) // Strictly disallow TURN relays
      .map((url) => ({ urls: [url] }));
  }
  return DEFAULT_STUN_SERVERS;
}

export function resolveSignalingBaseUrl(): string {
  const configured = import.meta.env.VITE_SIGNALING_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  // Default same-origin (works when reverse-proxied or in local E2E harness)
  return window.location.origin;
}

export function toSignalingWsUrl(baseUrl: string, roomId: string, role: 'host' | 'phone', hostToken?: string): string {
  const parsed = new URL(baseUrl);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.pathname = `/ws/rooms/${encodeURIComponent(roomId)}`;
  parsed.search = '';
  parsed.searchParams.set('role', role);
  if (hostToken) parsed.searchParams.set('hostToken', hostToken);
  return parsed.toString();
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generatePairingSecret(): string {
  const bytes = new Uint8Array(32); // 256-bit
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function importHmacKey(secretBase64Url: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(secretBase64Url);
  return crypto.subtle.importKey(
    'raw',
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signEnvelope(secretBase64Url: string, payload: string): Promise<string> {
  const key = await importHmacKey(secretBase64Url);
  const data = new TextEncoder().encode(payload);
  const sig = await crypto.subtle.sign('HMAC', key, data);
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function verifyEnvelope(
  secretBase64Url: string,
  payload: string,
  signatureBase64Url: string
): Promise<boolean> {
  try {
    const key = await importHmacKey(secretBase64Url);
    const sig = base64UrlToBytes(signatureBase64Url);
    const data = new TextEncoder().encode(payload);
    return await crypto.subtle.verify(
      'HMAC',
      key,
      sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength) as ArrayBuffer,
      data
    );
  } catch {
    return false;
  }
}

export function extractSdpFingerprints(sdp: string | undefined): string {
  if (!sdp) return '';
  return sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith('a=fingerprint:'))
    .map((line) => line.trim())
    .sort()
    .join('|');
}

export type MediaChannelControlMessage =
  | { type: 'media_req'; reqId: number; sessionId: string; photoId: string; size: ImageSize }
  | { type: 'media_cancel'; reqId: number }
  | {
      type: 'media_meta';
      reqId: number;
      ok: true;
      totalBytes: number;
      totalChunks: number;
      mime: string;
    }
  | {
      type: 'media_meta';
      reqId: number;
      ok: false;
      code: string;
      message: string;
    };

export function encodeMediaChunk(reqId: number, chunkIndex: number, payload: Uint8Array): Uint8Array {
  const packet = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(packet.buffer);
  view.setUint32(0, reqId, false);
  view.setUint32(4, chunkIndex, false);
  packet.set(payload, 8);
  return packet;
}

export function decodeMediaChunk(buffer: ArrayBuffer): {
  reqId: number;
  chunkIndex: number;
  payload: Uint8Array;
} {
  const arr = new Uint8Array(buffer);
  const view = new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  return {
    reqId: view.getUint32(0, false),
    chunkIndex: view.getUint32(4, false),
    payload: arr.subarray(8),
  };
}
