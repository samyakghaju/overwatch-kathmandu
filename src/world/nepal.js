import * as THREE from 'three';
import { BOX, BOX_FINE, IDENT } from './kit.js';
import { clothGeometry } from './util.js';
import { SET_PIECES } from './layout.js';

/**
 * WORLD — Nepal dressing.
 *
 * The Kathmandu-valley vocabulary that turns the market street into a Newari
 * old town (Bhaktapur / Patan): tiled eaves on carved wooden struts (tundal),
 * tiered pagoda temples with a gilded finial (gajur), whitewashed stupas with
 * a thirteen-ring spire, pipal trees on raised chautara platforms and lines of
 * five-colour prayer flags strung across the street.
 *
 * Everything here writes into the same Assembler as the rest of the world, so
 * it merges into the existing per-material batches.
 */

const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
function M(x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s);
}

/** Yaw that turns local -Z to face out of side i (0:-Z 1:+X 2:+Z 3:-X). */
const RY = [0, -Math.PI / 2, Math.PI, Math.PI / 2];

/**
 * A four-sided pent roof of clay tile running round a rectangle, inner edge at
 * height `y` on the wall line, sloping down and out on carved struts.
 */
export function eaveSkirt(A, rng, cx, cz, w, d, y, o = {}) {
  const run = o.run ?? 1.25;
  const pitch = o.pitch ?? 0.46;
  const key = o.key ?? 'roof_tile';
  const th = o.th ?? 0.1;
  const cs = Math.cos(pitch);
  const sn = Math.sin(pitch);
  for (let i = 0; i < 4; i++) {
    const ry = RY[i];
    const nx = -Math.sin(ry);
    const nz = -Math.cos(ry);
    const tx = Math.cos(ry);
    const tz = -Math.sin(ry);
    const half = (i % 2 === 0 ? d : w) / 2;
    const wall = i % 2 === 0 ? w : d;
    const len = wall + 2 * run * cs;
    const out = half + (run * cs) / 2;
    // the tiled slope itself
    A.add(key, BOX(A), M(cx + nx * out, y - (run * sn) / 2, cz + nz * out, ry, len, th, run, -pitch), {
      masks: [0.45, 0.65, 0.3],
    });
    // dark timber fascia along the drip edge
    const fo = half + run * cs;
    A.add(o.fasciaKey ?? 'wood_dark', BOX(A), M(cx + nx * fo, y - run * sn - 0.04, cz + nz * fo, ry, len, 0.12, 0.07), {
      masks: [0.6, 0.5, 0.2],
    });
    // wall plate the struts sit on
    A.add(o.plateKey ?? 'wood_dark', BOX(A), M(cx + nx * (half + 0.06), y - 0.12, cz + nz * (half + 0.06), ry, wall, 0.18, 0.14), {
      masks: [0.6, 0.5, 0.3],
    });
    if (o.struts === false) continue;
    // tundal: raking struts from low on the wall up to the eave
    const sOut = run * cs * 0.72;
    const sTop = y - run * sn * 0.72 - th;
    const sBot = y - (o.strutDrop ?? 1.25);
    const dy = sTop - sBot;
    const L = Math.hypot(dy, sOut);
    const ang = -Math.atan2(sOut, dy);
    const n = Math.max(2, Math.round(wall / (o.strutPitch ?? 1.15)));
    for (let j = 0; j < n; j++) {
      const a = -wall / 2 + 0.35 + (j / (n - 1)) * (wall - 0.7);
      const px = cx + nx * (half + sOut / 2 + 0.05) + tx * a;
      const pz = cz + nz * (half + sOut / 2 + 0.05) + tz * a;
      A.add('wood_dark', BOX(A), M(px, (sTop + sBot) / 2, pz, ry, 0.11, L, 0.09, ang), {
        masks: [0.5, 0.55, 0.35],
      });
    }
  }
}

/** Square pyramid cap (a 4-sided cone turned 45 degrees). `r` = half-width. */
function pyramid(A, key, x, y, z, r, h) {
  const g = new THREE.ConeGeometry(r * Math.SQRT2, h, 4, 1, false);
  A.addOnce(key, g, M(x, y + h / 2, z, Math.PI / 4), { masks: [0.45, 0.6, 0.25] });
}

