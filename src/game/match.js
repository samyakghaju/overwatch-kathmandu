import {
  loadProfile, saveProfile, addXp, xpForLevel, SKINS, skinById,
} from './profile.js';
import { MODE_LABEL } from '../net/multiplayer.js';

/**
 * MATCH — rounds, results, scoreboard and progression.
 *
 * Single player: a timed match against the bots (first to 30 kills or 10 min),
 * with the bot garrison topped back up as squads are wiped out and old bodies
 * cleared away, then a results screen and NEXT MATCH.
 *
 * Multiplayer: the server owns the clock and the score (see mp-server.js);
 * net/multiplayer.js hands us match info and the results, and this draws them.
 *
 * Both: hold TAB for the scoreboard; XP for kills / headshots / streaks /
 * confirms / finishing and winning; level-ups unlock weapon finishes.
 */

const SP = { limit: 30, time: 10 * 60, bots: 6 };
const XP = { kill: 100, headshot: 50, confirm: 50, deny: 25, finish: 300, win: 600 };
const STREAK_XP = { 3: 100, 5: 250, 7: 400, 10: 600 };

const CSS = `
.owsb{position:fixed;inset:0;z-index:45;display:none;align-items:center;justify-content:center;pointer-events:none;
  background:#05030499;font-family:"Barlow","Arial Narrow",sans-serif;color:#e9e4dc}
.owsb.show{display:flex}
.owsb .card{width:min(760px,calc(100vw - 32px));background:#120d0ef2;border-top:3px solid #e0a640;padding:18px 20px 14px;
  box-shadow:0 20px 60px #000c}
.owsb h3{font:700 22px/1 "Oswald","Arial Narrow",sans-serif;letter-spacing:.14em;text-transform:uppercase;display:flex;
  justify-content:space-between;align-items:baseline;margin-bottom:12px}
.owsb h3 small{font:600 12px/1 "Barlow",sans-serif;letter-spacing:.2em;color:#b9a993}
.owsb table{width:100%;border-collapse:collapse;font-size:14px}
.owsb th{font-size:10px;letter-spacing:.22em;color:#9d9285;text-align:right;padding:4px 8px;font-weight:600}
.owsb th:first-child,.owsb td:first-child{text-align:left}
.owsb td{padding:6px 8px;text-align:right;border-top:1px solid #2a2022;font-variant-numeric:tabular-nums}
.owsb tr.me td{color:#ffcf5a;background:#3a281444}
.owsb tr.red td:first-child{box-shadow:inset 3px 0 #d6453a}
.owsb tr.blue td:first-child{box-shadow:inset 3px 0 #4a86e0}
.owsb .team{font:700 12px/1 "Oswald",sans-serif;letter-spacing:.2em;padding:10px 8px 4px;text-align:left}
.owsb .team.red{color:#ff7a6e}.owsb .team.blue{color:#86b4ff}
.owsb .lvl{display:inline-block;min-width:22px;padding:1px 5px;margin-right:8px;border-radius:2px;background:#2a2022;
  color:#e0a640;font-size:11px;text-align:center}
.owend{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;flex-direction:column;
  background:radial-gradient(circle at 50% 40%,#2a1712ee,#070405f7);font-family:"Barlow","Arial Narrow",sans-serif;color:#e9e4dc;
  padding:16px;overflow:auto}
.owend.show{display:flex}
.owend .res{font:700 clamp(44px,8vw,92px)/1 "Oswald","Arial Narrow",sans-serif;letter-spacing:.08em;text-transform:uppercase}
.owend .res.win{color:#ffcf5a}.owend .res.lose{color:#ff6a5c}.owend .res.draw{color:#d8d2c8}
.owend .sub{margin:8px 0 18px;font-size:13px;letter-spacing:.3em;color:#b9a993;text-transform:uppercase;text-align:center}
.owend .xp{width:min(520px,100%);margin:6px 0 16px}
.owend .xp .row{display:flex;justify-content:space-between;font-size:13px;letter-spacing:.12em;color:#cfc8bd;padding:2px 0}
.owend .xp .row b{color:#ffcf5a}
.owend .bar{height:6px;background:#ffffff1c;margin-top:8px;overflow:hidden}
.owend .bar i{display:block;height:100%;background:#e0a640;transform-origin:left;transition:transform 1.2s ease-out}
.owend .lv{display:flex;justify-content:space-between;margin-top:6px;font-size:11px;letter-spacing:.2em;color:#9d9285}
.owend .unlock{margin-top:10px;padding:8px 12px;border-left:3px solid #e0a640;background:#e0a6401a;font-size:13px;letter-spacing:.1em}
.owend .btns{display:flex;gap:10px;margin-top:6px}
.owend button{padding:12px 22px;border:0;border-radius:3px;cursor:pointer;font:700 14px/1 "Oswald",sans-serif;letter-spacing:.2em;
  text-transform:uppercase;background:#2a2022;color:#e9e4dc}
.owend button.primary{background:#b53228;color:#fff}
.owend .next{font-size:13px;letter-spacing:.24em;color:#cfc8bd;margin-top:6px}
.owend .card{width:min(620px,100%)}
.owlvl{position:fixed;left:50%;top:26%;transform:translateX(-50%);z-index:46;pointer-events:none;text-align:center;opacity:0;
  transition:opacity .4s;font-family:"Oswald","Arial Narrow",sans-serif;color:#ffcf5a;text-shadow:0 2px 10px #000}
.owlvl b{display:block;font-size:40px;letter-spacing:.12em}
.owlvl span{font:600 13px/1.4 "Barlow",sans-serif;letter-spacing:.24em;color:#f1ede6}
`;

