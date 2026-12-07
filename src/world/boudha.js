import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
 * paved in brick between the stupa's outer wall and the buildings.
 *
 *   stupa      the upper stupa (base rings, dome, harmika, spire, finial) comes
 *              from public/models/boudhanath.glb, repainted with the game's own
 *              materials; if the model cannot load, the same shapes are built
 *              procedurally. Under it, three stepped mandala terraces (built
 *              here, so they have stairs, parapets and clean collision), stained
 *              rust-brown on top and white on the faces
 *   detail     the Buddha's eyes on all four faces of the harmika, the cloth
 *              bands above it, the striped cloth drum and gilded umbrella at the
 *              top, saffron petal arcs and a ring of niches round the dome,
 *              white chaityas (small stupas) at the terrace corners and gates
 *   wall       the white outer wall with prayer-wheel niches under yellow
 *              valances and small finials along the top, open at four gates
 *   flags      lungta lines from the spire to the wall and the rooftops, and
 *              tall darchor poles (from the model) round the kora
 *   ring       buildings built by the normal generator, each rotated to face the
 *              stupa (the Assembler's level transform is composed per building)
 *   cover      stalls, sandbags, barriers, a burnt-out car, crates, pipal trees
 *
 * All in LEVEL space centred on the stupa; the caller's level transform places
 * it in the world exactly like the Kathmandu street.
 *
 * Model: "Boudhanath Temple Nepal" by Shadow (sketchfab.com/winnerarun5),
 * CC-BY-4.0 — https://sketchfab.com/3d-models/boudhanath-temple-nepal-39d450564b0f43998af8a28b845a2d34
 */

const PLAZA_R = 35; // inner face of the building ring
const RING_D = 11; // building depth
const OUTER_R = 53; // back wall
const LANES = [0, Math.PI]; // angles left open as lanes out of the plaza

// ---- the mandala ----
/** Terraces, bottom up. `half` is the half-width of the straight face. */
const TERRACES = [
  { half: 18.5, h: 1.8 },
  { half: 14.0, h: 1.8 },
  { half: 10.8, h: 1.8 },
];
const STEP_A = 0.72; // the straight face runs to ±A·half, ...
const STEP_B = 0.86; // ... then steps in to B·half, twice, round each corner
const STAIR_W = 3.6;
const STAIR_RUN = 0.34;
const TOP_Y = TERRACES.reduce((y, t) => y + t.h, 0); // 5.4: where the stupa stands

// ---- the outer wall ----
const WALL_R = 24.5; // circumradius of the 24-sided wall
const WALL_SEGS = 24;
const WALL_H = 1.9;
const WALL_T = 0.55;
const isGate = (i) => i % 6 === 0; // the four segments facing the stairs are open

// ---- the model ----
export const BOUDHA_MODEL_URL = `${import.meta.env?.BASE_URL ?? '/'}models/boudhanath.glb`;
/** The model is authored in centimetres; this many metres per model centimetre... */
const MODEL_M_PER_CM = 0.9;
/** ...and its harmika is turned atan(1/2) off the axes; turn it back so the eyes face the stairs. */
const MODEL_YAW = -Math.atan(0.5);
/** Top-level parts of the model we use, and how to paint them. Everything else is skipped. */
const MODEL_PARTS = {
  BASE1: 'plaster_white', // the two moulded rings the dome sits on
  BASE2: 'plaster_white',
  BASE_OF_BOUDHANATH: 'dome', // replaced by a smooth dome of the same size
  Cube: 'gold', // the harmika
  Cloner: 'gold', // the spire tiers
  Cylinder: 'gold',
  Cone: 'gold', // the pinnacle
  RIGHT_SIDE: 'pole', // the darchor flag poles, four clusters
  RIGHT_SIDE_1: 'pole',
  LEFT_SIDE: 'pole',
  BACK_SIDE: 'pole',
};
/** Where the pole clusters are moved to: on the kora, clear of spawns, stalls and crates. */
const POLE_R = 26.2;
const POLE_ANGLES = [40, 130, 220, 310].map((d) => (d * Math.PI) / 180);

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
/** Yaw that lays a box's local X along the direction (dx, dz). */
const yawOf = (dx, dz) => Math.atan2(-dz, dx);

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

/**
 * Load the stupa model. Resolves to the glTF scene, or null (with a warning)
 * if it is missing or broken — buildBoudha then builds the stupa procedurally.
 */
export async function loadBoudhaModel(url = BOUDHA_MODEL_URL) {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    return gltf.scene;
  } catch (e) {
    console.warn('[world] Boudhanath model did not load; building the stupa procedurally.', e);
    return null;
  }
}

