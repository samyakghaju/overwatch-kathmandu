/**
 * Where the multiplayer server lives.
 *
 * Built with VITE_MP_URL (e.g. https://claude-of-duty-mp.onrender.com) the game
 * connects to that server — the setup for a static deploy such as Vercel.
 * Without it, the server is the page's own origin (npm run dev / host / online).
 */
const RAW = String(import.meta.env?.VITE_MP_URL ?? '').trim().replace(/\/+$/, '');

/** true when the server is on another host (it may be asleep on a free plan). */
export const MP_REMOTE = !!RAW;

function httpBase() {
  if (!RAW) return '';
  return RAW.replace(/^ws(s?):\/\//i, 'http$1://').replace(/^(?!https?:\/\/)/i, 'https://');
}

function wsBase() {
  if (!RAW) return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  return httpBase().replace(/^http(s?):\/\//i, 'ws$1://');
}

const q = (room) => (room ? `?room=${encodeURIComponent(room)}` : '');

export const mpSocketUrl = (room) => `${wsBase()}/mp${q(room)}`;
export const mpInfoUrl = (room) => `${httpBase()}/mp/info${q(room)}`;
export const mpRoomsUrl = () => `${httpBase()}/mp/rooms`;

/** Normalise a typed room code: A-Z / 0-9, 3..8 chars, or '' (the public match). */
export function cleanRoom(code) {
  const c = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length >= 3 && c !== 'PUBLIC' ? c : '';
}

/** A fresh private room code, without look-alike characters. */
export function newRoomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(5));
  for (const b of r) s += A[b % A.length];
  return s;
}