export class MatchSystem {
  static id = 'match';
  static deps = ['ui', 'player', 'ai', 'weapons', 'world'];

  init(ctx) {
    this.ctx = ctx;
    this.mp = ctx.config.mode === 'mp';
    this.profile = loadProfile();
    this.matchXp = [];
    this.levelStart = { level: this.profile.level, xp: this.profile.xp };
    this.stats = { k: 0, d: 0, hs: 0, st: 0, best: 0, cf: 0 };
    this.state = 'playing';
    this.left = SP.time;
    this._refillT = 0;
    this.net = null; // filled by net (mode, list, myId, team, match)

    const s = document.createElement('style');
    s.textContent = CSS;
    document.head.appendChild(s);
    this.sb = document.createElement('div');
    this.sb.className = 'owsb';
    document.body.appendChild(this.sb);
    this.end = document.createElement('div');
    this.end.className = 'owend';
    document.body.appendChild(this.end);
    this.lvlToast = document.createElement('div');
    this.lvlToast.className = 'owlvl';
    document.body.appendChild(this.lvlToast);

    const on = (t, fn) => ctx.events.on(t, fn);
    on('score:kill', (e) => this._onKill(e));
    on('score:confirm', (e) => this._award(e.kind === 'confirm' ? 'Kill confirmed' : 'Kill denied', e.kind === 'confirm' ? XP.confirm : XP.deny));
    on('score:objective', (e) => this.state === 'playing' && this._award(e.label, e.xp));
    on('player:death', () => {
      this.stats.d++;
      this.stats.st = 0;
      this.profile.deaths++;
      saveProfile(this.profile);
    });

    this.applySkin(this.profile.skin);
  }

  /* ------------------------------------------------------- progression -- */
  applySkin(id) {
    const skin = skinById(id);
    const w = this.ctx.peek('weapons');
    const lib = this.ctx.peek('materials');
    if (!w?.mats || !lib?.tune) return;
    for (const key of ['alu', 'alu_fine', 'polymer', 'polymer_tan']) {
      const m = w.mats.get(key);
      if (!m?.userData?.owUniforms) continue;
      // remember the factory tint so "Standard Issue" can restore it
      m.userData.owBaseTint ??= m.userData.owUniforms.owTintCol.value.clone();
      const t = skin.tint?.[key];
      if (t) m.userData.owUniforms.owTintCol.value.setRGB(t[0], t[1], t[2]);
      else m.userData.owUniforms.owTintCol.value.copy(m.userData.owBaseTint);
    }
  }