export function buildBoudha(A, rng, xf, model = null) {
  ground(A, rng);
  mandala(A, rng);
  const top = model ? stupaFromModel(A, model) : stupaProcedural(A);
  stupaDetail(A, top);
  outerWall(A, rng);
  chaityas(A);
  ring(A, rng, xf);
  lanes(A, rng);
  flags(A, rng, top);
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

  // stone-paved courtyard inside the wall and under the plaza
  const plaza = new THREE.CircleGeometry(PLAZA_R + 1, 96);
  plaza.rotateX(-Math.PI / 2);
  paintMasks(plaza, (x, y, z, nx, ny, nz, out) => {
    out[1] = 0.3 + fbm3(x * 0.2, 2.1, z * 0.2, 2) * 0.5;
  });
  A.add('tile_floor', plaza, M(0, -0.005, 0));
  plaza.dispose();
  // the brick kora: the pilgrims' path round the outside of the wall
  const kora = new THREE.RingGeometry(WALL_R + 0.4, PLAZA_R - 0.6, 96, 2);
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

/* ============================================================== mandala == */
/** The stepped mandala outline at half-width h, counter-clockwise, as [x, z]. */
function mandalaOutline(h) {
  const a = STEP_A * h;
  const b = STEP_B * h;
  // one quarter, from the +X face round to the +Z face; the next quarter's
  // first point closes the face, so no point repeats
  const q = [[h, a], [b, a], [b, b], [a, b], [a, h]];
  // exact quarter turns (no trig), so face tests below can compare with ===
  const turns = [(x, z) => [x, z], (x, z) => [-z, x], (x, z) => [-x, -z], (x, z) => [z, -x]];
  const out = [];
  for (const f of turns) for (const [x, z] of q) out.push(f(x, z));
  return out;
}

/** Slice a non-indexed geometry's draw group out as its own geometry. */
function groupGeo(geo, group) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const at = geo.getAttribute(name);
    if (!at) continue;
    const n = at.itemSize;
    out.setAttribute(name, new THREE.BufferAttribute(at.array.slice(group.start * n, (group.start + group.count) * n), n));
  }
  return out;
}

function mandala(A, rng) {
  let y = 0;
  for (let t = 0; t < TERRACES.length; t++) {
    const { half, h } = TERRACES[t];
    const a = STEP_A * half;
    const b = STEP_B * half;
    const top = y + h;
    const outline = mandalaOutline(half);

    // ---- the mass: white faces, rust-stained top ----
    const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    const solid = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 });
    solid.rotateX(-Math.PI / 2);
    const [caps, sides] = solid.groups;
    const capGeo = groupGeo(solid, caps);
    paintMasks(capGeo, (x, yy, z, nx, ny, nz, out) => {
      // the stain runs out from the stupa in streaks
      out[1] = 0.35 + fbm3(x * 0.25, t * 3.1, z * 0.25, 3) * 0.55;
    });
    A.addOnce('plaster_terracotta', capGeo, M(0, y, 0));
    A.addOnce('plaster_white', groupGeo(solid, sides), M(0, y, 0), { masks: [0.5, 0.8, 0.45] });
    solid.dispose();
    // collision: the outline is exactly the union of three boxes
    A.box('concrete', 0, y + h / 2, 0, half * 2, h, a * 2);
    A.box('concrete', 0, y + h / 2, 0, b * 2, h, b * 2);
    A.box('concrete', 0, y + h / 2, 0, a * 2, h, half * 2);

    // ---- a cream coping band and a low parapet round the edge, open at the stairs ----
    const ph = 0.45;
    const pt = 0.28;
    for (let i = 0; i < outline.length; i++) {
      const [x0, z0] = outline[i];
      const [x1, z1] = outline[(i + 1) % outline.length];
      const face = (Math.abs(x0) === half && Math.abs(x1) === half) || (Math.abs(z0) === half && Math.abs(z1) === half);
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const ux = dx / len;
      const uz = dz / len;
      // inward normal
      let nx = -uz;
      let nz = ux;
      if (nx * (x0 + x1) + nz * (z0 + z1) > 0) (nx = -nx), (nz = -nz);
      const ry = yawOf(ux, uz);
      const runs = face ? [[0, len / 2 - STAIR_W / 2 - 0.3], [len / 2 + STAIR_W / 2 + 0.3, len]] : [[0, len]];
      for (const [s0, s1] of runs) {
        const l = s1 - s0 + (face ? 0 : pt); // overlap the corners
        const m = (s0 + s1) / 2;
        const cx = x0 + ux * m + nx * (pt / 2);
        const cz = z0 + uz * m + nz * (pt / 2);
        A.add('plaster_white', BOX(A), M(cx, top + ph / 2, cz, ry, l, ph, pt), { masks: [0.5, 0.6, 0.3] });
        A.add('plaster_cream', BOX(A), M(cx, top + ph + 0.04, cz, ry, l + 0.04, 0.08, pt + 0.06), { masks: [0.6, 0.5, 0.2] });
        A.box('concrete', cx, top + ph / 2, cz, l, ph, pt, ry);
      }
      // a cream band just under the top edge of every face
      const mx = (x0 + x1) / 2 - nx * 0.03;
      const mz = (z0 + z1) / 2 - nz * 0.03;
      A.add('plaster_cream', BOX(A), M(mx, top - 0.12, mz, ry, len + 0.06, 0.16, 0.06), { masks: [0.6, 0.5, 0.2] });
    }

    // ---- stairs on all four sides, between sloping white cheek walls ----
    const steps = Math.round(h / 0.2);
    const rise = h / steps;
    const run = STAIR_RUN;
    const L = steps * run;
    for (let side = 0; side < 4; side++) {
      const ry = (side * Math.PI) / 2;
      const ox = Math.sin(ry);
      const oz = Math.cos(ry);
      for (let k = 0; k < steps; k++) {
        // step k is a block from this terrace's foot up to its tread; the
        // outermost (k = 0) is the lowest
        const d = half + (steps - k - 0.5) * run;
        const st = (k + 1) * rise;
        A.add('plaster_cream', BOX(A), M(ox * d, y + st / 2, oz * d, ry, STAIR_W, st, run + 0.02), { masks: [0.6, 0.6, 0.3] });
        A.box('concrete', ox * d, y + st / 2, oz * d, STAIR_W, st, run, ry);
      }
      // cheek walls: a wedge from the terrace top down to the foot of the stair
      const wedge = new THREE.Shape([
        new THREE.Vector2(0, 0),
        new THREE.Vector2(L + 0.15, 0),
        new THREE.Vector2(L + 0.15, 0.4),
        new THREE.Vector2(0, h + ph),
      ]);
      const wg = new THREE.ExtrudeGeometry(wedge, { depth: 0.3, bevelEnabled: false, curveSegments: 1 });
      const tx = Math.cos(ry);
      const tz = -Math.sin(ry);
      // basis: local X outward, Y up, Z = -tangent (right-handed), so the
      // extrusion runs along -tangent from the origin
      const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(ox, 0, oz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-tx, 0, -tz));
      for (const s of [-1, 1]) {
        const start = s > 0 ? STAIR_W / 2 + 0.3 : -STAIR_W / 2;
        const mat = basis.clone().setPosition(ox * half + tx * start, y, oz * half + tz * start);
        A.add('plaster_white', wg, mat, { masks: [0.5, 0.7, 0.4] });
        A.collideGeo('concrete', wg, mat);
      }
      wg.dispose();
    }
    y = top;
  }

  // sandbags on the top terrace's corners: the high ground is worth holding
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2 + Math.PI / 4;
    sandbagWall(A, rng, Math.cos(a) * 11.6, Math.sin(a) * 11.6, Math.PI / 2 - a + Math.PI / 2, 2.4, 2, TOP_Y);
  }
}