/** Gilded finial: bell, stacked lotus and a pointed tip. */
export function gajur(A, x, y, z, s = 1) {
  const parts = [
    [new THREE.CylinderGeometry(0.16 * s, 0.24 * s, 0.22 * s, 12), 0.11],
    [new THREE.SphereGeometry(0.2 * s, 12, 8), 0.38],
    [new THREE.CylinderGeometry(0.1 * s, 0.16 * s, 0.2 * s, 12), 0.62],
    [new THREE.SphereGeometry(0.14 * s, 12, 8), 0.82],
    [new THREE.ConeGeometry(0.1 * s, 0.5 * s, 12), 1.18],
  ];
  for (const [g, h] of parts) A.addOnce('gold', g, M(x, y + h * s, z), { masks: [0.9, 0.2, 0.1] });
}

/**
 * A tiered Newari pagoda standing on a box of footprint w x d whose top is at
 * `y`. Each tier steps in, gets its own tiled skirt and struts, and the top is
 * a pyramid with the gajur.
 */
export function pagodaTop(A, rng, cx, cz, w, d, y, tiers = 3, o = {}) {
  let cw = w;
  let cd = d;
  let cy = y;
  let run = o.run ?? 1.35;
  const wallKey = o.wallKey ?? 'brick_newari';
  for (let k = 0; k < tiers; k++) {
    eaveSkirt(A, rng, cx, cz, cw, cd, cy + 0.05, { run, pitch: 0.5, strutDrop: k === 0 ? 1.5 : 1.1 });
    if (k === tiers - 1) break;
    // next drum, stepped in
    cw *= 0.72;
    cd *= 0.72;
    const h = k === 0 ? 1.7 : 1.4;
    A.add(wallKey, BOX(A), M(cx, cy + h / 2, cz, 0, cw, h, cd), { masks: [0.45, 0.6, 0.35] });
    // carved window band on each face of the drum
    for (let i = 0; i < 4; i++) {
      const ry = RY[i];
      const half = (i % 2 === 0 ? cd : cw) / 2;
      A.add('wood_dark', BOX(A), M(cx - Math.sin(ry) * (half + 0.03), cy + h * 0.5, cz - Math.cos(ry) * (half + 0.03), ry, Math.min(cw, cd) * 0.55, h * 0.45, 0.08), {
        masks: [0.6, 0.6, 0.4],
      });
    }
    cy += h;
    run *= 0.82;
  }
  // roof cap over the last skirt
  const capH = Math.max(cw, cd) * 0.42;
  pyramid(A, 'roof_tile', cx, cy, cz, Math.max(cw, cd) / 2 + 0.05, capH);
  gajur(A, cx, cy + capH - 0.05, cz, o.finial ?? 1.1);
  // bells hanging off the eave corners of the bottom tier read as detail
  return cy + capH;
}

/** A free-standing temple on a stepped plinth. */
export function temple(A, rng, x, z, w = 3.0, tiers = 2) {
  const steps = 3;
  let sy = 0;
  for (let i = 0; i < steps; i++) {
    const sw = w + 1.4 - i * 0.45;
    A.add('brick_newari', BOX(A), M(x, sy + 0.16, z, 0, sw, 0.32, sw), { masks: [0.5, 0.75, 0.45] });
    A.box('concrete', x, sy + 0.16, z, sw, 0.32, sw);
    sy += 0.32;
  }
  const h = 2.6;
  A.add('brick_newari', BOX(A), M(x, sy + h / 2, z, 0, w, h, w), { masks: [0.45, 0.65, 0.4] });
  A.box('concrete', x, sy + h / 2, z, w, h, w);
  // carved doorway on each face
  for (let i = 0; i < 4; i++) {
    const ry = RY[i];
    const ox = -Math.sin(ry) * (w / 2 + 0.04);
    const oz = -Math.cos(ry) * (w / 2 + 0.04);
    A.add('wood_dark', BOX(A), M(x + ox, sy + 1.05, z + oz, ry, 1.2, 2.1, 0.1), { masks: [0.6, 0.6, 0.4] });
    A.add('window_void', BOX(A), M(x + ox * 1.01, sy + 1.0, z + oz * 1.01, ry, 0.8, 1.7, 0.06));
    // gilded torana panel over the door
    A.add('gold', BOX_FINE(A), M(x + ox * 1.02, sy + 2.3, z + oz * 1.02, ry, 1.1, 0.4, 0.05), { masks: [0.9, 0.3, 0.1] });
  }
  pagodaTop(A, rng, x, z, w + 0.1, w + 0.1, sy + h, tiers, { run: 1.3 });
  // a pair of stone lions guarding the steps
  for (const s of [-1, 1]) {
    const lx = x + s * (w / 2 + 0.1);
    const lz = z + w / 2 + 1.0;
    A.add('concrete_prop', BOX(A), M(lx, 0.35, lz, 0, 0.5, 0.7, 0.7), { masks: [0.5, 0.6, 0.4] });
    A.add('concrete_prop', BOX(A), M(lx, 0.95, lz + 0.12, 0, 0.36, 0.5, 0.36), { masks: [0.6, 0.6, 0.4] });
    A.box('concrete', lx, 0.6, lz, 0.5, 1.2, 0.7);
  }
}

