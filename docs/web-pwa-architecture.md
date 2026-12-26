# PickLoupe Dual-Runtime Architecture (Electron + Web PWA)

PickLoupe runs both the existing **Electron / Node.js desktop app** and a **fully client-side Web PWA** from the same monorepo and React UI, sharing platform-independent domain logic in `@pickloupe/core`.

## Package Layout

```text
packages/
├── shared/          # Wire contracts, RuntimeCapabilities, zoom math, filter helpers
└── core/            # Pure ES2022 TypeScript (zero Node/DOM globals)
                     # - sha1.ts            (sync SHA-1 matching Node crypto byte-for-byte)
                     # - catalog.ts         (RAW pairing, EXIF normalization, natural sort, burst detection)
                     # - sessionEngine.ts   (hydration, triage, rotation, compound undo, cap 200)
                     # - sessionController.ts (ActiveViewState & command dispatch state machine)
                     # - exportRules.ts     (TXT/CSV escaping, slugging, collision-free stem planning)
                     # - ports.ts           (minimal adapter interfaces)

apps/
├── server/          # Fastify + Node adapters implementing @pickloupe/core
│                    # (LocalFolderSource, JSON SessionStore, sharp ImagePipeline, LAN WS Hub, DINOv2)
├── desktop/         # Electron wrapper embedding @pickloupe/server + server-mode web bundle
├── web/             # Shared React UI decoupled via PickloupeRuntime + usePhotoSrc
│   └── src/runtime/
│       ├── types.ts, RuntimeContext.tsx, serverRuntime.ts
│       └── webRuntime/
│           ├── browserFs.ts, indexedDbStore.ts, opfsCache.ts, objectUrlCache.ts
│           ├── imageWorker.ts, workerPool.ts, browserExport.ts, webLocalRuntime.ts
│           └── webrtc/ (protocol.ts, webrtcHost.ts, webrtcRemote.ts)
└── signaling/       # Cloudflare Worker + SQLite Durable Object (WebSocket Hibernation API)
                     # Ephemeral QR-based WebRTC signaling — zero photos or session data in the cloud
```

## Runtime Split

| Concern | Electron / Server (`VITE_RUNTIME=server`) | Web PWA (`VITE_RUNTIME=web` / `--mode pwa`) |
| --- | --- | --- |
| Build output | `apps/web/dist` (no Service Worker, no manifest) | `apps/web/dist-pwa` (Workbox SW + manifest, remote fonts stripped) |
| Folder access | Node `fs` + Electron native dialog / server folder browser | File System Access API (`showDirectoryPicker`) + `<input webkitdirectory>` fallback |
| Persistence | Atomic JSON files under app data dir | IndexedDB (`pickloupe-web-v1`) for sessions, index, handles, settings |
| Image decoding & cache | `sharp` + `heic-convert` disk cache | Web Worker pool (`createImageBitmap` + `OffscreenCanvas`) + OPFS cache (~250 MB LRU) with IDB fallback |
| Export modes | Copy, Move, Filename list (TXT/CSV) | Copy (FSAA browsers), Download ZIP (streaming store-mode `fflate`), Filename list (TXT/CSV) — Move excluded |
| Smart grouping (DINOv2) | Optional local downloadable add-on | Excluded (EXIF burst detection still available) |
| Phone pairing | Local Fastify LAN WebSocket + HTTP image serving | WebRTC DataChannels (`control` + chunked `media`, STUN-only, no TURN) via ephemeral Cloudflare DO signaling |

## Key Architecture Decisions (ADRs)

1. **Deterministic pure-TS SHA-1 in `@pickloupe/core`**: Produces byte-identical photo and burst IDs to Node's `crypto.createHash('sha1')`, keeping existing Electron session JSON files 100% backward compatible while keeping `@pickloupe/core` compile-time pure (`"lib": ["ES2022"], "types": []`).
2. **Capabilities-driven UI (`PickloupeRuntime`)**: Components read `runtime.capabilities` instead of ad-hoc runtime checks. Server/Electron mode uses synchronous `resolvePhotoUrlSync()` so zero extra renders or blob allocations occur.
3. **HEIC/HEIF intentionally unsupported in Web PWA**: No WASM HEIC decoder is bundled to keep the PWA small and fast. On browsers where `createImageBitmap` cannot decode `.heic`/`.heif` (e.g., Chrome/Firefox on Windows/Linux), PickLoupe renders a clean per-photo placeholder while keeping triage, RAW pairing, and export working.
4. **Zero-cloud-data WebRTC signaling**:
   - QR URL embeds a 256-bit secret strictly in the URL fragment (`#k=<secret>`), which browsers never send to Cloudflare or include in HTTP logs.
   - Host and phone authenticate with HMAC-SHA256 binding both SDP DTLS fingerprints.
   - Both `control` and `media` (16 KB binary chunks, 256 KB `bufferedAmount` backpressure, cancellation) run directly peer-to-peer over STUN-only WebRTC DataChannels.
   - Signaling WebSocket closes immediately once both DataChannels open.