/* ======================================================== stupa: model == */
/**
 * Merge the model's upper stupa into the level, painted with game materials.
 * Returns the measured dimensions the decoration pass hangs its detail on.
 */
function stupaFromModel(A, model) {
  const root = new THREE.Group();
  root.add(model);
  root.scale.setScalar(MODEL_M_PER_CM * 100); // the glTF already scales cm -> m by 0.01
  root.rotation.y = MODEL_YAW;
  root.updateMatrixWorld(true);

  // which top-level part (child of the model's "Null" root) a mesh belongs to
  const partOf = (o) => {
    for (let p = o; p && p.parent; p = p.parent) if (p.parent.name === 'Null') return p.name;
    return null;
  };
  const meshes = { dome: null, harmika: null, rings: [], tiers: [], tops: [], plate: null, poles: new Map() };
  model.traverse((o) => {
    if (!o.isMesh) return;
    const part = partOf(o);
    const kind = MODEL_PARTS[part];
    if (!kind) return;
    if (kind === 'pole') {
      if (!meshes.poles.has(part)) meshes.poles.set(part, []);
      meshes.poles.get(part).push(o);
    } else if (part === 'BASE_OF_BOUDHANATH') {
      if (o.geometry.attributes.position.count > 100) meshes.dome = o;
      else meshes.plate = o;
    } else if (part === 'Cube') meshes.harmika = o;
    else if (part === 'Cloner') meshes.tiers.push(o);
    else if (part === 'BASE1' || part === 'BASE2') meshes.rings.push(o);
    else meshes.tops.push(o);
  });

  // sit the model's lowest ring exactly on the top terrace
  const box = new THREE.Box3();
  const ringsBox = new THREE.Box3();
  for (const o of meshes.rings) ringsBox.union(box.setFromObject(o));
  if (ringsBox.isEmpty()) return stupaProcedural(A);
  root.position.y = TOP_Y - ringsBox.min.y;
  root.updateMatrixWorld(true);

  /** Merge a model mesh, flipping winding if its transform mirrors. */
  const merge = (key, o, matrix = o.matrixWorld, opts = { masks: [0.6, 0.5, 0.25] }, collide = null) => {
    let geo = o.geometry;
    if (matrix.determinant() < 0) {
      geo = geo.index ? geo.toNonIndexed() : geo.clone();
      const pa = geo.getAttribute('position');
      for (let i = 0; i < pa.count; i += 3) for (const at of Object.values(geo.attributes)) {
        for (let c = 0; c < at.itemSize; c++) {
          const t = at.array[(i + 1) * at.itemSize + c];
          at.array[(i + 1) * at.itemSize + c] = at.array[(i + 2) * at.itemSize + c];
          at.array[(i + 2) * at.itemSize + c] = t;
        }
      }
    }
    A.add(key, geo, matrix, opts);
    if (collide) A.collideGeo(collide, geo, matrix);
    if (geo !== o.geometry) geo.dispose();
  };

  // ---- rings ----
  ringsBox.makeEmpty();
  for (const o of meshes.rings) {
    merge('plaster_white', o, o.matrixWorld, { masks: [0.5, 0.7, 0.4] }, 'concrete');
    ringsBox.union(box.setFromObject(o));
  }

  // ---- dome: the model's is a 24-sided sphere; rebuild it smooth at the same size ----
  let domeR = 6.2;
  let domeCY = ringsBox.max.y;
  let domeTop = domeCY + domeR * 0.92;
  if (meshes.dome) {
    const pa = meshes.dome.geometry.getAttribute('position');
    const v = new THREE.Vector3();
    let best = 0;
    let topY = -Infinity;
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(meshes.dome.matrixWorld);
      const r = Math.hypot(v.x, v.z);
      if (r > best + 1e-4) (best = r), (domeCY = v.y);
      topY = Math.max(topY, v.y);
    }
    domeR = best;
    domeTop = topY;
  }
  // sit the dome's equator on the rings rather than inside them
  domeCY = Math.max(domeCY, ringsBox.max.y - 0.02);
  const cut = Math.acos(Math.min(1, (domeTop - domeCY) / domeR));
  const dome = new THREE.SphereGeometry(domeR, 80, 28, 0, Math.PI * 2, cut, Math.PI / 2 - cut);
  paintMasks(dome, (x, yy, z, nx, ny, nz, out) => {
    // rain streaks and the saffron-water stains pilgrims throw over the dome
    out[1] = 0.22 + fbm3(x * 0.4, yy * 0.15, z * 0.4, 3) * 0.6;
  });
  A.addOnce('dome_lime', dome, M(0, domeCY, 0));
  A.collideGeo('concrete', new THREE.SphereGeometry(domeR, 20, 8, 0, Math.PI * 2, cut, Math.PI / 2 - cut), M(0, domeCY, 0).clone());
  if (meshes.plate) merge('plaster_white', meshes.plate);

  // ---- harmika ----
  const hb = new THREE.Box3();
  if (meshes.harmika) {
    merge('gold', meshes.harmika, meshes.harmika.matrixWorld, { masks: [0.7, 0.4, 0.2] }, 'metal');
    hb.setFromObject(meshes.harmika);
  } else {
    hb.set(new THREE.Vector3(-1.55, domeTop, -1.55), new THREE.Vector3(1.55, domeTop + 1.8, 1.55));
    A.add('gold', BOX(A), M(0, domeTop + 0.9, 0, 0, 3.1, 1.8, 3.1), { masks: [0.7, 0.4, 0.2] });
    A.box('metal', 0, domeTop + 0.9, 0, 3.1, 1.8, 3.1);
  }

  // ---- spire tiers, each with a dark reveal so they read as separate steps ----
  let spireTop = hb.max.y;
  for (const o of meshes.tiers) {
    merge('gold', o, o.matrixWorld, { masks: [0.8, 0.35, 0.15] }, 'metal');
    box.setFromObject(o);
    const w = box.max.x - box.min.x;
    A.add('metal_dark', BOX_FINE(A), M(0, box.max.y, 0, 0, w * 0.97, 0.05, w * 0.97), { masks: [0, 0, 0] });
    spireTop = Math.max(spireTop, box.max.y);
  }

  // ---- pinnacle ----
  let coneTop = spireTop + 2;
  for (const o of meshes.tops) {
    merge('gold', o, o.matrixWorld, { masks: [0.8, 0.3, 0.1] });
    coneTop = Math.max(coneTop, box.setFromObject(o).max.y);
  }
  if (!meshes.tops.length) coneTop = spireTop + 2;

  // ---- darchor poles, moved out onto the kora, each flying a long banner ----
  let ci = 0;
  for (const poles of meshes.poles.values()) {
    const cb = new THREE.Box3();
    for (const o of poles) cb.union(box.setFromObject(o));
    const c = cb.getCenter(new THREE.Vector3());
    const ang = POLE_ANGLES[ci++ % POLE_ANGLES.length];
    // rotate the cluster about its centre to face the stupa, then move it
    const move = new THREE.Matrix4()
      .makeTranslation(Math.cos(ang) * POLE_R, -cb.min.y, Math.sin(ang) * POLE_R)
      .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(c.z, c.x) - ang))
      .multiply(new THREE.Matrix4().makeTranslation(-c.x, 0, -c.z));
    const tip = new THREE.Vector3();
    for (const o of poles) {
      const mw = move.clone().multiply(o.matrixWorld);
      merge('metal_dark', o, mw, { masks: [0.5, 0.5, 0.2] });
      // the long shaft (not its end caps) gets a collider and a banner
      box.setFromObject(o).applyMatrix4(move);
      if (box.max.y - box.min.y < 1) continue;
      box.getCenter(tip);
      A.box('metal', tip.x, (box.min.y + box.max.y) / 2, tip.z, 0.2, box.max.y - box.min.y, 0.2);
      darchor(A, tip.x, box.max.y, tip.z, ang + Math.PI / 2 + (poles.indexOf(o) % 2) * 0.5);
    }
  }

  model.traverse((o) => {
    if (o.isMesh) {
      o.geometry.dispose();
      for (const m of [o.material].flat()) m.dispose();
    }
  });
  return { domeR, domeCY, domeTop, hw: hb.max.x - hb.min.x, hBase: hb.min.y, hTop: hb.max.y, spireTop, coneTop, fromModel: true };
}

