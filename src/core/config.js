/**
 * Central tuning + quality configuration.
 * Subsystems read from here rather than hardcoding magic numbers, so the
 * quality scaler and the capture harness can drive everything from one place.
 */

export const PHYSICS_HZ = 120;
export const FIXED_DT = 1 / PHYSICS_HZ;
/** Never simulate more than this many physics steps in one frame (spiral-of-death guard). */
export const MAX_SUBSTEPS = 8;

/** Real-world units are metres, seconds, kilograms. */
export const UNITS = {
  gravity: -9.81 * 2.1, // Games use exaggerated gravity; CoD-like feel.
  playerHeight: 1.78,
  playerCrouchHeight: 1.12,
  playerRadius: 0.32,
  eyeOffset: 0.12, // below top of capsule
};

/** Purely decorative props dropped on the low presets (never cover objects). */
const CLUTTER_SMALL = ['litter', 'bottle', 'can', 'pock', 'dust_skirt', 'weeds', 'rebar', 'glass_shards', 'cinder', 'brick_a', 'brick_b', 'rock_a', 'rock_b', 'slab_shard'];
const CLUTTER_ALL = [...CLUTTER_SMALL, 'plank_a', 'plank_b', 'box_card_a', 'box_card_b', 'bucket', 'gas_bottle', 'jerry_can', 'roof_vent', 'sat_dish', 'ac_unit', 'sign_hang'];

export const QUALITY_PRESETS = {
  /** For integrated graphics / old laptops: half-res, no post effects, tiny textures. */
  potato: {
    // perf: props culled past propDist, no prop shadows, physics at 60 Hz
    // REAL low end: no sun shadows at all, no world point lights, no surface
    // relief, no decorative clutter.
    shadows: false,
    worldLights: false,
    liteMaterials: true,
    skipProps: CLUTTER_ALL,
    propDist: 28,
    propShadows: false,
    propChunk: 16,
    physicsHz: 60,
    maxSubsteps: 3,
    renderScale: 0.5,
    maxPixelRatio: 1,
    shadowMapSize: 512,
    cascades: 3,
    shadowDistance: 40,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: false,
    anisotropy: 1,
    particleBudget: 800,
    decalBudget: 32,
  },
  low: {
    shadows: false,
    worldLights: false,
    liteMaterials: true,
    skipProps: CLUTTER_SMALL,
    propDist: 42,
    propShadows: false,
    propChunk: 20,
    physicsHz: 60,
    maxSubsteps: 3,
    renderScale: 0.72,
    maxPixelRatio: 1,
    shadowMapSize: 1024,
    cascades: 3,
    shadowDistance: 60,
    taa: false,
    gtao: false,
    ssr: false,
    volumetrics: false,
    motionBlur: false,
    bloom: true,
    anisotropy: 4,
    particleBudget: 2000,
    decalBudget: 64,
  },
  medium: {
    propDist: 65,
    propChunk: 28,
    maxSubsteps: 4,
    renderScale: 0.85,
    shadowMapSize: 2048,
    cascades: 3,
    shadowDistance: 90,
    taa: true,
    gtao: true,
    ssr: false,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 8,
    particleBudget: 6000,
    decalBudget: 128,
  },
  high: {
    renderScale: 1.0,
    shadowMapSize: 2048,
    cascades: 4,
    shadowDistance: 140,
    taa: true,
    gtao: true,
    ssr: true,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 16,
    particleBudget: 12000,
    decalBudget: 256,
  },
  ultra: {
    renderScale: 1.0,
    shadowMapSize: 4096,
    cascades: 4,
    shadowDistance: 200,
    taa: true,
    gtao: true,
    ssr: true,
    volumetrics: true,
    motionBlur: true,
    bloom: true,
    anisotropy: 16,
    particleBudget: 24000,
    decalBudget: 512,
  },
};

export const DEFAULTS = {
  quality: 'medium',
  fov: 80, // horizontal-ish vertical FOV, CoD default feel
  adsFovScale: 0.72,
  sensitivity: 0.0022,
  adsSensScale: 0.65,
  invertY: false,
  exposure: 1.0,
  /** Capture mode disables anything nondeterministic so screenshots are stable. */
  deterministic: false,
};

export function createConfig(overrides = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  cfg.q = { ...QUALITY_PRESETS[cfg.quality] };
  cfg.setQuality = (name) => {
    if (!QUALITY_PRESETS[name]) throw new Error(`unknown quality preset "${name}"`);
    cfg.quality = name;
    Object.assign(cfg.q, QUALITY_PRESETS[name]);
  };
  return cfg;
}
