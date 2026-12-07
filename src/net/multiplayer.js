import * as THREE from 'three';
import { mpSocketUrl, MP_REMOTE } from './endpoint.js';

/**
 * MULTIPLAYER — matches over the game server's WebSocket (mp-server.js).
 *
 * Every client owns its own player and streams its state at 20 Hz. Other
 * players are AI "puppets" (ai._updatePuppet): the soldier body driven by
 * network position / aim / stance / shots, with real hit capsules.
 *
 * Damage (shooter detects, victim decides):
 *   our round hits a puppet        -> ai emits `mp:hit` -> {hit}
 *   our grenade goes off           -> we test the puppets in the blast -> {hit, g}
 *   a {hit} arrives for us         -> our own health (spawn protection, armour)
 *   it kills us                    -> {died, by}; the server scores it
 * Teams (TDM / Kill Confirmed): teammates are never hit, get blue name tags,
 * and are excluded when picking a respawn point.
 *
 * Objective modes:
 *   Domination / Hardpoint  zones A/B/C are placed from the map's spawn points
 *                           (same on every client); we report which one we
 *                           stand in and the server scores it.
 *   Infected                infected players are pinned to the SMG.
 *   Gun Game                the weapon is pinned by our kill count.
 *
 * Inert unless config.mode === 'mp'.
 */

const SEND_HZ = 20;
const VARIANTS = ['vanguard', 'irregular', 'breacher'];
export const MODE_SHORT = { ffa: 'FFA', tdm: 'TDM', kc: 'KC', dom: 'DOM', hp: 'HP', inf: 'INF', gun: 'GUN' };
export const MODE_LABEL = {
  ffa: 'Free for All', tdm: 'Team Deathmatch', kc: 'Kill Confirmed', dom: 'Domination',
  hp: 'Hardpoint', inf: 'Infected', gun: 'Gun Game',
};
const ZONE_R = 4.5; // capture radius, metres
const ZONE_LETTERS = ['A', 'B', 'C'];
// which spawn points become zones A/B/C on each map
const ZONE_SPAWNS = { kathmandu: [0, 2, 3], boudha: [0, 3, 7] };
const GUN_LADDER = ['rifle', 'smg', 'pistol'];
const GUN_STEP = 4; // kills per weapon
const TEAM_COL = { red: 0xd6453a, blue: 0x4a86e0, none: 0xe9e4dc, contested: 0xffc23a };

export class MultiplayerSystem {
  static id = 'net';
  static deps = ['ai', 'player', 'ui', 'world', 'match'];

  async init(ctx) {
    this.ctx = ctx;
    this.enabled = ctx.config.mode === 'mp';
    this.remotes = new Map(); // id -> { id, name, team, agent, state }
    this.myId = 0;
    this.team = 'none';
    this.scores = [];
    this.match = null;
    this.tags = new Map(); // KC dog tags: id -> { mesh, pos, vt }
    this.shots = 0;
    this.sendT = 0;
    this.lastAttacker = 0;
    this.lastAttackerHs = false;
    this.status = 'offline';
    this.zones = null; // [{ pos, mesh }] once the world is up (dom / hp)
    this.myZone = -1;
    this.gunTier = -1;
    if (!this.enabled) return;

    const match = ctx.peek('match');
    if (match) match.net = this;

    this._v = new THREE.Vector3();
    this._buildHud();
    const on = (t, fn) => ctx.events.on(t, fn);
    // count our own rounds (the AI emits weapon:fire for puppets with a string id)
    on('weapon:fire', (e) => {
      if (e && typeof e.weapon !== 'string') this.shots++;
    });
    on('mp:hit', (e) => {
      const r = this._remoteByAgent(e.agent);
      if (!r || this._isMate(r)) return;
      this._send({ t: 'hit', to: r.id, dmg: Math.round(e.amount), hs: e.headshot });
    });
    on('player:grenade', (e) => {
      this._send({ t: 'nade', p: [e.from.x, e.from.y, e.from.z], v: [e.velocity.x, e.velocity.y, e.velocity.z] });
    });
    on('explosion', (e) => this._onExplosion(e));
    on('player:death', () => {
      this._send({ t: 'died', by: this.lastAttacker, hs: this.lastAttackerHs });
      this.lastAttacker = 0;
    });
    this._connect();
  }

