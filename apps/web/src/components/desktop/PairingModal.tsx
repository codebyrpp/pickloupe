import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, Smartphone, X } from 'lucide-react';
import type { PairingInfo } from '@pickloupe/shared';
import { useRuntime } from '../../runtime/RuntimeContext';

interface PairingModalProps {
  open: boolean;
  phoneConnected: boolean;
  onClose: () => void;
}

export function PairingModal({ open, phoneConnected, onClose }: PairingModalProps) {
  const runtime = useRuntime();
  const isWebRtc = runtime.capabilities.pairingTransport === 'webrtc';
  const [info, setInfo] = useState<PairingInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    const unsub = runtime.subscribePairing?.((next) => {
      if (next) setInfo(next);
    });
    runtime
      .fetchPairing()
      .then((res) => setInfo(res))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
    return () => {
      unsub?.();
    };
  }, [open, runtime]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!info) return;
    await navigator.clipboard.writeText(info.remoteUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleRegenerate = async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await runtime.regeneratePairing();
      setInfo(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleIpChange = async (ip: string) => {
    if (!runtime.selectPairingIp) return;
    setLoading(true);
    try {
      const next = await runtime.selectPairingIp(ip);
      setInfo(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const phaseLabel = (() => {
    if (phoneConnected || info?.connectionPhase === 'connected') {
      return 'Phone connected and synced';
    }
    if (info?.connectionPhase === 'connecting') {
      return 'Connecting directly to your phone…';
    }
    if (info?.connectionPhase === 'failed') {
      return info.error || "Couldn't connect directly — this network may block device-to-device connections";
    }
    if (info?.connectionPhase === 'expired') {
      return 'QR code expired — generate a new one';
    }
    return 'Waiting for phone to scan…';
  })();

  const phaseColor =
    phoneConnected || info?.connectionPhase === 'connected'
      ? 'var(--keep)'
      : info?.connectionPhase === 'failed' || info?.connectionPhase === 'expired'
        ? 'var(--reject)'
        : info?.connectionPhase === 'connecting'
          ? 'var(--maybe)'
          : 'var(--ink-muted)';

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
          {isWebRtc
            ? 'Scan this QR code with your phone to connect directly. Your photos and picks stay on your devices and never touch the cloud.'
            : 'Scan this QR code with your phone camera on the same Wi-Fi network. No app install needed.'}
        </p>

        {/* Live connection status */}
        <div
          className="mb-4 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
          style={{
            borderColor:
              phoneConnected || info?.connectionPhase === 'connected'
                ? 'var(--keep)'
                : info?.connectionPhase === 'failed' || info?.connectionPhase === 'expired'
                  ? 'var(--reject)'
                  : 'var(--border-subtle)',
            backgroundColor:
              phoneConnected || info?.connectionPhase === 'connected'
                ? 'var(--keep-bg)'
                : info?.connectionPhase === 'failed' || info?.connectionPhase === 'expired'
                  ? 'var(--reject-bg)'
                  : 'var(--bg-canvas)',
            color:
              phoneConnected || info?.connectionPhase === 'connected'
                ? 'var(--keep)'
                : info?.connectionPhase === 'failed' || info?.connectionPhase === 'expired'
                  ? 'var(--reject)'
                  : 'var(--ink-secondary)',
          }}
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: phaseColor }}
          />
          <span>{phaseLabel}</span>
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

            {!isWebRtc && info.candidateIps.length > 1 && runtime.selectPairingIp && (
              <div className="mb-3">
                <label
                  className="mb-1 block text-xs font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Wi-Fi network address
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

            {isWebRtc && info.expiresAt && (
              <p className="mb-3 text-center text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                QR expires at {new Date(info.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · Direct connection (nothing is stored in the cloud)
              </p>
            )}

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
