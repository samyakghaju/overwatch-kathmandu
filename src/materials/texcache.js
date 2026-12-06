/**
 * Persistent cache for procedurally baked textures.
 *
 * Every surface in the game is generated at load time: the forge compiles a
 * bake shader per surface and renders its albedo / normal / ORM maps, and the
 * AI bakes its uniforms on the CPU. That was ~15-20 s of every boot, and on
 * Windows most of it is the bake-shader compiles, not the bakes themselves.
 *
 * The bytes only depend on the bake inputs, so they are saved to IndexedDB the
 * first time and handed back on every later load:
 *
 *   await loadTexCache(name)   before the engine boots — pulls every entry of
 *                              this database into memory (lookups are sync,
 *                              because the bake call sites are)
 *   getTex(key)                the cached record, or undefined
 *   putTex(key, record)        remember a fresh bake; written in the background
 *
 * Keys carry a hash of the generating source, so editing a surface's GLSL or a
 * bake function invalidates exactly that entry. Anything going wrong here
 * (private mode, quota, blocked IndexedDB) just means "no cache": the game
 * bakes as before.
 */

const DB_VERSION = 1;
const STORE = 'tex';
/** Bump to throw away every cached texture (e.g. after a pipeline change). */
export const TEX_CACHE_VERSION = 3;

const mem = new Map();
const pending = new Map();
let dbName = null;
let flushTimer = 0;
let enabled = true;

/** FNV-1a over a string: a cheap, stable content hash for cache keys. */
export function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Load every cached texture for this quality preset into memory.
 * Separate databases per preset, because texture sizes differ per preset and
 * there is no point reading 1K maps on Potato.
 */
export async function loadTexCache(name = 'default') {
  dbName = `ow-texcache-v${TEX_CACHE_VERSION}-${name}`;
  const t0 = performance.now();
  try {
    const db = await open();
    const [keys, vals] = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const st = tx.objectStore(STORE);
      const k = st.getAllKeys();
      const v = st.getAll();
      tx.oncomplete = () => resolve([k.result, v.result]);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    for (let i = 0; i < keys.length; i++) mem.set(keys[i], vals[i]);
    console.info(`[texcache] ${keys.length} cached textures in ${(performance.now() - t0).toFixed(0)}ms`);
  } catch (err) {
    enabled = false;
    console.info('[texcache] unavailable, baking everything:', err?.message ?? err);
  }
  return mem.size;
}

export function getTex(key) {
  return enabled ? mem.get(key) : undefined;
}

export function putTex(key, record) {
  if (!enabled || !dbName) return;
  mem.set(key, record);
  pending.set(key, record);
  // Write after boot settles; one transaction for the lot.
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 4000);
}

async function flush() {
  if (!pending.size) return;
  const batch = [...pending];
  pending.clear();
  try {
    const db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      for (const [k, v] of batch) st.put(v, k);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    console.info(`[texcache] saved ${batch.length} textures`);
  } catch (err) {
    console.info('[texcache] save failed:', err?.message ?? err);
  }
}

/** Remove every cached texture database (all presets). */
export async function clearTexCache() {
  mem.clear();
  pending.clear();
  try {
    const list = (await indexedDB.databases?.()) ?? [];
    await Promise.all(
      list
        .filter((d) => d.name?.startsWith('ow-texcache-'))
        .map((d) => new Promise((r) => {
          const req = indexedDB.deleteDatabase(d.name);
          req.onsuccess = req.onerror = req.onblocked = () => r();
        }))
    );
  } catch {}
}