/** A vertical prayer banner hanging from a pole top: five colours, top to bottom. */
function darchor(A, x, topY, z, ry) {
  const keys = ['flag_blue', 'flag_white', 'flag_red', 'flag_green', 'flag_yellow'];
  const bh = 0.46;
  const w = 0.5;
  const ox = Math.cos(ry) * (w / 2 + 0.1);
  const oz = -Math.sin(ry) * (w / 2 + 0.1);
  for (let k = 0; k < keys.length; k++) {
    A.add(keys[k], BOX_FINE(A), M(x + ox, topY - 0.25 - (k + 0.5) * bh, z + oz, ry, w, bh, 0.02), { masks: [0.3, 0.3, 0.1] });
  }
  A.add('gold', BOX_FINE(A), M(x, topY + 0.08, z, 0, 0.16, 0.16, 0.16), { masks: [0.8, 0.3, 0.1] });
}

/* =================================================== stupa: procedural == */
/** The same stupa without the model, at the model's proportions. */
function stupaProcedural(A) {
  let y = TOP_Y;
  for (const [r0, r1, h] of [[9.0, 9.0, 0.36], [8.13, 8.13, 0.18]]) {
    A.addOnce('plaster_white', new THREE.CylinderGeometry(r0, r1, h, 64), M(0, y + h / 2, 0), { masks: [0.5, 0.7, 0.4] });
    A.collideGeo('concrete', new THREE.CylinderGeometry(r0, r1, h, 24), M(0, y + h / 2, 0).clone());
    y += h;
  }
  const domeR = 6.2;
  const domeCY = y;
  const domeTop = y + domeR * 0.92;
  const cut = Math.acos(0.92);
  const dome = new THREE.SphereGeometry(domeR, 80, 28, 0, Math.PI * 2, cut, Math.PI / 2 - cut);
  paintMasks(dome, (x, yy, z, nx, ny, nz, out) => {
    out[1] = 0.22 + fbm3(x * 0.4, yy * 0.15, z * 0.4, 3) * 0.6;
  });
  A.addOnce('dome_lime', dome, M(0, domeCY, 0));
  A.collideGeo('concrete', new THREE.SphereGeometry(domeR, 20, 8, 0, Math.PI * 2, cut, Math.PI / 2 - cut), M(0, domeCY, 0).clone());
  A.addOnce('plaster_white', new THREE.CylinderGeometry(2.4, 2.4, 0.1, 32), M(0, domeTop, 0));
  const hw = 3.1;
  const hh = 1.8;
  A.add('gold', BOX(A), M(0, domeTop + hh / 2, 0, 0, hw, hh, hw), { masks: [0.7, 0.4, 0.2] });
  A.box('metal', 0, domeTop + hh / 2, 0, hw, hh, hw);
  y = domeTop + hh;
  let w = 2.9;
  for (let i = 0; i < 10; i++) {
    const sh = 0.7;
    A.add('gold', BOX(A), M(0, y + sh / 2, 0, 0, w, sh, w), { masks: [0.8, 0.35, 0.15] });
    A.box('metal', 0, y + sh / 2, 0, w, sh, w);
    A.add('metal_dark', BOX_FINE(A), M(0, y + sh, 0, 0, w * 0.97, 0.05, w * 0.97), { masks: [0, 0, 0] });
    y += sh;
    w *= 0.79;
  }
  const spireTop = y;
  A.addOnce('gold', new THREE.ConeGeometry(0.36, 2.2, 16), M(0, y + 1.1, 0), { masks: [0.8, 0.3, 0.1] });
  return { domeR, domeCY, domeTop, hw, hBase: domeTop, hTop: domeTop + hh, spireTop, coneTop: y + 2.2, fromModel: false };
}

