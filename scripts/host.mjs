// `npm run host`: serve the game on the local network so friends can join.
import os from 'node:os';
process.env.OW_LAN = '1';
const { createServer } = await import('vite');
const server = await createServer();
await server.listen();
const ips = Object.values(os.networkInterfaces())
  .flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address);
console.log('\n  OVERWATCH: KATHMANDU — multiplayer host is running');
console.log('  You:      http://127.0.0.1:5173');
for (const ip of ips) console.log(`  Friends:  http://${ip}:5173   (same Wi-Fi / LAN)`);
console.log('\n  Everyone opens the link, presses MULTIPLAYER, and joins. Ctrl+C to stop.\n');
