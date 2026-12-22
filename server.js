import { fileURLToPath } from 'node:url';
import { createApp, lanAddress } from './src/app.js';

const port = Number(process.env.PORT) || 3000;
const dataFile = process.env.DATA_FILE || fileURLToPath(new URL('./data/rooms.json', import.meta.url));
const app = createApp({ dataFile, publicUrl: process.env.RENDER_EXTERNAL_URL });

try {
  await app.listen(port);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Close the other copy, or set PORT to another number.` : e.message);
  process.exit(1);
}

const ip = lanAddress();
console.log('\nUndercover is running.\n');
console.log(`  On this laptop:       http://localhost:${port}`);
if (ip) console.log(`  Friends, same Wi-Fi:  http://${ip}:${port}`);
console.log('\nKeep this window open while you play. Press Ctrl+C to stop.\n');

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    process.exit(0);
  });
}