/* ======================================================= stupa: detail == */
function stupaDetail(A, d) {
  const { domeR: R, domeCY: cy, hw, hBase, hTop, spireTop, coneTop } = d;

  // ---- saffron lotus-petal arcs round the dome ----
  // each arc is a tube laid on the sphere: neighbouring arcs meet at their feet
  const arcs = 16;
  const sph = (az, el) => new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).multiplyScalar(R + 0.03);
  for (let i = 0; i < arcs; i++) {
    const a0 = (i / arcs) * Math.PI * 2;
    const pts = [];
    for (let k = 0; k <= 16; k++) {
      const u = k / 16;
      // a round-headed arch: semicircular in (azimuth, elevation)
      pts.push(sph(a0 + u * ((Math.PI * 2) / arcs), 0.13 + 0.27 * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2))));
    }
    const arc = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.075, 5, false);
    A.addOnce('flag_yellow', arc, M(0, cy, 0), { masks: [0.2, 0.3, 0.1] });
  }
  // a saffron band and a ring of small dark niches round the foot of the dome
  A.addOnce('flag_yellow', new THREE.TorusGeometry(R + 0.01, 0.07, 6, 120), M(0, cy + 0.62, 0, 0, 1, 1, 1, Math.PI / 2), { masks: [0.2, 0.3, 0.1] });
  const niches = 72;
  for (let i = 0; i < niches; i++) {
    const a = (i / niches) * Math.PI * 2;
    const r = R - 0.005;
    A.add('metal_dark', BOX_FINE(A), M(Math.cos(a) * r, cy + 0.3, Math.sin(a) * r, Math.PI / 2 - a, 0.2, 0.26, 0.05), { masks: [0, 0, 0] });
  }

  // ---- the Buddha's eyes on all four faces of the harmika ----
  const hh = hTop - hBase;
  const es = Math.min(1, hw / 3.4); // the eye set is drawn for a 3.4 m harmika
  for (let i = 0; i < 4; i++) eyes(A, hBase + hh * 0.5, hw / 2 + 0.012, (i * Math.PI) / 2, es);
  // cloth bands round the top of the harmika: maroon over a thin blue stripe
  A.add('fabric_red', BOX(A), M(0, hTop - 0.17, 0, 0, hw + 0.08, 0.34, hw + 0.08), { masks: [0.3, 0.4, 0.2] });
  A.add('flag_blue', BOX_FINE(A), M(0, hTop - 0.38, 0, 0, hw + 0.06, 0.08, hw + 0.06), { masks: [0.3, 0.4, 0.2] });
  // a white skirt where the harmika meets the dome
  A.add('plaster_white', BOX(A), M(0, hBase + 0.14, 0, 0, hw + 0.24, 0.28, hw + 0.24), { masks: [0.6, 0.5, 0.3] });

  // ---- the striped cloth drum and the gilded umbrella at the top ----
  const bands = ['flag_yellow', 'fabric_red', 'flag_blue', 'flag_white', 'fabric_red'];
  const bh = 0.17;
  let y = spireTop - 0.05;
  for (const key of bands) {
    A.addOnce(key, new THREE.CylinderGeometry(1.0, 1.0, bh, 32, 1, true), M(0, y + bh / 2, 0), { masks: [0.3, 0.3, 0.1] });
    y += bh;
  }
  A.addOnce('gold', new THREE.CylinderGeometry(1.02, 1.02, 0.08, 32), M(0, spireTop - 0.06, 0), { masks: [0.8, 0.3, 0.1] });
  A.addOnce('gold', new THREE.ConeGeometry(1.4, 0.6, 32), M(0, y + 0.3, 0), { masks: [0.8, 0.3, 0.1] });
  A.addOnce('gold', new THREE.TorusGeometry(1.38, 0.05, 6, 48), M(0, y + 0.02, 0, 0, 1, 1, 1, Math.PI / 2), { masks: [0.8, 0.3, 0.1] });
  // the pinnacle: the model's cone (or the fallback's) carries on up through
  // the umbrella; crown it with a gajur
  gajur(A, 0, Math.max(coneTop, y + 0.8), 0, 0.9);
}

