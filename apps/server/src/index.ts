import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import open from 'open';
import { createServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultWebDist = path.resolve(__dirname, '../../web/dist');

async function start() {
  const shouldOpen = process.argv.includes('--open') || process.env.PICKLOUPE_OPEN === '1';
  const webDistDir = fs.existsSync(defaultWebDist) ? defaultWebDist : undefined;

  const { app, config, pairing, hub } = await createServer({ webDistDir });

  let port = config.port;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await app.listen({ host: config.host, port });
      break;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE' && attempt < 9) {
        port += 1;
        continue;
      }
      throw err;
    }
  }

  const pairingInfo = await pairing.getPairingInfo(
    config.pairingPort ?? port,
    hub.isPhoneConnected()
  );

  const localUrl = `http://localhost:${config.pairingPort ?? port}`;
  console.log('');
  console.log('  PickLoupe is running');
  console.log(`  Desktop viewer : ${localUrl}`);
  console.log(`  Phone remote   : ${pairingInfo.remoteUrl}`);
  console.log(`  Session data   : ${config.dataDir}`);
  console.log('');

  if (shouldOpen && webDistDir) {
    try {
      await open(localUrl);
    } catch {
      // Ignore browser launch errors (e.g., headless environments)
    }
  }
}

start().catch((err) => {
  console.error('Failed to start PickLoupe server:', err);
  process.exit(1);
});
