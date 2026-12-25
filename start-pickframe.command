#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "[PickFrame] pnpm was not found in PATH."
  echo "Install Node.js 20+ and enable pnpm via: corepack enable"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[PickFrame] Installing dependencies..."
  pnpm install
fi

if [ ! -f "apps/web/dist/index.html" ] || [ ! -f "apps/server/dist/index.js" ]; then
  echo "[PickFrame] Building PickFrame for first launch..."
  pnpm build
fi

echo "[PickFrame] Starting PickFrame..."
exec pnpm start