  _award(label, xp) {
    if (xp <= 0) return;
    this.matchXp.push([label, xp]);
    const before = this.profile.level;
    const gained = addXp(this.profile, xp);
    saveProfile(this.profile);
    if (gained) this._levelUp(before + gained);
  }

  _levelUp(level) {
    const unlocked = SKINS.filter((s) => s.level === level);
    this.lvlToast.innerHTML = `<b>LEVEL ${level}</b><span>${unlocked.length ? `UNLOCKED · ${unlocked.map((u) => u.name.toUpperCase()).join(', ')}` : 'RANK UP'}</span>`;
    this.lvlToast.style.opacity = '1';
    clearTimeout(this._lvlT);
    this._lvlT = setTimeout(() => (this.lvlToast.style.opacity = '0'), 3200);
  }

  _onKill(e) {
    if (this.state !== 'playing') return;
    this.stats.k++;
    this.stats.st++;
    this.stats.best = Math.max(this.stats.best, this.stats.st);
    if (e?.headshot) this.stats.hs++;
    this.profile.kills++;
    if (e?.headshot) this.profile.headshots++;
    this._award(e?.headshot ? 'Headshot kill' : 'Kill', XP.kill + (e?.headshot ? XP.headshot : 0));
    const bonus = STREAK_XP[this.stats.st];
    if (bonus) this._award(`${this.stats.st} kill streak`, bonus);
    if (!this.mp && this.stats.k >= SP.limit) this._finishSp(true);
  }

  /* ------------------------------------------------------------ update -- */
  update(dt, ctx) {
    const ui = ctx.peek('ui');
    // scoreboard: hold TAB
    const tab = ctx.input.held('Tab');
    if (tab !== this._sbShown) {
      this._sbShown = tab;
      this.sb.classList.toggle('show', tab);
    }
    if (tab) this._renderBoard();

    if (this.mp) {
      const m = this.net?.match;
      if (m && ui?.state) {
        if (m.state === 'playing') this._mpLeft = Math.max(0, (this._mpLeft ?? m.left) - dt);
        ui.state.timeLeft = this._mpLeft ?? m.left;
      }
      return;
    }

    // ---- single player ----
    if (this.state !== 'playing') return;
    this.left -= dt;
    if (ui?.state) {
      ui.state.timeLeft = Math.max(0, this.left);
      ui.state.mode = 'VS AI';
      ui.state.scoreUs = this.stats.k;
      ui.state.scoreThem = this.stats.d;
    }
    if (this.left <= 0) this._finishSp(this.stats.k > this.stats.d * 2);
    this._refillT -= dt;
    if (this._refillT <= 0) {
      this._refillT = 4;
      this._refillBots(ctx);
    }
  }

  /** Keep the garrison at strength and clear long-dead bodies. */
  _refillBots(ctx) {
    const ai = ctx.peek('ai');
    if (!ai?.agents || ai._navPending) return;
    let alive = 0;
    for (let i = ai.agents.length - 1; i >= 0; i--) {
      const a = ai.agents[i];
      if (a.puppet) continue;
      if (a.alive) alive++;
      else if ((a.deadTime ?? 0) > 25) {
        ai.agents.splice(i, 1);
        a.dispose();
      }
    }
    const missing = SP.bots - alive;
    if (missing >= 3) ai.populate({ squads: 1, perSquad: 3 });
  }

  /* ------------------------------------------------------ end of match -- */
  _finishSp(won) {
    if (this.state !== 'playing') return;
    this.state = 'ended';
    this._award('Match completed', XP.finish);
    if (won) this._award('Victory', XP.win);
    this.profile.matches++;
    if (won) this.profile.wins++;
    saveProfile(this.profile);
    this._showEnd({
      result: won ? 'win' : 'lose',
      title: won ? 'Victory' : 'Mission failed',
      sub: `VS AI · ${this.stats.k} kills · ${this.stats.d} deaths`,
      buttons: true,
    });
  }

