# PickLoupe — DINOv2 Photo Clustering Implementation Plan

> Status: **Agreed & locked in** (ready for Phase 1 implementation; no application code modified yet).

## 1. Summary & Locked-In Decisions

Following local validation experiments on 401 real shoot JPEGs, **pHash was dropped** in favor of a single, simpler **DINOv2-only** pipeline delivered as an **optional downloadable add-on** so base PickLoupe installers remain lean (0 bytes added).

| Area | Locked-In Choice |
| --- | --- |
| **Model** | `onnx-community/dinov2-with-registers-small` — `onnx/model_quantized.onnx` (`INT8 q8`, `23.3 MiB` / `24,436,194 bytes`, 384-d CLS token `last_hidden_state[:, 0, :]`, `seqLen = 261`, `inputNames = ['pixel_values']`, `outputNames = ['last_hidden_state']`) |
| **Preprocessing** | `.rotate()`, resize `shortest_edge = 256` (`fit: 'outside'`, `kernel: 'cubic'`), center-crop `224×224`, sRGB RGB `[0, 1]`, ImageNet mean `[0.485, 0.456, 0.406]` / std `[0.229, 0.224, 0.225]`, CHW `Float32Array` |
| **Runtime** | Direct `onnxruntime-node` CPU EP (`intraOpNumThreads = Math.min(4, Math.floor(cores / 2))`, `interOpNumThreads = 1`, `graphOptimizationLevel = 'all'`, `batchSize = 4`), streaming mini-batches of 8 photos (`~240 MB` isolated peak RSS) |
| **Thumbnails** | Bump `ImagePipeline` `thumb` preset from `320px q75` → **`384px q80`** (versioned cache filename so stale `320px` caches do not collide). Eliminates upscaling on `3:2` photos and cuts high-similarity cosine MAE by **3×** (`0.0193 → 0.0067`) |
| **Clustering** | **Complete-Linkage** on thresholded cosine graph (every intra-cluster pair guaranteed `cos ≥ τ`), medoid as `representativePhotoId`, chronological member ordering |
| **Presets** | **Strict `0.935`** (default) · **Balanced `0.915`** · **Loose `0.885`** — instant `<100 ms` re-clustering from cached `embeddings.f32` |
| **Execution** | Dedicated forked child process (`child_process.fork` with `ELECTRON_RUN_AS_NODE=1`), yielding when `ImagePipeline` has active `preview`/`full` loads or during `Move` exports, auto-exiting after `60s` idle to reclaim 100% OS memory |
| **Packaging** | **Separate optional downloadable add-on** (`~53 MB` Windows CPU-only / `~66 MB` macOS arm64 / `~68 MB` Linux x64) installed into `<dataDir>/addons/clustering/` with SHA-256 verification — **0 bytes added** to base PickLoupe installers |
| **Future Upgrade** | Worker dynamically reads `dim` and `seqLen` from the ONNX output tensor, making `dinov2-with-registers-base` (`INT8`, `86.7 MiB`, 768-d) an easy optional "High Quality" download tier later |

---

## 2. Validation Experiment Summary

**Test machine:** Intel Core i7-10750H (12 logical cores, 15.8 GB RAM), Node `v22.14.0`, `win32-x64`, `onnxruntime-node@1.31.1`  
**Dataset:** `C:\Users\pavan\Downloads\LOW RES-20261223T085509Z-1-001\LOW RES` — **401 JPEGs** (`343 MB`), 365 portrait (`4016×6016`, AR `0.67`), 36 landscape (`6016×4016`, AR `1.5`), **0 EXIF dates / 0 orientation tags → 0 EXIF bursts** detected by existing `detectBurstGroups`.

