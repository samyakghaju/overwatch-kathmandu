/**
 * Multiplayer server — a Vite plugin, so `npm run dev`, `npm run host` and
 * `npm run online` serve the game and the match from one port (WebSocket /mp,
 * match info at GET /mp/info).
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
 *   rotation ffa -> tdm -> kc -> ...  (OW_MODE=tdm pins one)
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
};
const ROTATION = ['ffa', 'tdm', 'kc'];
const MAPS = ['kathmandu', 'boudha'];

export function multiplayerPlugin() {
  const attach = (httpServer, middlewares) => {
    if (!httpServer) return;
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
    });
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
      // reset stats and rebalance teams
      for (const p of players.values()) {
        p.kills = p.deaths = p.hs = p.streak = p.best = p.confirms = 0;
        p.team = 'none';
      }
      for (const p of players.values()) p.team = pickTeam();
      broadcast({ t: 'match', match: matchInfo(), list: scoreboard(), start: true });
      console.log(`[mp] match: ${MODES[room.mode].label} on ${room.map}`);
    };

    const endMatch = () => {
      if (room.state !== 'playing') return;
      room.state = 'ended';
      room.nextAt = Date.now() + END_PAUSE * 1000;
      const list = scoreboard();
      if (MODES[room.mode].teams) {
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

    const checkLimit = () => {
      const lim = MODES[room.mode].limit;
      if (MODES[room.mode].teams) {
        if (room.teams.red >= lim || room.teams.blue >= lim) endMatch();
      } else {
        for (const p of players.values()) if (p.kills >= lim) return endMatch();
      }
    };

    // clock, rotation, tag expiry, pings
    const tick = setInterval(() => {
      const now = Date.now();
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
    httpServer.on('close', () => {
      clearInterval(tick);
      clearInterval(pinger);
    });

    // GET /mp/info: lets the menu show what is running and boot the right map
    middlewares?.use?.('/mp/info', (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ players: players.size, max: MAX_PLAYERS, ...matchInfo(), modes: MODES }));
    });

    httpServer.on('upgrade', (req, socket, head) => {
      if (!req.url?.startsWith('/mp')) return; // leave Vite's HMR socket alone
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });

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
          else p.team = pickTeam();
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
          console.log(`[mp] ${p.name} joined (${players.size} online)`);
          return;
        }
        const me = players.get(id);
        if (!me) return;

        switch (m.t) {
          case 's': {
            const s = { p: m.p, y: +m.y || 0, pi: +m.pi || 0, c: !!m.c, v: +m.v || 0, f: m.f | 0, d: !!m.d, pr: !!m.pr };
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
          room.state = 'waiting';
          room.map = null;
          room.tags.clear();
        } else pushScores();
        console.log(`[mp] ${p.name} left (${players.size} online)`);
      });
    });
  };

  return {
    name: 'overwatch-multiplayer',
    configureServer(server) {
      attach(server.httpServer, server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.httpServer, server.middlewares);
    },
  };
}