/** A whitewashed chaitya / stupa with harmika eyes and a gilded spire. */
export function stupa(A, rng, x, z, s = 1) {
  let y = 0;
  for (let i = 0; i < 3; i++) {
    const w = (2.6 - i * 0.4) * s;
    const h = 0.3 * s;
    A.add('plaster_white', BOX(A), M(x, y + h / 2, z, 0, w, h, w), { masks: [0.5, 0.75, 0.45] });
    A.box('concrete', x, y + h / 2, z, w, h, w);
    y += h;
  }
  const r = 0.95 * s;
  const dome = new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  A.addOnce('plaster_white', dome, M(x, y, z), { masks: [0.35, 0.55, 0.25] });
  A.box('concrete', x, y + r * 0.45, z, r * 1.5, r * 0.9, r * 1.5);
  y += r * 0.92;
  // harmika with the watchful eyes on all four faces
  const hw = 0.62 * s;
  A.add('gold', BOX(A), M(x, y + hw / 2, z, 0, hw, hw, hw), { masks: [0.8, 0.3, 0.1] });
  for (let i = 0; i < 4; i++) {
    const ry = RY[i];
    const ox = -Math.sin(ry) * (hw / 2 + 0.006);
    const oz = -Math.cos(ry) * (hw / 2 + 0.006);
    const tx = Math.cos(ry);
    const tz = -Math.sin(ry);
    for (const e of [-1, 1]) {
      A.add('metal_dark', BOX_FINE(A), M(x + ox + tx * e * 0.14 * s, y + hw * 0.55, z + oz + tz * e * 0.14 * s, ry, 0.17 * s, 0.05 * s, 0.01), {
        masks: [0, 0, 0],
      });
    }
    // the "nose" — the Nepali numeral one
    A.add('metal_dark', BOX_FINE(A), M(x + ox, y + hw * 0.3, z + oz, ry, 0.04 * s, 0.14 * s, 0.01), { masks: [0, 0, 0] });
  }
  y += hw;
  // thirteen rings of the spire
  for (let i = 0; i < 13; i++) {
    const rr = (0.3 - i * 0.017) * s;
    const g = new THREE.CylinderGeometry(rr * 0.9, rr, 0.09 * s, 14);
    A.addOnce('gold', g, M(x, y + 0.045 * s, z), { masks: [0.8, 0.3, 0.1] });
    y += 0.095 * s;
  }
  const umb = new THREE.ConeGeometry(0.34 * s, 0.22 * s, 16);
  A.addOnce('gold', umb, M(x, y + 0.11 * s, z), { masks: [0.8, 0.3, 0.1] });
  gajur(A, x, y + 0.15 * s, z, 0.6 * s);
  return y + 0.8 * s;
}

/**
 * A pipal (sacred fig) on a chautara — the raised brick rest platform found at
 * every crossroads in the hills. Replaces the palms of the original map.
 */