/** The Buddha's eyes, nose and third eye on one face of the harmika. */
function eyes(A, cy, out, ry, s = 1) {
  // local frame: face looks along +Z rotated by ry
  const P = (lx, ly) => [Math.sin(ry) * out + Math.cos(ry) * lx * s, cy + ly * s, Math.cos(ry) * out - Math.sin(ry) * lx * s];
  const disc = (key, lx, ly, sx, sy, zo = 0) => {
    const g = new THREE.CircleGeometry(1, 28);
    const [x, y, z] = P(lx, ly);
    A.addOnce(key, g, M(x + Math.sin(ry) * zo, y, z + Math.cos(ry) * zo, ry, sx * s, sy * s, 1), { masks: [0, 0, 0] });
  };
  for (const side of [-1, 1]) {
    disc('metal_dark', side * 0.72, 0, 0.62, 0.3, 0.004); // outline
    disc('plaster_white', side * 0.72, 0, 0.52, 0.22, 0.008); // white
    disc('metal_blue', side * 0.72, -0.02, 0.18, 0.18, 0.012); // iris
    disc('metal_dark', side * 0.72, -0.02, 0.09, 0.09, 0.016); // pupil
    // brow, a dark curve: three short segments
    for (let k = -1; k <= 1; k++) {
      const [x, y, z] = P(side * 0.72 + k * 0.32, 0.47 - Math.abs(k) * 0.07);
      A.add('metal_dark', BOX_FINE(A), M(x + Math.sin(ry) * 0.004, y, z + Math.cos(ry) * 0.004, ry, 0.34 * s, 0.06 * s, 0.01, 0, -side * k * 0.22), {
        masks: [0, 0, 0],
      });
    }
  }
  // the "nose": the Nepali numeral one, a red curl
  const [nx, ny, nz] = P(0, -0.55);
  A.add('fabric_red', BOX_FINE(A), M(nx + Math.sin(ry) * 0.006, ny, nz + Math.cos(ry) * 0.006, ry, 0.12 * s, 0.5 * s, 0.01, 0, 0.2), { masks: [0, 0, 0] });
  const [cx2, cy2, cz2] = P(0.08, -0.25);
  A.add('fabric_red', BOX_FINE(A), M(cx2 + Math.sin(ry) * 0.006, cy2, cz2 + Math.cos(ry) * 0.006, ry, 0.24 * s, 0.1 * s, 0.01), { masks: [0, 0, 0] });
  // third eye
  disc('metal_blue', 0, 0.42, 0.1, 0.12, 0.012);
}

