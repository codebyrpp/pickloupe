import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPort = process.env.PICKFRAME_PORT || '4173';
const webPort = process.env.PICKFRAME_WEB_PORT || '5173';

const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

const serverProc = spawn(
  pnpmCmd,
  ['--filter', '@pickframe/server', 'dev'],
  {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      PICKFRAME_PORT: serverPort,
      PICKFRAME_PAIRING_PORT: webPort,
    },
  }
);

const webProc = spawn(
  pnpmCmd,
  ['--filter', '@pickframe/web', 'dev', '--', '--port', webPort, '--host', '0.0.0.0'],
  {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      PICKFRAME_SERVER_PORT: serverPort,
    },
  }
);

function shutdown() {
  serverProc.kill();
  webProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

serverProc.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    webProc.kill();
    process.exit(code);
  }
});

webProc.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    serverProc.kill();
    process.exit(code);
  }
});
