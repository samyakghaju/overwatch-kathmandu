import * as THREE from 'three';
import { BOX, BOX_FINE } from './kit.js';
import { buildBuilding } from './buildings.js';
import { prayerFlags, pipalTree, gajur } from './nepal.js';
import { sandbagWall } from './dressing.js';
import { fbm3, paintMasks } from './util.js';

/**
 * WORLD — BOUDHANATH.
 *
 * The great stupa of the Kathmandu valley as a combat map: a round plaza with
 * the stupa at its heart and a continuous ring of monasteries and shophouses
 * around it, two lanes leading out, and the kora (the clockwise pilgrim path)
 * paved in brick around the base.
 *
 *   stupa      three stepped mandala terraces you can climb (stairs on all four
 *              sides, low parapets to fight from), the white dome, the gilded
 *              harmika with the Buddha's eyes on all four faces, a thirteen-tier
 *              gilded spire, umbrella and finial; prayer wheels round the base
 *   flags      lungta lines from the spire down to the rooftops of the ring
 *   ring       buildings built by the normal generator, each rotated to face the
 *              stupa (the Assembler's level transform is composed per building)
 *   cover      stalls, sandbags, barriers, a burnt-out car, crates, pipal trees
 *
 * All in LEVEL space centred on the stupa; the caller's level transform places
 * it in the world exactly like the Kathmandu street.
 */

const PLAZA_R = 35; // inner face of the building ring
const RING_D = 11; // building depth
const OUTER_R = 53; // back wall
const LANES = [0, Math.PI]; // angles left open as lanes out of the plaza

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

/** Spawn points in LEVEL space: [x, z, yaw, tag] — round the kora, facing in. */
export const BOUDHA_SPAWNS = (() => {
  const out = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.3;
    const r = 29;
    // player yaw faces -Z at 0; face the stupa
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    out.push([x, z, Math.atan2(x, z), `kora ${i + 1}`]);
  }
  return out;
})();

export function buildBoudha(A, rng, xf) {
  ground(A, rng);
  stupa(A, rng);
  ring(A, rng, xf);
  lanes(A, rng);
  flags(A, rng);
  cover(A, rng);
  perimeter(A, rng);
}

/* =============================================================== ground == */
function ground(A, rng) {
  const S = 168;
  const N = 48;
  const terrain = new THREE.PlaneGeometry(S, S, N, N);
  terrain.rotateX(-Math.PI / 2);
  const pa = terrain.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i);
    const z = pa.getZ(i);
    const r = Math.hypot(x, z);
    const h = r < OUTER_R + 2 ? 0 : (fbm3(x * 0.045, 7.3, z * 0.045, 3) - 0.5) * 1.1;
    pa.setY(i, h - 0.03);
  }
  terrain.computeVertexNormals();
  A.add('dirt', terrain, null);
  A.collideGeo('dirt', terrain);
  terrain.dispose();

  // stone-paved plaza
  const plaza = new THREE.CircleGeometry(PLAZA_R + 1, 96);
  plaza.rotateX(-Math.PI / 2);
  paintMasks(plaza, (x, y, z, nx, ny, nz, out) => {
    out[1] = 0.3 + fbm3(x * 0.2, 2.1, z * 0.2, 2) * 0.5;
  });
  A.add('tile_floor', plaza, M(0, -0.005, 0));
  plaza.dispose();
  // brick kora ring around the stupa base
  const kora = new THREE.RingGeometry(15.5, 22, 96, 2);
  kora.rotateX(-Math.PI / 2);
  A.add('brick_newari', kora, M(0, 0.0, 0), { masks: [0.3, 0.6, 0.3] });
  kora.dispose();
  // the lanes out
  for (const a of LANES) {
    const lane = new THREE.PlaneGeometry(7, 20);
    lane.rotateX(-Math.PI / 2);
    const cx = Math.cos(a) * (PLAZA_R + 9);
    const cz = Math.sin(a) * (PLAZA_R + 9);
    A.add('road_dust', lane, M(cx, 0.0, cz, Math.PI / 2 - a));
    lane.dispose();
  }
}