/* =========================================================== outer wall == */
function outerWall(A, rng) {
  const step = (Math.PI * 2) / WALL_SEGS;
  const ap = WALL_R * Math.cos(step / 2); // apothem: distance to a segment's middle
  const L = 2 * WALL_R * Math.sin(step / 2);
  const finial = (x, z) => {
    A.add('plaster_white', BOX_FINE(A), M(x, WALL_H + 0.18, z, 0, 0.3, 0.2, 0.3), { masks: [0.5, 0.5, 0.3] });
    A.add('plaster_white', A.cache('boudha:finial_ball', () => new THREE.SphereGeometry(0.15, 10, 6)), M(x, WALL_H + 0.38, z), { masks: [0.5, 0.5, 0.3] });
    A.add('plaster_white', A.cache('boudha:finial_tip', () => new THREE.ConeGeometry(0.07, 0.3, 8)), M(x, WALL_H + 0.62, z), { masks: [0.5, 0.5, 0.3] });
  };
  const wheel = A.cache('boudha:wheel', () => new THREE.CylinderGeometry(0.14, 0.14, 0.46, 12));
  for (let i = 0; i < WALL_SEGS; i++) {
    const a = i * step;
    const ox = Math.cos(a);
    const oz = Math.sin(a);
    const tx = -oz;
    const tz = ox;
    const ry = yawOf(tx, tz);
    // a corner finial at every vertex, gate or not
    const va = a - step / 2;
    finial(Math.cos(va) * (WALL_R - 0.05), Math.sin(va) * (WALL_R - 0.05));
    if (isGate(i)) {
      // gateposts either side of the opening, each topped by a finial
      for (const s of [-1, 1]) {
        const px = ox * ap + tx * s * (L / 2 - 0.35);
        const pz = oz * ap + tz * s * (L / 2 - 0.35);
        A.add('plaster_white', BOX(A), M(px, 1.2, pz, ry, 0.7, 2.4, 0.8), { masks: [0.5, 0.7, 0.4] });
        A.add('plaster_cream', BOX(A), M(px, 2.45, pz, ry, 0.8, 0.1, 0.9), { masks: [0.6, 0.5, 0.2] });
        A.box('concrete', px, 1.2, pz, 0.7, 2.4, 0.8, ry);
      }
      continue;
    }
    const cx = ox * ap;
    const cz = oz * ap;
    A.add('plaster_white', BOX(A), M(cx, WALL_H / 2, cz, ry, L + 0.04, WALL_H, WALL_T), { masks: [0.5, 0.8, 0.45] });
    A.add('plaster_cream', BOX(A), M(cx, WALL_H + 0.05, cz, ry, L + 0.1, 0.1, WALL_T + 0.12), { masks: [0.6, 0.5, 0.2] });
    A.box('concrete', cx, WALL_H / 2, cz, L, WALL_H, WALL_T, ry);
    finial(cx, cz);
    // two prayer-wheel niches on the outer face, under yellow valances
    const face = ap + WALL_T / 2;
    for (const s of [-1, 1]) {
      const nx = ox * face + tx * s * 1.55;
      const nz = oz * face + tz * s * 1.55;
      A.add('metal_dark', BOX_FINE(A), M(nx + ox * 0.01, 0.95, nz + oz * 0.01, ry, 2.1, 1.05, 0.03), { masks: [0, 0, 0] });
      A.add('flag_yellow', BOX_FINE(A), M(nx + ox * 0.05, 1.56, nz + oz * 0.05, ry, 2.2, 0.26, 0.04), { masks: [0.3, 0.3, 0.1] });
      A.add('fabric_red', BOX_FINE(A), M(nx + ox * 0.06, 1.42, nz + oz * 0.06, ry, 2.2, 0.05, 0.03), { masks: [0.3, 0.3, 0.1] });
      for (const fy of [0.4, 1.34]) {
        A.add('wood_dark', BOX_FINE(A), M(nx + ox * 0.14, fy, nz + oz * 0.14, ry, 2.0, 0.07, 0.1), { masks: [0.6, 0.5, 0.3] });
      }
      for (let k = 0; k < 4; k++) {
        const off = (k - 1.5) * 0.46;
        const wx = nx + ox * 0.18 + tx * off;
        const wz = nz + oz * 0.18 + tz * off;
        A.add((i + k) % 3 === 0 ? 'metal_rust_prop' : 'gold', wheel, M(wx, 0.87, wz), { masks: [0.8, 0.4, 0.2] });
      }
    }
  }
}

