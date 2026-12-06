import { defineConfig } from 'vite';
import { multiplayerPlugin } from './mp-server.js';

// `npm run host` (OW_LAN=1) listens on every network interface so friends on
// the same Wi-Fi can join at http://<this-pc's-ip>:5173. Plain `npm run dev`
// stays on this machine only.
const HOST = process.env.OW_LAN ? '0.0.0.0' : '127.0.0.1';

export default defineConfig({
  plugins: [multiplayerPlugin()],
  // Bind IPv4 explicitly: the default `localhost` binds ::1 only on macOS,
  // which the capture harness (127.0.0.1) cannot reach.
  // `hmr: false` when the capture harness owns the server (OW_NO_HMR=1): a file
  // saved by a concurrently-working agent otherwise reloads the page mid-capture
  // and playwright fails with "Execution context was destroyed".
  server: {
    host: HOST,
    port: 5173,
    strictPort: true,
    hmr: process.env.OW_NO_HMR ? false : undefined,
    // `npm run online` serves through a Cloudflare quick tunnel
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: { host: HOST, port: 4173, strictPort: true, allowedHosts: ['.trycloudflare.com'] },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 4096 },
  // Large binary game assets served verbatim.
  assetsInclude: ['**/*.ktx2', '**/*.hdr', '**/*.exr', '**/*.bin', '**/*.glb'],
});
