import {
  loadSettings, saveSettings, loadProfile, saveProfile, xpForLevel, SKINS, CROSSHAIRS, REBINDABLE, keyLabel,
} from '../game/profile.js';
import { ACTIONS as ACTIONS_DEFAULT } from '../core/input.js';
import { MenuMusic } from '../audio/menumusic.js';
import { mpInfoUrl, mpRoomsUrl, cleanRoom, newRoomCode } from '../net/endpoint.js';

const PUBLIC = 'PUBLIC';
/**
 * Pre-boot graphics picker.
 *
 * The renderer sizes its targets, builds its post passes and bakes every
 * procedural texture at init, so quality has to be chosen BEFORE the engine
 * starts. This screen probes the GPU, recommends a preset, remembers the
 * choice in localStorage and resolves with the preset name.
 */

const KEY = 'ow.quality';

const OPTIONS = [
  { id: 'potato', name: 'Potato', note: 'Old laptops, integrated graphics. Half resolution, no effects.' },
  { id: 'low', name: 'Low', note: 'Basic shadows, no fog or reflections.' },
  { id: 'medium', name: 'Medium', note: 'Mid-range GPUs (GTX 1050 / RX 560 class).' },
  { id: 'high', name: 'High', note: 'GTX 1660 / RTX 2060 class and up.' },
  { id: 'ultra', name: 'Ultra', note: 'High-end GPUs. Everything on.' },
];

/** Look at the GPU and guess a safe preset. */
export function probeGpu() {
  let renderer = 'unknown';
  let webgl2 = false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (gl) {
      webgl2 = true;
      const d = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {}
  const r = renderer.toLowerCase();
  let rec = 'medium';
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(r)) rec = 'potato';
  else if (/intel|uhd|iris|hd graphics|mali|adreno|powervr|apple m1|vega \d\b|radeon\(tm\) graphics|radeon graphics/.test(r)) rec = 'low';
  else if (/rtx|rx 6|rx 7|rx 9|radeon pro|apple m[2-9]/.test(r)) rec = 'high';
  else if (/gtx|rx 5|quadro/.test(r)) rec = 'medium';
  // phones and tablets: start on Potato whatever the chip says
  if (rec !== 'potato' && matchMedia?.('(pointer: coarse)').matches) rec = 'potato';
  return { webgl2, renderer, rec, software: /swiftshader|llvmpipe|software|basic render/.test(r) };
}

export function savedQuality() {
  try {
    const q = localStorage.getItem(KEY);
    return OPTIONS.some((o) => o.id === q) ? q : null;
  } catch {
    return null;
  }
}

function save(q) {
  try {
    localStorage.setItem(KEY, q);
  } catch {}
}

const CSS = `
.owl{position:fixed;inset:0;z-index:10000;overflow:hidden;background:#1a1416;color:#e9e4dc;
  font-family:"Oswald","Bebas Neue","Arial Narrow","Helvetica Neue",Arial,sans-serif}
.owl canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.owl .grain{position:absolute;inset:0;pointer-events:none;opacity:.10;mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>")}
.owl .bar{position:absolute;top:0;bottom:0;left:clamp(16px,9vw,140px);width:clamp(220px,19vw,290px);
  background:linear-gradient(180deg,#141012f2,#100c0df5);box-shadow:0 0 60px #000a;display:flex;flex-direction:column}
.owl .title{position:absolute;left:clamp(8px,7vw,108px);top:clamp(40px,9vh,90px);line-height:.86;z-index:2;
  text-transform:uppercase;font-weight:700;color:#f1ede6;text-shadow:0 3px 14px #000c;pointer-events:none}
.owl .title .a{display:block;font-size:clamp(46px,7.4vw,104px);letter-spacing:.03em}
.owl .title .b{display:block;font-size:clamp(22px,3.3vw,47px);letter-spacing:.06em;color:#e0a640}
.owl nav{margin-top:clamp(190px,36vh,330px);display:flex;flex-direction:column;align-items:center;gap:6px}
.owl nav button{background:none;border:0;color:#d8d2c8;font:500 clamp(16px,1.35vw,21px)/1.6 inherit;letter-spacing:.14em;
  text-transform:uppercase;cursor:pointer;position:relative;padding:2px 26px;transition:color .15s}
.owl nav button:hover,.owl nav button.on{color:#fff}
.owl nav button::after{content:"";position:absolute;right:2px;top:50%;margin-top:-6px;border:6px solid transparent;
  border-left:9px solid #f1ede6;opacity:0;transform:translateX(-6px);transition:opacity .15s,transform .15s}
.owl nav button:hover::after,.owl nav button.on::after{opacity:1;transform:none}
.owl nav button:disabled{opacity:.5;cursor:default}
.owl .credit{margin-top:auto;padding:18px;text-align:center;font:500 10px/1.4 Arial,sans-serif;letter-spacing:.2em;color:#8d8479}
.owl .credit b{color:#cfc8bd;font-weight:700}
.owl .panel{position:absolute;left:calc(clamp(16px,9vw,140px) + clamp(220px,19vw,290px) + 28px);top:50%;
  transform:translateY(-50%);width:min(440px,calc(100vw - 40px));background:#100c0de8;border-left:3px solid #e0a640;
  padding:22px 22px 18px;box-shadow:0 10px 40px #000b;font-family:"Barlow","Arial Narrow",sans-serif;display:none}
.owl .panel.show{display:block;animation:owlIn .25s ease-out}
@keyframes owlIn{from{opacity:0;transform:translate(-10px,-50%)}to{opacity:1;transform:translateY(-50%)}}
.owl .panel h2{font:700 20px/1 "Oswald","Arial Narrow",Arial;letter-spacing:.18em;margin-bottom:14px;text-transform:uppercase}
.owl .panel p{font-size:13px;line-height:1.6;color:#c9c1b5;margin-bottom:8px}
.owl .lbl{font-size:10px;letter-spacing:.22em;color:#9d9285;margin-bottom:8px}
.owl-opts{display:grid;gap:6px}
.owl-opt{display:flex;gap:12px;align-items:center;text-align:left;width:100%;cursor:pointer;background:#1c1517;
  border:1px solid #3a2e2a;color:inherit;padding:9px 12px;border-radius:4px;font:13px/1.35 Arial,sans-serif}
.owl-opt:hover{border-color:#8e5a3a}
.owl-opt.on{border-color:#e0a640;background:#2a1d16}
.owl-opt b{min-width:62px;font-size:14px}
.owl-opt small{color:#a99e90;font-size:12px}
.owl-opt .tag{margin-left:auto;font-size:9px;letter-spacing:.12em;color:#100c0d;background:#e0a640;padding:2px 6px;border-radius:2px;white-space:nowrap}
.owl-name{width:100%;padding:11px 12px;margin-bottom:12px;background:#1c1517;border:1px solid #3a2e2a;border-radius:4px;
  color:#f1ede6;font:600 16px/1.2 "Barlow",Arial,sans-serif;letter-spacing:.04em;outline:none}
.owl-name:focus{border-color:#e0a640}
.owl-join{width:100%;padding:12px;border:0;border-radius:4px;background:#b53228;color:#fff;cursor:pointer;
  font:700 14px/1 "Oswald","Arial Narrow",sans-serif;letter-spacing:.2em;text-transform:uppercase;margin-bottom:12px}
.owl-join:hover{background:#c93b30}
.owl .owl-hint{font-size:12px;color:#9d9285}
.owl .gpu{margin-top:10px;font-size:10px;color:#7d7266;word-break:break-word}
.owl .warn{margin:0 0 14px;padding:10px 12px;border-radius:4px;background:#3a1512;color:#ffb4a8;font:12px/1.5 Arial,sans-serif}
.owl .status{position:absolute;left:50%;bottom:7vh;transform:translateX(-50%);font:600 13px/1 Arial;letter-spacing:.3em;
  color:#f1ede6;text-shadow:0 2px 8px #000;display:none;text-align:center}
.owl .status.show{display:block}
.owl .status i{display:block;margin:12px auto 0;width:180px;height:2px;background:#ffffff22;overflow:hidden;position:relative}
.owl .status i::after{content:"";position:absolute;inset:0;width:40%;background:#e0a640;animation:owlBar 1.1s ease-in-out infinite}
.owl .status b{display:block;font:700 clamp(40px,5vw,64px)/1 "Oswald","Arial Narrow",sans-serif;letter-spacing:.04em;margin-bottom:10px;color:#f1ede6}
.owl .status i em{position:absolute;inset:0;background:#e0a640;transform-origin:left;transform:scaleX(0);transition:transform .35s ease-out}
.owl .status.det i{width:min(360px,70vw)}
.owl .status.det i::after{background:#fff6;width:18%}
@keyframes owlBar{from{transform:translateX(-100%)}to{transform:translateX(260%)}}
@media (max-width:720px){.owl .panel{left:16px;right:16px;width:auto;top:auto;bottom:16px;transform:none}
  .owl .panel.show{animation:none}}
`;

