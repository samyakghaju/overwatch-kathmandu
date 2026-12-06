/**
 * Player profile + settings, persisted in localStorage.
 *
 *   profile   XP, level, lifetime stats, unlocked / equipped weapon skin
 *   settings  sensitivity, FOV, volumes, crosshair style, key bindings
 *
 * Shared by the main menu (loadout + settings panels), the match system (XP
 * awards) and boot (applies settings before the engine starts).
 */

const PKEY = 'ow.profile';
const SKEY = 'ow.settings';

/* ------------------------------------------------------------- levels -- */
/** XP needed to go from `level` to `level + 1`. */
export function xpForLevel(level) {
  return Math.round(800 * Math.pow(level, 1.25));
}

/** Weapon finishes, unlocked by level. `tint` = linear albedo per material key. */
export const SKINS = [
  { id: 'standard', name: 'Standard Issue', level: 1, swatch: '#3d4250', tint: null },
  {
    id: 'gorkha', name: 'Gorkha Gold', level: 2, swatch: '#c79a3a',
    tint: { alu: [0.55, 0.37, 0.11], alu_fine: [0.42, 0.29, 0.09], polymer: [0.11, 0.08, 0.045], polymer_tan: [0.3, 0.2, 0.08] },
  },
  {
    id: 'snow', name: 'Himalayan Snow', level: 4, swatch: '#dfe3ea',
    tint: { alu: [0.62, 0.64, 0.68], alu_fine: [0.5, 0.52, 0.56], polymer: [0.42, 0.43, 0.47], polymer_tan: [0.55, 0.56, 0.6] },
  },
  {
    id: 'monsoon', name: 'Monsoon Jungle', level: 6, swatch: '#3d5a2a',
    tint: { alu: [0.1, 0.17, 0.07], alu_fine: [0.08, 0.13, 0.06], polymer: [0.07, 0.1, 0.05], polymer_tan: [0.16, 0.2, 0.09] },
  },
  {
    id: 'lali', name: 'Lali Gurans', level: 8, swatch: '#b3262e',
    tint: { alu: [0.42, 0.04, 0.05], alu_fine: [0.3, 0.03, 0.04], polymer: [0.1, 0.025, 0.025], polymer_tan: [0.3, 0.08, 0.06] },
  },
  {
    id: 'lungta', name: 'Lungta Blue', level: 10, swatch: '#2f5fa8',
    tint: { alu: [0.06, 0.14, 0.42], alu_fine: [0.05, 0.1, 0.3], polymer: [0.36, 0.28, 0.05], polymer_tan: [0.4, 0.31, 0.06] },
  },
  {
    id: 'khukuri', name: 'Khukuri Steel', level: 12, swatch: '#1b1c20',
    tint: { alu: [0.035, 0.035, 0.04], alu_fine: [0.05, 0.05, 0.055], polymer: [0.025, 0.022, 0.02], polymer_tan: [0.06, 0.05, 0.04] },
  },
];

const DEFAULT_PROFILE = { xp: 0, level: 1, kills: 0, deaths: 0, headshots: 0, matches: 0, wins: 0, skin: 'standard' };

export function loadProfile() {
  try {
    return { ...DEFAULT_PROFILE, ...JSON.parse(localStorage.getItem(PKEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveProfile(p) {
  try {
    localStorage.setItem(PKEY, JSON.stringify(p));
  } catch {}
}

/** Add XP; returns the levels gained (possibly 0). */
export function addXp(p, amount) {
  p.xp += Math.max(0, Math.round(amount));
  let gained = 0;
  while (p.xp >= xpForLevel(p.level)) {
    p.xp -= xpForLevel(p.level);
    p.level++;
    gained++;
  }
  return gained;
}

export function unlockedSkins(p) {
  return SKINS.filter((s) => s.level <= p.level);
}

export function skinById(id) {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}

/* ----------------------------------------------------------- settings -- */
export const CROSSHAIRS = ['classic', 'dot', 'circle', 'cross'];

export const REBINDABLE = [
  ['forward', 'Move forward'],
  ['back', 'Move back'],
  ['left', 'Move left'],
  ['right', 'Move right'],
  ['jump', 'Jump'],
  ['crouch', 'Crouch / slide'],
  ['sprint', 'Sprint'],
  ['reload', 'Reload'],
  ['grenade', 'Grenade'],
  ['leanLeft', 'Lean left'],
  ['leanRight', 'Lean right'],
  ['use', 'Interact'],
];

const DEFAULT_SETTINGS = {
  sensitivity: 1, // multiplier on the engine's 0.0022 rad/px
  fov: 80,
  master: 0.9,
  music: 0.6,
  crosshair: 'classic',
  binds: {}, // action -> KeyboardEvent.code
};

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SKEY) ?? '{}');
    return { ...DEFAULT_SETTINGS, ...s, binds: { ...(s.binds ?? {}) } };
  } catch {
    return { ...DEFAULT_SETTINGS, binds: {} };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(SKEY, JSON.stringify(s));
  } catch {}
}

/** Pretty label for a KeyboardEvent.code. */
export function keyLabel(code) {
  if (!code) return '—';
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace('ShiftLeft', 'L-Shift')
    .replace('ShiftRight', 'R-Shift')
    .replace('ControlLeft', 'L-Ctrl')
    .replace('ControlRight', 'R-Ctrl')
    .replace('AltLeft', 'L-Alt')
    .replace('Space', 'Space')
    .replace(/^Arrow/, 'Arrow ');
}
