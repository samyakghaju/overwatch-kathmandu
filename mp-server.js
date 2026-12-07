/**
 * Multiplayer server. Runs two ways:
 *   - as a Vite plugin, so `npm run dev`, `npm run host` and `npm run online`
 *     serve the game and the match from one port;
 *   - standalone (`node server.js`), e.g. on Render, for a game deployed to a
 *     static host such as Vercel (the client finds it through VITE_MP_URL).
 * WebSocket /mp?room=CODE, match info at GET /mp/info?room=CODE.
 *
 * ROOMS: every room code is its own independent match (own players, mode,
 * map, clock). No code = the PUBLIC room. Private rooms are created on first
 * join and removed once empty.
 *
 * The server owns the MATCH (mode, map, clock, score limit, teams, scores,
 * Kill Confirmed tags, rotation) and relays everything else. Every client owns
 * its own player: the SHOOTER detects a hit and sends it, the VICTIM applies it
 * (so spawn protection, armour and health are the victim's), and the victim
 * reports its own death.
 *
 *   modes   ffa  Free for All       first to 20 kills, 8 min
 *           tdm  Team Deathmatch    first team to 40,  10 min
 *           kc   Kill Confirmed     first team to 30 confirms, 10 min
 *           dom  Domination         hold flags A/B/C, +1 per flag every 5 s, first to 100
 *           hp   Hardpoint          one zone that moves every 60 s, +1/s while held, first to 150
 *           inf  Infected           one player starts infected, the dead join them;
 *                                   survivors win if anyone is left at 5 min
 *           gun  Gun Game           rifle -> smg -> pistol, 4 kills each, first to 12
 *   rotation ffa -> tdm -> dom -> kc -> hp -> gun -> inf -> ...  (OW_MODE=tdm pins one)
 *
 * Zones (dom / hp) are placed by the clients from the map's spawn points; each
 * client reports which zone index it stands in (`z` in its state), and the
 * server counts who holds what.
 */
import { WebSocketServer } from 'ws';

const MAX_PLAYERS = 12;
const MAX_HIT = 160;
const END_PAUSE = 14; // seconds of results screen before the next match
const TAG_LIFE = 30;

export const MODES = {
  ffa: { label: 'Free for All', short: 'FFA', limit: 20, time: 8 * 60, teams: false },
  tdm: { label: 'Team Deathmatch', short: 'TDM', limit: 40, time: 10 * 60, teams: true },
  kc: { label: 'Kill Confirmed', short: 'KC', limit: 30, time: 10 * 60, teams: true },
  dom: { label: 'Domination', short: 'DOM', limit: 100, time: 10 * 60, teams: true, zones: true },
  hp: { label: 'Hardpoint', short: 'HP', limit: 150, time: 10 * 60, teams: true, zones: true },
  inf: { label: 'Infected', short: 'INF', limit: 0, time: 5 * 60, teams: true },
  gun: { label: 'Gun Game', short: 'GUN', limit: 12, time: 8 * 60, teams: false },
};
const ROTATION = ['ffa', 'tdm', 'dom', 'kc', 'hp', 'gun', 'inf'];
const ZONES = 3; // A, B, C on every map
const CAP_TIME = 8; // seconds for one player to take a flag (more players = faster, up to 3x)
const DOM_TICK = 5; // seconds between Domination score ticks
const HP_MOVE = 60; // seconds before the hardpoint moves
const MAPS = ['kathmandu', 'boudha'];

const CRLF = '\r\n\r\n';
const ROOM_RE = /^[A-Z0-9]{3,8}$/;
const MAX_ROOMS = 100;
export const PUBLIC_ROOM = 'PUBLIC';

/** Room code from a request URL ('/mp?room=abcd' -> 'ABCD'; missing/invalid -> PUBLIC). */
export function roomFromUrl(url) {
  let c = '';
  try {
    c = (new URL(url ?? '/', 'http://x').searchParams.get('room') ?? '').trim().toUpperCase();
  } catch {}
  return ROOM_RE.test(c) ? c : PUBLIC_ROOM;
}