## Browser Capability Matrix

| Capability | Chromium Desktop (Chrome / Edge / Brave) | Firefox Desktop | Safari Desktop / iOS |
| --- | --- | --- | --- |
| Folder selection | Full (`showDirectoryPicker`) + 1-click resume | Read-only fallback (`webkitdirectory`) | Read-only fallback (`webkitdirectory`) |
| Copy export to folder | Supported (`readwrite` handle) | Unavailable → use ZIP / List | Unavailable → use ZIP / List |
| ZIP & Filename-list export | Full (save picker or download) | Full (download) | Full (download) |
| Offline PWA + OPFS cache | Full | Full | Supported (subject to ITP eviction if not added to Home Screen) |
| HEIC / HEIF preview | Unsupported placeholder (Windows/Linux) | Unsupported placeholder | Native `createImageBitmap` where OS supports it |
| WebRTC Phone Pairing (STUN-only) | Full | Full | Full (requires HTTPS) |

## Technical Risks & Mitigations

- **STUN-only NAT traversal failure**: Symmetric NATs, corporate firewalls, or strict mobile CGNAT may block direct P2P connections. Mitigated with a 12s timeout and clear UI diagnostics recommending same Wi-Fi or PickLoupe Desktop. No billable TURN service is used.
- **Storage quota / eviction**: OPFS cache enforces a soft 250 MB LRU cap and handles `QuotaExceededError` gracefully with IndexedDB fallback.
- **Memory spikes on large shoots**: Worker concurrency is capped at 2 workers, interactive `preview`/`full` jobs preempt background `thumb` jobs, and `ObjectUrlCache` evicts/revokes old `blob:` URLs cleanly.
- **Service Worker leaking into Electron**: `vite-plugin-pwa` is strictly gated to `--mode pwa` / `VITE_RUNTIME=web` and verified in CI (`apps/web/dist/sw.js` must not exist).

## Free-Tier Deployment Guide (Cloudflare Pages + Worker/DO)

Production Web PWA domain: **`https://pickloupe.pavanpitiwaduge.com`**

### Automated Deployment (`.github/workflows/deploy-web.yml`)

Pushes to `main` touching `packages/**`, `apps/web/**`, `apps/signaling/**`, `package.json`, `pnpm-lock.yaml`, or `.github/workflows/deploy-web.yml` (plus manual `workflow_dispatch`) deploy both services using Wrangler on Cloudflare's free tier. Configure:

- **GitHub Repository Secrets**:
  - `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit + Cloudflare Pages Edit permissions)
  - `CLOUDFLARE_ACCOUNT_ID`
- **GitHub Repository Variables**:
  - `VITE_SIGNALING_URL` (e.g., `https://pickloupe-signaling.<subdomain>.workers.dev`)
  - `CF_PAGES_PROJECT` (optional; defaults to `pickloupe`)

If the secrets are not yet configured, pushes to `main` skip deployment cleanly with a notice; manual `workflow_dispatch` fails with an explicit missing-secrets error.

### Manual / First-Time Setup

1. **Signaling Worker (`apps/signaling`)**:
   - Configured with `new_sqlite_classes = ["SignalingRoom"]` and WebSocket Hibernation API to stay within Cloudflare's **Free Tier** limits (100k Worker req/day, free SQLite Durable Objects, no paid plan or TURN required).
   - `ALLOWED_ORIGINS` in `apps/signaling/wrangler.toml` is pre-configured to allow `https://pickloupe.pavanpitiwaduge.com` (plus local dev ports).
   - Deploy: `pnpm --filter @pickloupe/signaling run deploy`.
2. **Web PWA (`apps/web/dist-pwa`)**:
   - Set `VITE_SIGNALING_URL=https://<your-worker>.workers.dev` during `pnpm build:web-pwa`.
   - Deploy `apps/web/dist-pwa` to Cloudflare Pages (`_redirects` is generated automatically for `/remote` SPA routing, and `<link rel="canonical">` points to `https://pickloupe.pavanpitiwaduge.com/`).
   - In Cloudflare Pages → **Custom domains**, attach `pickloupe.pavanpitiwaduge.com` (one-time DNS record setup).
   - Optional: set `VITE_WEBRTC_ICE_SERVERS` to a comma-separated list of `stun:` URLs (TURN URLs are ignored by design).
