import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, Smartphone, X } from 'lucide-react';
import type { PairingInfo } from '@pickframe/shared';
import { fetchPairing, regeneratePairing, selectPairingIp } from '../../api';

interface PairingModalProps {
  open: boolean;
  phoneConnected: boolean;
  onClose: () => void;
}

export function PairingModal({ open, phoneConnected, onClose }: PairingModalProps) {
  const [info, setInfo] = useState<PairingInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    fetchPairing()
      .then((res) => setInfo(res))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!info) return;
    await navigator.clipboard.writeText(info.remoteUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleRegenerate = async () => {
    setLoading(true);
    try {
      const next = await regeneratePairing();
      setInfo(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleIpChange = async (ip: string) => {
    setLoading(true);
    try {
      const next = await selectPairingIp(ip);
      setInfo(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 9, 8, 0.72)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm overflow-hidden rounded-2xl border p-5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-popover)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4" style={{ color: 'var(--accent-warm)' }} />
            <h2 className="text-base font-semibold">Pair your phone</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-[var(--bg-elevated)]"
            style={{ color: 'var(--ink-secondary)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-sm" style={{ color: 'var(--ink-secondary)' }}>
          Scan this QR code with your phone camera on the same Wi-Fi network. No app install needed.
        </p>

        {/* Live connection status */}
        <div
          className="mb-4 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
          style={{
            borderColor: phoneConnected ? 'var(--keep)' : 'var(--border-subtle)',
            backgroundColor: phoneConnected ? 'var(--keep-bg)' : 'var(--bg-canvas)',
            color: phoneConnected ? 'var(--keep)' : 'var(--ink-secondary)',
          }}
        >
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: phoneConnected ? 'var(--keep)' : 'var(--ink-muted)' }}
          />
          {phoneConnected ? 'Phone connected and synced' : 'Waiting for phone to scan…'}
        </div>

        {loading && !info && (
          <div className="flex h-56 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--ink-secondary)' }} />
          </div>
        )}

        {error && (
          <p className="mb-3 text-xs" style={{ color: 'var(--reject)' }}>
            {error}
          </p>
        )}

        {info && (
          <>
            <div className="mb-4 flex justify-center rounded-2xl bg-[#F2EDE6] p-3">
              <img src={info.qrDataUrl} alt="Phone pairing QR code" className="h-52 w-52" />
            </div>

            {info.candidateIps.length > 1 && (
              <div className="mb-3">
                <label
                  className="mb-1 block text-xs font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Network adapter IP
                </label>
                <select
                  value={info.lanIp}
                  onChange={(e) => void handleIpChange(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  {info.candidateIps.map((ip) => (
                    <option key={ip} value={ip}>
                      {ip}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div
              className="mb-4 flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <span className="min-w-0 flex-1 truncate text-xs" style={{ color: 'var(--ink-secondary)' }}>
                {info.remoteUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="shrink-0 rounded p-1 hover:bg-[var(--bg-elevated)]"
                style={{ color: copied ? 'var(--keep)' : 'var(--ink-primary)' }}
                title="Copy URL"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleRegenerate()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Disconnect phone & generate new QR
            </button>
          </>
        )}
      </div>
    </div>
  );
}