/* ============================================================= chaityas == */
/** A small white chaitya: plinth, step, dome, gilt harmika and spire. */
function chaitya(A, x, y, z, s = 1, ry = 0) {
  const k = (g) => A.cache(g[0], g[1]);
  A.add('plaster_white', BOX(A), M(x, y + 0.25 * s, z, ry, 1.6 * s, 0.5 * s, 1.6 * s), { masks: [0.5, 0.7, 0.4] });
  A.add('plaster_cream', BOX(A), M(x, y + 0.52 * s, z, ry, 1.7 * s, 0.06 * s, 1.7 * s), { masks: [0.6, 0.5, 0.2] });
  A.add('plaster_white', BOX(A), M(x, y + 0.72 * s, z, ry, 1.2 * s, 0.36 * s, 1.2 * s), { masks: [0.5, 0.7, 0.4] });
  A.add('dome_lime', k(['boudha:chaitya_dome', () => new THREE.SphereGeometry(0.6, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.56)]), M(x, y + 0.98 * s, z, ry, s, s, s), {
    masks: [0.5, 0.6, 0.3],
  });
  A.add('gold', BOX_FINE(A), M(x, y + 1.66 * s, z, ry, 0.34 * s, 0.26 * s, 0.34 * s), { masks: [0.7, 0.4, 0.2] });
  A.add('gold', k(['boudha:chaitya_spire', () => new THREE.ConeGeometry(0.17, 0.7, 12)]), M(x, y + 2.14 * s, z, ry, s, s, s), { masks: [0.8, 0.3, 0.1] });
  A.add('gold', k(['boudha:chaitya_tip', () => new THREE.SphereGeometry(0.07, 8, 6)]), M(x, y + 2.52 * s, z, ry, s, s, s), { masks: [0.8, 0.3, 0.1] });
  A.box('concrete', x, y + 0.25 * s, z, 1.6 * s, 0.5 * s, 1.6 * s, ry);
  A.box('concrete', x, y + 1.1 * s, z, 1.1 * s, 1.2 * s, 1.1 * s, ry);
}

function chaityas(A) {
  // on the first terrace, one at each corner
  const t1 = TERRACES[0];
  const c = STEP_B * t1.half - 1.7;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) chaitya(A, sx * c, t1.h, sz * c, 1.15);
  // a pair flanking each gate, inside the wall
  const step = (Math.PI * 2) / WALL_SEGS;
  const d = WALL_R * Math.cos(step / 2) - WALL_T / 2 - 1.3;
  for (let side = 0; side < 4; side++) {
    const ry = (side * Math.PI) / 2;
    const ox = Math.sin(ry);
    const oz = Math.cos(ry);
    for (const s of [-1, 1]) chaitya(A, ox * d + Math.cos(ry) * s * 4.0, 0, oz * d - Math.sin(ry) * s * 4.0, 1.3, ry);
  }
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
function flags(A, rng, top) {
  const y0 = top.spireTop - 0.3; // from just under the cloth drum
  // long lines out to the rooftops of the ring
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.08;
    const r = PLAZA_R + 0.4;
    const end = [Math.cos(a) * r, 7.6 + (i % 3) * 0.6, Math.sin(a) * r];
    prayerFlags(A, rng, [Math.cos(a) * 0.9, y0, Math.sin(a) * 0.9], end, 2.2, { pitch: 0.55, w: 0.3, h: 0.36 });
  }
  // and a steeper set down to the finials of the outer wall
  const m = 16;
  for (let i = 0; i < m; i++) {
    const a = ((i + 0.5) / m) * Math.PI * 2;
    const r = WALL_R - 0.3;
    const end = [Math.cos(a) * r, WALL_H + 0.55, Math.sin(a) * r];
    prayerFlags(A, rng, [Math.cos(a) * 0.8, y0 - 0.4, Math.sin(a) * 0.8], end, 1.4, { pitch: 0.5, w: 0.28, h: 0.34 });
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
    const r = 31;
    put('stall', Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a + Math.PI, { w: 2.3, h: 1.0, d: 1.1, s: 'wood' });
  }
  // sandbag positions on the kora
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const r = 27;
    sandbagWall(A, rng, Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a, 3.0, 3, 0);
  }
  // barriers in the courtyard between the wall and the first terrace
  for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2 + 0.42;
    const r = 22;
    put('jersey', Math.cos(a) * r, Math.sin(a) * r, Math.PI / 2 - a + Math.PI / 2, { w: 0.62, h: 0.92, d: 1.9 });
  }
  // crates, barrels and a burnt-out car
  const crates = [[26, 6], [-8, 27], [-27, -4], [10, -26], [20, 20], [-19, -21]];
  for (const [x, z] of crates) {
    put('crate_a', x, z, rng.float() * 6.28, { w: 0.62, h: 0.62, d: 0.62, s: 'wood' });
    put('crate_b', x + 0.8, z + 0.3, rng.float() * 6.28, { w: 0.62, h: 0.62, d: 0.62, s: 'wood' });
    put('barrel_rust', x - 0.7, z + 0.6, 0, { w: 0.6, h: 0.9, d: 0.6, s: 'metal' });
  }
  if (A.has('wreck')) put('wreck', -26, 13, 0.6, { w: 4.2, h: 1.4, d: 1.9, s: 'metal' });
  // pipal trees on chautara platforms, and butter-lamp racks inside the gates
  for (const [x, z] of [[24, -14], [-23, 16], [5, 31]]) pipalTree(A, rng, x, z, 0.95, 0);
  const step = (Math.PI * 2) / WALL_SEGS;
  const d = WALL_R * Math.cos(step / 2) - WALL_T / 2 - 1.0;
  for (let s = 0; s < 4; s++) {
    const ry = (s * Math.PI) / 2;
    const x = Math.sin(ry) * d + Math.cos(ry) * 6.6;
    const z = Math.cos(ry) * d - Math.sin(ry) * 6.6;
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