/* ================================================================ stupa == */
function stupa(A, rng) {
  // ---- three mandala terraces, each with a parapet and four stairways ----
  const tiers = [
    { half: 14, h: 1.4 },
    { half: 11, h: 1.4 },
    { half: 8.4, h: 1.4 },
  ];
  let y = 0;
  for (let t = 0; t < tiers.length; t++) {
    const { half, h } = tiers[t];
    const top = y + h;
    // the mass of the terrace
    A.add('plaster_white', BOX(A), M(0, y + h / 2, 0, 0, half * 2, h, half * 2), { masks: [0.5, 0.8, 0.45] });
    A.box('concrete', 0, y + h / 2, 0, half * 2, h, half * 2);
    // coping band
    A.add('plaster_cream', BOX(A), M(0, top - 0.06, 0, 0, half * 2 + 0.2, 0.14, half * 2 + 0.2), { masks: [0.7, 0.5, 0.2] });
    // the Boudha mandala is stepped: add the re-entrant blocks (not on the
    // bottom terrace, whose wall carries the prayer wheels)
    if (t > 0) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      A.add('plaster_white', BOX(A), M(sx * (half + 0.9), y + h / 2, sz * (half * 0.45), 0, 1.8, h, half * 0.5), { masks: [0.5, 0.8, 0.45] });
      A.box('concrete', sx * (half + 0.9), y + h / 2, sz * (half * 0.45), 1.8, h, half * 0.5);
      A.add('plaster_white', BOX(A), M(sz * (half * 0.45), y + h / 2, sx * (half + 0.9), 0, half * 0.5, h, 1.8), { masks: [0.5, 0.8, 0.45] });
      A.box('concrete', sz * (half * 0.45), y + h / 2, sx * (half + 0.9), half * 0.5, h, 1.8);
    }
    // a low parapet round the next terrace's edge, broken by the stairs
    if (t > 0) {
      const ph = 0.55;
      for (let side = 0; side < 4; side++) {
        const ry = (side * Math.PI) / 2;
        for (const off of [-1, 1]) {
          const len = half - 1.8;
          const lx = off * (1.8 + len / 2);
          const lz = -half + 0.12;
          const cx = Math.cos(ry) * lx - Math.sin(ry) * lz;
          const cz = Math.sin(ry) * lx + Math.cos(ry) * lz;
          A.add('plaster_white', BOX(A), M(cx, top + ph / 2, cz, -ry, len, ph, 0.24), { masks: [0.5, 0.6, 0.3] });
          A.box('concrete', cx, top + ph / 2, cz, len, ph, 0.24, -ry);
        }
      }
    }
    // stairs on all four sides, climbing from this terrace's foot to its top
    const steps = Math.round(h / 0.2);
    const rise = h / steps;
    const run = 0.36;
    for (let side = 0; side < 4; side++) {
      const ry = (side * Math.PI) / 2;
      for (let k = 0; k < steps; k++) {
        // step k is a block from this terrace's foot up to its tread; the
        // outermost (k = 0) is the lowest
        const d = half + (steps - k - 0.5) * run;
        const top = (k + 1) * rise;
        const cx = Math.sin(ry) * d;
        const cz = Math.cos(ry) * d;
        A.add('concrete_prop', BOX(A), M(cx, y + top / 2, cz, ry, 3.2, top, run + 0.02), { masks: [0.6, 0.6, 0.3] });
        A.box('concrete', cx, y + top / 2, cz, 3.2, top, run, ry);
      }
    }
    y = top;
  }

  // ---- prayer wheels set into the base wall, all round ----
  const baseHalf = tiers[0].half;
  for (let side = 0; side < 4; side++) {
    const ry = (side * Math.PI) / 2;
    for (let i = -11; i <= 11; i++) {
      if (Math.abs(i) <= 2) continue; // stairs
      const lx = i * 1.05;
      const lz = baseHalf + 0.32;
      const cx = Math.cos(ry) * lx + Math.sin(ry) * lz;
      const cz = -Math.sin(ry) * lx + Math.cos(ry) * lz;
      const wheel = new THREE.CylinderGeometry(0.17, 0.17, 0.5, 12);
      A.addOnce(i % 3 === 0 ? 'gold' : 'metal_rust_prop', wheel, M(cx, 0.75, cz), { masks: [0.8, 0.4, 0.2] });
      const axle = new THREE.CylinderGeometry(0.02, 0.02, 0.8, 5);
      A.addOnce('wood_dark', axle, M(cx, 0.75, cz), { masks: [0.5, 0.5, 0.3] });
    }
    // the timber frame the wheels hang in
    const fx = Math.sin(ry) * (baseHalf + 0.5);
    const fz = Math.cos(ry) * (baseHalf + 0.5);
    for (const fy of [0.33, 1.17]) {
      A.add('wood_dark', BOX(A), M(fx, fy, fz, ry, baseHalf * 2 - 1, 0.1, 0.16), { masks: [0.6, 0.5, 0.3] });
    }
  }

  // ---- drum, dome, harmika, spire ----
  const drum = new THREE.CylinderGeometry(7.6, 7.9, 0.9, 64);
  A.addOnce('plaster_white', drum, M(0, y + 0.45, 0), { masks: [0.5, 0.7, 0.4] });
  A.collideGeo('concrete', new THREE.CylinderGeometry(7.6, 7.9, 0.9, 24), M(0, y + 0.45, 0).clone());
  y += 0.9;
  const R = 7.2;
  const dome = new THREE.SphereGeometry(R, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2);
  paintMasks(dome, (x, yy, z, nx, ny, nz, out) => {
    // rain streaks and the saffron-water stains pilgrims throw over the dome
    out[1] = 0.25 + fbm3(x * 0.4, yy * 0.15, z * 0.4, 3) * 0.6;
  });
  A.addOnce('plaster_white', dome, M(0, y, 0));
  const domeCol = new THREE.SphereGeometry(R, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  A.collideGeo('concrete', domeCol, M(0, y, 0).clone());
  // saffron arcs painted round the dome (the "lotus petals")
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const arc = new THREE.TorusGeometry(1.4, 0.05, 4, 16, Math.PI);
    const ex = Math.cos(a) * (R * 0.93);
    const ez = Math.sin(a) * (R * 0.93);
    A.addOnce('flag_yellow', arc, M(ex, y + 2.4, ez, Math.PI / 2 - a, 1, 1.5, 1, 0, 0), { masks: [0.2, 0.3, 0.1] });
  }
  const crown = new THREE.TorusGeometry(R * 0.995, 0.09, 6, 96);
  A.addOnce('flag_yellow', crown, M(0, y + 0.35, 0, 0, 1, 1, 1, Math.PI / 2), { masks: [0.2, 0.3, 0.1] });
  y += R - 0.4;

  // harmika: the gilded cube with the eyes
  const hw = 3.4;
  const hh = 2.6;
  A.add('gold', BOX(A), M(0, y + hh / 2, 0, 0, hw, hh, hw), { masks: [0.7, 0.4, 0.2] });
  A.box('concrete', 0, y + hh / 2, 0, hw, hh, hw);
  A.add('plaster_white', BOX(A), M(0, y + 0.2, 0, 0, hw + 0.3, 0.4, hw + 0.3), { masks: [0.6, 0.5, 0.3] });
  for (let i = 0; i < 4; i++) eyes(A, y + hh * 0.52, hw / 2 + 0.012, (i * Math.PI) / 2);
  y += hh;

  // thirteen gilded steps of the spire
  let w = 3.0;
  for (let i = 0; i < 13; i++) {
    const sh = 0.42;
    A.add('gold', BOX(A), M(0, y + sh / 2, 0, 0, w, sh, w), { masks: [0.8, 0.35, 0.15] });
    A.box('metal', 0, y + sh / 2, 0, w, sh, w);
    // a dark reveal between steps reads as separate tiers
    A.add('metal_dark', BOX_FINE(A), M(0, y + sh, 0, 0, w * 0.96, 0.04, w * 0.96), { masks: [0, 0, 0] });
    y += sh;
    w *= 0.9;
  }
  // umbrella and finial
  const umb = new THREE.ConeGeometry(1.7, 0.8, 24);
  A.addOnce('gold', umb, M(0, y + 0.4, 0), { masks: [0.8, 0.3, 0.1] });
  // the gilded cloth hanging under the umbrella
  const skirt = new THREE.CylinderGeometry(1.55, 1.6, 0.5, 24, 1, true);
  A.addOnce('flag_yellow', skirt, M(0, y - 0.2, 0), { masks: [0.3, 0.3, 0.1] });
  gajur(A, 0, y + 0.75, 0, 2.2);
  return y;
}

