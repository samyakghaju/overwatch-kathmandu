import * as THREE from 'three';
/**
 * Kill badge + death / respawn screen.
 *
 * KillBadge: a medal that pops under the crosshair on every kill — crossed
 * khukuri emblem, ELIMINATED / HEADSHOT, and streak titles for rapid kills.
 *
 * DeathScreen: the player used to keep walking at 0 HP because nothing
 * listened to `player:death`. This freezes control, tilts the camera down,
 * shows who killed you, and respawns you at the spawn farthest from enemies.
 */

const CSS = `
.owk{position:absolute;left:50%;top:58%;transform:translate(-50%,0);display:flex;flex-direction:column;
  align-items:center;pointer-events:none;opacity:0;z-index:30}
.owk svg{width:84px;height:84px;filter:drop-shadow(0 2px 6px #000a)}
.owk .t{margin-top:4px;font:800 20px/1 "Inter","Helvetica Neue",Arial,sans-serif;letter-spacing:.2em;color:#fff;
  text-shadow:0 2px 6px #000c}
.owk .s{margin-top:5px;font:700 12px/1 "Inter",Arial,sans-serif;letter-spacing:.24em;color:#ffcf5a;text-shadow:0 1px 4px #000c}
.owk.hs .t{color:#ff5a48}
.owk.pop{animation:owkPop 2.2s cubic-bezier(.2,.9,.3,1.2) forwards}
@keyframes owkPop{0%{opacity:0;transform:translate(-50%,10px) scale(1.6)}
  12%{opacity:1;transform:translate(-50%,0) scale(1)}78%{opacity:1;transform:translate(-50%,0) scale(1)}
  100%{opacity:0;transform:translate(-50%,-8px) scale(.95)}}
.owd{position:fixed;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;z-index:40;
  background:radial-gradient(circle at 50% 50%,#5a000022 0%,#3a0000aa 100%);pointer-events:none;
  font-family:"Barlow","Arial Narrow",sans-serif;color:#fff;text-align:center}
.owd .h{font:900 52px/1 "Oswald","Arial Narrow",Arial,sans-serif;letter-spacing:.22em;color:#ff4a3a;text-shadow:0 3px 12px #000}
.owd .k{margin-top:12px;font:600 16px/1.4 Arial,sans-serif;letter-spacing:.14em;color:#ddd}
.owd .c{margin-top:22px;font:700 13px/1 Arial,sans-serif;letter-spacing:.3em;color:#bbb}
`;

const EMBLEM = (color) => `
<svg viewBox="0 0 100 100" aria-hidden="true">
  <circle cx="50" cy="50" r="44" fill="#140c0a" stroke="${color}" stroke-width="4"/>
  <circle cx="50" cy="50" r="36" fill="none" stroke="${color}" stroke-width="1.5" opacity=".6"/>
  <g fill="${color}">
    <path d="M28 70 Q40 52 66 26 Q70 30 68 34 Q48 56 34 74 Z"/>
    <path d="M72 70 Q60 52 34 26 Q30 30 32 34 Q52 56 66 74 Z"/>
    <rect x="24" y="68" width="12" height="6" rx="2" transform="rotate(-40 30 71)"/>
    <rect x="64" y="68" width="12" height="6" rx="2" transform="rotate(40 70 71)"/>
  </g>
  <circle cx="50" cy="50" r="5" fill="#b53228"/>
</svg>`;

const STREAK = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'MULTI KILL', 'RAMPAGE'];

let cssDone = false;
function css() {
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
}

export class KillBadge {
  constructor(parent) {
    css();
    this.root = document.createElement('div');
    this.root.className = 'owk';
    parent.appendChild(this.root);
    this.lastKill = -99;
    this.chain = 0;
    this.lifeKills = 0;
  }

  show(now, headshot) {
    this.chain = now - this.lastKill < 4 ? this.chain + 1 : 1;
    this.lastKill = now;
    this.lifeKills++;
    const streak = STREAK[Math.min(this.chain, STREAK.length - 1)];
    const spree = this.lifeKills === 5 ? 'KILLING SPREE' : this.lifeKills === 10 ? 'UNSTOPPABLE' : '';
    const title = streak || (headshot ? 'HEADSHOT' : 'ELIMINATED');
    const xp = (headshot ? 150 : 100) + (this.chain > 1 ? 50 * (this.chain - 1) : 0);
    const color = this.chain > 1 || spree ? '#ffcf5a' : headshot ? '#ff5a48' : '#e8e2d6';
    this.root.className = 'owk' + (headshot ? ' hs' : '');
    this.root.innerHTML = `${EMBLEM(color)}<div class="t">${title}</div><div class="s">+${xp} XP${spree ? ' · ' + spree : ''}</div>`;
    void this.root.offsetWidth; // restart the animation
    this.root.classList.add('pop');
  }