  /** Multiplayer results (called by net with the server's verdict). */
  showMpEnd(match, list, myId, myTeam) {
    this.state = 'ended';
    const w = match.winner ?? {};
    let result = 'draw';
    let title = 'Draw';
    if (w.team && match.mode === 'inf') {
      result = w.team === myTeam ? 'win' : 'lose';
      title = w.team === 'red' ? 'Survivors win' : 'Everyone was infected';
    } else if (w.team) {
      result = w.team === myTeam ? 'win' : 'lose';
      title = `${w.team === 'red' ? 'Red' : 'Blue'} team wins`;
    } else if (w.id) {
      result = w.id === myId ? 'win' : 'lose';
      title = w.id === myId ? 'You win' : `${w.name} wins`;
    }
    this._award('Match completed', XP.finish);
    if (result === 'win') this._award('Victory', XP.win);
    this.profile.matches++;
    if (result === 'win') this.profile.wins++;
    saveProfile(this.profile);
    const modeLabel = MODE_LABEL[match.mode] ?? '';
    this._showEnd({ result, title, sub: `${modeLabel} · ${match.map === 'boudha' ? 'Boudhanath' : 'Kathmandu'}`, next: match.next, list });
  }

  /** New multiplayer match started: clear the results and per-match stats. */
  mpStart() {
    this.end.classList.remove('show');
    this.state = 'playing';
    this._mpLeft = undefined;
    this._resetMatchStats();
    const p = this.ctx.peek('player');
    if (p) p.controlEnabled = true;
  }

  _resetMatchStats() {
    this.stats = { k: 0, d: 0, hs: 0, st: 0, best: 0, cf: 0 };
    this.matchXp = [];
    this.levelStart = { level: this.profile.level, xp: this.profile.xp };
  }

  _showEnd(o) {
    const p = this.ctx.peek('player');
    if (p) p.controlEnabled = false;
    // releasing the mouse would otherwise read as "pressed Escape" and open
    // the pause menu over the results
    const ui = this.ctx.peek('ui');
    if (ui) ui._hadPointerLock = false;
    document.exitPointerLock?.();
    const total = this.matchXp.reduce((a, [, x]) => a + x, 0);
    // collapse repeated lines ("Kill x7")
    const lines = new Map();
    for (const [l, x] of this.matchXp) {
      const e = lines.get(l) ?? { n: 0, x: 0 };
      e.n++;
      e.x += x;
      lines.set(l, e);
    }
    const unlocks = SKINS.filter((s) => s.level > this.levelStart.level && s.level <= this.profile.level);
    const need = xpForLevel(this.profile.level);
    this.end.innerHTML = `
      <div class="res ${o.result}">${esc(o.title)}</div>
      <div class="sub">${esc(o.sub ?? '')}</div>
      <div class="xp">
        ${[...lines].map(([l, e]) => `<div class="row"><span>${esc(l)}${e.n > 1 ? ` ×${e.n}` : ''}</span><b>+${e.x}</b></div>`).join('')}
        <div class="row" style="margin-top:6px;border-top:1px solid #ffffff22;padding-top:6px"><span>TOTAL</span><b>+${total} XP</b></div>
        <div class="bar"><i style="transform:scaleX(0)"></i></div>
        <div class="lv"><span>LEVEL ${this.profile.level}</span><span>${this.profile.xp} / ${need} XP</span></div>
        ${unlocks.map((u) => `<div class="unlock">UNLOCKED · ${esc(u.name)} weapon finish — equip it in LOADOUT</div>`).join('')}
      </div>
      ${o.list ? `<div class="card">${this._tableHtml(o.list)}</div>` : ''}
      ${o.buttons ? `<div class="btns"><button class="primary" data-a="next">Next match</button><button data-a="menu">Main menu</button></div>` : ''}
      ${o.next !== undefined ? `<div class="next">NEXT MATCH IN <span class="cd">${o.next}</span>s</div>` : ''}`;
    this.end.classList.add('show');
    requestAnimationFrame(() => {
      const bar = this.end.querySelector('.bar i');
      if (bar) bar.style.transform = `scaleX(${(this.profile.xp / need).toFixed(3)})`;
    });
    this.end.querySelector('[data-a="next"]')?.addEventListener('click', () => this._nextSp());
    this.end.querySelector('[data-a="menu"]')?.addEventListener('click', () => location.reload());
    if (o.next !== undefined) {
      let n = o.next;
      clearInterval(this._cdT);
      this._cdT = setInterval(() => {
        n = Math.max(0, n - 1);
        const el = this.end.querySelector('.cd');
        if (el) el.textContent = n;
        if (n <= 0) clearInterval(this._cdT);
      }, 1000);
    }
  }

