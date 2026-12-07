import { Engine } from './core/engine.js';
import { createConfig } from './core/config.js';

import { RenderSystem } from './render/index.js';
import { MaterialSystem } from './materials/index.js';
import { SkySystem } from './sky/index.js';
import { WorldSystem } from './world/index.js';
import { PhysicsSystem } from './physics/index.js';
import { PlayerSystem } from './player/index.js';
import { WeaponSystem } from './weapons/index.js';
import { FxSystem } from './fx/index.js';
import { AiSystem } from './ai/index.js';
import { UiSystem } from './ui/index.js';
import { AudioSystem } from './audio/index.js';
import { MultiplayerSystem } from './net/multiplayer.js';
import { cleanRoom } from './net/endpoint.js';
import { MatchSystem } from './game/match.js';
import { TouchControls, isTouchDevice } from './ui/touch.js';
import { SoundscapeSystem } from './audio/soundscape.js';

import { installShotApi } from './dev/shots.js';
import { prewarm } from './core/prewarm.js';
import { chooseQuality, watchContextLoss } from './ui/launcher.js';
import { loadSettings, saveSettings } from './game/profile.js';
import { ACTIONS } from './core/input.js';

const params = new URLSearchParams(location.search);
const capture = params.get('capture') === '1';
// Deterministic shutter for the pixel gate: the engine does not schedule its own
// frames, the driver advances exactly N of them through window.__PUMP__. Opt-in,
// because tools that measure real frame pacing (tools/perf.mjs) need the loop to
// free-run. See the long comment in src/dev/shots.js.
const lockstep = capture && params.get('lockstep') === '1';

// Graphics are chosen before boot: the renderer and the texture bakes are sized
// at init. `?q=` (and the capture harness) skip the picker.
let quality = params.get('q') ?? (capture ? 'ultra' : null);
let launcher = null;
if (!quality) {
  launcher = chooseQuality();
  quality = await launcher.promise;
}
// let the loading label repaint before the next blocking stage
const repaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 20)));
const stage = async (text, pct) => {
  if (!launcher) return;
  launcher.setStatus(text, pct);
  await repaint();
};

// Loading percentage. Systems start one at a time; each is weighted by how long
// it actually takes to boot (measured: the AI's skinned soldiers and the world
// build dominate), so the bar moves at an honest pace. Boot is 0-86 %, shader
// pre-compile 86-95 %, and the first rendered frames 95-100 %.
const BOOT_WEIGHT = { render: 1, materials: 1, sky: 6, world: 52, physics: 1, player: 1, weapons: 4, fx: 1, ai: 22, ui: 1, audio: 2 };
const BOOT_LABEL = {
  render: 'STARTING THE RENDERER',
  materials: 'PAINTING BRICK AND PLASTER',
  sky: 'RAISING THE HIMALAYA',
  world: 'BUILDING THE VALLEY',
  physics: 'LAYING THE STREETS',
  player: 'SUITING UP',
  weapons: 'LOADING WEAPONS',
  fx: 'PACKING EFFECTS',
  ai: 'DEPLOYING THE ENEMY',
  ui: 'DRAWING THE HUD',
  audio: 'TUNING THE SOUNDS',
  net: 'JOINING THE MATCH',
  match: 'BRIEFING',
  soundscape: 'TUNING THE SOUNDS',
};
// Once a preset has booted, its textures come from the IndexedDB cache: the
// world builds in ~1 s instead of ~13 s and the shader compile is most of the
// wait, so the bar gives that phase the larger share.
let warmBoot = false;
try {
  warmBoot = localStorage.getItem(`ow.booted.${quality}`) === '1';
} catch {}
if (warmBoot) {
  BOOT_WEIGHT.world = 4;
  BOOT_WEIGHT.ai = 8;
}
const INIT_END = warmBoot ? 30 : 55;
let bootOrder = null;
const onBootProgress = async (i, total, id) => {
  if (!launcher) return;
  if (!bootOrder) bootOrder = engine.registry.resolve().map((s) => s.constructor.id);
  const w = (k) => BOOT_WEIGHT[k] ?? 2;
  const sum = bootOrder.reduce((a, k) => a + w(k), 0);
  const done = bootOrder.slice(0, i).reduce((a, k) => a + w(k), 0);
  await stage(BOOT_LABEL[id] ?? 'LOADING', (done / sum) * INIT_END);
};
await stage('STARTING UP', 0);

// Game mode: the menu's MULTIPLAYER button (or ?mp=1&name=...) joins the match.
const mode = launcher?.mode ?? (params.get('mp') === '1' ? 'mp' : 'sp');
const playerName = launcher?.playerName ?? params.get('name') ?? 'Player';
// Map: the menu's choice, or ?map= (multiplayer reloads into the server's map).
const map = params.get('map') ?? launcher?.map ?? 'kathmandu';
const mpMode = launcher?.mpMode ?? params.get('mode') ?? 'ffa';
// Multiplayer room code ('' = the public match); invite links carry ?room=CODE.
const mpRoom = cleanRoom(launcher?.mpRoom ?? params.get('room'));

// Player settings (menu SETTINGS / pause menu), applied before boot.
const settings = loadSettings();
for (const [action, code] of Object.entries(settings.binds ?? {})) {
  if (ACTIONS[action] && code) ACTIONS[action] = [code];
}

const config = createConfig({
  quality,
  deterministic: capture,
  mode,
  playerName,
  map,
  mpMode,
  mpRoom,
  ...(capture ? {} : { sensitivity: 0.0022 * settings.sensitivity, fov: settings.fov }),
});

const canvas = document.getElementById('game');
watchContextLoss(canvas, quality);

