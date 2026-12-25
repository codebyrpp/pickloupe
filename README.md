# PickFrame

**Pick photos on your big screen, triage from your phone.**

PickFrame is a local, non-destructive photo-picking app built for culling large sets of photos (weddings, events, travel, studio shoots) without manually dragging files between folders. Open a local folder on your computer, scan a QR code with your phone over Wi-Fi, and swipe through your shoot while viewing full-size previews on your laptop or monitor.

---

## Features

- **Zero-install Phone Remote**: Scan a QR code on the same Wi-Fi network to control PickFrame from your phone browser—no app store install required.
- **Non-Destructive Triage**: Mark photos as **Keep**, **Maybe**, or **Reject** with full **Undo**. Original folders are never modified until you explicitly export.
- **Friendly Zoom & Pan**:
  - Smooth continuous zoom from Fit (`100%`) up to `500%`, with zero-flash background full-resolution loading above `125%`.
  - Scroll-wheel / trackpad pinch zoom toward the cursor, click-and-drag pan, double-click Fit ↔ `200%`, and a corner minimap navigator.
  - Dedicated **Zoom** mode on the phone remote with 2-finger pinch, 1-finger pan, and live mirroring onto the desktop screen.
- **Side-by-Side Compare & Burst Detection**: Automatically groups rapid-fire bursts (`≤ 3s` apart) and lets you compare photos side by side with synchronized zoom and pan.
- **Smart Format Support**: Handles JPEG, PNG, WebP, HEIC, and pairs RAW+JPEG files (`.CR2`, `.CR3`, `.NEF`, `.ARW`, `.DNG`, `.RAF`, `.ORF`, `.RW2`) so paired files stay together on export.
- **Flexible Export**: Copy picks to a new folder, Move picks out, or export a plain-text filename list (ideal for sending selections back to a photographer).
- **Studio Themes**: Warm Dark Studio and Light Gallery themes.

---

## Requirements

- [Node.js](https://nodejs.org/) **20+**
- [pnpm](https://pnpm.io/) **9+** (or enable via `corepack enable`)

---

## Quick Start

```bash
git clone https://github.com/<your-username>/pickframe.git
cd pickframe
pnpm install
pnpm build
pnpm start
```

PickFrame starts a local server (default `http://localhost:4173`) and automatically opens your browser.

### Double-Click Launchers
- **Windows**: Double-click `start-pickframe.bat`
- **macOS / Linux**: Double-click `start-pickframe.command` (run `chmod +x start-pickframe.command` once on macOS/Linux if needed)

---

## Pairing Your Phone

1. Make sure your computer and phone are on the **same Wi-Fi network**.
2. Click **Pair Phone** in the top bar (or scan the QR code shown on screen).
3. Your phone opens the PickFrame remote directly in Safari / Chrome.

> **Windows Firewall note:** On first launch, Windows Defender Firewall may ask whether to allow Node.js to communicate on **Private networks**. Click **Allow** so your phone can reach the local server over Wi-Fi.

---

## Controls & Shortcuts

### Desktop Keyboard
| Key | Action |
| --- | --- |
| `K` / `1` | Mark **Keep** |
| `M` / `2` | Mark **Maybe** |
| `X` / `3` / `Backspace` | Mark **Reject** |
| `←` / `→` | Previous / Next photo |
| `Z` or Double-click | Toggle Fit ↔ `200%` zoom |
| `+` / `-` / `0` | Zoom in / Zoom out / Reset to Fit |
| `R` | Rotate 90° |
| `C` | Toggle Side-by-Side Compare |
| `Ctrl+Z` / `Cmd+Z` | Undo last decision |
| `Esc` | Reset zoom (or exit Compare mode) |

### Phone Remote
- **Triage mode**: Swipe right (**Keep**), left (**Reject**), up (**Maybe**), or tap the bottom action buttons.
- **Zoom mode**: Tap **Zoom** to pause swiping, then pinch with two fingers, drag with one finger, double-tap for `200%`, or use `-` / `Fit` / `+` one-handed controls. Your desktop screen mirrors the zoomed region live.

---

## Configuration

PickFrame stores session state and thumbnail caches outside your photo folders:
- **Windows**: `%APPDATA%\pickframe`
- **macOS**: `~/Library/Application Support/pickframe`
- **Linux**: `~/.config/pickframe`

Optional environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PICKFRAME_PORT` | `4173` | Server port (auto-increments if already in use) |
| `PICKFRAME_HOST` | `0.0.0.0` | Bind address (`0.0.0.0` allows LAN phone pairing) |
| `PICKFRAME_DATA_DIR` | OS app-data dir | Custom directory for sessions and image cache |
| `PICKFRAME_OPEN` | `0` | Set to `1` to auto-open the desktop viewer on start |

---

## Development

```bash
pnpm dev        # Run backend + Vite dev server with hot reload
pnpm typecheck  # Type-check shared, server, and web packages
pnpm test       # Run unit and WebSocket integration tests
pnpm build      # Build all packages for production
```

---

## License

[MIT](./LICENSE)