/** The Buddha's eyes, nose and third eye on one face of the harmika. */
function eyes(A, cy, out, ry) {
  // local frame: face looks along +Z rotated by ry
  const P = (lx, ly) => [Math.sin(ry) * out + Math.cos(ry) * lx, cy + ly, Math.cos(ry) * out - Math.sin(ry) * lx];
  const disc = (key, lx, ly, sx, sy, zo = 0) => {
    const g = new THREE.CircleGeometry(1, 28);
    const [x, y, z] = P(lx, ly);
    A.addOnce(key, g, M(x + Math.sin(ry) * zo, y, z + Math.cos(ry) * zo, ry, sx, sy, 1), { masks: [0, 0, 0] });
  };
  for (const s of [-1, 1]) {
    disc('metal_dark', s * 0.72, 0, 0.62, 0.3, 0.004); // outline
    disc('plaster_white', s * 0.72, 0, 0.52, 0.22, 0.008); // white
    disc('metal_blue', s * 0.72, -0.02, 0.18, 0.18, 0.012); // iris
    disc('metal_dark', s * 0.72, -0.02, 0.09, 0.09, 0.016); // pupil
    // brow, a dark curve: three short segments
    for (let k = -1; k <= 1; k++) {
      const [x, y, z] = P(s * 0.72 + k * 0.32, 0.47 - Math.abs(k) * 0.07);
      A.add('metal_dark', BOX_FINE(A), M(x + Math.sin(ry) * 0.004, y, z + Math.cos(ry) * 0.004, ry, 0.34, 0.06, 0.01, 0, -s * k * 0.22), {
        masks: [0, 0, 0],
      });
    }
  }
  // the "nose": the Nepali numeral one, a red curl
  const [nx, ny, nz] = P(0, -0.55);
  A.add('fabric_red', BOX_FINE(A), M(nx + Math.sin(ry) * 0.006, ny, nz + Math.cos(ry) * 0.006, ry, 0.12, 0.5, 0.01, 0, 0.2), { masks: [0, 0, 0] });
  const [cx2, cy2, cz2] = P(0.08, -0.25);
  A.add('fabric_red', BOX_FINE(A), M(cx2 + Math.sin(ry) * 0.006, cy2, cz2 + Math.cos(ry) * 0.006, ry, 0.24, 0.1, 0.01), { masks: [0, 0, 0] });
  // third eye
  disc('metal_blue', 0, 0.42, 0.1, 0.12, 0.012);
}

