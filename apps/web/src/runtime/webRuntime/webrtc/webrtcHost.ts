import QRCode from 'qrcode';
import type { ImageSize, PairingInfo, WsClientMessage, WsServerMessage } from '@pickloupe/shared';
import {
  encodeMediaChunk,
  extractSdpFingerprints,
  generateNonce,
  generatePairingSecret,
  MEDIA_CHUNK_SIZE,
  MEDIA_HIGH_WATERMARK,
  MEDIA_LOW_THRESHOLD,
  P2P_CONNECT_TIMEOUT_MS,
  resolveIceServers,
  resolveSignalingBaseUrl,
  signEnvelope,
  toSignalingWsUrl,
  verifyEnvelope,
  type MediaChannelControlMessage,
} from './protocol';

export interface WebRtcHostDeps {
  onControlMessage: (msg: WsClientMessage) => Promise<void>;
  onPhoneConnectedChange: (connected: boolean) => void;
  getImageBytes: (
    sessionId: string,
    photoId: string,
    size: ImageSize
  ) => Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: string; message: string }>;
  getStateSync: () => WsServerMessage;
}

export class WebRtcHostAdapter {
  private readonly deps: WebRtcHostDeps;
  private info: PairingInfo | null = null;
  private subscribers = new Set<(info: PairingInfo | null) => void>();

  private signalingUrl: string;
  private roomId: string | null = null;
  private hostToken: string | null = null;
  private secret: string | null = null;
  private expiresAtMs = 0;

  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private mediaChannel: RTCDataChannel | null = null;
  private authNonce: string | null = null;
  private phoneAuthenticated = false;
  private connectTimer: number | null = null;
  private expiryTimer: number | null = null;
  private cancelledMediaReqs = new Set<number>();
  private phoneConnected = false;

  constructor(deps: WebRtcHostDeps) {
    this.deps = deps;
    this.signalingUrl = resolveSignalingBaseUrl();
  }

  subscribe(cb: (info: PairingInfo | null) => void): () => void {
    this.subscribers.add(cb);
    if (this.info) cb(this.info);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  private emitInfo(patch: Partial<PairingInfo>): void {
    if (!this.info) return;
    this.info = { ...this.info, ...patch };
    for (const cb of this.subscribers) cb(this.info);
  }

  async fetchPairing(): Promise<PairingInfo> {
    if (
      this.info &&
      this.roomId &&
      this.expiresAtMs > Date.now() + 15_000 &&
      this.info.connectionPhase !== 'expired'
    ) {
      return this.info;
    }
    return this.regeneratePairing();
  }

  async regeneratePairing(): Promise<PairingInfo> {
    this.teardownPeer();
    this.teardownSignaling();
    this.clearTimers();

    const res = await fetch(`${this.signalingUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Could not start phone pairing right now (error ${res.status}). Please try again.`);
    }

    const body = (await res.json()) as {
      roomId: string;
      hostToken: string;
      expiresAt: string;
    };

    const secret = generatePairingSecret();
    this.roomId = body.roomId;
    this.hostToken = body.hostToken;
    this.secret = secret;
    this.expiresAtMs = Date.parse(body.expiresAt);

    // `#k=...` fragment is never sent in HTTP requests or logged by Cloudflare Workers.
    const remoteUrl = `${window.location.origin}/remote?mode=webrtc&room=${encodeURIComponent(body.roomId)}#k=${encodeURIComponent(secret)}`;
    const qrDataUrl = await QRCode.toDataURL(remoteUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 280,
      color: { dark: '#161513', light: '#F2EDE6' },
    });

    this.info = {
      token: body.roomId,
      lanIp: '',
      candidateIps: [],
      port: 0,
      remoteUrl,
      qrDataUrl,
      phoneConnected: false,
      transport: 'webrtc',
      roomId: body.roomId,
      expiresAt: body.expiresAt,
      connectionPhase: 'waiting',
    };
    for (const cb of this.subscribers) cb(this.info);

    const remaining = Math.max(1000, this.expiresAtMs - Date.now());
    this.expiryTimer = window.setTimeout(() => {
      if (!this.phoneConnected) {
        this.teardownPeer();
        this.teardownSignaling();
        this.emitInfo({ connectionPhase: 'expired', phoneConnected: false });
      }
    }, remaining);

