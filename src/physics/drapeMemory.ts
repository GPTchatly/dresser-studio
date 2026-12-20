// NEW (body sizes stage 2): drape memory. A finished drape is kept in this browser under the exact NeDO input
// that produced it (PLAN-body-sizes.md §6), so going back to a size, fabric or pattern already draped shows it
// at once. The key is a hash of the whole scene the engine would receive: cloth, seams, starting arrangement,
// fabric physics, wind, mesh quality and the collision body. Any change to one of them stops the drape matching.
import type { NedoScene } from './nedoProtocol';
import { ENGINE_IDENTITY } from '../engine/identity';

export const DRAPE_DATABASE = 'dresser-drapes';
const DRAPE_STORE = 'drapes';
/** At most this many drapes are kept; the least recently used goes first. About 60 KB each for a dress at precise.
 *  UPDATED (multi-pattern): 48 → 120, as patterns × sizes fill 48 quickly (about 7 MB at most). */
export const DRAPE_LIMIT = 120;
/** Part of every key. Raise it when something outside the scene changes how a scene drapes, to retire old drapes. */
const KEY_VERSION = 'dresser-drape-1';

export interface RememberedDrape {
  key: string;
  /** Cloth positions, metres, in the scene's vertex order. */
  positions: Float32Array;
  /** Simulated seconds the drape took. */
  simTime: number;
  /** False when Drape sizes… stopped it at its time limit before NeDO reported it settled. */
  settled: boolean;
  /** The size it was draped on ('custom' for your own body). Shown only; the key decides what matches. */
  size: string;
  /** NEW (multi-pattern): the name of the pattern draped, for display only. Absent in older drapes. */
  pattern?: string;
  savedAt: number;
  usedAt: number;
}
export type NewDrape = Omit<RememberedDrape, 'savedAt' | 'usedAt'>;
/** Where drapes are kept: IndexedDB in the browser, a Map in tests. */
export interface DrapeBackend {
  get(key: string): Promise<RememberedDrape | undefined>;
  put(drape: RememberedDrape): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** Every drape's key and last use, without its positions. */
  list(): Promise<Array<{ key: string; usedAt: number }>>;
  clear(): Promise<void>;
}
export interface DrapeMemory {
  /** The drape stored under this key, marked as just used; null when there is none or it cannot be read. */
  find(key: string): Promise<RememberedDrape | null>;
  /** Keeps a drape, then forgets the least recently used ones beyond the limit. */
  remember(drape: NewDrape): Promise<void>;
  count(): Promise<number>;
  forget(): Promise<void>;
}

// Two independent 32-bit mixes over the scene's numbers as float32 bits: a 64-bit key.
class SceneHash {
  private a = 0x811c9dc5; private b = 0x2545f491;
  private readonly float = new Float32Array(1); private readonly bits = new Int32Array(this.float.buffer);
  word(value: number): void {
    this.a = Math.imul(this.a ^ value, 0x01000193);
    this.b = Math.imul(this.b ^ value, 0x5bd1e995); this.b ^= this.b >>> 13;
  }
  floats(values: ArrayLike<number>): void { this.word(values.length); for (let at = 0; at < values.length; at++) { this.float[0] = values[at]; this.word(this.bits[0]); } }
  integers(values: ArrayLike<number>): void { this.word(values.length); for (let at = 0; at < values.length; at++) this.word(values[at] | 0); }
  text(value: string): void { this.word(value.length); for (let at = 0; at < value.length; at++) this.word(value.charCodeAt(at)); }
  digest(): string { return (this.a >>> 0).toString(16).padStart(8, '0') + (this.b >>> 0).toString(16).padStart(8, '0'); }
}

/**
 * The key of the drape this scene produces. Equal scenes give equal keys; any changed number gives another.
 * ONLINE: the key also names the engine that drapes (library commit, the hash of the engine
 * source with its patches, weights, precision; src/engine/identity.ts), so a drape made by one engine build is never
 * shown by another. The page passes pageEngineIdentity(), which keeps the local CUDA engine's drapes apart in development.
 */
export function drapeKey(scene: NedoScene, engine: string = ENGINE_IDENTITY): string {
  const hash = new SceneHash();
  hash.text(KEY_VERSION); hash.text(engine); hash.text(scene.quality);
  hash.floats(scene.rest); hash.floats(scene.positions); hash.integers(scene.triangles);
  hash.integers(scene.stitches); hash.floats(scene.stitchRatios);
  hash.integers(scene.pins); hash.floats(scene.pinTargets);
  hash.text(JSON.stringify(scene.fabric)); hash.floats([scene.windStrength]);
  hash.integers(scene.assemblyAnchors); hash.integers(scene.assemblyHold);
  hash.floats(scene.body.positions); hash.integers(scene.body.triangles);
  hash.text(JSON.stringify(scene.pieces));
  return hash.digest();
}

/**
 * The scene of a live session that continues a remembered drape: the cloth starts where the drape ended, with no
 * assembly support (the engine then starts in "draping"). Each group of sewn vertices is moved to its centre
 * first: in a finished drape they lie a few hundredths of a millimetre apart, and NeDO's starting check refuses
 * the seams' neighbouring triangles as overlapping unless the sewn points coincide. 2026-12-10, the sample project at
 * precise: the snap moved points by 0.04 mm at most; the live session settled within 3 s, moving the cloth by
 * under 0.7 mm (motion-spike/drape-memory).
 */