/* ================================================================= ring == */
const WALLS = ['plaster_white', 'plaster_white', 'plaster_cream', 'brick_newari', 'plaster_sand', 'plaster_pink', 'plaster_blue'];

function ring(A, rng, xf) {
  const n = 22;
  const step = (Math.PI * 2) / n;
  const centerR = PLAZA_R + RING_D / 2;
  const width = 2 * PLAZA_R * Math.tan(step / 2) - 0.25; // fills the inner arc
  for (let i = 0; i < n; i++) {
    const a = i * step;
    if (LANES.some((l) => angDist(a, l) < step * 0.6)) continue;
    const cx = Math.cos(a) * centerR;
    const cz = Math.sin(a) * centerR;
    const floors = 2 + ((i * 7) % 3 === 0 ? 2 : (i % 2) + 1);
    const spec = {
      id: `B${i}`,
      x: 0,
      z: 0,
      w: width,
      d: RING_D,
      floors,
      wallKey: WALLS[(i * 5) % WALLS.length],
      streetSide: 0,
      damage: 0.06 + ((i * 13) % 5) * 0.03,
      balconies: 0.35,
      doorBays: { 0: 1 },
      skipSides: [2],
      eaves: i % 3 !== 0,
      roofProps: 0,
    };
    withTransform(A, xf, a, cx, cz, () => {
      buildBuilding(A, rng, spec);
      // rooftop clutter: water tanks and a flag mast, Kathmandu-style
      const roofY = 3.45 + 3.05 * (floors - 1);
      if (A.has('water_tank') && rng.float() < 0.7) A.put('water_tank', rng.range(-2, 2), roofY + 0.1, rng.range(0, 3), rng.float() * 6.28, 1);
      if (i % 4 === 1) {
        A.add('metal_dark', BOX_FINE(A), M(width / 2 - 0.6, roofY + 2.5, -RING_D / 2 + 0.8, 0, 0.06, 5, 0.06), { masks: [0.5, 0.5, 0] });
      }
    });
    // close the sliver between this building and the next at the plaza face
    const b = a + step / 2;
    if (!LANES.some((l) => angDist(b, l) < step)) {
      withTransform(A, xf, b, Math.cos(b) * (PLAZA_R + 1.2), Math.sin(b) * (PLAZA_R + 1.2), () => {
        A.add('brick_newari', BOX(A), M(0, 3.5, 0, 0, 1.4, 7, 2.6), { masks: [0.5, 0.7, 0.4] });
        A.box('concrete', 0, 3.5, 0, 1.4, 7, 2.6);
      });
    }
  }
}