    this.openSignalingSocket();
    return this.info;
  }

  broadcast(msg: WsServerMessage): void {
    if (this.controlChannel?.readyState === 'open') {
      try {
        this.controlChannel.send(JSON.stringify(msg));
      } catch {
        // ignore send errors during teardown
      }
    }
  }

  dispose(): void {
    this.clearTimers();
    this.teardownPeer();
    this.teardownSignaling();
  }

  private clearTimers(): void {
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.expiryTimer !== null) {
      window.clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private teardownSignaling(): void {
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close();
      } catch {
        // ignore
      }
    }
  }

  private teardownPeer(): void {
    this.phoneAuthenticated = false;
    this.authNonce = null;
    this.cancelledMediaReqs.clear();
    if (this.controlChannel) {
      try {
        this.controlChannel.close();
      } catch {
        // ignore
      }
      this.controlChannel = null;
    }
    if (this.mediaChannel) {
      try {
        this.mediaChannel.close();
      } catch {
        // ignore
      }
      this.mediaChannel = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    if (this.phoneConnected) {
      this.phoneConnected = false;
      this.deps.onPhoneConnectedChange(false);
    }
  }

  private openSignalingSocket(): void {
    if (!this.roomId || !this.hostToken || !this.secret) return;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;

    const wsUrl = toSignalingWsUrl(this.signalingUrl, this.roomId, 'host', this.hostToken);
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onmessage = async (event) => {
      if (this.ws !== ws) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'peer_joined' && msg.role === 'phone') {
        await this.beginAuthChallenge(ws);
      } else if (msg.type === 'auth_response') {
        await this.handleAuthResponse(ws, msg);
      } else if (msg.type === 'answer' && typeof msg.sdp === 'string' && typeof msg.sig === 'string') {
        await this.handleAnswer(msg.sdp, msg.sig);
      } else if (msg.type === 'ice' && msg.candidate && this.pc) {
        try {
          await this.pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
        } catch {
          // ignore stale candidate
        }
      }
    };

    ws.onclose = (event) => {
      if (this.ws === ws) this.ws = null;
      if (event.code === 4004) {
        this.emitInfo({
          connectionPhase: 'expired',
          phoneConnected: false,
          error: 'Pairing room expired',
        });
      }
    };
  }

  private async beginAuthChallenge(ws: WebSocket): Promise<void> {
    this.teardownPeer();
    this.authNonce = generateNonce();
    this.emitInfo({ connectionPhase: 'connecting', error: undefined });
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'auth_challenge', nonce: this.authNonce }));
    }
  }

  private async handleAuthResponse(ws: WebSocket, msg: Record<string, unknown>): Promise<void> {
    if (!this.secret || !this.authNonce || typeof msg.sig !== 'string') return;
    const valid = await verifyEnvelope(this.secret, `auth:${this.authNonce}`, msg.sig);
    if (!valid) {
      this.emitInfo({ connectionPhase: 'failed', error: 'Pairing verification failed.' });
      return;
    }
    this.phoneAuthenticated = true;
    await this.createOffer(ws);
  }

  private async createOffer(ws: WebSocket): Promise<void> {
    if (!this.secret) return;
    const pc = new RTCPeerConnection({ iceServers: resolveIceServers() });
    this.pc = pc;

    const control = pc.createDataChannel('control', { ordered: true });
    const media = pc.createDataChannel('media', { ordered: true });
    media.binaryType = 'arraybuffer';
    media.bufferedAmountLowThreshold = MEDIA_LOW_THRESHOLD;

    this.controlChannel = control;
    this.mediaChannel = media;

    let controlOpen = false;
    let mediaOpen = false;

    const maybeConnected = () => {
      if (!controlOpen || !mediaOpen) return;
      if (this.connectTimer !== null) {
        window.clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      // Close signaling WS once both DataChannels are live to minimize Cloudflare DO usage.
      this.teardownSignaling();
      this.phoneConnected = true;
      this.emitInfo({ connectionPhase: 'connected', phoneConnected: true, error: undefined });
      this.deps.onPhoneConnectedChange(true);
      this.broadcast(this.deps.getStateSync());
    };

    control.onopen = () => {
      controlOpen = true;
      maybeConnected();
    };
    media.onopen = () => {
      mediaOpen = true;
      maybeConnected();
    };

    control.onmessage = (event) => {
      try {
        const cmd = JSON.parse(String(event.data)) as WsClientMessage;
        void this.deps.onControlMessage(cmd);
      } catch {
        // ignore invalid messages
      }
    };

    media.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      try {
        const cmd = JSON.parse(event.data) as MediaChannelControlMessage;
        if (cmd.type === 'media_cancel') {
          this.cancelledMediaReqs.add(cmd.reqId);
        } else if (cmd.type === 'media_req') {
          void this.streamMediaToPhone(media, cmd);
        }
      } catch {
        // ignore
      }
    };

    const handleDisconnect = () => {
      if (this.pc !== pc) return;
      this.phoneConnected = false;
      this.deps.onPhoneConnectedChange(false);
      this.emitInfo({ connectionPhase: 'waiting', phoneConnected: false });
      if (Date.now() < this.expiresAtMs - 5_000) {
        this.openSignalingSocket();
      }
    };

    control.onclose = handleDisconnect;
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        this.emitInfo({
          connectionPhase: 'failed',
          phoneConnected: false,
          error: "Couldn't connect directly to your phone. Try joining the same Wi-Fi network, or use the desktop app.",
        });
      }
    };

    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ice', candidate: e.candidate }));
      }
    };

    if (this.connectTimer !== null) window.clearTimeout(this.connectTimer);
    this.connectTimer = window.setTimeout(() => {
      if (!this.phoneConnected && this.pc === pc) {
        this.emitInfo({
          connectionPhase: 'failed',
          error: 'Connection timed out. This network may be blocking direct connections between your devices.',
        });
      }
    }, P2P_CONNECT_TIMEOUT_MS);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const fp = extractSdpFingerprints(offer.sdp);
    const sig = await signEnvelope(this.secret, `offer:${this.authNonce}:${fp}`);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'offer', sdp: offer.sdp, sig }));
    }
  }

  private async handleAnswer(sdp: string, sig: string): Promise<void> {
    if (!this.pc || !this.secret || !this.authNonce || !this.phoneAuthenticated) return;
    const fp = extractSdpFingerprints(sdp);
    const valid = await verifyEnvelope(this.secret, `answer:${this.authNonce}:${fp}`, sig);
    if (!valid) {
      this.emitInfo({ connectionPhase: 'failed', error: 'Answer signature verification failed.' });
      return;
    }
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  private async streamMediaToPhone(
    channel: RTCDataChannel,
    req: Extract<MediaChannelControlMessage, { type: 'media_req' }>
  ): Promise<void> {
    this.cancelledMediaReqs.delete(req.reqId);
    const res = await this.deps.getImageBytes(req.sessionId, req.photoId, req.size);
    if (this.cancelledMediaReqs.has(req.reqId) || channel.readyState !== 'open') {
      this.cancelledMediaReqs.delete(req.reqId);
      return;
    }

    if (!res.ok) {
      channel.send(
        JSON.stringify({
          type: 'media_meta',
          reqId: req.reqId,
          ok: false,
          code: res.code,
          message: res.message,
        } satisfies MediaChannelControlMessage)
      );
      return;
    }

    const bytes = res.bytes;
    const totalChunks = Math.ceil(bytes.byteLength / MEDIA_CHUNK_SIZE);
    channel.send(
      JSON.stringify({
        type: 'media_meta',
        reqId: req.reqId,
        ok: true,
        totalBytes: bytes.byteLength,
        totalChunks,
        mime: 'image/jpeg',
      } satisfies MediaChannelControlMessage)
    );

    for (let i = 0; i < totalChunks; i++) {
      if (this.cancelledMediaReqs.has(req.reqId) || channel.readyState !== 'open') {
        this.cancelledMediaReqs.delete(req.reqId);
        return;
      }
      if (channel.bufferedAmount > MEDIA_HIGH_WATERMARK) {
        await new Promise<void>((resolve) => {
          const onLow = () => {
            channel.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          channel.addEventListener('bufferedamountlow', onLow, { once: true });
          window.setTimeout(onLow, 100);
        });
      }
      const start = i * MEDIA_CHUNK_SIZE;
      const end = Math.min(start + MEDIA_CHUNK_SIZE, bytes.byteLength);
      const packet = encodeMediaChunk(req.reqId, i, bytes.subarray(start, end));
      channel.send(packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.byteLength) as ArrayBuffer);
    }
  }
}
