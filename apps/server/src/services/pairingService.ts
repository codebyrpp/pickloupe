import crypto from 'node:crypto';
import os from 'node:os';
import QRCode from 'qrcode';
import type { PairingInfo } from '@pickloupe/shared';

const VIRTUAL_ADAPTER_RE =
  /vethernet|wsl|docker|vmware|virtualbox|vbox|hyper-v|tailscale|zerotier|hamachi|loopback|tun|tap/i;

const PHYSICAL_ADAPTER_RE = /wi-?fi|wlan|ethernet|en\d|eth\d/i;

export function detectCandidateLanIps(): string[] {
  const interfaces = os.networkInterfaces();
  const candidates: { address: string; score: number }[] = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      if (addr.address.startsWith('169.254.')) continue; // link-local

      let score = 10;
      if (PHYSICAL_ADAPTER_RE.test(name)) score += 30;
      if (VIRTUAL_ADAPTER_RE.test(name)) score -= 50;
      if (addr.address.startsWith('192.168.')) score += 15;
      else if (addr.address.startsWith('10.')) score += 10;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)) score += 5;

      candidates.push({ address: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const unique = Array.from(new Set(candidates.map((c) => c.address)));
  return unique.length > 0 ? unique : ['127.0.0.1'];
}

export class PairingService {
  private token: string;
  private selectedIp: string | null = null;

  constructor() {
    this.token = this.generateToken();
  }

  private generateToken(): string {
    return crypto.randomBytes(18).toString('base64url');
  }

  getToken(): string {
    return this.token;
  }

  validateToken(candidate: string | null | undefined): boolean {
    if (!candidate || typeof candidate !== 'string') return false;
    const expected = Buffer.from(this.token, 'utf8');
    const actual = Buffer.from(candidate, 'utf8');
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }

  regenerateToken(): string {
    this.token = this.generateToken();
    return this.token;
  }

  setSelectedIp(ip: string): void {
    const candidates = detectCandidateLanIps();
    if (candidates.includes(ip)) {
      this.selectedIp = ip;
    }
  }

  async getPairingInfo(port: number, phoneConnected: boolean): Promise<PairingInfo> {
    const candidateIps = detectCandidateLanIps();
    const lanIp =
      this.selectedIp && candidateIps.includes(this.selectedIp)
        ? this.selectedIp
        : candidateIps[0];
    const remoteUrl = `http://${lanIp}:${port}/remote?token=${encodeURIComponent(this.token)}`;
    const qrDataUrl = await QRCode.toDataURL(remoteUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 280,
      color: {
        dark: '#161513',
        light: '#F2EDE6',
      },
    });

    return {
      token: this.token,
      lanIp,
      candidateIps,
      port,
      remoteUrl,
      qrDataUrl,
      phoneConnected,
    };
  }
}