/** Build in a frame rotated to face the stupa from angle `a`, centred at (cx, cz). */
function withTransform(A, xf, a, cx, cz, fn) {
  const phi = Math.PI / 2 - a; // local -Z (side 0) points at the centre
  const w = new THREE.Vector3(cx, 0, cz).applyAxisAngle(new THREE.Vector3(0, 1, 0), xf.yaw);
  A.setTransform(xf.yaw + phi, w.x + xf.tx, w.z + xf.tz);
  try {
    fn();
  } finally {
    A.setTransform(xf.yaw, xf.tx, xf.tz);
  }
}

function angDist(a, b) {
  const d = Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  return d;
}

/* ================================================================ lanes == */
function lanes(A, rng) {
  // short walled lanes leading out, closed by a barricade at the back wall
  for (const a of LANES) {
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const px = -dz;
    const pz = dx;
    for (const s of [-1, 1]) {
      const cx = dx * (PLAZA_R + 9) + px * s * 4.2;
      const cz = dz * (PLAZA_R + 9) + pz * s * 4.2;
      A.add('brick_newari', BOX(A), M(cx, 2.5, cz, Math.PI / 2 - a, 18, 5, 0.6), { masks: [0.5, 0.7, 0.4] });
      A.box('concrete', cx, 2.5, cz, 18, 5, 0.6, Math.PI / 2 - a);
    }
    // barricade at the far end
    const ex = dx * (PLAZA_R + 16.5);
    const ez = dz * (PLAZA_R + 16.5);
    for (let k = -1; k <= 1; k++) {
      const bx = ex + px * k * 2.1;
      const bz = ez + pz * k * 2.1;
      A.put('jersey', bx, 0, bz, Math.PI / 2 - a + Math.PI / 2, 1, [1, 1.2, 1]);
      A.box('concrete', bx, 0.46, bz, 0.62, 0.92, 1.9, Math.PI / 2 - a + Math.PI / 2);
    }
    A.box('concrete', ex + dx * 1.2, 1.5, ez + dz * 1.2, 1, 3, 9, Math.PI / 2 - a);
    // a stall and crates part way down the lane
    A.put('stall', dx * (PLAZA_R + 6) + px * 2.4, 0, dz * (PLAZA_R + 6) + pz * 2.4, Math.PI / 2 - a, 1);
    A.box('wood', dx * (PLAZA_R + 6) + px * 2.4, 0.5, dz * (PLAZA_R + 6) + pz * 2.4, 2.3, 1.0, 1.1, Math.PI / 2 - a);
  }
}

/* ================================================================ flags == */
function flags(A, rng) {
  const top = 20.8; // just under the umbrella
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.08;
    const r = PLAZA_R + 0.4;
    const end = [Math.cos(a) * r, 7.6 + (i % 3) * 0.6, Math.sin(a) * r];
    prayerFlags(A, rng, [Math.cos(a) * 0.9, top, Math.sin(a) * 0.9], end, 2.2, { pitch: 0.55, w: 0.3, h: 0.36 });
  }
}

