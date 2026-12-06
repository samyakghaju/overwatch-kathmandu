import * as THREE from 'three';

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
 * Inert unless config.mode === 'mp'.
 */

const SEND_HZ = 20;
const VARIANTS = ['vanguard', 'irregular', 'breacher'];
const MODE_SHORT = { ffa: 'FFA', tdm: 'TDM', kc: 'KC' };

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
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.status = 'connecting';
    this._setStatus('CONNECTING…');
    let ws;
    try {
      ws = new WebSocket(`${proto}://${location.host}/mp`);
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
        this._toast(`${m.match.mode === 'ffa' ? 'Free for All' : m.match.mode === 'tdm' ? 'Team Deathmatch' : 'Kill Confirmed'} — ${this._teamLabel()}`);
        break;
      case 'end':
        this._onScores(m.list, m.match);
        this.ctx.peek('match')?.showMpEnd(m.match, m.list, this.myId, this.team);
        break;
      case 'tag':
        this._addTag(m.id, m.p, m.vt);
        break;
      case 'untag':
        this._onUntag(m);
        break;
    }
  }

  _teamLabel() {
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
    });
    this.shots = 0;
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
      .owmp-toast{position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:20;pointer-events:none;
      font:600 13px/1 "Barlow",Arial,sans-serif;letter-spacing:.2em;color:#e9e4dc;text-shadow:0 1px 4px #000;
      opacity:0;transition:opacity .3s}`;
    document.head.appendChild(s);
    this.hud = document.createElement('div');
    this.hud.className = 'owmp';
    this.hud.innerHTML = `<div class="h"><span class="md">MULTIPLAYER</span><span>K / D · TAB</span></div><div class="tmw"></div><div class="list"></div><div class="st"></div>`;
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
    const label = { ffa: 'FREE FOR ALL', tdm: 'TEAM DEATHMATCH', kc: 'KILL CONFIRMED' }[m?.mode] ?? 'MULTIPLAYER';
    this.hud.querySelector('.md').textContent = `${label} · ${m?.limit ?? ''}`;
    const teams = m && m.mode !== 'ffa';
    this.hud.querySelector('.tmw').innerHTML = teams
      ? `<div class="tm"><span class="red${this.team === 'red' ? ' mine' : ''}">RED ${m.teams?.red ?? 0}</span><span class="blue${this.team === 'blue' ? ' mine' : ''}">BLUE ${m.teams?.blue ?? 0}</span></div>`
      : '';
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
  }
}