  _isMate(r) {
    return this.team !== 'none' && r.team === this.team;
  }

  /* ------------------------------------------------------------ network -- */
  _connect() {
    this.status = 'connecting';
    this._setStatus('CONNECTING…');
    // a free-plan server sleeps when idle and takes ~30-60 s to wake
    clearTimeout(this._slowT);
    if (MP_REMOTE) this._slowT = setTimeout(() => this.status === 'connecting' && this._setStatus('WAKING UP THE SERVER — UP TO A MINUTE'), 4000);
    let ws;
    try {
      ws = new WebSocket(mpSocketUrl(this.ctx.config.mpRoom));
    } catch {
      this._setStatus('CANNOT CONNECT');
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      const c = this.ctx.config;
      this._send({ t: 'hello', name: c.playerName, map: c.map, mode: c.mpMode, level: this.ctx.peek('match')?.profile?.level ?? 1 });
    };
    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._onMessage(m);
    };
    ws.onclose = () => {
      this.status = 'offline';
      this._setStatus('DISCONNECTED — RECONNECTING');
      for (const id of [...this.remotes.keys()]) this._removeRemote(id);
      for (const id of [...this.tags.keys()]) this._removeTag(id);
      clearTimeout(this._retry);
      this._retry = setTimeout(() => this._connect(), 2500);
    };
  }

  _send(m) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  _onMessage(m) {
    switch (m.t) {
      case 'welcome':
        this.myId = m.id;
        this.team = m.team;
        this.status = 'online';
        this._setStatus('');
        // the server's map wins: if we booted a different one, reload into it
        if (m.match?.map && m.match.map !== this.ctx.config.map) {
          const u = new URL(location.href);
          u.searchParams.set('mp', '1');
          u.searchParams.set('map', m.match.map);
          u.searchParams.set('name', this.ctx.config.playerName);
          if (this.ctx.config.mpRoom) u.searchParams.set('room', this.ctx.config.mpRoom);
          else u.searchParams.delete('room');
          u.searchParams.set('q', this.ctx.config.quality);
          location.href = u.toString();
          return;
        }
        for (const p of m.players) this._addRemote(p.id, p.name, p.team, p.s);
        for (const t of m.tags ?? []) this._addTag(t.id, t.p, t.vt);
        this._onScores(m.list, m.match);
        this.ctx.peek('ui')?.deathScreen?.respawn?.();
        if (m.match?.state === 'ended') this.ctx.peek('match')?.showMpEnd(m.match, m.list, this.myId, this.team);
        break;
      case 'full':
        this._setStatus('MATCH FULL');
        break;
      case 'ping':
        this._send({ t: 'pong', ts: m.ts });
        break;
      case 'join':
        this._addRemote(m.id, m.name, m.team, null);
        this._toast(`${m.name} joined`);
        break;
      case 'leave': {
        const r = this.remotes.get(m.id);
        if (r) this._toast(`${r.name} left`);
        this._removeRemote(m.id);
        break;
      }
      case 's':
        this._applyState(m.id, m);
        break;
      case 'hit':
        this._onHit(m);
        break;
      case 'nade':
        this.ctx.peek('ai')?.throwGrenadeVelocity?.(
          new THREE.Vector3(m.p[0], m.p[1], m.p[2]),
          { x: m.v[0], y: m.v[1], z: m.v[2] },
          'remote'
        );
        break;
      case 'kill':
        this._onKill(m);
        break;
      case 'score':
        this._onScores(m.list, m.match);
        break;
      case 'match':
        // a new match: new teams, clean slate, fresh spawn
        this._onScores(m.list, m.match);
        for (const id of [...this.tags.keys()]) this._removeTag(id);
        this.ctx.peek('match')?.mpStart();
        this.ctx.peek('ui')?.deathScreen?.respawn?.();
        this.gunTier = -1;
        this._toast(`${MODE_LABEL[m.match.mode] ?? 'Multiplayer'} — ${this._teamLabel()}`);
        break;
      case 'end':
        this._onScores(m.list, m.match);
        this.ctx.peek('match')?.showMpEnd(m.match, m.list, this.myId, this.team);
        break;
      case 'tag':
        this._addTag(m.id, m.p, m.vt);
        break;
      case 'obj':
        this._onScores(null, m.match);
        break;
      case 'cap': {
        const mine = m.team === this.team;
        this._toast(`${mine ? 'We' : 'Enemy'} captured ${ZONE_LETTERS[m.z]}`);
        if (mine && this.myZone === m.z && !this.ctx.peek('player')?.dead) {
          this.ctx.events.emit('score:objective', { label: 'Flag captured', xp: 150 });
        }
        break;
      }
      case 'hpmove':
        this._toast(`Hardpoint moved to ${ZONE_LETTERS[m.z]}`);
        break;
      case 'infected':
        if (m.id === this.myId) {
          this._toast(m.first ? 'You are patient zero — infect them all' : 'You have been infected');
        } else this._toast(`${m.name} ${m.first ? 'is patient zero' : 'was infected'}`);
        break;
      case 'untag':
        this._onUntag(m);
        break;
    }
  }

  _teamLabel() {
    if (this.match?.mode === 'inf') return this.team === 'blue' ? 'You are INFECTED' : 'Survive';
    if (this.match?.mode === 'gun') return 'Every kill upgrades your weapon';
    return this.team === 'red' ? 'You are RED' : this.team === 'blue' ? 'You are BLUE' : 'Every soldier for themselves';
  }

  _onScores(list, match) {
    if (list) this.scores = list;
    if (match) {
      const prevLeft = this.match?.left;
      this.match = match;
      const mc = this.ctx.peek('match');
      if (mc && (prevLeft === undefined || Math.abs((mc._mpLeft ?? match.left) - match.left) > 2)) mc._mpLeft = match.left;
    }
    // keep teams in sync (they change at every match start)
    for (const r of this.scores) {
      if (r.id === this.myId) this.team = r.team;
      const rem = this.remotes.get(r.id);
      if (rem) {
        rem.team = r.team;
        if (rem.agent) rem.agent.team = this._isMate(rem) ? 'friendly' : 1;
      }
    }
    this._renderScores();
  }

  /* ------------------------------------------------------------ remotes -- */
  _addRemote(id, name, team, s) {
    if (this.remotes.has(id)) return;
    const r = { id, name, team: team ?? 'none', agent: null, state: null };
    this.remotes.set(id, r);
    if (s) this._applyState(id, s);
  }

  _spawnPuppet(r, pos) {
    const ai = this.ctx.peek('ai');
    if (!ai) return null;
    const a = ai.spawn(VARIANTS[r.id % VARIANTS.length], pos.clone(), 0);
    a.puppet = true;
    a.name = r.name;
    a.netName = r.name;
    a.team = this._isMate(r) ? 'friendly' : 1;
    a.net = { pos: pos.clone(), yaw: 0, pitch: 0, crouch: false, shots: 0, prot: false, snap: true };
    r.agent = a;
    return a;
  }

  _dropAgent(a) {
    const ai = this.ctx.peek('ai');
    if (!a || !ai) return;
    const i = ai.agents.indexOf(a);
    if (i >= 0) ai.agents.splice(i, 1);
    a.dispose();
  }

  _removeRemote(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    this._dropAgent(r.agent);
    this.remotes.delete(id);
  }

  _remoteByAgent(a) {
    for (const r of this.remotes.values()) if (r.agent === a) return r;
    return null;
  }

  _applyState(id, s) {
    const r = this.remotes.get(id);
    if (!r || !Array.isArray(s.p)) return;
    const pos = this._v.set(s.p[0], s.p[1], s.p[2]);
    let a = r.agent;
    if (s.d) {
      if (a?.alive) a.die(null, null, 40);
      r.state = s;
      return;
    }
    if (!a || !a.alive) {
      if (a) this._dropAgent(a);
      a = this._spawnPuppet(r, pos);
      if (!a) return;
    }
    const n = a.net;
    const jumped = n.pos.distanceTo(pos) > 6; // respawn / teleport: no sliding across the map
    n.pos.copy(pos);
    if (jumped) n.snap = true;
    n.yaw = s.y;
    n.pitch = s.pi;
    n.crouch = !!s.c;
    n.prot = !!s.pr;
    n.shots = Math.min(8, n.shots + (s.f | 0));
    r.state = s;
  }

  /* ------------------------------------------------------------- combat -- */
  _onHit(m) {
    const player = this.ctx.peek('player');
    if (!player || player.dead) return;
    const r = this.remotes.get(m.from);
    this.lastAttacker = m.from;
    this.lastAttackerHs = !!m.hs;
    const name = m.name ?? r?.name ?? 'ENEMY';
    this.ctx.peek('ui')?.deathScreen?.noteAttacker?.(name);
    const from = r?.agent ? r.agent.eye.clone() : null;
    this.ctx.events.emit('damage:dealt', {
      target: player,
      amount: m.dmg,
      headshot: !!m.hs,
      killed: false,
      from,
      source: { name },
    });
  }

  /** Our grenade: test every opposing puppet in the blast and report the hits. */
  _onExplosion(e) {
    if (!e?.position || e.source !== 'player') return;
    const radius = e.radius ?? 6.5;
    const phys = this.ctx.peek('physics');
    for (const r of this.remotes.values()) {
      const a = r.agent;
      if (!a?.alive || this._isMate(r) || a.net?.prot) continue;
      const d = a.position.distanceTo(e.position) + 0.001;
      if (d > radius) continue;
      if (phys?.lineOfSight && !phys.lineOfSight(e.position, a.eye, phys.MASK?.EXPLOSION)) continue;
      const f = 1 - d / radius;
      const dmg = Math.round((e.damage ?? 120) * f * f);
      if (dmg > 0) {
        this._send({ t: 'hit', to: r.id, dmg, hs: false, g: true });
        this.ctx.peek('ui')?.hitmarker?.('hit');
      }
    }
  }

  _onKill(m) {
    const ui = this.ctx.peek('ui');
    const mine = m.killer === this.myId;
    // our own death is already in the feed (ui's player:death handler)
    if (m.victim !== this.myId) {
      ui?.killfeed?.push({ attacker: mine ? 'YOU' : m.kn, victim: m.vn, headshot: !!m.hs, mine });
    }
    if (mine && m.victim !== this.myId) {
      ui?.killBadge?.show(this.ctx.time.elapsed, !!m.hs);
      ui?.hitmarker?.('kill');
      this.ctx.events.emit('score:kill', { headshot: !!m.hs });
    }
  }

  /* ------------------------------------------------- kill confirmed tags -- */
  _tagMesh(enemyTag) {
    if (!this._tagGeo) {
      this._tagGeo = new THREE.OctahedronGeometry(0.22, 0);
      this._tagMatEnemy = new THREE.MeshBasicMaterial({ color: 0xffc23a });
      this._tagMatFriend = new THREE.MeshBasicMaterial({ color: 0x5aa0ff });
    }
    const m = new THREE.Mesh(this._tagGeo, enemyTag ? this._tagMatEnemy : this._tagMatFriend);
    m.userData.owNoPrepass = true;
    return m;
  }

  _addTag(id, p, victimTeam) {
    if (this.tags.has(id) || !Array.isArray(p)) return;
    const enemyTag = victimTeam !== this.team; // grab enemy tags to confirm, ours to deny
    const mesh = this._tagMesh(enemyTag);
    mesh.position.set(p[0], p[1] + 0.9, p[2]);
    this.ctx.scene.add(mesh);
    this.tags.set(id, { mesh, pos: new THREE.Vector3(p[0], p[1], p[2]), sent: false });
  }

  _removeTag(id) {
    const t = this.tags.get(id);
    if (!t) return;
    t.mesh.parent?.remove(t.mesh);
    this.tags.delete(id);
  }

  _onUntag(m) {
    this._removeTag(m.id);
    if (m.by === this.myId && (m.kind === 'confirm' || m.kind === 'deny')) {
      this._toast(m.kind === 'confirm' ? 'Kill confirmed' : 'Kill denied');
      this.ctx.events.emit('score:confirm', { kind: m.kind });
    }
  }

  /* ------------------------------------------------------------- update -- */
  update(dt, ctx) {
    if (!this.enabled || this.status !== 'online') return;
    const p = ctx.peek('player');
    this._updateZones(ctx, p);
    this._updateWeaponLock(ctx);
    // tags: spin, bob, pick up
    if (this.tags.size && p) {
      const t = ctx.time.elapsed;
      const f = p.feetPosition;
      for (const [id, tag] of this.tags) {
        tag.mesh.rotation.y = t * 2.4;
        tag.mesh.position.y = tag.pos.y + 0.9 + Math.sin(t * 3 + id) * 0.08;
        if (!p.dead && !tag.sent && Math.hypot(f.x - tag.pos.x, f.z - tag.pos.z) < 1.4 && Math.abs(f.y - tag.pos.y) < 2) {
          tag.sent = true;
          this._send({ t: 'grab', id });
        }
      }
    }
    this.sendT += dt;
    if (this.sendT < 1 / SEND_HZ) return;
    this.sendT = 0;
    if (!p) return;
    const fp = p.feetPosition;
    this._send({
      t: 's',
      p: [+fp.x.toFixed(3), +fp.y.toFixed(3), +fp.z.toFixed(3)],
      y: +p.yaw.toFixed(3),
      pi: +p.pitch.toFixed(3),
      c: p.stance === 'crouch' || p.stance === 'prone',
      v: +(p.horizontalSpeed ?? 0).toFixed(2),
      f: Math.min(8, this.shots),
      d: !!p.dead,
      pr: (p.health?.protection ?? 0) > 0,
      z: this.myZone,
    });
    this.shots = 0;
  }

  /* ---------------------------------------------------- objective modes -- */
  _ensureZones(ctx) {
    if (this.zones) return this.zones;
    const world = ctx.peek('world');
    const sp = world?.spawnPoints;
    if (!sp?.length) return null;
    const idx = ZONE_SPAWNS[ctx.config.map] ?? [0, Math.floor(sp.length / 2), sp.length - 1];
    const geo = new THREE.RingGeometry(ZONE_R - 0.3, ZONE_R, 56);
    geo.rotateX(-Math.PI / 2);
    this.zones = idx.map((i, k) => {
      const pos = sp[Math.min(i, sp.length - 1)].position.clone();
      const mat = new THREE.MeshBasicMaterial({ color: TEAM_COL.none, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.owNoPrepass = true;
      mesh.position.copy(pos).y += 0.06;
      mesh.visible = false;
      ctx.scene.add(mesh);
      return { pos, mesh, letter: ZONE_LETTERS[k] };
    });
    return this.zones;
  }

  /** Zone membership, ring colours, world markers and the capture prompt. */
  _updateZones(ctx, p) {
    const m = this.match;
    const mode = m?.mode;
    const ui = ctx.peek('ui');
    const active = (mode === 'dom' || mode === 'hp') && m.state === 'playing';
    const zones = active ? this._ensureZones(ctx) : this.zones;
    this.myZone = -1;
    if (!zones) return;
    if (!active) {
      if (this._zonesShown) {
        for (const z of zones) z.mesh.visible = false;
        ui?.setObjectives?.([]);
        this._zonesShown = false;
      }
      this._clearPrompt(ui);
      return;
    }
    this._zonesShown = true;
    const f = p?.feetPosition;
    const objs = this._objs ?? (this._objs = []);
    objs.length = 0;
    const pulse = 0.55 + 0.35 * Math.sin(ctx.time.elapsed * 5);
    zones.forEach((z, i) => {
      let owner = 'none', state = 'NEUTRAL', show = true, prog = 0, capTeam = 'none';
      if (mode === 'dom') {
        const zi = m.zones?.[i] ?? { o: 'none', c: 'none', p: 0 };
        owner = zi.o;
        prog = zi.p;
        capTeam = zi.c;
        state = owner === 'none' ? 'NEUTRAL' : owner === this.team ? 'OURS' : 'ENEMY';
      } else {
        show = m.hp === i;
        owner = m.hpo ?? 'none';
        state = owner === 'none' ? 'HARDPOINT' : owner === 'contested' ? 'CONTESTED' : owner === this.team ? 'HOLDING' : 'ENEMY HOLDS';
      }
      z.mesh.visible = show;
      if (!show) return;
      z.mesh.material.color.setHex(TEAM_COL[owner] ?? TEAM_COL.none);
      z.mesh.material.opacity = prog > 0 || owner === 'contested' ? pulse : 0.75;
      objs.push({ position: z.pos, label: z.letter, name: state });
      if (f && !p.dead && Math.hypot(f.x - z.pos.x, f.z - z.pos.z) < ZONE_R && Math.abs(f.y - z.pos.y) < 3) {
        this.myZone = i;
        z._prog = prog;
        z._capTeam = capTeam;
        z._owner = owner;
      }
    });
    ui?.setObjectives?.(objs);
    // prompt while standing in a zone
    if (this.myZone >= 0 && ui?.setPrompt) {
      const z = zones[this.myZone];
      let text, progress;
      if (mode === 'dom') {
        if (z._owner === this.team && !(z._prog > 0)) text = 'Securing';
        else if (z._capTeam === this.team || z._prog === 0) {
          text = 'Capturing';
          progress = z._prog;
        } else {
          text = 'Neutralising';
          progress = 1 - z._prog;
        }
      } else text = z._owner === 'contested' ? 'Contested' : 'Holding hardpoint';
      ui.setPrompt({ key: z.letter, text, sub: mode === 'hp' ? `moves in ${m.hpLeft ?? 0}s` : '', progress });
      this._prompting = true;
    } else this._clearPrompt(ui);
  }

  _clearPrompt(ui) {
    if (!this._prompting) return;
    this._prompting = false;
    ui?.clearPrompt?.();
  }

  /** Gun Game and Infected decide the weapon for us. */
  _updateWeaponLock(ctx) {
    const wp = ctx.peek('weapons');
    if (!wp?.lockWeapon) return;
    const mode = this.match?.mode;
    let id = null;
    if (mode === 'gun') {
      const k = this.scores.find((r) => r.id === this.myId)?.k ?? 0;
      const tier = Math.min(GUN_LADDER.length - 1, Math.floor(k / GUN_STEP));
      id = GUN_LADDER[tier];
      if (tier !== this.gunTier) {
        if (this.gunTier >= 0 && tier > this.gunTier) {
          const left = GUN_STEP * (GUN_LADDER.length) - k;
          this._toast(`${wp.states.get(id)?.def?.label ?? id} — ${left} kill${left === 1 ? '' : 's'} to win`);
        }
        this.gunTier = tier;
      }
    } else if (mode === 'inf' && this.team === 'blue') id = 'smg';
    wp.lockWeapon(id);
    if (id && wp.activeId !== id && !wp._switchTo) wp.setWeapon(id);
  }

  /* ---------------------------------------------------------------- hud -- */
  _buildHud() {
    const s = document.createElement('style');
    s.textContent = `.owmp{position:fixed;right:16px;top:64px;z-index:20;pointer-events:none;min-width:190px;
      font:600 12px/1.5 "Barlow","Arial Narrow",sans-serif;color:#e9e4dc;text-shadow:0 1px 3px #000c}
      .owmp .h{font-size:10px;letter-spacing:.24em;color:#b9a993;margin-bottom:4px;display:flex;justify-content:space-between}
      .owmp .r{display:flex;justify-content:space-between;gap:14px;padding:1px 8px;background:#100c0d99;margin-bottom:2px}
      .owmp .r.me{background:#5a3a1499;color:#ffcf5a}
      .owmp .r.red{box-shadow:inset 3px 0 #d6453a}.owmp .r.blue{box-shadow:inset 3px 0 #4a86e0}
      .owmp .tm{display:flex;gap:6px;margin-bottom:4px}
      .owmp .tm span{flex:1;padding:3px 8px;font:700 15px/1.2 "Oswald",sans-serif;letter-spacing:.06em}
      .owmp .tm .red{background:#7a1f1acc}.owmp .tm .blue{background:#1f3f7acc}
      .owmp .tm .mine{outline:1px solid #ffcf5a}
      .owmp .st{color:#ff8a7a;letter-spacing:.2em;font-size:11px;margin-top:4px}
      .owmp .zn{display:flex;gap:4px;margin-bottom:4px}
      .owmp .zn b{flex:1;text-align:center;padding:2px 0;font:700 14px/1.3 "Oswald",sans-serif;background:#100c0d99;border-bottom:3px solid #e9e4dc55}
      .owmp .zn b.red{border-color:#d6453a}.owmp .zn b.blue{border-color:#4a86e0}.owmp .zn b.contested{border-color:#ffc23a}
      .owmp .zn b.cap{animation:owzn .6s ease-in-out infinite alternate}
      @keyframes owzn{to{background:#3a2e2acc}}
      .owmp .zn span{flex:1;padding:2px 8px;background:#100c0d99;font-size:11px;letter-spacing:.16em}
      .owmp-toast{position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:20;pointer-events:none;
      font:600 13px/1 "Barlow",Arial,sans-serif;letter-spacing:.2em;color:#e9e4dc;text-shadow:0 1px 4px #000;
      opacity:0;transition:opacity .3s}`;
    document.head.appendChild(s);
    this.hud = document.createElement('div');
    this.hud.className = 'owmp';
    this.hud.innerHTML = `<div class="h"><span class="md">MULTIPLAYER</span><span>K / D · TAB</span></div><div class="tmw"></div><div class="znw"></div><div class="list"></div><div class="st"></div>`;
    document.body.appendChild(this.hud);
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'owmp-toast';
    document.body.appendChild(this.toastEl);
  }

  _setStatus(text) {
    if (this.hud) this.hud.querySelector('.st').textContent = text;
  }

  _toast(text) {
    if (!this.toastEl) return;
    this.toastEl.textContent = text.toUpperCase();
    this.toastEl.style.opacity = '1';
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => (this.toastEl.style.opacity = '0'), 2600);
  }

  _renderScores() {
    if (!this.hud) return;
    const m = this.match;
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const label = (MODE_LABEL[m?.mode] ?? 'Multiplayer').toUpperCase();
    const roomTag = this.ctx.config.mpRoom ? ` · ROOM ${this.ctx.config.mpRoom}` : '';
    this.hud.querySelector('.md').textContent = (m?.limit ? `${label} · ${m.limit}` : label) + roomTag;
    const teams = m && m.mode !== 'ffa' && m.mode !== 'gun';
    const inf = m?.mode === 'inf';
    const [rl, bl] = inf ? ['SURVIVORS', 'INFECTED'] : ['RED', 'BLUE'];
    this.hud.querySelector('.tmw').innerHTML = teams
      ? `<div class="tm"><span class="red${this.team === 'red' ? ' mine' : ''}">${rl} ${m.teams?.red ?? 0}</span><span class="blue${this.team === 'blue' ? ' mine' : ''}">${bl} ${m.teams?.blue ?? 0}</span></div>`
      : '';
    let zn = '';
    if (m?.mode === 'dom' && m.zones) {
      zn = `<div class="zn">${m.zones.map((z, i) => `<b class="${z.o}${z.p > 0 ? ' cap' : ''}">${ZONE_LETTERS[i]}</b>`).join('')}</div>`;
    } else if (m?.mode === 'hp' && m.hp !== undefined) {
      zn = `<div class="zn"><b class="${m.hpo ?? 'none'}">${ZONE_LETTERS[m.hp]}</b><span>MOVES IN ${m.hpLeft ?? 0}s</span></div>`;
    }
    this.hud.querySelector('.znw').innerHTML = zn;
    const rows = [...this.scores].sort((a, b) => b.k - a.k || a.d - b.d).slice(0, 6);
    this.hud.querySelector('.list').innerHTML = rows
      .map((r) => `<div class="r ${r.team}${r.id === this.myId ? ' me' : ''}"><span>${esc(r.name)}</span><span>${r.k} / ${r.d}</span></div>`)
      .join('');
    const me = this.scores.find((r) => r.id === this.myId);
    const ui = this.ctx.peek('ui');
    if (ui?.state && m) {
      ui.state.mode = MODE_SHORT[m.mode] ?? 'MP';
      if (teams) {
        const them = this.team === 'red' ? 'blue' : 'red';
        ui.state.scoreUs = m.teams?.[this.team] ?? 0;
        ui.state.scoreThem = m.teams?.[them] ?? 0;
      } else if (me) {
        const best = Math.max(0, ...this.scores.filter((r) => r.id !== this.myId).map((r) => r.k));
        ui.state.scoreUs = me.k;
        ui.state.scoreThem = best;
      }
    }
  }

  dispose() {
    clearTimeout(this._retry);
    this.ws?.close();
    this.hud?.remove();
    this.toastEl?.remove();
    for (const id of [...this.remotes.keys()]) this._removeRemote(id);
    for (const id of [...this.tags.keys()]) this._removeTag(id);
    for (const z of this.zones ?? []) z.mesh.parent?.remove(z.mesh);
  }
}