/* ================================================================ cover == */
function cover(A, rng) {
  const put = (id, x, z, ry, box) => {
    A.put(id, x, 0, z, ry, 1, [1, 1.2, 1]);
    if (box) A.box(box.s ?? 'concrete', x, box.h / 2, z, box.w, box.h, box.d, ry);
  };
  // market stalls in an outer ring, facing the stupa
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.2;
    if (LANES.some((l) => angDist(a, l) < 0.25)) continue;
    const r = 30.5;
    put('stall', Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a + Math.PI, { w: 2.3, h: 1.0, d: 1.1, s: 'wood' });
  }
  // sandbag positions and barriers on the kora
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const r = 24.5;
    sandbagWall(A, rng, Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a, 3.0, 3, 0);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = 19;
    put('jersey', Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a + Math.PI / 2, { w: 0.62, h: 0.92, d: 1.9 });
  }
  // sandbags along the top terrace parapet: the high ground is worth holding
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2 + Math.PI / 4;
    sandbagWall(A, rng, Math.cos(a) * 9.5, Math.sin(a) * 9.5, Math.PI / 2 - a + Math.PI / 2, 2.4, 2, 4.2);
  }
  // crates, barrels and a burnt-out car
  const crates = [[26, 6], [-8, 27], [-27, -4], [10, -26], [20, 20], [-19, -21]];
  for (const [x, z] of crates) {
    put('crate_a', x, z, rng.float() * 6.28, { w: 0.62, h: 0.62, d: 0.62, s: 'wood' });
    put('crate_b', x + 0.8, z + 0.3, rng.float() * 6.28, { w: 0.62, h: 0.62, d: 0.62, s: 'wood' });
    put('barrel_rust', x - 0.7, z + 0.6, 0, { w: 0.6, h: 0.9, d: 0.6, s: 'metal' });
  }
  if (A.has('wreck')) put('wreck', -26, 13, 0.6, { w: 4.2, h: 1.4, d: 1.9, s: 'metal' });
  // pipal trees on chautara platforms, and butter-lamp racks by the stairs
  for (const [x, z] of [[24, -14], [-23, 16], [5, 31]]) pipalTree(A, rng, x, z, 0.95, 0);
  for (let s = 0; s < 4; s++) {
    const ry = (s * Math.PI) / 2;
    const d = 18.5;
    const x = Math.sin(ry) * d + Math.cos(ry) * 3.2;
    const z = Math.cos(ry) * d - Math.sin(ry) * 3.2;
    A.add('wood_dark', BOX(A), M(x, 0.45, z, ry, 1.6, 0.9, 0.5), { masks: [0.5, 0.6, 0.3] });
    A.box('wood', x, 0.45, z, 1.6, 0.9, 0.5, ry);
    for (let k = 0; k < 6; k++) {
      A.add('emissive_warm', BOX_FINE(A), M(x + Math.cos(ry) * (k - 2.5) * 0.24, 0.95, z - Math.sin(ry) * (k - 2.5) * 0.24, 0, 0.05, 0.08, 0.05));
    }
  }
  // street lamps round the plaza
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.5;
    const r = 33;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const ry = Math.atan2(-z, -x); // arm toward the stupa
    A.put('lamp_post', x, 0, z, -ry, 1);
    A.box('metal', x, 2.7, z, 0.3, 5.4, 0.3);
    A.lampAnchors.push({ x: x + Math.cos(ry) * 0.88, y: 5.3, z: z + Math.sin(ry) * 0.88 });
  }
}

/* ============================================================ perimeter == */
function perimeter(A, rng) {
  const segs = 48;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const len = (2 * Math.PI * OUTER_R) / segs + 0.3;
    const x = Math.cos(a) * OUTER_R;
    const z = Math.sin(a) * OUTER_R;
    const h = 6 + (i % 3);
    A.add(rng.pick(['brick_newari', 'plaster_cream', 'plaster_white']), BOX(A), M(x, h / 2, z, Math.PI / 2 - a, len, h, 0.5), {
      masks: [0.5, 0.7, 0.4],
    });
    A.box('concrete', x, h / 2, z, len, h, 0.5, Math.PI / 2 - a);
  }
}