/* ---------------------------------------------------------------- scene -- */
// A painted dusk over the valley, drawn in code like everything else in the
// game: Himalaya in the haze, a pagoda and a stupa, prayer flags, and a lone
// soldier with a lantern on his pack. Ash / snow drifts across it.
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function paintScene(c) {
  const g = c.getContext('2d');
  const W = c.width, H = c.height;
  const R = seeded(7);
  // sky: cold grey above, a warm rose glow low on the horizon
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#4b4950'); sky.addColorStop(0.45, '#8a7f86'); sky.addColorStop(0.62, '#c99a8e'); sky.addColorStop(0.74, '#a99596'); sky.addColorStop(1, '#6d6870');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.72, H * 0.62, 0, W * 0.72, H * 0.62, W * 0.5);
  glow.addColorStop(0, 'rgba(255,160,130,.45)'); glow.addColorStop(1, 'rgba(255,160,130,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  const ridge = (base, amp, freq, color, snow, seed) => {
    const r = seeded(seed);
    const pts = [];
    let y = base, v = 0;
    for (let x = -20; x <= W + 20; x += W / 140) {
      v += (r() - 0.5) * amp * 0.35; v *= 0.86;
      const peak = Math.pow(Math.abs(Math.sin(x * freq + seed)), 3) * amp;
      y = base - peak - v * 2 - Math.abs(Math.sin(x * freq * 3.1 + seed * 2)) * amp * 0.18;
      pts.push([x, y]);
    }
    g.beginPath(); g.moveTo(-20, H);
    for (const [x, yy] of pts) g.lineTo(x, yy);
    g.lineTo(W + 20, H); g.closePath(); g.fillStyle = color; g.fill();
    if (snow) {
      g.save(); g.clip();
      const sg = g.createLinearGradient(0, base - amp, 0, base - amp * 0.25);
      sg.addColorStop(0, snow); sg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = sg; g.fillRect(0, 0, W, H); g.restore();
    }
  };
  // Himalaya, far and pale, then the valley rims
  ridge(H * 0.56, H * 0.26, 0.0042, '#9c97a3', 'rgba(250,246,248,.85)', 3);
  ridge(H * 0.62, H * 0.12, 0.007, '#867f8a', 'rgba(240,236,240,.35)', 11);
  // haze band
  const hz = g.createLinearGradient(0, H * 0.5, 0, H * 0.75);
  hz.addColorStop(0, 'rgba(200,170,170,0)'); hz.addColorStop(1, 'rgba(190,165,168,.75)');
  g.fillStyle = hz; g.fillRect(0, H * 0.5, W, H * 0.25);

  // town silhouettes: houses, a three-tier pagoda and a stupa, in mist
  const sil = (col) => { g.fillStyle = col; };
  sil('#6f6670');
  for (let i = 0; i < 26; i++) {
    const x = W * 0.25 + R() * W * 0.8, w = 30 + R() * 60, h = 30 + R() * 70;
    g.fillRect(x, H * 0.72 - h, w, h + H * 0.1);
  }
  const pagoda = (cx, by, s, col) => {
    g.fillStyle = col;
    g.fillRect(cx - 34 * s, by - 26 * s, 68 * s, 26 * s);
    let y = by - 26 * s, w = 110 * s;
    for (let k = 0; k < 3; k++) {
      g.beginPath(); g.moveTo(cx - w / 2, y); g.lineTo(cx - w * 0.28, y - 22 * s); g.lineTo(cx + w * 0.28, y - 22 * s); g.lineTo(cx + w / 2, y); g.fill();
      g.fillRect(cx - w * 0.22, y - 40 * s, w * 0.44, 20 * s);
      y -= 40 * s; w *= 0.74;
    }
    g.beginPath(); g.moveTo(cx - w * 0.45, y); g.lineTo(cx, y - 30 * s); g.lineTo(cx + w * 0.45, y); g.fill();
    g.fillRect(cx - 2 * s, y - 52 * s, 4 * s, 24 * s);
  };
  pagoda(W * 0.56, H * 0.73, Math.max(0.8, W / 1500), '#625863');
  // stupa
  const sx = W * 0.86, sy = H * 0.73, ss = Math.max(0.8, W / 1500);
  g.fillStyle = '#6a6069';
  g.fillRect(sx - 60 * ss, sy - 14 * ss, 120 * ss, 14 * ss);
  g.beginPath(); g.ellipse(sx, sy - 14 * ss, 48 * ss, 40 * ss, 0, Math.PI, 0); g.fill();
  g.fillRect(sx - 12 * ss, sy - 70 * ss, 24 * ss, 18 * ss);
  g.beginPath(); g.moveTo(sx - 12 * ss, sy - 70 * ss); g.lineTo(sx, sy - 130 * ss); g.lineTo(sx + 12 * ss, sy - 70 * ss); g.fill();

  // mist over the town
  const mist = g.createLinearGradient(0, H * 0.6, 0, H * 0.82);
  mist.addColorStop(0, 'rgba(190,170,172,0)'); mist.addColorStop(1, 'rgba(176,160,164,.85)');
  g.fillStyle = mist; g.fillRect(0, H * 0.6, W, H * 0.25);

  // foreground slope and dry trees
  g.fillStyle = '#d9d2d0';
  g.beginPath(); g.moveTo(0, H * 0.9);
  g.quadraticCurveTo(W * 0.5, H * 0.8, W * 0.72, H * 0.86); g.quadraticCurveTo(W * 0.9, H * 0.9, W, H * 0.88);
  g.lineTo(W, H); g.lineTo(0, H); g.fill();
  g.strokeStyle = '#3d3539'; g.lineCap = 'round';
  const tree = (x, y, h, depth) => {
    if (depth === 0 || h < 6) return;
    const a = -Math.PI / 2 + (R() - 0.5) * 0.7;
    const x2 = x + Math.cos(a) * h, y2 = y + Math.sin(a) * h;
    g.lineWidth = Math.max(1, depth * 1.2); g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    for (let i = 0; i < 2; i++) tree(x2, y2, h * (0.6 + R() * 0.2), depth - 1);
  };
  for (let i = 0; i < 5; i++) tree(W * (0.3 + R() * 0.12), H * 0.87, H * 0.06, 5);
  for (let i = 0; i < 4; i++) tree(W * (0.9 + R() * 0.1), H * 0.88, H * 0.08, 6);

  // prayer flags strung across the upper right
  const flags = ['#3a68b8', '#ece6da', '#c23a2e', '#3f9150', '#e3b52d'];
  const fx0 = W * 0.46, fy0 = H * 0.24, fx1 = W * 1.02, fy1 = H * 0.14;
  g.strokeStyle = '#2a2326'; g.lineWidth = 1.2; g.beginPath();
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40, x = fx0 + (fx1 - fx0) * t, y = fy0 + (fy1 - fy0) * t + Math.sin(t * Math.PI) * H * 0.09;
    pts.push([x, y]); i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
  for (let i = 1; i < 40; i++) {
    const [x, y] = pts[i];
    g.fillStyle = flags[i % 5]; g.globalAlpha = 0.88;
    g.beginPath(); g.moveTo(x - 8, y); g.lineTo(x + 8, y); g.lineTo(x + 9 + (R() - 0.5) * 4, y + 22); g.lineTo(x - 7, y + 21); g.fill();
  }
  g.globalAlpha = 1;
  return { soldierX: W * 0.6, soldierY: H * 0.85, scale: H / 900 };
}