export function pipalTree(A, rng, x, z, s = 1, groundY = 0) {
  const pw = 2.2;
  const ph = 0.42;
  A.add('brick_newari', BOX(A), M(x, groundY + ph / 2, z, 0, pw, ph, pw), { masks: [0.5, 0.8, 0.5] });
  A.add('concrete', BOX(A), M(x, groundY + ph + 0.04, z, 0, pw + 0.12, 0.08, pw + 0.12), { masks: [0.8, 0.5, 0.2] });
  A.box('concrete', x, groundY + ph / 2, z, pw, ph + 0.08, pw);
  const y0 = groundY + ph + 0.08;
  // gnarled trunk: a few leaning tapered segments
  const H = 3.6 * s;
  const trunk = new THREE.CylinderGeometry(0.26 * s, 0.42 * s, H, 10, 4);
  const pa = trunk.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const py = pa.getY(i);
    const a = Math.atan2(pa.getZ(i), pa.getX(i));
    const k = 1 + 0.12 * Math.sin(a * 3 + py * 2.1) + 0.08 * Math.sin(a * 7 - py * 3.3);
    pa.setX(i, pa.getX(i) * k + Math.sin(py * 0.9) * 0.08);
    pa.setZ(i, pa.getZ(i) * k);
  }
  trunk.computeVertexNormals();
  A.addOnce('wood_dark', trunk, M(x, y0 + H / 2, z, rng.float() * 6.28), { masks: [0.4, 0.6, 0.3] });
  A.box('wood', x, y0 + H / 2, z, 0.6 * s, H, 0.6 * s);
  // main limbs
  const limbs = rng.int(4, 6);
  for (let i = 0; i < limbs; i++) {
    const a = (i / limbs) * 6.28 + rng.range(-0.3, 0.3);
    const len = rng.range(1.6, 2.4) * s;
    const g = new THREE.CylinderGeometry(0.07 * s, 0.17 * s, len, 7);
    const tilt = rng.range(0.6, 1.0);
    const bx = x + Math.cos(a) * Math.sin(tilt) * len * 0.5;
    const bz = z + Math.sin(a) * Math.sin(tilt) * len * 0.5;
    A.addOnce('wood_dark', g, M(bx, y0 + H * 0.82 + Math.cos(tilt) * len * 0.5, bz, -a, 1, 1, 1, 0, -tilt), {
      masks: [0.4, 0.5, 0.3],
    });
  }
  // canopy: a dome of foliage clusters
  if (A.has('shrub')) {
    const cy = y0 + H + 1.1 * s;
    const n = Math.round(46 * s);
    for (let i = 0; i < n; i++) {
      const u = rng.float();
      const th = rng.float() * 6.28;
      const ph2 = Math.acos(1 - u * 1.3);
      const R = rng.range(1.6, 2.6) * s;
      const px = x + Math.cos(th) * Math.sin(ph2) * R;
      const pz = z + Math.sin(th) * Math.sin(ph2) * R;
      const py = cy + Math.cos(ph2) * R * 0.62 - 0.4;
      const sc = rng.range(2.0, 3.0) * s;
      A.putS('shrub', px, py, pz, rng.float() * 6.28, sc, sc * 0.8, sc, [1, rng.range(0.6, 1.1), 1]);
    }
  }
  // offerings: red tika powder and marigolds on a small stone
  A.add('fabric_teal', BOX_FINE(A), M(x + 0.5, y0 + 0.05, z + 0.4, 0.3, 0.3, 0.06, 0.18), { masks: [0.2, 0.3, 0.1] });
  A.add('fabric_red', BOX_FINE(A), M(x + 0.2, y0 + 0.05, z + 0.55, 0.9, 0.18, 0.05, 0.12), { masks: [0.2, 0.3, 0.1] });
}

const FLAG_KEYS = ['flag_blue', 'flag_white', 'flag_red', 'flag_green', 'flag_yellow'];

/** A line of lungta prayer flags between two points. */
export function prayerFlags(A, rng, a, b, sag = 0.6, o = {}) {
  const [x0, y0, z0] = a;
  const [x1, y1, z1] = b;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz);
  const ry = Math.atan2(-dz, dx);
  const pitch = o.pitch ?? 0.36;
  const n = Math.max(3, Math.floor(len / pitch));
  // the cord
  const seg = Math.max(6, Math.round(len / 0.8));
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg;
    const t1 = (i + 1) / seg;
    const p0 = [x0 + dx * t0, y0 + dy * t0 - sag * 4 * t0 * (1 - t0), z0 + dz * t0];
    const p1 = [x0 + dx * t1, y0 + dy * t1 - sag * 4 * t1 * (1 - t1), z0 + dz * t1];
    const sx = p1[0] - p0[0];
    const sy = p1[1] - p0[1];
    const sz = p1[2] - p0[2];
    const sl = Math.hypot(sx, sy, sz);
    const yaw = Math.atan2(-sz, sx);
    const roll = Math.atan2(sy, Math.hypot(sx, sz));
    A.add('metal_dark', BOX_FINE(A), M((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2, yaw, sl + 0.02, 0.012, 0.012, 0, roll), {
      masks: [0.2, 0.5, 0.1],
    });
  }
  const off = rng.int(0, 4);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const px = x0 + dx * t;
    const pz = z0 + dz * t;
    const py = y0 + dy * t - sag * 4 * t * (1 - t);
    const w = o.w ?? 0.26;
    const h = o.h ?? 0.32;
    const cloth = clothGeometry(w, h, {
      segX: 3,
      segY: 4,
      sag: 0.05,
      wrinkle: 0.03,
      rng,
      twist: rng.range(0.05, 0.3),
      bulge: 0.03,
      thickness: 0.0015,
      fray: rng.range(0.01, 0.04),
    });
    A.addOnce(FLAG_KEYS[(i + off) % 5], cloth, M(px, py - h / 2 - 0.01, pz, ry + rng.range(-0.25, 0.25)), {
      masks: [0.2, rng.range(0.25, 0.6), 0.15],
    });
  }
}