### Visual Contact-Sheet Reports (Scratch Artifacts)
- Stage 1–3 pHash vs DINOv2 report: [report.html](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/report.html) · [results.json](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/results.json)
- High-`τ` & resolution drift report: [report-high-tau.html](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/report-high-tau.html) · [results-high-tau.json](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/results-high-tau.json)
- 4-model side-by-side comparison: [report-model-compare.html](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/report-model-compare.html) · [results-model-compare.json](file:///C:/Users/pavan/.gemini/antigravity-cli/brain/6a1ceae3-0ad8-426b-9c5c-5ff83221a187/scratch/cluster-experiment/results-model-compare.json)

### Key Findings: Why pHash Was Dropped
- **pHash (`320px` thumbs, 64-bit DCT):** `3.0 s` (`7.5 ms/photo`), all-pairs Hamming `8.5 ms`, RSS `98.7 MB`.
- **1,401 pairs** had high DINOv2 similarity (`cos ≥ 0.86`) missed by pHash (`Hamming ≥ 12`), e.g. `ACH_4776.jpg ↔ ACH_4778.jpg` (`cos 0.9719`, `Hamming 20`).
- **False positives:** pHash at `T=8` merged pairs with DINOv2 cosine down to **`0.5252`** (`ACH_4408.jpg ↔ ACH_4466.jpg`, `Hamming 8`).
- Single-linkage collapsed badly on both methods (`pHash T=12`: 271/401 photos in one cluster; `DINOv2 τ=0.80`: 391/401 in one cluster). **Complete-Linkage** eliminates chaining completely and guarantees every pair in a cluster satisfies `cos ≥ τ`.
- Dropping pHash removes dual-pipeline complexity and false-positive reconciliation.

### Thumbnail Resolution Drift Fix (60-photo subset vs Full-Res JPG, `dinov2-small q8`, `t=4, b=4`)

| Thumb Config | Enc ms/img | Avg KB | Pre ms/img | Pearson `r` (all) | MAE (all) | Max `\|err\|` | MAE (`cos ≥ 0.90`, n=11) | Self-Cos Mean | Self-Cos Min |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `320px q75` (current) | `72.32` | `6.1` | `10.19` | `0.9730` | `0.0306` | `0.1410` | `0.0193` | `0.9626` | `0.9185` |
| **`384px q80` (256 short edge)** | **`72.17`** | **`9.0`** | **`7.84`** | **`0.9876`** | **`0.0189`** | **`0.0835`** | **`0.0067`** | **`0.9815`** | **`0.9586`** |
| `480px q80` (320 short edge) | `72.76` | `12.7` | `11.03` | `0.9834` | `0.0224` | `0.1198` | `0.0174` | `0.9785` | `0.9436` |

- `384px q80` generates all 401 thumbs in `8.1 s` (`3.53 MB` total, avg `9 KB`).
- On `dinov2-small`, `fp16` (`44.4 MB`) ran on CPU EP (`expectsFp16: false`, `r = 0.999975`) but was **slower** (`110.4 ms/photo`) than both `fp32` (`104.4 ms/photo`) and `q8` (`72–83 ms/photo`).

### 4-Model Comparison (401 photos, `384px q80` thumbs, isolated child process per model, `t=4, b=4`)

| Model | Size (MiB) | Dim | SeqLen | Infer ms/img | Wall (401) | Peak RSS* | `p50` | `p99` | Spread (`p99−p50`) | Strict τ (~65% grp) | Bal τ (~80% grp) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `small-q8` | `23.3` | 384 | 257 | `87.6` | `41.1 s` | `463.7 MB` | `0.5585` | `0.9182` | `0.3597` | `0.950` (114 / 266) | `0.940` (132 / 329) |
| `small-fp32` | `84.4` | 384 | 257 | `96.2` | `44.0 s` | `526.9 MB` | `0.5785` | `0.9294` | `0.3509` | `0.965` (109 / 249) | `0.955` (130 / 316) |
| **`reg-small-q8`** | **`23.3`** | **384** | **261** | **`89.3`** | **`41.1 s`** | **`461.3 MB`** | **`0.5187`** | **`0.8948`** | **`0.3761`** | **`0.935` (110 / 250)** | **`0.915` (125 / 323)** |
| `reg-base-q8` | `86.7` | 768 | 261 | `264.9` | `111.8 s` | `586.9 MB` | `0.4902` | `0.9038` | `0.4136` | `0.930` (106 / 268) | `0.920` (117 / 322) |

*\*Benchmark script buffered all 401 preprocessed float32 tensors in RAM (`~241 MB`). In an isolated 60-photo child process without full-shoot buffering, `small-q8` used **`121.5 MB` after load / `237.8 MB` peak RSS** (`loadMs = 462.6 ms`). Production worker streams mini-batches of 8 photos to hold peak RSS near `~240 MB`.*

- `small-q8` vs `small-fp32` correlation: **`r = 0.9906`** (Strict F1 `0.8187`, Balanced F1 `0.8814`) — confirms INT8 preserves quality at 3.6× smaller size.
- `reg-small-q8` adds register tokens for **0 extra bytes and 0 extra latency**, increasing separation spread from `0.3597 → 0.3761`.
- Pairwise correlations across models: `small-q8 ↔ reg-small-q8`: `0.8457` (Strict F1 `0.6098`); `small-q8 ↔ reg-base-q8`: `0.8395` (Strict F1 `0.6000`); `reg-small-q8 ↔ reg-base-q8`: `0.7740` (Strict F1 `0.4988`).

### `onnxruntime-node@1.31.1` Packaging Discovery
Binaries live under **`node_modules/onnxruntime-node/bin/napi-v6/`** (not `napi-v3`) and total **~292 MB** unpruned:
- `win32/x64`: **`65.43 MB`** (`onnxruntime.dll` `30.27 MB`, `DirectML.dll` `17.67 MB`, `dxcompiler.dll` `17.15 MB`, `onnxruntime_binding.node` `0.34 MB`) → CPU-only after stripping DirectML/dxcompiler: **`~30.6 MB`**
- `darwin/arm64`: `libonnxruntime.1.31.1.dylib` `43.23 MB` + `libonnxruntime.1.dylib` `43.23 MB` + binding `0.31 MB` *(no `darwin/x64` binary in 1.31.1 — verify macOS target arch during Phase 4)*
- `linux/x64`: `libonnxruntime.so.1` `45.35 MB` + binding `0.50 MB`
- `linux/arm64`: `24.63 MB`; `win32/arm64`: `70.63 MB`

---

## 3. Directory Layouts

### Feature Cache (per session, auto-deleted by `imagePipeline.clearSessionCache(id)`)
```text
<dataDir>/
├── addons/
│   └── clustering/
│       ├── manifest.json              # version, platform, modelId, modelFile, sha256 checksums
│       ├── models/
│       │   └── dinov2-reg-small-q8.onnx   # 23.3 MiB
│       └── node_modules/
│           ├── onnxruntime-node/      # pruned CPU-only binary for current OS/arch
│           └── onnxruntime-common/
├── sessions/
│   └── <sessionId>.json               # Existing lightweight triage/undo JSON (unchanged schema except compound undo)
└── cache/
    └── <sessionId>/
        ├── thumb/                     # 384px q80 JPEGs (versioned filename suffix _384.jpg)
        ├── preview/
        ├── full/
        └── features/
            ├── manifest.json          # modelId, dim, version, photoId -> { mtimeMs, sizeBytes, offset }
            ├── embeddings.f32         # Raw Float32Array (N × dim × 4 bytes; ~0.59 MB / 401 photos)
            └── clusters.json          # Cached clusters + active sensitivity preset
```

---

## 4. API & WebSocket Contract

### Shared Types (`packages/shared/src/index.ts`)
- `ClusterSensitivity = 'strict' | 'balanced' | 'loose'`
  - Default thresholds for `dinov2-reg-small-q8`: `strict: 0.935`, `balanced: 0.915`, `loose: 0.885`
- `PhotoCluster`:
  - `{ id: string; source: 'exif' | 'dinov2'; subfolder: string; photoIds: string[]; representativePhotoId: string; avgSimilarity?: number; minSimilarity?: number }`
- `ClusteringAddonState = 'not_installed' | 'downloading' | 'ready' | 'error'`
- `ClusteringPhase = 'idle' | 'indexing' | 'clustering' | 'ready' | 'paused' | 'error'`
- `ClusteringStatus`:
  - `{ addonState: ClusteringAddonState; phase: ClusteringPhase; completed: number; total: number; sensitivity: ClusterSensitivity; modelId?: string; downloadProgress?: number; downloadSizeBytes?: number; error?: string }`
- Extend `SessionData` with `clusters: PhotoCluster[]` and `clustering: ClusteringStatus`.
- Extend `ActiveViewState` with `clusterStackMode: boolean`.

### WebSocket Messages
- **Client → Server:**
  - `{ type: 'compare_cluster'; clusterId: string }`
  - `{ type: 'set_cluster_sensitivity'; sensitivity: ClusterSensitivity }`
  - `{ type: 'set_cluster_stack_mode'; enabled: boolean }`
  - `{ type: 'control_clustering'; action: 'start' | 'pause' | 'resume' }`
  - `{ type: 'keep_cluster_winner'; clusterId: string; winnerPhotoId: string; scope: 'visible' | 'cluster' }` (atomic single-undo operation)
- **Server → Client:**
  - `{ type: 'clustering_status'; status: ClusteringStatus }` (throttled ~4 Hz during indexing/download)
  - `{ type: 'clusters_updated'; clusters: PhotoCluster[]; status: ClusteringStatus }` (must NOT reset `activePhotoId` or `zoom`)

### Host-Only REST Endpoints (`apps/server/src/app.ts`)
- `GET /api/clustering/addon` — returns addon install state, size estimate, model info, and platform compatibility.
- `POST /api/clustering/addon/install` — downloads platform archive from GitHub Releases into temp staging dir, verifies SHA-256, atomically swaps into `<dataDir>/addons/clustering/`. Emits progress over WebSocket `clustering_status`.
- `DELETE /api/clustering/addon` — stops worker if running, removes `<dataDir>/addons/clustering/` (keeps session triage untouched).

---

## 5. Phased Implementation Plan

### Phase 1 — Shared Types, Complete-Linkage Engine & Feature Cache
1. **`packages/shared/src/index.ts`**: Add clustering types, thresholds constant, and WS message union members.
2. **`apps/server/src/config.ts`**: Add `addonsDir = path.join(dataDir, 'addons')`.
3. **`apps/server/src/services/imagePipeline.ts`**:
   - Update `SIZE_CONFIG.thumb` to `{ maxDim: 384, quality: 80 }` and suffix thumb cache filenames with `_384.jpg` (so existing `320px` caches never collide).
   - Add `activeInteractiveCount` tracking around `preview`/`full` rendering and expose `hasActiveInteractiveWork(): boolean`.
   - Keep `sharp.cache(false)` to prevent Windows `EBUSY`/`EPERM` on Move exports.
4. **`apps/server/src/services/clustering/clusterAlgorithm.ts`** (new, pure):
   - Cosine pairwise similarity over `Float32Array` (row-chunked / sparse thresholded graph for large `N`).
   - Deterministic **Complete-Linkage** clustering on connected components (`cos ≥ τ` guaranteed for every pair in cluster).
   - Medoid selection (`representativePhotoId`: highest mean similarity to peers) + chronological member ordering.
   - Stable cluster IDs (SHA-1 of sorted `photoIds` or existing convention matching `detectBurstGroups`).
5. **`apps/server/src/services/clustering/featureCache.ts`** (new):
   - Read/write `<cacheDir>/<sessionId>/features/{manifest.json, embeddings.f32, clusters.json}`.
   - Incremental delta detection keyed by `(photoId, mtimeMs, sizeBytes, modelId)`.
   - Atomic writes (temp file + rename) and periodic checkpoints every 50 photos.
6. **`apps/server/src/services/sessionStore.ts`**:
   - Extend `UndoEntry` to support compound multi-photo updates (`changes: Array<{ photoId, prevStatus, prevRotation }>`) while remaining backward-compatible when reading existing single-entry session JSON files.
   - Add `recordClusterWinner(...)` so keeping one winner and rejecting the rest reverts in a single `Ctrl+Z`.

### Phase 2 — Optional Add-On Manager, Forked Worker & Server Wiring
1. **`apps/server/src/services/clustering/addonManager.ts`** (new):
   - Validates `<dataDir>/addons/clustering/manifest.json`, native module, and `.onnx` model (SHA-256).
   - Honors `PICKLOUPE_CLUSTERING_ADDON_DIR` env override for local dev/offline testing.
   - Downloads platform-matched archive from GitHub Releases (configurable base URL via `PICKLOUPE_ADDON_BASE_URL`), extracts safely (no zip/tar slip), verifies checksums, and atomically installs/uninstalls.
2. **`apps/server/src/services/clustering/clusterWorker.ts`** (new):
   - Standalone worker invoked via `child_process.fork` (with `ELECTRON_RUN_AS_NODE: '1'` under Electron).
   - Dynamically loads `onnxruntime-node` from the addon's `node_modules` via `createRequire` (zero bundling into main app).
   - Processes streaming mini-batches of 8 photos from `384px` cached thumb paths (using `sharp.cache(false)`), runs DINOv2 inference (`batchSize = 4`), dynamically reads `seqLen`/`dim`, L2-normalizes CLS token `[:, 0, :]`, sends embeddings back via IPC.
   - Handles `cancel` and `shutdown` cleanly; exits on idle timeout (`60s`).
3. **`apps/server/src/services/clustering/clusterService.ts`** (new):
   - Owns worker lifecycle, idle shutdown timer (`60s`), crash recovery (degrades to EXIF bursts + error state without crashing server).
   - Pre-generates/reuses `384px` thumbs via `ImagePipeline`, checkpoints every 50 photos, pauses batch dispatch while `imagePipeline.hasActiveInteractiveWork()` or a `Move` export is running.
   - Runs Complete-Linkage clustering instantaneously (`<100 ms`) whenever indexing finishes or sensitivity preset changes.
4. **`apps/server/src/app.ts` & `apps/server/src/ws/hub.ts`**:
   - Register host-only `/api/clustering/addon` endpoints.
   - Pause/resume `ClusterService` around `POST /api/export` when `mode === 'move'`.
   - Start/restore clustering on session open, cancel on session close/switch, clear cache on session delete.
   - Handle `compare_cluster`, `set_cluster_sensitivity`, `set_cluster_stack_mode`, `control_clustering`, `keep_cluster_winner`.

### Phase 3 — Frontend Selection Workflow (`apps/web`)
1. **`apps/web/src/api.ts` & `apps/web/src/hooks/usePickloupeSocket.ts`**:
   - Add addon API helpers (`fetchClusteringAddon`, `installClusteringAddon`, `removeClusteringAddon`).
   - Handle `clustering_status` and `clusters_updated` events cleanly without disturbing active photo or zoom.
2. **`apps/web/src/components/desktop/TopBar.tsx`**:
   - Add compact `Groups` button + popover:
     - Add-on not installed: one-click *"Download Smart Grouping (~53 MB)"* with progress bar (non-intrusive).
     - Add-on ready: live progress (`Grouping 140/401` → `110 groups`), `Strict / Balanced / Loose` segmented control, **Collapse stacks** toggle, Pause/Resume, and Remove add-on option.
3. **`apps/web/src/components/desktop/PhotoStage.tsx`**:
   - Upgrade top-center burst pill (`{n} similar shots — Compare`) to support DINOv2 clusters (falls back to EXIF bursts when add-on is absent or still indexing). `C` opens active cluster in Compare mode.
4. **`apps/web/src/components/desktop/CompareStage.tsx`**:
   - Lift the 4-photo truncation when comparing a cluster with >4 photos by adding a lightweight cluster strip/pager to swap frames into the 2–4 synced tiles.
   - Wire `Keep winner` to atomic `keep_cluster_winner` (supporting *"reject visible"* vs *"reject entire group"*).
5. **`apps/web/src/components/desktop/Filmstrip.tsx`**:
   - Subtle cluster indicator badge/grouping; when `clusterStackMode` is enabled, collapse clusters to the `representativePhotoId` cover thumbnail with an `×N` badge.
6. **`apps/web/src/components/remote/PhoneRemote.tsx`**:
   - Reuse existing `"Compare {n}"` button for active DINOv2 clusters.

### Phase 4 — Electron Worker Bundle & Optional Add-On Packaging
1. **`apps/desktop/scripts/bundle.mjs`**:
   - Add second esbuild target compiling `apps/server/src/services/clustering/clusterWorker.ts` → `dist/cluster-worker.cjs` (keeping `sharp` external and `onnxruntime-node` resolved dynamically via `createRequire` from `<dataDir>/addons/clustering/`).
2. **`apps/desktop/electron-builder.yml`**:
   - Add `dist/cluster-worker.cjs` to `asarUnpack` so `child_process.fork` can launch it outside ASAR.
   - Do **NOT** add `onnxruntime-node` or any `.onnx` file to `apps/desktop/stage` or `extraResources`.
3. **`scripts/build-clustering-addon.mjs`** (new) + `package.json` scripts:
   - Builds platform archive `pickloupe-clustering-<os>-<arch>.tar.gz` + `manifest.json` with SHA-256 checksums, pruning all non-target OS/arch dirs under `bin/napi-v6/` and Windows `DirectML.dll`/`dxcompiler.dll`.
   - Fetches pinned `onnx-community/dinov2-with-registers-small/resolve/main/onnx/model_quantized.onnx` (verified by SHA-256).
   - Provide `pnpm addon:dev-install` helper pointing at `<dataDir>/addons/clustering/` for local testing.
4. **`.github/workflows/release.yml`**:
   - Build & upload per-platform clustering add-on archives alongside the base installers on tagged releases.

---

## 6. Technical Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| **Native binary load or crash in Electron** | Loaded dynamically from `<dataDir>/addons/clustering/` inside a forked child process (`ELECTRON_RUN_AS_NODE=1`), completely outside `app.asar`. Crash isolates cleanly and falls back to EXIF bursts. |
| **macOS `x64` missing in `onnxruntime-node@1.31.1`** | Check whether macOS release targets `arm64` only or pin an earlier/compatible `onnxruntime-node` version for `darwin/x64` during Phase 4. |
| **High RAM usage on large shoots** | Stream mini-batches of 8 photos (`~240 MB` peak RSS) and terminate worker after `60s` idle to reclaim 100% OS memory. |
| **UI / zoom / export contention** | Cap `intraOpNumThreads ≤ 4` (half cores), pause batch dispatch during active `preview`/`full` loads and `Move` exports, inherit `sharp.cache(false)`. |
| **Add-on supply-chain / corrupt download** | Download to temp dir, verify pinned SHA-256 of archive + model + manifest before atomic rename; support offline `PICKLOUPE_CLUSTERING_ADDON_DIR`. |
| **False merges in uniform-backdrop shoots** | Complete-Linkage enforces `cos ≥ τ` across *every* pair in a cluster; `Strict 0.935` default keeps clusters tight and high-purity. |

---

## 7. Verification Plan

1. **Unit tests (`apps/server/src/__tests__/`):**
   - `clusterAlgorithm.test.ts`: Complete-Linkage purity (`minPairSim >= τ`), anti-chaining, medoid selection, deterministic IDs, empty/singleton cases, sensitivity preset switching.
   - `featureCache.test.ts`: round-trip `embeddings.f32`, incremental delta detection on `mtimeMs`/`sizeBytes`/model change, corruption recovery, session cache cleanup.
   - `sessionStore.test.ts`: compound `UndoEntry` for `keep_cluster_winner` + backward compatibility with old single-entry JSON.
   - `addonManager.test.ts`: manifest/checksum validation, invalid archive rejection, env override path, clean uninstall.
2. **Integration tests:**
   - WebSocket hub flows (`compare_cluster`, `set_cluster_sensitivity`, `keep_cluster_winner` + single undo, `clusters_updated` preserving `activePhotoId`/`zoom`).
   - Worker smoke test running `dinov2-reg-small-q8.onnx` on sample images and asserting 384-d unit-norm embeddings + clean exit.
3. **Full verification & Electron smoke test:**
   - `pnpm typecheck`, `pnpm test`, `pnpm build`.
   - Manual test in `pnpm desktop:start` (and `pnpm desktop:pack` Windows unpack) with local add-on installed in `<dataDir>/addons/clustering/`: verify base installer excludes `onnxruntime-node` / `.onnx`, forked worker runs under `ELECTRON_RUN_AS_NODE=1`, interactive zoom stays smooth, Move export succeeds with no `EBUSY`, and worker exits after 60s idle.