  resetLife() {
    this.lifeKills = 0;
    this.chain = 0;
  }

  dispose() {
    this.root.remove();
  }
}

export class DeathScreen {
  constructor(ctx, onRespawn) {
    css();
    this.ctx = ctx;
    this.onRespawn = onRespawn;
    this.root = document.createElement('div');
    this.root.className = 'owd';
    this.root.innerHTML = `<div class="h">YOU DIED</div><div class="k"></div><div class="c"></div>`;
    document.body.appendChild(this.root);
    this.k = this.root.querySelector('.k');
    this.c = this.root.querySelector('.c');
    this.timer = 0;
    this.active = false;
    this.killer = 'ENEMY';
  }

  noteAttacker(name) {
    if (name) this.killer = String(name).toUpperCase();
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.timer = 4;
    this.k.textContent = `KILLED BY ${this.killer}`;
    this.root.style.display = 'flex';
    const p = this.ctx.peek('player');
    if (p) p.controlEnabled = false;
  }

  update(dt) {
    if (!this.active) return;
    this.timer -= dt;
    this.c.textContent = `RESPAWNING IN ${Math.max(0, Math.ceil(this.timer))}`;
    // slump the camera toward the ground
    const cam = this.ctx.camera;
    if (cam && this.timer > 2.6) {
      cam.position.y = Math.max(cam.position.y - dt * 1.6, cam.position.y - 0.03);
      cam.rotation.z += dt * 0.35;
    }
    if (this.timer <= 0) this.respawn();
  }

  respawn() {
    this.active = false;
    this.root.style.display = 'none';
    const p = this.ctx.peek('player');
    const world = this.ctx.peek('world');
    const ai = this.ctx.peek('ai');
    if (p) {
      let best = 0;
      const n = world?.spawnPoints?.length ?? 1;
      if (ai?.agents?.length) {
        let bestD = -1;
        for (let i = 0; i < n; i++) {
          const sp = world.spawnPoints[i].position;
          let dmin = Infinity;
          for (const a of ai.agents) {
            if (!a.alive || a.team === 'friendly') continue;
            dmin = Math.min(dmin, a.position.distanceTo(sp));
          }
          if (dmin > bestD) {
            bestD = dmin;
            best = i;
          }
        }
      } else best = Math.floor(Math.random() * n);
      p.respawn(best);
      p.controlEnabled = true;
      this.ctx.peek('weapons')?.resetGrenades?.();
    }
    this.killer = 'ENEMY';
    this.onRespawn?.();
  }

  dispose() {
    this.root.remove();
  }
}

/**
 * Red chevrons over enemies the player has a clear line of sight to. The AI
 * wear deliberately low-contrast camo, which in a shaded street (and at the
 * low presets' reduced resolution) made them nearly invisible.
 */
const _p = new THREE.Vector3();
const _e = new THREE.Vector3();

export class EnemyMarkers {
  constructor(parent) {
    const s = document.createElement('style');
    s.textContent = `.owe{position:absolute;left:0;top:0;width:14px;height:10px;margin:-10px 0 0 -7px;pointer-events:none;
      display:none;will-change:transform}
      .owe svg{width:100%;height:100%;display:block;filter:drop-shadow(0 0 2px #000)}
      .owe span{position:absolute;left:50%;bottom:13px;transform:translateX(-50%);white-space:nowrap;
        font:700 11px/1 "Barlow","Arial Narrow",sans-serif;letter-spacing:.08em;color:#ffd2cc;text-shadow:0 1px 3px #000}`;
    document.head.appendChild(s);
    this.parent = parent;
    this.pool = [];
    this.vis = new Map(); // agent -> { t, seen }
  }

  _el(i) {
    let d = this.pool[i];
    if (!d) {
      d = document.createElement('div');
      d.className = 'owe';
      d.innerHTML = '<span></span><svg viewBox="0 0 14 10"><path d="M0 0 L14 0 L7 10 Z" fill="#ff3b2f" stroke="#2a0000" stroke-width="1"/></svg>';
      this.parent.appendChild(d);
      this.pool[i] = d;
    }
    return d;
  }