/** Place the Nepal set pieces listed in layout.SET_PIECES. */
export function dressNepal(A, rng) {
  const N = SET_PIECES.nepal;
  if (!N) return;
  for (const [x, z, w, tiers] of N.temples ?? []) temple(A, rng, x, z, w, tiers);
  for (const [x, z, s] of N.stupas ?? []) {
    const top = stupa(A, rng, x, z, s);
    // flags radiating from the spire down to the ground, Boudha-style
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * 6.28 + 0.785;
      const R = 3.2 * s;
      prayerFlags(A, rng, [x, top - 0.3, z], [x + Math.cos(a) * R, 0.6, z + Math.sin(a) * R], 0.25, { pitch: 0.3, w: 0.2, h: 0.25 });
    }
  }
  for (const line of N.flags ?? []) {
    prayerFlags(A, rng, [line[0], line[1], line[2]], [line[3], line[4], line[5]], line[6] ?? 0.7);
  }
}

/**
 * The player's own house (from photos): a three-storey bare-cement Kathmandu
 * house with tiled sunshade bands at each floor line and a deep, flat
 * cantilevered roof slab carried on concrete brackets.
 */
export function houseExtras(A, rng, spec, info) {
  const { x, z, w, d } = spec;
  // sunshade (chajja) bands wrapping the building at each floor line
  for (let f = 1; f < info.floorY.length; f++) {
    eaveSkirt(A, rng, x, z, w + 0.1, d + 0.1, info.floorY[f] + 0.18, {
      run: 0.75,
      pitch: 0.32,
      key: 'chajja_tile',
      plateKey: 'cement_render',
      fasciaKey: 'cement_render',
      struts: false,
      th: 0.08,
    });
  }
  // the deep flat roof slab, overhanging ~0.9 m all round
  const ry = info.roofY;
  const ov = 0.9;
  const sw = w + ov * 2;
  const sd = d + ov * 2;
  A.add('cement_render', BOX(A), M(x, ry + 0.2, z, 0, sw, 0.4, sd), { masks: [0.5, 0.75, 0.3] });
  A.box('concrete', x, ry + 0.2, z, sw, 0.4, sd);
  // low upstand round the roof edge
  for (let i = 0; i < 4; i++) {
    const r = RY[i];
    const half = (i % 2 === 0 ? sd : sw) / 2 - 0.08;
    const len = i % 2 === 0 ? sw : sd;
    const px = x - Math.sin(r) * half;
    const pz = z - Math.cos(r) * half;
    A.add('cement_render', BOX(A), M(px, ry + 0.55, pz, r, len, 0.3, 0.16), { masks: [0.6, 0.7, 0.3] });
    A.box('concrete', px, ry + 0.55, pz, i % 2 === 0 ? len : 0.16, 0.3, i % 2 === 0 ? 0.16 : len);
    // brackets under the overhang
    const wallHalf = (i % 2 === 0 ? d : w) / 2;
    const wallLen = i % 2 === 0 ? w : d;
    const n = Math.max(2, Math.round(wallLen / 1.6));
    for (let j = 0; j < n; j++) {
      const a = -wallLen / 2 + 0.3 + (j / (n - 1)) * (wallLen - 0.6);
      const tx = Math.cos(r);
      const tz = -Math.sin(r);
      const bx = x - Math.sin(r) * (wallHalf + 0.4) + tx * a;
      const bz = z - Math.cos(r) * (wallHalf + 0.4) + tz * a;
      A.add('cement_render', BOX(A), M(bx, ry - 0.15, bz, r, 0.16, 0.36, 0.8), { masks: [0.6, 0.7, 0.4] });
      A.add('cement_render', BOX(A), M(bx - Math.sin(r) * -0.25, ry - 0.45, bz - Math.cos(r) * -0.25, r, 0.16, 0.4, 0.3), {
        masks: [0.6, 0.7, 0.4],
      });
    }
  }
  // the roof mast from the photos (TV aerial on the slab)
  A.add('metal_dark', BOX_FINE(A), M(x - w * 0.3, ry + 1.4, z + d * 0.3, 0, 0.04, 2.0, 0.04), { masks: [0.6, 0.5, 0] });
  // garden: a hedge of shrubs and a bamboo fence along the street front
  if (A.has('shrub')) {
    const fx = x - w / 2 - 1.1;
    for (let i = 0; i < 14; i++) {
      const pz = z - d / 2 + 0.3 + (i / 13) * (d - 0.6);
      const s = rng.range(1.2, 1.8);
      A.putS('shrub', fx + rng.range(-0.25, 0.25), 0, pz, rng.float() * 6.28, s, s * rng.range(0.9, 1.3), s, [1, 1, 1]);
    }
  }
}