export function sceneFromDrape(scene: NedoScene, drape: Float32Array): NedoScene {
  const count = scene.positions.length / 3;
  if (drape.length !== scene.positions.length) throw new Error('This remembered drape belongs to another garment mesh.');
  const parent = Int32Array.from({ length: count }, (_, vertex) => vertex);
  const root = (vertex: number): number => { while (parent[vertex] !== vertex) { parent[vertex] = parent[parent[vertex]]; vertex = parent[vertex]; } return vertex; };
  for (let at = 0; at < scene.stitches.length; at += 3) {
    // Only vertex-to-vertex seams (ratio 0 or 1) share a point; the editor writes no others.
    const ratio = scene.stitchRatios[at / 3], partner = ratio === 1 ? scene.stitches[at + 2] : scene.stitches[at + 1];
    if (ratio !== 0 && ratio !== 1) continue;
    const a = root(scene.stitches[at]), b = root(partner);
    if (a !== b) parent[a] = b;
  }
  const sums = new Float64Array(count * 4);
  for (let vertex = 0; vertex < count; vertex++) {
    const group = root(vertex) * 4;
    sums[group] += drape[vertex * 3]; sums[group + 1] += drape[vertex * 3 + 1]; sums[group + 2] += drape[vertex * 3 + 2]; sums[group + 3] += 1;
  }
  const positions = new Array<number>(count * 3);
  for (let vertex = 0; vertex < count; vertex++) {
    const group = root(vertex) * 4, members = sums[group + 3];
    // Rounded to float32, as the engine reads it, so sewn points stay exactly equal.
    for (let axis = 0; axis < 3; axis++) positions[vertex * 3 + axis] = Math.fround(members > 1 ? sums[group + axis] / members : drape[vertex * 3 + axis]);
  }
  return { ...scene, positions, assemblyAnchors: [], assemblyHold: [],
    pinTargets: scene.pins.flatMap((vertex) => positions.slice(vertex * 3, vertex * 3 + 3)) };
}

function validDrape(value: unknown, key: string): value is RememberedDrape {
  if (!value || typeof value !== 'object') return false;
  const drape = value as Partial<RememberedDrape>;
  return drape.key === key && drape.positions instanceof Float32Array && drape.positions.length % 3 === 0 && drape.positions.every(Number.isFinite)
    && typeof drape.simTime === 'number' && Number.isFinite(drape.simTime) && drape.simTime >= 0 && typeof drape.settled === 'boolean';
}

export function createDrapeMemory(backend: DrapeBackend, limit = DRAPE_LIMIT, now: () => number = Date.now): DrapeMemory {
  return {
    async find(key) {
      let found: unknown;
      try { found = await backend.get(key); } catch { return null; }
      if (!validDrape(found, key)) return null;
      const used = { ...found, usedAt: now() };
      // Marking it used must not hold up showing it.
      void backend.put(used).catch(() => undefined);
      return used;
    },
    async remember(drape) {
      const time = now();
      await backend.put({ ...drape, positions: Float32Array.from(drape.positions), savedAt: time, usedAt: time });
      const all = await backend.list();
      if (all.length <= limit) return;
      const oldest = all.filter((entry) => entry.key !== drape.key).sort((a, b) => a.usedAt - b.usedAt).slice(0, all.length - limit);
      await backend.remove(oldest.map((entry) => entry.key));
    },
    async count() { return (await backend.list()).length; },
    async forget() { await backend.clear(); },
  };
}

/** IndexedDB `dresser-drapes`, one record per drape, with an index on last use for forgetting the oldest. */
export function indexedDrapeBackend(): DrapeBackend {
  let opened: Promise<IDBDatabase> | null = null;
  const database = (): Promise<IDBDatabase> => {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('This browser cannot remember drapes.'));
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DRAPE_DATABASE, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DRAPE_STORE)) db.createObjectStore(DRAPE_STORE, { keyPath: 'key' }).createIndex('usedAt', 'usedAt');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('The drape memory could not be opened.'));
    }).catch((error: unknown) => { opened = null; throw error; });
    return opened;
  };
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> => {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(DRAPE_STORE, mode);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error('The drape memory could not be read.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('The drape memory is full or unavailable.'));
      work(transaction.objectStore(DRAPE_STORE), (value) => { result = value; });
    });
  };
  return {
    get: (key) => run<RememberedDrape | undefined>('readonly', (store, done) => { const request = store.get(key); request.onsuccess = () => done(request.result as RememberedDrape | undefined); }),
    put: (drape) => run<void>('readwrite', (store) => { store.put(drape); }),
    remove: (keys) => run<void>('readwrite', (store) => { for (const key of keys) store.delete(key); }),
    list: () => run<Array<{ key: string; usedAt: number }>>('readonly', (store, done) => {
      const entries: Array<{ key: string; usedAt: number }> = [];
      const request = store.index('usedAt').openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { done(entries); return; }
        entries.push({ key: String(cursor.primaryKey), usedAt: Number(cursor.key) }); cursor.continue();
      };
    }),
    clear: () => run<void>('readwrite', (store) => { store.clear(); }),
  };
}

/** NEW (multi-pattern): drapes kept in a Map, for this page only (paused drapes of patterns switched away from; tests). */
export function mapDrapeBackend(): DrapeBackend {
  const records = new Map<string, RememberedDrape>();
  return {
    get: async (key) => records.get(key), put: async (drape) => { records.set(drape.key, drape); },
    remove: async (keys) => { for (const key of keys) records.delete(key); },
    list: async () => [...records.values()].map(({ key, usedAt }) => ({ key, usedAt })), clear: async () => records.clear(),
  };
}

/** The browser's drape memory. */
export const drapeMemory: DrapeMemory = createDrapeMemory(indexedDrapeBackend());