  update(ctx, w, h) {
    const ai = ctx.peek('ai');
    const phys = ctx.peek('physics');
    const cam = ctx.camera;
    const player = ctx.peek('player');
    let n = 0;
    const now = ctx.time.elapsed;
    const AURA_RANGE = 60;
    if (ai?.agents) {
      for (const a of ai.agents) {
        if (!a.alive) continue;
        const mate = a.team === 'friendly';
        _p.set(a.position.x, a.position.y + (a.eyeHeight ?? 1.6) + 0.5, a.position.z);
        const dist = _p.distanceTo(cam.position);
        if (player?.dead || dist > (mate ? 120 : AURA_RANGE)) {
          a.setAura?.(false);
          continue;
        }
        let v = this.vis.get(a);
        if (!v) this.vis.set(a, (v = { t: -1, seen: false }));
        if (now - v.t > 0.15) {
          v.t = now + Math.random() * 0.05;
          _e.set(a.position.x, a.position.y + (a.eyeHeight ?? 1.6) - 0.1, a.position.z);
          v.seen = phys?.lineOfSight ? phys.lineOfSight(cam.position, _e) : true;
        }
        // CODM-style aura: enemies glow red only while you can actually see
        // them (no wallhack); teammates glow blue, through walls
        a.setAura?.(v.seen || mate, mate);
        // name tags for other players (multiplayer) — no arrow any more
        const nm = a.netName;
        if (!nm || n >= 24 || (!v.seen && !mate)) continue;
        _p.project(cam);
        if (_p.z > 1 || Math.abs(_p.x) > 1 || Math.abs(_p.y) > 1) continue;
        const d = this._el(n++);
        const sc = Math.max(0.7, Math.min(1.2, 14 / dist));
        d.style.display = 'block';
        const label = d.firstChild;
        if (label.textContent !== nm) label.textContent = nm;
        if (d._mate !== mate) {
          d._mate = mate;
          d.querySelector('svg').style.display = 'none';
          label.style.color = mate ? '#b9d8ff' : '#ff8a7a';
        }
        d.querySelector('svg').style.display = 'none';
        d.style.transform = `translate(${((_p.x * 0.5 + 0.5) * w).toFixed(1)}px,${((-_p.y * 0.5 + 0.5) * h).toFixed(1)}px) scale(${sc.toFixed(2)})`;
      }
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].style.display = 'none';
  }

  dispose() {
    for (const d of this.pool) d.remove();
  }
}

/**
 * Spawn-protection badge: a shield under the crosshair with a draining bar for
 * the two invulnerable seconds after every spawn.
 */
export class SpawnShield {
  constructor(parent) {
    const s = document.createElement('style');
    s.textContent = `.ows{position:absolute;left:50%;top:64%;transform:translateX(-50%);display:none;flex-direction:column;
      align-items:center;pointer-events:none;font:700 12px/1 "Barlow","Arial Narrow",sans-serif;letter-spacing:.24em;color:#9fd8ff;
      text-shadow:0 1px 4px #000c}
      .ows svg{width:30px;height:34px;margin-bottom:6px;filter:drop-shadow(0 0 6px #4fb6ff88)}
      .ows i{display:block;margin-top:7px;width:120px;height:3px;background:#ffffff26;overflow:hidden}
      .ows i b{display:block;height:100%;background:#7cc8ff;transform-origin:left}`;
    document.head.appendChild(s);
    this.root = document.createElement('div');
    this.root.className = 'ows';
    this.root.innerHTML = `<svg viewBox="0 0 30 34"><path d="M15 1 L28 6 V16 C28 25 22 30 15 33 C8 30 2 25 2 16 V6 Z"
      fill="#173a5c" stroke="#7cc8ff" stroke-width="2"/><path d="M9 17 l4 4 l8 -9" fill="none" stroke="#bfe6ff" stroke-width="2.4"
      stroke-linecap="round" stroke-linejoin="round"/></svg><span>SPAWN PROTECTION</span><i><b></b></i>`;
    parent.appendChild(this.root);
    this.bar = this.root.querySelector('i b');
    this.shown = false;
  }

  update(ctx) {
    const h = ctx.peek('player')?.health;
    const left = h?.protection ?? 0;
    const on = left > 0 && !h.dead;
    if (on !== this.shown) {
      this.shown = on;
      this.root.style.display = on ? 'flex' : 'none';
    }
    if (on) this.bar.style.transform = `scaleX(${(left / 2).toFixed(3)})`;
  }

  dispose() {
    this.root.remove();
  }
}
