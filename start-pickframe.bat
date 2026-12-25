@echo off
setlocal
cd /d "%~dp0"

where pnpm >nul 2>nul
if errorlevel 1 (
  echo [PickFrame] pnpm was not found in PATH.
  echo Install Node.js 20+ and enable pnpm via: corepack enable
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [PickFrame] Installing dependencies...
  call pnpm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist "apps\web\dist\index.html" (
  echo [PickFrame] Building PickFrame for first launch...
  call pnpm build
  if errorlevel 1 (
    pause
    exit /b 1
  )
) else if not exist "apps\server\dist\index.js" (
  echo [PickFrame] Building server...
  call pnpm build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo [PickFrame] Starting PickFrame...
call pnpm start
if errorlevel 1 (
  pause
  exit /b 1
)
