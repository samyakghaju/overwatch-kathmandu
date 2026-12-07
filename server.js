// Standalone multiplayer server, for when the game itself is on a static host
// (Vercel). Deploy this to Render (see render.yaml), then build the game with
// VITE_MP_URL=https://<your-service>.onrender.com so it connects here.
//
//   node server.js            listens on $PORT (Render sets it) or 8080
//
// Env:
//   PORT              port to listen on
//   ALLOWED_ORIGINS   optional comma list of sites allowed to connect, e.g.
//                     "https://my-game.vercel.app,.vercel.app" (a leading dot
//                     allows every subdomain). Empty = anyone.
//   OW_MODE           optional: pin every room to one mode (ffa, tdm, kc, dom, hp, inf, gun)
import http from 'node:http';
import { attachMultiplayer } from './mp-server.js';

const port = Number(process.env.PORT) || 8080;
const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

let mp = null;
const server = http.createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
    });
    return res.end();
  }
  if (path === '/mp/info') return mp.info(req, res);
  if (path === '/mp/rooms') return mp.list(req, res);
  if (path === '/' || path === '/health') {
    let players = 0;
    for (const r of mp.rooms.values()) players += r.size;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ ok: true, rooms: mp.rooms.size, players }));
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

mp = attachMultiplayer(server, null, { origins });

server.listen(port, '0.0.0.0', () => {
  console.log(`[mp] multiplayer server listening on :${port}`);
  if (origins.length) console.log(`[mp] allowed origins: ${origins.join(', ')}`);
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