/** One independent match: its own players, mode, map, clock and scores. */
function createRoom(code) {
  const tagLog = code === PUBLIC_ROOM ? '[mp]' : `[mp ${code}]`;
  {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
    const players = new Map(); // id -> player
    let nextId = 1;
    const room = {
      map: null,
      mode: process.env.OW_MODE && MODES[process.env.OW_MODE] ? process.env.OW_MODE : 'ffa',
      state: 'waiting', // waiting | playing | ended
      endsAt: 0,
      nextAt: 0,
      teams: { red: 0, blue: 0 },
      tags: new Map(),
      nextTag: 1,
      winner: null,
      zones: [], // dom: { o: owner team, c: capturing team, p: progress 0..1 }
      startedAt: 0,
      domT: 0,
    };

    const send = (ws, msg) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(msg));
    };
    const broadcast = (msg, except = null) => {
      const s = JSON.stringify(msg);
      for (const [id, p] of players) if (id !== except && p.ws.readyState === 1) p.ws.send(s);
    };
    const scoreboard = () =>
      [...players].map(([id, p]) => ({
        id, name: p.name, team: p.team, k: p.kills, d: p.deaths, hs: p.hs, st: p.streak,
        best: p.best, ping: p.ping, lvl: p.level, cf: p.confirms,
      }));
    const matchInfo = () => ({
      mode: room.mode,
      map: room.map,
      state: room.state,
      left: Math.max(0, Math.round((room.endsAt - Date.now()) / 1000)),
      limit: MODES[room.mode].limit,
      teams: room.teams,
      next: room.state === 'ended' ? Math.max(0, Math.round((room.nextAt - Date.now()) / 1000)) : 0,
      winner: room.winner,
      ...objInfo(),
    });
    const hpZone = () => Math.floor((Date.now() - room.startedAt) / (HP_MOVE * 1000)) % ZONES;
    const objInfo = () => {
      if (room.mode === 'dom') return { zones: room.zones.map((z) => ({ o: z.o, c: z.c, p: +z.p.toFixed(2) })) };
      if (room.mode === 'hp') {
        const hz = room.zones[0] ?? { o: 'none' };
        const left = HP_MOVE - (((Date.now() - room.startedAt) / 1000) % HP_MOVE);
        return { hp: hpZone(), hpo: hz.o, hpLeft: Math.round(left) };
      }
      return {};
    };
    const pushScores = () => broadcast({ t: 'score', list: scoreboard(), match: matchInfo() });
    const cleanName = (n) =>
      String(n ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16) || `Player${nextId}`;

    const pickTeam = () => {
      if (!MODES[room.mode].teams) return 'none';
      let r = 0, b = 0;
      for (const p of players.values()) {
        if (p.team === 'red') r++;
        else if (p.team === 'blue') b++;
      }
      return r <= b ? 'red' : 'blue';
    };

    const startMatch = (rotate) => {
      if (rotate && !process.env.OW_MODE) room.mode = ROTATION[(ROTATION.indexOf(room.mode) + 1) % ROTATION.length];
      room.state = 'playing';
      room.endsAt = Date.now() + MODES[room.mode].time * 1000;
      room.teams = { red: 0, blue: 0 };
      room.tags.clear();
      room.winner = null;
      room.startedAt = Date.now();
      room.domT = 0;
      room.zones = [];
      if (room.mode === 'dom') for (let i = 0; i < ZONES; i++) room.zones.push({ o: 'none', c: 'none', p: 0 });
      if (room.mode === 'hp') room.zones.push({ o: 'none' });
      // reset stats and rebalance teams
      for (const p of players.values()) {
        p.kills = p.deaths = p.hs = p.streak = p.best = p.confirms = 0;
        p.team = 'none';
      }
      if (room.mode === 'inf') {
        for (const p of players.values()) p.team = 'red';
        infectRandom();
      } else for (const p of players.values()) p.team = pickTeam();
      broadcast({ t: 'match', match: matchInfo(), list: scoreboard(), start: true });
      console.log(`${tagLog} match: ${MODES[room.mode].label} on ${room.map}`);
    };

    const endMatch = () => {
      if (room.state !== 'playing') return;
      room.state = 'ended';
      room.nextAt = Date.now() + END_PAUSE * 1000;
      const list = scoreboard();
      if (room.mode === 'inf') {
        const alive = [...players.values()].some((p) => p.team === 'red');
        room.winner = { team: alive ? 'red' : 'blue' };
      } else if (MODES[room.mode].teams) {
        const { red, blue } = room.teams;
        room.winner = red === blue ? { draw: true } : { team: red > blue ? 'red' : 'blue' };
      } else {
        const top = [...list].sort((a, b) => b.k - a.k || a.d - b.d)[0];
        room.winner = top ? { id: top.id, name: top.name } : { draw: true };
      }
      broadcast({ t: 'end', match: matchInfo(), list });
      for (const tag of room.tags.keys()) broadcast({ t: 'untag', id: tag, kind: 'expire' });
      room.tags.clear();
    };

    // ---- Infected -----------------------------------------------------------
    const infCount = () => {
      let r = 0, b = 0;
      for (const p of players.values()) p.team === 'red' ? r++ : p.team === 'blue' && b++;
      room.teams = { red: r, blue: b };
      return room.teams;
    };
    const infectRandom = () => {
      const pool = [...players].filter(([, p]) => p.team === 'red');
      if (players.size < 2 || !pool.length) return infCount();
      const [id, p] = pool[Math.floor(Math.random() * pool.length)];
      p.team = 'blue';
      broadcast({ t: 'infected', id, name: p.name, first: true });
      return infCount();
    };

    // ---- zones (Domination / Hardpoint) ------------------------------------
    // who is standing in zone i, per team (dead players and other zones don't count)
    const zoneCount = (i) => {
      const n = { red: 0, blue: 0 };
      for (const p of players.values()) {
        const s = p.last;
        if (s && !s.d && s.z === i && (p.team === 'red' || p.team === 'blue')) n[p.team]++;
      }
      return n;
    };
    const holders = (n) => (n.red && !n.blue ? 'red' : n.blue && !n.red ? 'blue' : n.red && n.blue ? 'contested' : 'none');
    const creditZone = (i, team, amount) => {
      for (const p of players.values()) if (p.team === team && p.last && !p.last.d && p.last.z === i) p.confirms += amount;
    };
    let zoneAcc = 0;
    const zoneTick = (dt) => {
      if (room.state !== 'playing') return;
      if (room.mode === 'dom') {
        let changed = false;
        room.zones.forEach((z, i) => {
          const n = zoneCount(i);
          const h = holders(n);
          if (h !== 'red' && h !== 'blue') return; // empty or contested: frozen
          if (z.o === h) {
            if (z.p > 0) { z.p = Math.max(0, z.p - dt / CAP_TIME); changed = true; } // owner pushes rival progress back
            return;
          }
          const rate = Math.min(3, n[h]) / CAP_TIME;
          if (z.c !== h && z.p > 0) z.p = Math.max(0, z.p - rate * dt); // undo the other team's progress first
          else {
            z.c = h;
            z.p = Math.min(1, z.p + rate * dt);
          }
          changed = true;
          if (z.p >= 1) {
            z.o = h;
            z.c = 'none';
            z.p = 0;
            creditZone(i, h, 1);
            broadcast({ t: 'cap', z: i, team: h });
            pushScores();
          }
        });
        room.domT += dt;
        if (room.domT >= DOM_TICK) {
          room.domT -= DOM_TICK;
          for (const z of room.zones) if (z.o === 'red' || z.o === 'blue') room.teams[z.o]++;
          pushScores();
          checkLimit();
        } else if (changed) broadcast({ t: 'obj', match: matchInfo() });
      } else if (room.mode === 'hp') {
        const i = hpZone();
        const h = holders(zoneCount(i));
        const z = room.zones[0];
        if (z.i !== i) {
          z.i = i;
          broadcast({ t: 'hpmove', z: i });
        }
        if (z.o !== h) z.o = h;
        zoneAcc += dt;
        if (zoneAcc >= 1) {
          zoneAcc -= 1;
          if (h === 'red' || h === 'blue') {
            room.teams[h]++;
            creditZone(i, h, 1);
            pushScores();
            checkLimit();
            return;
          }
        }
        broadcast({ t: 'obj', match: matchInfo() });
      }
    };

    const checkLimit = () => {
      if (room.mode === 'inf') {
        const { red, blue } = infCount();
        if (players.size >= 2 && blue && !red) endMatch();
        return;
      }
      const lim = MODES[room.mode].limit;
      if (MODES[room.mode].teams) {
        if (room.teams.red >= lim || room.teams.blue >= lim) endMatch();
      } else {
        for (const p of players.values()) if (p.kills >= lim) return endMatch();
      }
    };

    // clock, rotation, tag expiry, pings
    let lastTick = Date.now();
    const tick = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(2, (now - lastTick) / 1000);
      lastTick = now;
      if (room.state === 'playing' && MODES[room.mode].zones) zoneTick(dt);
      // Infected needs someone infected (a second player may only just have arrived)
      if (room.state === 'playing' && room.mode === 'inf' && players.size >= 2 && !infCount().blue) {
        infectRandom();
        pushScores();
      }
      if (room.state === 'playing' && now >= room.endsAt) endMatch();
      else if (room.state === 'ended' && now >= room.nextAt && players.size) startMatch(true);
      for (const [id, tag] of room.tags) {
        if (now - tag.born > TAG_LIFE * 1000) {
          room.tags.delete(id);
          broadcast({ t: 'untag', id, kind: 'expire' });
        }
      }
    }, 500);
    const pinger = setInterval(() => broadcast({ t: 'ping', ts: Date.now() }), 2000);

    wss.on('connection', (ws) => {
      if (players.size >= MAX_PLAYERS) {
        send(ws, { t: 'full' });
        ws.close();
        return;
      }
      const id = nextId++;
      let joined = false;

      ws.on('message', (raw) => {
        let m;
        try {
          m = JSON.parse(raw);
        } catch {
          return;
        }
        if (!m || typeof m.t !== 'string') return;

        if (m.t === 'hello' && !joined) {
          joined = true;
          // the first player in an empty room picks the map and mode
          if (!players.size) {
            room.map = MAPS.includes(m.map) ? m.map : 'kathmandu';
            if (!process.env.OW_MODE && MODES[m.mode]) room.mode = m.mode;
            room.state = 'waiting';
          }
          const p = {
            ws, name: cleanName(m.name), team: 'none', kills: 0, deaths: 0, hs: 0, streak: 0, best: 0,
            confirms: 0, ping: 0, level: Math.max(1, Math.min(999, m.level | 0)), last: null,
          };
          players.set(id, p);
          if (room.state === 'waiting') startMatch(false);
          else if (room.mode === 'inf') {
            p.team = infCount().blue ? 'blue' : 'red';
            infCount();
          } else p.team = pickTeam();
          send(ws, {
            t: 'welcome',
            id,
            team: p.team,
            match: matchInfo(),
            list: scoreboard(),
            tags: [...room.tags].map(([tid, tg]) => ({ id: tid, p: tg.p, vt: tg.victimTeam })),
            players: [...players]
              .filter(([pid]) => pid !== id)
              .map(([pid, o]) => ({ id: pid, name: o.name, team: o.team, s: o.last })),
          });
          broadcast({ t: 'join', id, name: p.name, team: p.team }, id);
          pushScores();
          console.log(`${tagLog} ${p.name} joined (${players.size} online)`);
          return;
        }
        const me = players.get(id);
        if (!me) return;

        switch (m.t) {
          case 's': {
            const z = Number.isInteger(m.z) && m.z >= 0 && m.z < ZONES ? m.z : -1;
            const s = { p: m.p, y: +m.y || 0, pi: +m.pi || 0, c: !!m.c, v: +m.v || 0, f: m.f | 0, d: !!m.d, pr: !!m.pr, z };
            if (!Array.isArray(s.p) || s.p.length !== 3 || s.p.some((x) => !Number.isFinite(x))) return;
            me.last = s;
            broadcast({ t: 's', id, ...s }, id);
            break;
          }
          case 'pong':
            if (Number.isFinite(m.ts)) me.ping = Math.max(0, Math.min(9999, Date.now() - m.ts));
            break;
          case 'hit': {
            if (room.state !== 'playing') return;
            const to = players.get(m.to | 0);
            if (!to) return;
            if (MODES[room.mode].teams && to.team === me.team) return; // no friendly fire
            const dmg = Math.max(0, Math.min(MAX_HIT, +m.dmg || 0));
            if (dmg > 0) send(to.ws, { t: 'hit', from: id, name: me.name, dmg, hs: !!m.hs, g: !!m.g });
            break;
          }
          case 'nade':
            if (Array.isArray(m.p) && Array.isArray(m.v)) broadcast({ t: 'nade', id, p: m.p, v: m.v }, id);
            break;
          case 'died': {
            if (room.state !== 'playing') return;
            me.deaths++;
            me.streak = 0;
            const killer = players.get(m.by | 0);
            const valid = killer && (m.by | 0) !== id;
            if (valid) {
              killer.kills++;
              killer.streak++;
              killer.best = Math.max(killer.best, killer.streak);
              if (m.hs) killer.hs++;
              if (room.mode === 'tdm') room.teams[killer.team] = (room.teams[killer.team] ?? 0) + 1;
            }
            // Infected: a survivor who dies (to anything) joins the infected
            if (room.mode === 'inf' && me.team === 'red' && players.size >= 2) {
              me.team = 'blue';
              broadcast({ t: 'infected', id, name: me.name });
              if (valid && killer.team === 'blue') killer.confirms++;
              infCount();
            }
            broadcast({
              t: 'kill', killer: valid ? m.by | 0 : 0, victim: id,
              kn: valid ? killer.name : 'WORLD', vn: me.name, hs: !!m.hs, st: valid ? killer.streak : 0,
            });
            // Kill Confirmed: drop a tag where the victim fell
            if (room.mode === 'kc' && valid && me.last?.p) {
              const tid = room.nextTag++;
              room.tags.set(tid, { p: me.last.p, victimTeam: me.team, killerTeam: killer.team, born: Date.now() });
              broadcast({ t: 'tag', id: tid, p: me.last.p, vt: me.team });
            }
            pushScores();
            checkLimit();
            break;
          }
          case 'grab': {
            if (room.state !== 'playing') return;
            const tag = room.tags.get(m.id | 0);
            if (!tag) return;
            room.tags.delete(m.id | 0);
            let kind = 'deny';
            if (me.team === tag.killerTeam) {
              kind = 'confirm';
              room.teams[me.team] = (room.teams[me.team] ?? 0) + 1;
              me.confirms++;
            }
            broadcast({ t: 'untag', id: m.id | 0, kind, by: id, name: me.name, team: me.team });
            pushScores();
            checkLimit();
            break;
          }
        }
      });

      ws.on('close', () => {
        const p = players.get(id);
        players.delete(id);
        if (!p) return;
        broadcast({ t: 'leave', id });
        if (!players.size) {
          room.emptySince = Date.now();
          room.state = 'waiting';
          room.map = null;
          room.tags.clear();
        } else {
          if (room.mode === 'inf' && room.state === 'playing') checkLimit();
          pushScores();
        }
        console.log(`${tagLog} ${p.name} left (${players.size} online)`);
      });
    });

    room.emptySince = Date.now();
    return {
      code,
      wss,
      get size() {
        return players.size;
      },
      get emptySince() {
        return players.size ? 0 : room.emptySince;
      },
      info: () => ({ room: code, players: players.size, max: MAX_PLAYERS, ...matchInfo(), modes: MODES }),
      close() {
        clearInterval(tick);
        clearInterval(pinger);
        for (const p of players.values()) p.ws.close();
        wss.close();
      },
    };
  }
}