function drawSoldier(g, x, y, s, t) {
  // lone operator seen from behind: hooded helmet, slung rifle, a pack with a
  // bedroll and a lantern hanging off it
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  const body = '#241e22';
  g.fillStyle = body;
  g.strokeStyle = body;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  // rifle, behind everything: stock at the left hip, muzzle over the right shoulder
  g.lineWidth = 9;
  g.beginPath(); g.moveTo(-46, -128); g.lineTo(58, -352); g.stroke();
  g.lineWidth = 16;
  g.beginPath(); g.moveTo(-40, -140); g.lineTo(-20, -184); g.stroke(); // stock
  g.lineWidth = 12;
  g.beginPath(); g.moveTo(22, -270); g.lineTo(34, -298); g.stroke(); // receiver/optic
  // legs, slightly apart, tapering into boots
  g.beginPath();
  g.moveTo(-30, -150); g.quadraticCurveTo(-34, -70, -30, -12); g.lineTo(-40, 0); g.lineTo(-8, 0); g.lineTo(-8, -14);
  g.quadraticCurveTo(-4, -80, 0, -128); g.quadraticCurveTo(6, -80, 10, -14); g.lineTo(10, 0); g.lineTo(42, 0);
  g.lineTo(32, -12); g.quadraticCurveTo(36, -80, 30, -150); g.closePath(); g.fill();
  // jacket: rounded shoulders, flared hem
  g.beginPath();
  g.moveTo(-34, -300); g.quadraticCurveTo(-56, -296, -58, -266); g.lineTo(-56, -136);
  g.quadraticCurveTo(0, -122, 56, -136); g.lineTo(58, -266); g.quadraticCurveTo(56, -296, 34, -300);
  g.closePath(); g.fill();
  // arms hanging, slightly bent
  g.lineWidth = 22;
  g.beginPath(); g.moveTo(-54, -280); g.quadraticCurveTo(-70, -220, -62, -160); g.stroke();
  g.beginPath(); g.moveTo(54, -280); g.quadraticCurveTo(70, -220, 62, -160); g.stroke();
  // neck, hood and helmet
  g.fillRect(-12, -312, 24, 16);
  g.beginPath(); g.ellipse(0, -330, 26, 28, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(0, -344, 32, 20, 0, Math.PI, 0); g.lineTo(32, -338); g.lineTo(-32, -338); g.fill();
  // pack with a bedroll on top
  g.fillStyle = '#3e363c';
  g.beginPath(); g.roundRect(-34, -292, 68, 118, 10); g.fill();
  g.fillStyle = '#4a4147';
  g.beginPath(); g.roundRect(-40, -306, 80, 22, 11); g.fill();
  g.fillStyle = '#2e272c';
  g.fillRect(-34, -240, 68, 5);
  // lantern, flickering
  const f = 0.85 + Math.sin(t * 7.3) * 0.06 + Math.sin(t * 13.1) * 0.04;
  const gl = g.createRadialGradient(0, -206, 2, 0, -206, 110);
  gl.addColorStop(0, `rgba(255,190,80,${0.8 * f})`);
  gl.addColorStop(0.22, `rgba(255,150,60,${0.3 * f})`);
  gl.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = gl;
  g.fillRect(-130, -320, 260, 230);
  g.fillStyle = '#2a2326';
  g.fillRect(-9, -226, 18, 4);
  g.fillStyle = `rgba(255,214,120,${f})`;
  g.beginPath(); g.roundRect(-8, -222, 16, 24, 3); g.fill();
  g.restore();
}

function animateMenu(root) {
  const bg = document.createElement('canvas');
  const fg = document.createElement('canvas');
  root.prepend(fg); root.prepend(bg);
  let info, W, H, flakes = [], raf = 0, alive = true;
  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    W = bg.width = fg.width = Math.round(innerWidth * dpr);
    H = bg.height = fg.height = Math.round(innerHeight * dpr);
    info = paintScene(bg);
    flakes = Array.from({ length: Math.round((W * H) / 9000) }, () => ({
      x: Math.random() * W, y: Math.random() * H, r: Math.random() * 2.2 + 0.4, v: Math.random() * 0.6 + 0.25, d: Math.random() * 6.28,
    }));
  };
  resize();
  addEventListener('resize', resize);
  const g = fg.getContext('2d');
  const loop = (now) => {
    if (!alive) return;
    const t = now / 1000;
    g.clearRect(0, 0, W, H);
    drawSoldier(g, info.soldierX, info.soldierY, info.scale * 0.68, t);
    g.fillStyle = 'rgba(255,255,255,.8)';
    for (const f of flakes) {
      f.y += f.v * (H / 900); f.x += Math.sin(t * 0.6 + f.d) * 0.35 + 0.15;
      if (f.y > H) { f.y = -4; f.x = Math.random() * W; }
      if (f.x > W) f.x = 0;
      g.globalAlpha = 0.35 + f.r * 0.2;
      g.beginPath(); g.arc(f.x, f.y, f.r, 0, 6.283); g.fill();
    }
    g.globalAlpha = 1;
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  return () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', resize); };
}

const MENU_CSS = `
.owl .panel{top:max(clamp(150px,26vh,210px),calc(50% - 200px));transform:none;max-height:calc(100vh - max(clamp(150px,26vh,210px),calc(50% - 200px)) - 16px);overflow:auto}
.owl .panel.show{animation:owlIn2 .25s ease-out}
@keyframes owlIn2{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:none}}
@media (max-width:720px){.owl .panel{top:auto;bottom:16px;max-height:62vh}}
.owl .maps{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
.owl .map{cursor:pointer;border:1px solid #3a2e2a;border-radius:4px;background:#1c1517;color:inherit;padding:0;text-align:left;overflow:hidden;font:inherit}
.owl .map.on{border-color:#e0a640;box-shadow:0 0 0 1px #e0a640}
.owl .map canvas{display:block;width:100%;height:84px;position:static}
.owl .map b{display:block;padding:7px 9px 2px;font:700 14px/1.2 "Oswald","Arial Narrow",sans-serif;letter-spacing:.08em;text-transform:uppercase}
.owl .map small{display:block;padding:0 9px 8px;font-size:11px;color:#a99e90}
.owl .seg{display:flex;gap:4px;margin-bottom:14px;flex-wrap:wrap}
.owl .seg button{flex:1;min-width:70px;padding:8px 6px;background:#1c1517;border:1px solid #3a2e2a;border-radius:3px;color:#d8d2c8;cursor:pointer;
  font:600 12px/1.2 "Barlow",sans-serif;letter-spacing:.08em}
.owl .seg button.on{border-color:#e0a640;color:#fff;background:#2a1d16}
.owl .go{width:100%;padding:12px;border:0;border-radius:4px;background:#b53228;color:#fff;cursor:pointer;
  font:700 14px/1 "Oswald","Arial Narrow",sans-serif;letter-spacing:.2em;text-transform:uppercase;margin-bottom:10px}
.owl .go:hover{background:#c93b30}
.owl .srv{font-size:12px;color:#9fd8a0;margin:-6px 0 12px;letter-spacing:.04em}
.owl .owl-room{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
.owl .owl-room input{flex:1 1 120px;margin:0;text-transform:uppercase;letter-spacing:.22em;font-weight:700}
.owl .owl-room button{flex:0 1 auto;padding:8px 12px;background:#1c1517;border:1px solid #3a2e2a;border-radius:3px;color:#d8d2c8;
  cursor:pointer;font:600 12px/1.2 "Barlow",sans-serif;letter-spacing:.06em;max-width:100%;overflow-wrap:anywhere}
.owl .owl-room button:hover{border-color:#e0a640;color:#fff}
.owl .owl-back{display:none;background:none;border:0;color:#e0a640;cursor:pointer;font:600 13px/1 "Barlow",sans-serif;
  letter-spacing:.12em;padding:2px 0 12px}
@media (max-width:720px){.owl .owl-back{display:block}}
.owl .seg.mp-modes{display:grid;grid-template-columns:repeat(4,1fr)}
.owl .seg.mp-modes button{min-width:0;padding:9px 4px;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:520px){.owl .seg.mp-modes{grid-template-columns:repeat(2,1fr)}}
.owl .rooms-h{display:flex;justify-content:space-between;align-items:center}
.owl .owl-refresh{background:none;border:0;color:#b9a993;cursor:pointer;font:600 11px/1 "Barlow",sans-serif;letter-spacing:.12em;padding:2px 0}
.owl .owl-refresh:hover{color:#fff}
.owl .owl-rooms{display:flex;flex-direction:column;gap:4px;margin-bottom:16px;max-height:206px;overflow:auto}
.owl .owl-rooms .empty{font-size:12px;color:#9d9285;padding:10px 12px;background:#1c1517;border:1px dashed #3a2e2a;border-radius:3px}
.owl .rm{display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:12px;padding:9px 10px 9px 12px;background:#1c1517;
  border:1px solid #3a2e2a;border-radius:3px;cursor:pointer;color:inherit;font:inherit;text-align:left;width:100%}
.owl .rm:hover{border-color:#e0a640;background:#2a1d16}
.owl .rm.on{border-color:#e0a640;box-shadow:0 0 0 1px #e0a640}
.owl .rm .dot{width:8px;height:8px;border-radius:50%;background:#6fcf74;box-shadow:0 0 6px #6fcf7488}
.owl .rm .dot.full{background:#d6453a;box-shadow:none}
.owl .rm b{display:block;font:700 14px/1.2 "Oswald","Arial Narrow",sans-serif;letter-spacing:.1em}
.owl .rm small{display:block;font-size:11px;color:#a99e90;letter-spacing:.04em}
.owl .rm .n{font:700 14px/1 "Oswald",sans-serif;color:#e9e4dc;font-variant-numeric:tabular-nums}
.owl .rm .j{font:700 11px/1 "Oswald",sans-serif;letter-spacing:.2em;color:#fff;background:#b53228;padding:7px 10px;border-radius:3px}
.owl .rm:hover .j{background:#c93b30}
.owl .tabs{display:flex;gap:2px;margin-bottom:14px;border-bottom:1px solid #3a2e2a}
.owl .tabs button{background:none;border:0;color:#9d9285;padding:8px 10px;cursor:pointer;font:600 12px/1 "Barlow",sans-serif;letter-spacing:.18em;
  text-transform:uppercase;border-bottom:2px solid transparent;margin-bottom:-1px}
.owl .tabs button.on{color:#fff;border-bottom-color:#e0a640}
.owl .sec{display:none}.owl .sec.on{display:block}
.owl .sl{display:grid;grid-template-columns:110px 1fr 44px;align-items:center;gap:10px;margin-bottom:10px;font-size:13px;color:#cfc8bd}
.owl .sl input{width:100%;accent-color:#e0a640}
.owl .sl output{text-align:right;font-variant-numeric:tabular-nums;color:#fff}
.owl .xh{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:12px}
.owl .xh button{height:54px;background:#1c1517;border:1px solid #3a2e2a;border-radius:3px;cursor:pointer;color:#fff;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:4px;font:600 10px/1 "Barlow",sans-serif;letter-spacing:.14em}
.owl .xh button.on{border-color:#e0a640;background:#2a1d16}
.owl .xh svg{width:22px;height:22px}
.owl .kb{display:grid;grid-template-columns:1fr 110px;gap:4px 10px;align-items:center;font-size:13px;color:#cfc8bd}
.owl .kb button{padding:6px 8px;background:#1c1517;border:1px solid #3a2e2a;border-radius:3px;color:#fff;cursor:pointer;font:600 12px/1 "Barlow",sans-serif}
.owl .kb button.wait{border-color:#e0a640;color:#ffcf5a}
.owl .rank{display:flex;align-items:center;gap:14px;margin-bottom:14px}
.owl .rank .lv{width:54px;height:54px;border:2px solid #e0a640;border-radius:50%;display:flex;align-items:center;justify-content:center;
  font:700 22px/1 "Oswald",sans-serif;color:#ffcf5a}
.owl .rank .xpb{flex:1}
.owl .rank .xpb i{display:block;height:6px;background:#ffffff1c;margin-top:6px}
.owl .rank .xpb i b{display:block;height:100%;background:#e0a640}
.owl .rank small{font-size:12px;color:#a99e90;letter-spacing:.08em}
.owl .skins{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px}
.owl .skin{padding:8px;background:#1c1517;border:1px solid #3a2e2a;border-radius:3px;color:#e9e4dc;cursor:pointer;text-align:left;font:600 12px/1.3 "Barlow",sans-serif}
.owl .skin i{display:block;height:26px;border-radius:2px;margin-bottom:6px}
.owl .skin.on{border-color:#e0a640;background:#2a1d16}
.owl .skin.lock{opacity:.45;cursor:default}
.owl .skin small{display:block;color:#9d9285;font-size:11px}
.owl .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:12px 0 0}
.owl .stats div{background:#1c1517;padding:8px;border-radius:3px;font-size:11px;color:#9d9285;letter-spacing:.12em}
.owl .stats b{display:block;font:700 18px/1.2 "Oswald",sans-serif;color:#fff;letter-spacing:.04em}
`;

const MAPS = [
  { id: 'kathmandu', name: 'Kathmandu', note: 'Newari old-town street, pagoda gate' },
  { id: 'boudha', name: 'Boudhanath', note: 'The great stupa and its kora ring' },
];
const MODES_UI = [
  { id: 'ffa', name: 'Free for All' },
  { id: 'tdm', name: 'Team Deathmatch' },
  { id: 'kc', name: 'Kill Confirmed' },
  { id: 'dom', name: 'Domination' },
  { id: 'hp', name: 'Hardpoint' },
  { id: 'inf', name: 'Infected' },
  { id: 'gun', name: 'Gun Game' },
];
const XH_ICON = {
  classic: '<svg viewBox="0 0 22 22"><path d="M11 2v6M11 14v6M2 11h6M14 11h6" stroke="#fff" stroke-width="2"/><circle cx="11" cy="11" r="1.3" fill="#fff"/></svg>',
  dot: '<svg viewBox="0 0 22 22"><circle cx="11" cy="11" r="2.6" fill="#fff"/></svg>',
  circle: '<svg viewBox="0 0 22 22"><circle cx="11" cy="11" r="7" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="11" cy="11" r="1.3" fill="#fff"/></svg>',
  cross: '<svg viewBox="0 0 22 22"><path d="M11 3v16M3 11h16" stroke="#fff" stroke-width="2"/></svg>',
};

/** Tiny painted thumbnails for the map cards. */
function paintThumb(c, id) {
  const g = c.getContext('2d');
  const W = (c.width = 280), H = (c.height = 84);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#5d6a86'); sky.addColorStop(1, '#d8a890');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  g.fillStyle = '#e8e4ee';
  g.beginPath(); g.moveTo(0, 52); g.lineTo(40, 30); g.lineTo(70, 44); g.lineTo(110, 22); g.lineTo(150, 40); g.lineTo(200, 26); g.lineTo(240, 42); g.lineTo(280, 30); g.lineTo(280, 60); g.lineTo(0, 60); g.fill();
  if (id === 'boudha') {
    g.fillStyle = '#f4f1ea'; g.fillRect(70, 66, 140, 18);
    g.beginPath(); g.ellipse(140, 66, 46, 30, 0, Math.PI, 0); g.fill();
    g.fillStyle = '#d9a640'; g.fillRect(128, 26, 24, 12);
    g.beginPath(); g.moveTo(128, 26); g.lineTo(140, 2); g.lineTo(152, 26); g.fill();
    g.fillStyle = '#222'; g.fillRect(132, 30, 6, 2); g.fillRect(142, 30, 6, 2);
    const cols = ['#2f5fa8', '#e2ddd0', '#b53228', '#3d8a4a', '#e0b22c'];
    for (let k = 0; k < 2; k++) for (let i = 0; i < 12; i++) {
      const t = i / 12; const x = 140 + (k ? 1 : -1) * t * 130; const y = 6 + t * 60;
      g.fillStyle = cols[i % 5]; g.fillRect(x - 3, y, 6, 7);
    }
  } else {
    g.fillStyle = '#8e3f2c'; g.fillRect(0, 44, 70, 40); g.fillRect(210, 40, 70, 44);
    g.fillStyle = '#7a3526';
    for (let k = 0; k < 3; k++) { const w = 60 - k * 16, y = 58 - k * 14; g.beginPath(); g.moveTo(140 - w / 2, y); g.lineTo(140, y - 12); g.lineTo(140 + w / 2, y); g.fill(); g.fillRect(140 - w / 3, y, (w * 2) / 3, 10); }
    g.fillStyle = '#d9a640'; g.fillRect(138, 6, 4, 12);
    g.fillStyle = '#3a2e28'; g.fillRect(118, 60, 44, 24);
  }
}

/** Main menu. Resolves with the graphics preset; the returned api carries the rest. */
export function chooseQuality() {
  const gpu = probeGpu();
  const saved = savedQuality();
  let pick = saved ?? gpu.rec;
  const settings = loadSettings();
  const profile = loadProfile();
  let spMap = 'kathmandu';
  let mpMap = 'kathmandu';
  let mpMode = 'ffa';
  try {
    spMap = localStorage.getItem('ow.map') ?? spMap;
    mpMap = localStorage.getItem('ow.mpmap') ?? mpMap;
    mpMode = localStorage.getItem('ow.mpmode') ?? mpMode;
  } catch {}

  const style = document.createElement('style');
  style.textContent = CSS + MENU_CSS;
  document.head.appendChild(style);
  if (!document.querySelector('link[data-ow-font]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Oswald:wght@500;700&family=Barlow:wght@400;600&display=swap';
    l.dataset.owFont = '1';
    document.head.appendChild(l);
  }

  const root = document.createElement('div');
  root.className = 'owl';
  const warn = !gpu.webgl2
    ? `<div class="warn">This browser has WebGL2 turned off, so the game can't draw. In Brave/Chrome open
       <b>Settings → System</b>, turn on <b>Use graphics acceleration when available</b>, and restart the browser.</div>`
    : gpu.software
    ? `<div class="warn">The browser is drawing with the CPU, not the graphics card. Turn on <b>Settings → System → Use
       graphics acceleration</b> and restart. Potato is selected until then.</div>`
    : '';
  const mapCards = (cls) =>
    `<div class="maps ${cls}">${MAPS.map((m) => `<button type="button" class="map" data-map="${m.id}"><canvas></canvas><b>${m.name}</b><small>${m.note}</small></button>`).join('')}</div>`;
  root.innerHTML = `
    <div class="grain"></div>
    <div class="bar">
      <nav>
        <button type="button" data-a="play">Play</button>
        <button type="button" data-a="mp">Multiplayer</button>
        <button type="button" data-a="loadout">Loadout</button>
        <button type="button" data-a="settings">Settings</button>
        <button type="button" data-a="about">About</button>
        <button type="button" data-a="exit">Exit</button>
      </nav>
      <div class="credit">A KATHMANDU VALLEY OPERATION<br><b>OVERWATCH</b></div>
    </div>
    <div class="title"><span class="a">Overwatch</span><span class="b">Kathmandu</span></div>

    <div class="panel" data-p="play">
      <h2>Play vs AI</h2>
      <div class="lbl">MAP</div>
      ${mapCards('sp-maps')}
      <p>First to 30 kills or the most when the 10-minute clock runs out. Enemy squads keep coming.</p>
      <button type="button" class="go sp-go">Start</button>
    </div>

    <div class="panel" data-p="mp">
      <h2>Multiplayer</h2>
      <div class="lbl">YOUR NAME</div>
      <input class="owl-name" type="text" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Player">

      <div class="lbl rooms-h"><span>OPEN ROOMS</span><button type="button" class="owl-refresh" title="Refresh">↻ Refresh</button></div>
      <div class="owl-rooms"><div class="empty">Looking for rooms…</div></div>

      <div class="lbl">OR START YOUR OWN</div>
      <div class="owl-room">
        <input class="owl-name owl-roomin" type="text" maxlength="8" autocomplete="off" spellcheck="false" placeholder="ROOM CODE">
        <button type="button" class="owl-new">New room</button>
        <button type="button" class="owl-copy">Copy invite link</button>
      </div>
      <div class="srv"></div>
      <div class="lbl">MAP · MODE <span style="color:#7d7266">(only used if you're first into the room)</span></div>
      ${mapCards('mp-maps')}
      <div class="seg mp-modes">${MODES_UI.map((m) => `<button type="button" data-mode="${m.id}" title="${m.name}">${m.name}</button>`).join('')}</div>
      <button type="button" class="go owl-join">Join match</button>
      <p class="owl-hint">Pick a room above to jump in, or press <b>New room</b> — it shows up in everyone's list as soon as you're in it.</p>
    </div>

    <div class="panel" data-p="loadout">
      <h2>Loadout</h2>
      <div class="rank"><div class="lv">${profile.level}</div><div class="xpb">
        <small>LEVEL ${profile.level} · ${profile.xp} / ${xpForLevel(profile.level)} XP</small>
        <i><b style="width:${Math.min(100, (profile.xp / xpForLevel(profile.level)) * 100).toFixed(1)}%"></b></i></div></div>
      <div class="lbl">WEAPON FINISH</div>
      <div class="skins">${SKINS.map((s) => {
        const lock = s.level > profile.level;
        return `<button type="button" class="skin${lock ? ' lock' : ''}${profile.skin === s.id ? ' on' : ''}" data-skin="${s.id}" ${lock ? 'disabled' : ''}>
          <i style="background:${s.swatch}"></i>${s.name}<small>${lock ? `Unlocks at level ${s.level}` : profile.skin === s.id ? 'Equipped' : 'Unlocked'}</small></button>`;
      }).join('')}</div>
      <div class="stats"><div><b>${profile.kills}</b>KILLS</div><div><b>${(profile.kills / Math.max(1, profile.deaths)).toFixed(2)}</b>K/D</div>
        <div><b>${profile.headshots}</b>HEADSHOTS</div><div><b>${profile.wins}/${profile.matches}</b>WINS</div></div>
    </div>

    <div class="panel" data-p="settings">
      <h2>Settings</h2>
      <div class="tabs"><button type="button" data-t="gfx" class="on">Graphics</button><button type="button" data-t="ctl">Controls</button>
        <button type="button" data-t="aud">Audio</button><button type="button" data-t="keys">Keys</button></div>
      <div class="sec on" data-s="gfx">${warn}
        <div class="owl-opts"></div>
        <div class="gpu">GPU: ${gpu.renderer.replace(/</g, '&lt;')}</div>
      </div>
      <div class="sec" data-s="ctl">
        <label class="sl"><span>Sensitivity</span><input type="range" min="0.2" max="3" step="0.05" data-k="sensitivity"><output></output></label>
        <label class="sl"><span>Field of view</span><input type="range" min="60" max="110" step="1" data-k="fov"><output></output></label>
        <div class="lbl">CROSSHAIR</div>
        <div class="xh">${CROSSHAIRS.map((c) => `<button type="button" data-xh="${c}">${XH_ICON[c]}${c.toUpperCase()}</button>`).join('')}</div>
      </div>
      <div class="sec" data-s="aud">
        <label class="sl"><span>Master volume</span><input type="range" min="0" max="1" step="0.01" data-k="master"><output></output></label>
        <label class="sl"><span>Music &amp; ambience</span><input type="range" min="0" max="1" step="0.01" data-k="music"><output></output></label>
      </div>
      <div class="sec" data-s="keys"><div class="kb"></div>
        <button type="button" class="go kb-reset" style="margin-top:12px;background:#2a2022">Reset keys</button></div>
    </div>

    <div class="panel" data-p="about">
      <h2>About</h2>
      <p>A first-person shooter set in the Kathmandu valley: the brick lanes and pagoda gate of a Newari old town, and the great stupa at Boudhanath under the Himalaya.</p>
      <p>Everything you see and hear is generated by code at load time: no models, textures or audio files.</p>
      <p><b>Controls</b> — WASD move · Mouse aim · LMB fire · RMB aim · R reload · G grenade · Shift sprint · Ctrl crouch/slide · Space jump · Q/E lean · 1/2/3 weapons · TAB scoreboard · Right Shift free the mouse · Esc pause</p>
    </div>
    <div class="panel" data-p="exit">
      <h2>Quit the game?</h2>
      <p>Your progress, level and loadout are saved on this computer.</p>
      <button type="button" class="go owl-quit">Quit</button>
      <p class="owl-quit-msg" style="display:none">Your browser only lets you close the tab yourself — press <b>Ctrl+W</b> (<b>⌘W</b> on Mac).</p>
    </div>
    <div class="status"><b>0%</b><span>LOADING · FIRST LOAD CAN TAKE A MINUTE</span><i><em></em></i></div>`;
  const stop = animateMenu(root);

  // ---- graphics presets ----------------------------------------------------
  const list = root.querySelector('.owl-opts');
  const btns = OPTIONS.map((o) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'owl-opt';
    b.innerHTML = `<b>${o.name}</b><small>${o.note}</small>${o.id === gpu.rec ? '<span class="tag">RECOMMENDED</span>' : ''}`;
    b.addEventListener('click', () => {
      pick = o.id;
      save(pick);
      btns.forEach((x, i) => x.classList.toggle('on', OPTIONS[i].id === pick));
    });
    list.appendChild(b);
    return b;
  });
  btns.forEach((x, i) => x.classList.toggle('on', OPTIONS[i].id === pick));
  document.body.appendChild(root);

  // ---- panels --------------------------------------------------------------
  const panels = [...root.querySelectorAll('.panel')];
  const navBtns = [...root.querySelectorAll('nav button')];
  const showPanel = (name) => {
    const open = root.querySelector(`.panel[data-p="${name}"]`);
    const already = open?.classList.contains('show');
    panels.forEach((p) => p.classList.remove('show'));
    navBtns.forEach((b) => b.classList.remove('on'));
    if (open && !already) {
      open.classList.add('show');
      root.querySelector(`nav button[data-a="${name}"]`)?.classList.add('on');
    }
  };
  if (warn) showPanel('settings');
  // phones: an open panel covers the menu, so each panel gets a way back
  for (const panel of panels) {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'owl-back';
    back.textContent = '‹ Back';
    back.addEventListener('click', () => showPanel(panel.dataset.p)); // re-selecting closes it
    panel.prepend(back);
  }

  // ---- maps ----------------------------------------------------------------
  root.querySelectorAll('.map').forEach((b) => paintThumb(b.querySelector('canvas'), b.dataset.map));
  const bindMaps = (sel, get, set) => {
    const cards = [...root.querySelectorAll(`${sel} .map`)];
    const sync = () => cards.forEach((c) => c.classList.toggle('on', c.dataset.map === get()));
    cards.forEach((c) => c.addEventListener('click', () => {
      set(c.dataset.map);
      sync();
    }));
    sync();
  };
  bindMaps('.sp-maps', () => spMap, (v) => {
    spMap = v;
    try { localStorage.setItem('ow.map', v); } catch {}
  });
  bindMaps('.mp-maps', () => mpMap, (v) => {
    mpMap = v;
    try { localStorage.setItem('ow.mpmap', v); } catch {}
  });
  const modeBtns = [...root.querySelectorAll('.mp-modes button')];
  const syncModes = () => modeBtns.forEach((b) => b.classList.toggle('on', b.dataset.mode === mpMode));
  modeBtns.forEach((b) => b.addEventListener('click', () => {
    mpMode = b.dataset.mode;
    try { localStorage.setItem('ow.mpmode', mpMode); } catch {}
    syncModes();
  }));
  syncModes();

  // ---- room code -----------------------------------------------------------
  const roomIn = root.querySelector('.owl-roomin');
  const urlRoom = cleanRoom(new URLSearchParams(location.search).get('room'));
  roomIn.value = urlRoom;
  const room = () => cleanRoom(roomIn.value);
  root.querySelector('.owl-new').addEventListener('click', () => {
    roomIn.value = newRoomCode();
    refreshInfo();
  });
  const copyBtn = root.querySelector('.owl-copy');
  copyBtn.addEventListener('click', async () => {
    if (!room()) roomIn.value = newRoomCode();
    const link = `${location.origin}${location.pathname}?room=${room()}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(link);
      ok = true;
    } catch {}
    copyBtn.textContent = ok ? 'Copied!' : link;
    setTimeout(() => (copyBtn.textContent = 'Copy invite link'), ok ? 1800 : 8000);
    refreshInfo();
  });
  let roomT;
  roomIn.addEventListener('input', () => {
    clearTimeout(roomT);
    roomT = setTimeout(refreshInfo, 400);
  });

  // what is running on the server right now (in the chosen room)
  const srv = root.querySelector('.srv');
  let infoSeq = 0;
  function refreshInfo() {
    const seq = ++infoSeq;
    const code = room();
    const where = code ? `Room ${code}` : 'Public match';
    srv.textContent = '● Checking the server…';
    // a free-plan server sleeps when idle; the first request wakes it
    const slow = setTimeout(() => seq === infoSeq && (srv.textContent = '● Waking up the server — this can take up to a minute…'), 3000);
    fetch(mpInfoUrl(code), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (seq !== infoSeq) return;
        if (!info) throw new Error('no info');
        if (info.players > 0) {
          const mode = MODES_UI.find((m) => m.id === info.mode)?.name ?? info.mode;
          const map = MAPS.find((m) => m.id === info.map)?.name ?? info.map;
          srv.textContent = `● ${where} · ${info.players} playing ${mode} on ${map} — you'll join that match`;
        } else srv.textContent = `● ${where} · nobody here yet — you pick the map and mode`;
      })
      .catch(() => seq === infoSeq && (srv.textContent = '● Multiplayer server unreachable right now'))
      .finally(() => clearTimeout(slow));
  }
  refreshInfo();
  // opened from an invite link: go straight to the multiplayer panel
  if (urlRoom) showPanel('mp');

  // ---- open rooms: every room on the server, click one to join it ----------
  const roomsEl = root.querySelector('.owl-rooms');
  const mpPanel = root.querySelector('.panel[data-p="mp"]');
  const escH = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let roomsSeq = 0;
  const renderRooms = (list) => {
    const mine = room() || PUBLIC;
    roomsEl.innerHTML = list.length
      ? list.map((r) => {
        const isPub = r.room === PUBLIC;
        const full = r.players >= r.max;
        const mode = MODES_UI.find((m) => m.id === r.mode)?.name ?? 'Any mode';
        const map = MAPS.find((m) => m.id === r.map)?.name ?? 'any map';
        const detail = r.players ? `${mode} · ${map}${r.state === 'ended' ? ' · next match soon' : ''}` : 'Empty — you pick the map and mode';
        return `<button type="button" class="rm${r.room === mine ? ' on' : ''}" data-room="${escH(r.room)}" ${full ? 'disabled' : ''}>
          <i class="dot${full ? ' full' : ''}"></i>
          <span><b>${isPub ? 'Public match' : `Room ${escH(r.room)}`}</b><small>${escH(detail)}</small></span>
          <span class="n">${r.players}/${r.max}</span><span class="j">${full ? 'FULL' : 'JOIN'}</span></button>`;
      }).join('')
      : '<div class="empty">No rooms yet — press <b>New room</b> to start one.</div>';
  };
  function refreshRooms() {
    const seq = ++roomsSeq;
    const slow = setTimeout(() => seq === roomsSeq && !roomsEl.querySelector('.rm') &&
      (roomsEl.innerHTML = '<div class="empty">Waking up the server — this can take up to a minute…</div>'), 3000);
    fetch(mpRoomsUrl(), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => seq === roomsSeq && renderRooms(d.rooms ?? []))
      .catch(() => seq === roomsSeq && (roomsEl.innerHTML = '<div class="empty">Can\'t reach the multiplayer server right now.</div>'))
      .finally(() => clearTimeout(slow));
  }
  roomsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.rm');
    if (!b || b.disabled) return;
    roomIn.value = b.dataset.room === PUBLIC ? '' : b.dataset.room;
    join();
  });
  root.querySelector('.owl-refresh').addEventListener('click', refreshRooms);
  refreshRooms();
  // keep the list live while the multiplayer panel is open
  const roomsT = setInterval(() => {
    if (!document.body.contains(root)) return clearInterval(roomsT);
    if (mpPanel.classList.contains('show') && !started) refreshRooms();
  }, 5000);

  // ---- quit ----------------------------------------------------------------
  root.querySelector('.owl-quit').addEventListener('click', () => {
    window.close(); // allowed only for tabs a script opened
    setTimeout(() => {
      if (window.closed) return;
      root.querySelector('.owl-quit-msg').style.display = '';
    }, 150);
  });

  // ---- loadout -------------------------------------------------------------
  root.querySelectorAll('.skin:not(.lock)').forEach((b) =>
    b.addEventListener('click', () => {
      profile.skin = b.dataset.skin;
      saveProfile(profile);
      root.querySelectorAll('.skin').forEach((x) => {
        const on = x.dataset.skin === profile.skin;
        x.classList.toggle('on', on);
        const sm = x.querySelector('small');
        if (!x.classList.contains('lock')) sm.textContent = on ? 'Equipped' : 'Unlocked';
      });
    })
  );

  // ---- settings ------------------------------------------------------------
  const tabs = [...root.querySelectorAll('.tabs button')];
  tabs.forEach((t) => t.addEventListener('click', () => {
    tabs.forEach((x) => x.classList.toggle('on', x === t));
    root.querySelectorAll('.sec').forEach((s) => s.classList.toggle('on', s.dataset.s === t.dataset.t));
  }));
  const fmt = { sensitivity: (v) => (+v).toFixed(2), fov: (v) => `${v}°`, master: (v) => `${Math.round(v * 100)}`, music: (v) => `${Math.round(v * 100)}` };
  root.querySelectorAll('.sl input').forEach((inp) => {
    const k = inp.dataset.k;
    const out = inp.parentElement.querySelector('output');
    inp.value = settings[k];
    out.textContent = fmt[k](settings[k]);
    inp.addEventListener('input', () => {
      settings[k] = +inp.value;
      out.textContent = fmt[k](inp.value);
      saveSettings(settings);
      if (k === 'master' || k === 'music') menuMusic.setVolume(settings.master * settings.music);
    });
  });
  const xhBtns = [...root.querySelectorAll('.xh button')];
  const syncXh = () => xhBtns.forEach((b) => b.classList.toggle('on', b.dataset.xh === settings.crosshair));
  xhBtns.forEach((b) => b.addEventListener('click', () => {
    settings.crosshair = b.dataset.xh;
    saveSettings(settings);
    syncXh();
  }));
  syncXh();
  const kb = root.querySelector('.kb');
  const renderKeys = () => {
    kb.innerHTML = REBINDABLE.map(([a, label]) => `<span>${label}</span><button type="button" data-act="${a}">${keyLabel(settings.binds[a] ?? ACTIONS_DEFAULT[a]?.[0])}</button>`).join('');
  };
  renderKeys();
  let waiting = null;
  kb.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    kb.querySelectorAll('button').forEach((x) => x.classList.remove('wait'));
    waiting = b.dataset.act;
    b.classList.add('wait');
    b.textContent = 'Press a key…';
  });
  addEventListener('keydown', (e) => {
    if (!waiting) return;
    e.preventDefault();
    if (e.code !== 'Escape') settings.binds[waiting] = e.code;
    waiting = null;
    saveSettings(settings);
    renderKeys();
  }, true);
  root.querySelector('.kb-reset').addEventListener('click', () => {
    settings.binds = {};
    saveSettings(settings);
    renderKeys();
  });

  // ---- menu music: needs a gesture; the first click anywhere in the menu ----
  const menuMusic = new MenuMusic();
  const startMusic = () => {
    menuMusic.start(settings.master * settings.music);
    root.removeEventListener('pointerdown', startMusic);
  };
  root.addEventListener('pointerdown', startMusic);

  // ---- go ------------------------------------------------------------------
  let done;
  const p = new Promise((r) => (done = r));
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    save(pick);
    // phones: go full screen on the PLAY tap (needs the gesture)
    if (matchMedia?.('(pointer: coarse)').matches) document.documentElement.requestFullscreen?.().catch?.(() => {});
    panels.forEach((x) => x.classList.remove('show'));
    navBtns.forEach((b) => (b.disabled = true));
    root.querySelector('.status').classList.add('show');
    menuMusic.fadeOut(2.5);
    requestAnimationFrame(() => setTimeout(() => done(pick), 60));
  };
  root.querySelector('nav').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    showPanel(a);
    if (a === 'mp') nameIn.focus();
  });
  root.querySelector('.sp-go').addEventListener('click', () => {
    api.map = spMap;
    go();
  });

  const nameIn = root.querySelector('.owl-name');
  try {
    nameIn.value = localStorage.getItem('ow.name') ?? '';
  } catch {}
  const join = () => {
    const name = nameIn.value.trim().slice(0, 16) || `Player${Math.floor(Math.random() * 900 + 100)}`;
    try {
      localStorage.setItem('ow.name', name);
    } catch {}
    api.mode = 'mp';
    api.playerName = name;
    api.map = mpMap;
    api.mpMode = mpMode;
    api.mpRoom = room();
    go();
  };
  root.querySelector('.owl-join').addEventListener('click', join);
  nameIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') join();
  });

  const api = {
    mode: 'sp',
    playerName: null,
    map: spMap,
    mpMode,
    promise: p,
    setStatus: (text, pct) => {
      const s = root.querySelector('.status span');
      if (s) s.textContent = text;
      if (pct === undefined) return;
      const v = Math.max(0, Math.min(100, pct));
      root.querySelector('.status').classList.add('det');
      root.querySelector('.status b').textContent = `${Math.floor(v)}%`;
      root.querySelector('.status i em').style.transform = `scaleX(${(v / 100).toFixed(3)})`;
    },
    close: () => {
      stop();
      menuMusic.stop();
      root.style.transition = 'opacity .6s';
      root.style.opacity = '0';
      setTimeout(() => root.remove(), 650);
    },
  };
  return api;
}

/** If the GPU drops the context (usually out of memory), say so and offer a lower preset. */
export function watchContextLoss(canvas, current) {
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    const order = OPTIONS.map((o) => o.id);
    const lower = order[Math.max(0, order.indexOf(current) - 1)];
    const d = document.createElement('div');
    d.style.cssText =
      'position:fixed;inset:0;z-index:10001;display:flex;align-items:center;justify-content:center;background:#000d;color:#eee;font:15px/1.6 Arial,sans-serif;text-align:center;padding:16px';
    d.innerHTML = `<div style="max-width:460px">
      <div style="font-size:20px;font-weight:700;margin-bottom:8px">Your graphics card ran out of memory</div>
      <div style="color:#bbb;margin-bottom:18px">The "${current}" setting is too heavy for this computer.</div>
      <button style="padding:12px 22px;font:700 14px Arial;background:#b53228;color:#fff;border:0;border-radius:6px;cursor:pointer">
        Restart on ${lower.toUpperCase()}</button></div>`;
    d.querySelector('button').addEventListener('click', () => {
      save(lower);
      location.reload();
    });
    document.body.appendChild(d);
  });
}