  _nextSp() {
    this.end.classList.remove('show');
    this._resetMatchStats();
    this.left = SP.time;
    this.state = 'playing';
    const ui = this.ctx.peek('ui');
    ui?.deathScreen?.respawn?.();
    const p = this.ctx.peek('player');
    if (p) p.controlEnabled = true;
    this.ctx.canvas?.requestPointerLock?.();
  }

  /* -------------------------------------------------------- scoreboard -- */
  _renderBoard() {
    const now = performance.now();
    if (now - (this._sbT ?? 0) < 250) return;
    this._sbT = now;
    let list;
    let title = 'VS AI';
    if (this.mp && this.net) {
      list = this.net.scores ?? [];
      const m = this.net.match;
      title = MODE_LABEL[m?.mode] ?? 'Multiplayer';
    } else {
      list = [{ id: 'me', name: 'You', team: 'none', k: this.stats.k, d: this.stats.d, hs: this.stats.hs, st: this.stats.st, best: this.stats.best, ping: 0, lvl: this.profile.level }];
    }
    const sub = this.mp ? `${this.net?.match?.map === 'boudha' ? 'BOUDHANATH' : 'KATHMANDU'}` : `FIRST TO ${SP.limit} KILLS`;
    this.sb.innerHTML = `<div class="card"><h3><span>${esc(title)}</span><small>${sub}</small></h3>${this._tableHtml(list)}</div>`;
  }

  _tableHtml(list) {
    const myId = this.mp ? this.net?.myId : 'me';
    const teams = list.some((r) => r.team === 'red' || r.team === 'blue');
    const mode = this.net?.match?.mode;
    // the extra column: KC confirms, DOM captures, HP seconds held, INF infections
    const extra = { kc: 'CONF', dom: 'CAPS', hp: 'TIME', inf: 'INFECTS' }[mode];
    const kc = !!extra;
    const head = `<tr><th>PLAYER</th><th>K</th><th>D</th><th>K/D</th><th>HS</th><th>STREAK</th>${kc ? `<th>${extra}</th>` : ''}${this.mp ? '<th>PING</th>' : ''}</tr>`;
    const row = (r) => `<tr class="${r.id === myId ? 'me ' : ''}${r.team ?? ''}"><td><span class="lvl">${r.lvl ?? 1}</span>${esc(r.name)}</td>
      <td>${r.k}</td><td>${r.d}</td><td>${(r.k / Math.max(1, r.d)).toFixed(2)}</td><td>${r.hs ?? 0}</td><td>${r.best ?? 0}</td>
      ${kc ? `<td>${r.cf ?? 0}</td>` : ''}${this.mp ? `<td>${r.ping ?? 0}</td>` : ''}</tr>`;
    const sorted = [...list].sort((a, b) => b.k - a.k || a.d - b.d);
    if (!teams) return `<table>${head}${sorted.map(row).join('')}</table>`;
    const t = this.net?.match?.teams ?? { red: 0, blue: 0 };
    const cols = 6 + (kc ? 1 : 0) + (this.mp ? 1 : 0);
    const section = (team, label) =>
      `<tr><td colspan="${cols}" class="team ${team}">${label} · ${t[team] ?? 0}</td></tr>` +
      sorted.filter((r) => r.team === team).map(row).join('');
    const [rl, bl] = mode === 'inf' ? ['SURVIVORS', 'INFECTED'] : ['RED TEAM', 'BLUE TEAM'];
    return `<table>${head}${section('red', rl)}${section('blue', bl)}</table>`;
  }

  dispose() {
    this.sb.remove();
    this.end.remove();
    this.lvlToast.remove();
    clearInterval(this._cdT);
  }
}

function esc(t) {
  return String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
