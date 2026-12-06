// `npm run online`: play with friends anywhere.
//   1. builds the optimized game
//   2. serves it (with the multiplayer server) on this PC
//   3. opens a free Cloudflare quick tunnel and prints a public https link
// Nothing to configure: no account, no router port forwarding. The link changes
// every time you run this, and stops working when you press Ctrl+C.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const binDir = path.join(root, 'tools', 'bin');
const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
const local = path.join(binDir, exe);

async function ensureCloudflared() {
  // already on PATH?
  const onPath = await new Promise((res) => {
    const p = spawn(exe, ['--version'], { stdio: 'ignore', shell: false });
    p.on('error', () => res(false));
    p.on('exit', (c) => res(c === 0));
  });
  if (onPath) return exe;
  if (fs.existsSync(local)) return local;
  const arch = os.arch() === 'arm64' ? 'arm64' : 'amd64';
  const file =
    process.platform === 'win32' ? `cloudflared-windows-${arch}.exe`
      : process.platform === 'darwin' ? `cloudflared-darwin-${arch}.tgz`
        : `cloudflared-linux-${arch}`;
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${file}`;
  console.log(`  Downloading Cloudflare's tunnel tool (one time, ~60 MB)…\n  ${url}`);
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`download failed: ${r.status}`);
  fs.mkdirSync(binDir, { recursive: true });
  const buf = Buffer.from(await r.arrayBuffer());
  if (file.endsWith('.tgz')) {
    const tgz = path.join(binDir, file);
    fs.writeFileSync(tgz, buf);
    await new Promise((res, rej) => spawn('tar', ['-xzf', tgz, '-C', binDir], { stdio: 'inherit' }).on('exit', (c) => (c ? rej(new Error('untar failed')) : res())));
  } else {
    fs.writeFileSync(local, buf);
  }
  fs.chmodSync(local, 0o755);
  return local;
}

console.log('\n  OVERWATCH: KATHMANDU — going online\n  Building the game…');
const { build, preview } = await import('vite');
await build({ root, logLevel: 'warn' });
const server = await preview({ root, preview: { host: '127.0.0.1', port: 4173, strictPort: true } });
console.log('  Game server running on http://127.0.0.1:4173');

const cf = await ensureCloudflared();
const tunnel = spawn(cf, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:4173'], { stdio: ['ignore', 'pipe', 'pipe'] });
let shown = false;
const scan = (chunk) => {
  const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    console.log('\n  ============================================================');
    console.log(`   Send this link to your friends:  ${m[0]}`);
    console.log('   Everyone opens it, presses MULTIPLAYER, and joins.');
    console.log('   (It can take ~20 seconds before the link starts working.)');
    console.log('  ============================================================\n  Press Ctrl+C to stop.\n');
  }
};
tunnel.stdout.on('data', scan);
tunnel.stderr.on('data', scan);
tunnel.on('exit', (c) => {
  console.log(`  tunnel closed (${c})`);
  server.httpServer.close();
  process.exit(c ?? 0);
});
const stop = () => {
  tunnel.kill();
  server.httpServer.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
