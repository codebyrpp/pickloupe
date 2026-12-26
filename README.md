<div align="center">

<img src="./apps/web/public/favicon.svg" alt="PickLoupe logo" width="76" height="76" />

# PickLoupe

Pick photos on your desktop viewer and triage them from your phone.

PickLoupe is a local photo-picking app. Open a folder on your computer, scan a QR code on Wi-Fi, and mark photos as Keep, Maybe, or Reject from your phone browser.

[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?style=flat-square)](./LICENSE)

[Quick start](#quick-start) | [Visual tour](#visual-tour) | [Smart grouping](#smart-grouping-optional-add-on) | [Pairing your phone](#pairing-your-phone) | [Controls and shortcuts](#controls-and-shortcuts) | [Configuration](#configuration)

<br />

<img src="./docs/screenshots/desktop-viewer.webp" alt="PickLoupe desktop viewer in dark theme" width="100%" />

</div>

---

## Why PickLoupe

Sorting hundreds of photos from a photographer by dragging files into folders is slow. PickLoupe separates picking from file operations.

- **Local and non-destructive.** PickLoupe reads your source folder without modifying it. It stores triage decisions and thumbnails in your OS app-data directory until you run an export.
- **Browser-based phone remote.** Scan a QR code on the same Wi-Fi network to control the desktop viewer from Safari or Chrome. No phone app install is required.
- **Format, burst, and visual grouping support.** PickLoupe reads JPEG, PNG, WebP, and HEIC files, pairs companion RAW files (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2), groups EXIF bursts taken within 3 seconds, and offers an optional local DINOv2 add-on to group visually similar retakes even when EXIF timestamps are missing.

---

## Visual tour

### Phone remote

The phone remote connects over WebSocket and sends triage and zoom actions to the desktop viewer in real time.

<p align="center">
  <img src="./docs/screenshots/phone-remote.webp" alt="Phone remote showing swipe triage controls" width="300" />
</p>

### Zoom and minimap

Scroll wheel and trackpad pinch zoom toward the cursor from 100% to 500%. Above 125%, PickLoupe loads and decodes the full-resolution image in the background before swapping it in. While zoomed, a corner minimap shows the active viewport and lets you click or drag to pan.

<img src="./docs/screenshots/zoom-minimap.webp" alt="Desktop viewer zoomed to 250 percent with corner minimap" width="100%" />

### Side-by-side compare

Compare mode displays up to 4 photos side by side or opens a detected burst directly. Zoom and pan stay synchronized across all visible tiles, and each tile has a Keep winner button.

<img src="./docs/screenshots/compare-mode.webp" alt="Side-by-side compare mode" width="100%" />

### Dark and light themes

PickLoupe includes a dark theme and a light theme that you can toggle from the top bar.

<img src="./docs/screenshots/light-theme.webp" alt="PickLoupe light theme" width="100%" />

---

## Features

| Area | What PickLoupe does |
| --- | --- |
| Triage and filters | Mark photos as Keep, Maybe, or Reject, undo previous decisions, and filter by All, Unreviewed, Keeps, Maybes, or Rejected. |
| Zoom and pan | Zoom continuously from 100% to 500% toward the cursor, double-click to toggle between Fit and 200%, pan by dragging or via the corner minimap, and load full-resolution images above 125%. |
| Phone remote | Pair over LAN with a QR code, swipe to triage, or enter Zoom mode for two-finger pinch and one-finger pan mirrored onto the desktop viewer. |
| Compare and bursts | Group burst shots taken within 3 seconds, compare up to 4 photos side by side with synced zoom and pan, page through larger groups, and keep a winner in one atomic undoable action. |
| Smart grouping (add-on) | Optional local DINOv2 add-on (~53–68 MB) installed from Settings. Groups visually similar shots without EXIF dates, supports Strict / Balanced / Loose presets, collapsible filmstrip stacks, and automatic background or on-request execution. |
| Formats | Decode JPEG, PNG, WebP, and HEIC images, and keep paired RAW files linked to their JPEG counterpart during export. |
| Export | Copy selected photos to a target folder, move them out of the source folder, or export a plain-text filename list. |

---

## Quick start

### Desktop app installers

Download the installer for your system from the [latest GitHub release](https://github.com/codebyrpp/pickloupe/releases/latest). No Node.js install is required.

- Windows installer ends in `.exe`.
- macOS installer ends in `.dmg`.
- Linux installer ends in `.AppImage`.

The desktop app runs PickLoupe in a native window and opens folders through your system folder picker.

### Run from a terminal

#### Requirements

- [Node.js](https://nodejs.org/) 20 or newer
- [pnpm](https://pnpm.io/) 9 or newer, or enable it with `corepack enable`

```bash
git clone https://github.com/codebyrpp/pickloupe.git
cd pickloupe
pnpm install
pnpm build
pnpm start
```

PickLoupe binds to `http://localhost:4173`, increments the port if 4173 is in use, and opens the desktop viewer in your browser.

### Double-click launchers

- On Windows, double-click `start-pickloupe.bat`.
- On macOS or Linux, double-click `start-pickloupe.command`. Run `chmod +x start-pickloupe.command` once if your system blocks execution.

---

## Smart grouping (optional add-on)

When photographers deliver exported JPEGs with EXIF timestamps stripped, time-based burst detection cannot group retakes. PickLoupe offers an optional **Smart Grouping** add-on powered by local DINOv2 embeddings (`dinov2-with-registers-small` INT8) and Complete-Linkage clustering:

- **Zero base installer bloat.** The add-on is downloaded separately from **Settings** (or the **Groups** toolbar button) and verified with SHA-256 checksums (`~53 MB` Windows x64 CPU-only, `~66 MB` macOS Apple Silicon, `~68 MB` Linux x64).
- **100% local and non-blocking.** Inference runs in an isolated child process that yields during interactive zoom and `Move` exports, caches embeddings per session, and exits automatically after 60 seconds idle to reclaim memory.
- **Your choice of workflow.** Open **Settings** (from the Launcher or top bar) to choose **Run automatically in background** (default) or **Run only on request**, and set your default sensitivity (**Strict**, **Balanced**, or **Loose**).
- **Fast group culling.** Switch sensitivity presets instantaneously from cached embeddings, collapse similar shots into stacks in the filmstrip, page through groups larger than 4 in Compare mode, and keep a winner (rejecting visible tiles or the whole group) with single-step `Ctrl+Z` undo.

---

## Pairing your phone

1. Connect your computer and phone to the same Wi-Fi network.
2. Click Pair phone in the top bar and scan the QR code with your phone camera.
3. Open the link in Safari or Chrome to connect to the active session.

> [!TIP]
> On Windows, Windows Defender Firewall may prompt you on first launch to allow `PickLoupe.exe` or Node.js on Private networks. Click Allow so your phone can reach the local server over Wi-Fi.

---

## Controls and shortcuts

<details open>
<summary>Desktop keyboard and mouse</summary>

| Input | Action |
| --- | --- |
| `K` or `1` | Mark Keep |
| `M` or `2` | Mark Maybe |
| `R`, `X`, `3`, or `Backspace` | Mark Reject |
| `Left arrow` or `Right arrow` | Move to the previous or next photo |
| `Scroll` or `Trackpad pinch` | Zoom toward the cursor between 100% and 500% |
| `Click and drag` | Pan the zoomed photo, or drag inside the corner minimap |
| `Double-click` or `Z` | Toggle between Fit and 200% zoom |
| `+`, `-`, or `0` | Zoom in, zoom out, or reset to Fit |
| `C` | Toggle Compare mode |
| `Ctrl+Z` or `Cmd+Z` | Undo the last decision |
| `Esc` | Reset zoom, or exit Compare mode if already at Fit |

</details>

<details>
<summary>Phone remote gestures</summary>

- In triage mode, swipe right to mark Keep, swipe left to mark Reject, swipe up to mark Maybe, or tap the bottom buttons.
- In zoom mode, tap Zoom to pause swipe triage. Pinch with two fingers to zoom, drag with one finger to pan, double-tap to toggle between Fit and 200%, or use the `-`, `Fit`, and `+` buttons. The desktop viewer mirrors the zoomed region live.

</details>

---

## Configuration

PickLoupe stores session data, settings, optional add-ons, and thumbnail/feature caches outside your photo folders:

- On Windows, `%APPDATA%\pickloupe`
- On macOS, `~/Library/Application Support/pickloupe`
- On Linux, `~/.config/pickloupe`

Optional environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PICKLOUPE_PORT` | `4173` | Server port. PickLoupe increments the port if it is already in use. |
| `PICKLOUPE_HOST` | `0.0.0.0` | Bind address. `0.0.0.0` allows LAN phone pairing. |
| `PICKLOUPE_DATA_DIR` | OS app-data directory | Custom directory for sessions, settings, add-ons, and caches. |
| `PICKLOUPE_OPEN` | `0` | Set to `1` to open the desktop viewer in your browser on start. |
| `PICKLOUPE_CLUSTERING_ADDON_DIR` | `<dataDir>/addons/clustering` | Custom path to an unpacked clustering add-on (useful for offline or local dev testing). |
| `PICKLOUPE_ADDON_BASE_URL` | Latest GitHub release URL | Override download base URL for the clustering add-on archives. |

---

## Development

```bash
pnpm install

# Desktop / local Fastify server mode
pnpm dev
pnpm build
pnpm typecheck
pnpm test
pnpm test:e2e

# Standalone Web PWA mode (client-side only, outputs to apps/web/dist-pwa)
pnpm dev:web-pwa
pnpm build:web-pwa
pnpm test:e2e:web

# Electron packaging & verification
pnpm desktop:pack
pnpm desktop:verify-pack
```

See [docs/web-pwa-architecture.md](docs/web-pwa-architecture.md) for the dual-runtime architecture, browser capability matrix (including Web PWA HEIC/STUN limitations), and Cloudflare free-tier deployment guide for `https://pickloupe.pavanpitiwaduge.com`.

```bash
pnpm dev            # Run the Fastify backend and Vite dev server with hot reload
pnpm typecheck      # Type-check the shared, server, web, and desktop packages
pnpm test           # Run unit and WebSocket integration tests
pnpm build          # Build all packages for production
pnpm desktop:start      # Build and launch the Electron desktop app locally
pnpm desktop:dist       # Build the desktop installer for your current OS
pnpm addon:dev-install  # Build and install the local DINOv2 clustering add-on for development
pnpm addon:build        # Build the distributable clustering add-on archive for your current OS
```

---

## License

[MIT](./LICENSE)