/**
 * Attach the multiplayer endpoints to an http server.
 *   opts.origins  allowed browser origins for the WebSocket (array; empty = any)
 * Returns { info(req, res) } — the GET /mp/info handler, for servers without
 * connect-style middleware.
 */
export function attachMultiplayer(httpServer, middlewares, opts = {}) {
  if (!httpServer) return null;
  const rooms = new Map(); // code -> room
  const origins = (opts.origins ?? []).filter(Boolean);
  const originOk = (o) => !origins.length || !o || origins.some((a) => (a.startsWith('.') ? o.endsWith(a) : o === a));

  const getRoom = (code, create) => {
    let r = rooms.get(code);
    if (!r && create && rooms.size < MAX_ROOMS) {
      r = createRoom(code);
      rooms.set(code, r);
    }
    return r;
  };
  getRoom(PUBLIC_ROOM, true);

  // private rooms disappear a minute after the last player leaves
  const gc = setInterval(() => {
    const now = Date.now();
    for (const [code, r] of rooms) {
      if (code !== PUBLIC_ROOM && !r.size && now - r.emptySince > 60_000) {
        r.close();
        rooms.delete(code);
      }
    }
  }, 30_000);
  httpServer.on('close', () => {
    clearInterval(gc);
    for (const r of rooms.values()) r.close();
    rooms.clear();
  });

  // GET /mp/info?room=CODE: lets the menu show what is running and boot the right map
  const info = (req, res) => {
    const code = roomFromUrl(req.originalUrl ?? req.url);
    const r = rooms.get(code);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(JSON.stringify(r ? r.info() : { room: code, players: 0, max: MAX_PLAYERS, state: 'waiting', modes: MODES }));
  };
  middlewares?.use?.('/mp/info', info);

  // GET /mp/rooms: every room with someone in it (plus the public one), so the
  // menu can list them and anyone can join without an invite link
  const list = (req, res) => {
    const out = [];
    for (const [code, r] of rooms) {
      if (code !== PUBLIC_ROOM && !r.size) continue;
      const i = r.info();
      out.push({ room: code, players: i.players, max: i.max, mode: i.mode, map: i.map, state: i.state, left: i.left });
    }
    out.sort((a, b) => (a.room === PUBLIC_ROOM ? -1 : b.room === PUBLIC_ROOM ? 1 : b.players - a.players));
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(JSON.stringify({ rooms: out }));
  };
  middlewares?.use?.('/mp/rooms', list);

  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/mp')) return; // leave Vite's HMR socket alone
    if (!originOk(req.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden' + CRLF);
      socket.destroy();
      return;
    }
    const r = getRoom(roomFromUrl(req.url), true);
    if (!r) {
      socket.write('HTTP/1.1 503 Service Unavailable' + CRLF);
      socket.destroy();
      return;
    }
    r.wss.handleUpgrade(req, socket, head, (ws) => r.wss.emit('connection', ws, req));
  });

  return { info, list, rooms };
}

/** Vite plugin: the same server inside `npm run dev` / `host` / `online`. */
export function multiplayerPlugin() {
  return {
    name: 'overwatch-multiplayer',
    configureServer(server) {
      attachMultiplayer(server.httpServer, server.middlewares);
    },
    configurePreviewServer(server) {
      attachMultiplayer(server.httpServer, server.middlewares);
    },
  };
}
