#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "[PickLoupe] pnpm was not found in PATH."
  echo "Install Node.js 20+ and enable pnpm via: corepack enable"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[PickLoupe] Installing dependencies..."
  pnpm install
fi

if [ ! -f "apps/web/dist/index.html" ] || [ ! -f "apps/server/dist/index.js" ]; then
  echo "[PickLoupe] Building PickLoupe for first launch..."
  pnpm build
fi

echo "[PickLoupe] Starting PickLoupe..."
exec pnpm start