const engine = new Engine({ canvas, config });

// Registration order is irrelevant — Registry topo-sorts on static deps.
engine
  .add(RenderSystem)
  .add(MaterialSystem)
  .add(SkySystem)
  .add(WorldSystem)
  .add(PhysicsSystem)
  .add(PlayerSystem)
  .add(WeaponSystem)
  .add(FxSystem)
  .add(AiSystem)
  .add(UiSystem)
  .add(AudioSystem)
  .add(MatchSystem)
  .add(SoundscapeSystem)
  .add(MultiplayerSystem);

try {
  await engine.init(onBootProgress);
} catch (err) {
  console.error('[boot] init failed', err);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<pre style="position:fixed;inset:0;padding:2rem;color:#f66;background:#000;
       font:12px/1.5 ui-monospace,monospace;overflow:auto;z-index:9999;white-space:pre-wrap">
BOOT FAILURE (try a lower graphics setting and reload)\n\n${err.stack ?? err.message}</pre>`
  );
  throw err;
}

await stage('COMPILING SHADERS', INIT_END);

const shotApi = installShotApi(engine, { capture, lockstep });

// Compile every shader permutation before the frame loop starts. Measured: without
// this, 86 programs compile lazily during play, up to 30 on one frame, producing
// 3.1-3.9 SECOND stalls. See src/core/prewarm.js.
//
// ON BY DEFAULT since the capture path was made frame-deterministic; opt out with
// `?prewarm=0`. It is now PROVEN pixel-neutral: `tools/baseline.mjs` with
// `--query=prewarm=0` vs `--query=prewarm=1` reports identical:true on all 11
// shots (0 changed pixels, maxDelta 0). The two things that previously made the
// ~1.4 s pre-warm spend look like a visual change were both boot-duration
// couplings OUTSIDE the subsystems: (1) the shutter frame index was latency-bound
// because the engine kept stepping through the driver's round trips — fixed by
// lockstep in src/dev/shots.js; (2) `will-change: transform` on the compass strip
// cached a composited-layer raster taken at a wall-clock-dependent moment — fixed
// in src/ui/style.js.
// Real play also pre-compiles the transient effects (muzzle flash, impacts,
// explosions, a staged firefight). Off only for the screenshot harness, where
// that staging is not pixel-neutral. Without it the first shot and the first
// grenade each compiled shaders mid-fight: a visible hitch.
const warmup =
  params.get('prewarm') === '0'
    ? { ok: false, reason: 'disabled by ?prewarm=0' }
    : await prewarm(engine, {
        transients: !capture && params.get('transients') !== '0',
        onProgress: (f) => launcher?.setStatus('COMPILING SHADERS', INIT_END + f * (95 - INIT_END)),
      });
console.info('[boot] prewarm', warmup);
window.__PREWARM__ = warmup;

await stage('ALMOST THERE', 95);
engine.start();
if (!capture && isTouchDevice()) new TouchControls(engine);
if (!capture) {
  // crosshair style, volume, and keep pause-menu changes
  const ui = engine.registry.peek('ui');
  if (ui?.crosshair) ui.crosshair.style = settings.crosshair;
  const applyVolume = () => {
    engine.registry.peek('audio')?.mixer?.setMasterVolume?.(settings.master);
    engine.registry.peek('soundscape')?.setVolume?.(settings.master * settings.music);
  };
  applyVolume();
  engine.events.on('audio:started', applyVolume);
  engine.events.on('ui:sensitivity', (e) => {
    settings.sensitivity = (e.value ?? 0.0022) / 0.0022;
    saveSettings(settings);
  });
  engine.events.on('ui:fov', (e) => {
    settings.fov = e.value;
    saveSettings(settings);
  });
}
// The PLAY click is a user gesture, so sound can start now instead of waiting
// for the first click inside the game.
if (launcher) engine.registry.peek('audio')?.start?.().catch?.(() => {});

// Keep the loading screen up until real frames have landed and exposure has
// settled; closing it straight after init showed a black canvas for seconds.
if (launcher) {
  let n = 0;
  const hp = engine.registry.peek('player')?.health;
  const wait = () => {
    launcher.setStatus('ALMOST THERE', 95 + (++n / 30) * 5);
    // run the low-health screen pass for a few covered frames so its shader is
    // compiled here and not the first time the player is shot
    if (hp && n >= 3 && n <= 6) hp.hitFlash = 0.08;
    if (hp && n === 7) hp.hitFlash = 0;
    if (n >= 30) {
      launcher.close();
      engine.registry.peek('player')?.health?.protect?.();
      try {
        localStorage.setItem(`ow.booted.${quality}`, '1');
      } catch {}
    }
    else requestAnimationFrame(wait);
  };
  requestAnimationFrame(wait);
}

// Capture harness handshake: only flag ready once a frame has actually landed.
//
// BOOT_FRAMES is deliberately a frame COUNT, not a rAF race. In lockstep mode the
// engine has no loop of its own, so we hand-pump exactly this many frames and only
// then raise __READY__; the shot is therefore always applied at engine frame 3, no
// matter how long boot (or pre-warm) took in wall-clock terms.
const BOOT_FRAMES = 3;
if (lockstep) {
  await shotApi.pump(BOOT_FRAMES);
  window.__READY__ = true;
} else {
  let warm = 0;
  const readyProbe = () => {
    if (++warm >= BOOT_FRAMES) {
      window.__READY__ = true;
      return;
    }
    requestAnimationFrame(readyProbe);
  };
  requestAnimationFrame(readyProbe);
}

window.__ENGINE__ = engine;

if (import.meta.hot) {
  import.meta.hot.dispose(() => engine.dispose());
}
