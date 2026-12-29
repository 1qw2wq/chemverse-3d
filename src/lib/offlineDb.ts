/**
 * ChemVerse 3D — Offline-First IndexedDB Persistence Layer
 * Uses `idb` for typed storage of lab benches, 3D replay captures,
 * optional GLB asset packs, and cached PubChem-enriched reagent catalogs.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Reagent, ReplayKeyframe, VesselState } from '@/engine/types';

export interface SavedBenchRecord {
  id: string;
  name: string;
  description?: string;
  updatedAt: number;
  lighting?: string;
  vessels: VesselState[];
  equipment?: Record<string, unknown>;
  sandbox?: Record<string, unknown>;
}

export interface SavedReplayRecord {
  id: string;
  name: string;
  createdAt: number;
  durationSec: number;
  keyframeCount: number;
  eventTags: string[];
  keyframes: ReplayKeyframe[];
}

export interface AssetPackRecord {
  id: string;
  pack: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  cachedAt: number;
  blob: Blob;
}

export interface ReagentCacheRecord {
  id: string;
  updatedAt: number;
  source: string;
  reagents: Reagent[];
}

interface ChemVerseDBSchema extends DBSchema {
  benches: {
    key: string;
    value: SavedBenchRecord;
    indexes: { 'by-updated': number };
  };
  replays: {
    key: string;
    value: SavedReplayRecord;
    indexes: { 'by-created': number };
  };
  assetPacks: {
    key: string;
    value: AssetPackRecord;
    indexes: { 'by-pack': string };
  };
  reagentCache: {
    key: string;
    value: ReagentCacheRecord;
  };
  meta: {
    key: string;
    value: { key: string; value: unknown; updatedAt: number };
  };
}

const DB_NAME = 'chemverse-3d-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<ChemVerseDBSchema>> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function getOfflineDb(): Promise<IDBPDatabase<ChemVerseDBSchema> | null> {
  if (!isIndexedDbSupported()) return null;
  if (!dbPromise) {
    dbPromise = openDB<ChemVerseDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('benches')) {
          const benches = db.createObjectStore('benches', { keyPath: 'id' });
          benches.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('replays')) {
          const replays = db.createObjectStore('replays', { keyPath: 'id' });
          replays.createIndex('by-created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('assetPacks')) {
          const assets = db.createObjectStore('assetPacks', { keyPath: 'id' });
          assets.createIndex('by-pack', 'pack');
        }
        if (!db.objectStoreNames.contains('reagentCache')) {
          db.createObjectStore('reagentCache', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      },
    }).catch((err) => {
      console.warn('[offlineDb] Failed to open IndexedDB:', err);
      dbPromise = null;
      throw err;
    });
  }
  try {
    return await dbPromise;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Saved Benches
// ---------------------------------------------------------------------------

export async function saveBench(bench: SavedBenchRecord): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.put('benches', { ...bench, updatedAt: bench.updatedAt || Date.now() });
}

export async function loadBench(id: string): Promise<SavedBenchRecord | undefined> {
  const db = await getOfflineDb();
  if (!db) return undefined;
  return db.get('benches', id);
}

export async function listBenches(): Promise<SavedBenchRecord[]> {
  const db = await getOfflineDb();
  if (!db) return [];
  const all = await db.getAllFromIndex('benches', 'by-updated');
  return all.reverse();
}

export async function deleteBench(id: string): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.delete('benches', id);
}

// ---------------------------------------------------------------------------
// Saved Replay Captures
// ---------------------------------------------------------------------------

export async function saveReplay(replay: SavedReplayRecord): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.put('replays', {
    ...replay,
    createdAt: replay.createdAt || Date.now(),
    keyframeCount: replay.keyframes.length,
  });
}

export async function loadReplay(id: string): Promise<SavedReplayRecord | undefined> {
  const db = await getOfflineDb();
  if (!db) return undefined;
  return db.get('replays', id);
}

export async function listReplays(): Promise<SavedReplayRecord[]> {
  const db = await getOfflineDb();
  if (!db) return [];
  const all = await db.getAllFromIndex('replays', 'by-created');
  return all.reverse();
}

export async function deleteReplay(id: string): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.delete('replays', id);
}

// ---------------------------------------------------------------------------
// Asset Packs (.glb binary cache)
// ---------------------------------------------------------------------------

export async function putAssetBlob(record: AssetPackRecord): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.put('assetPacks', record);
}

export async function getAssetBlob(id: string): Promise<AssetPackRecord | undefined> {
  const db = await getOfflineDb();
  if (!db) return undefined;
  return db.get('assetPacks', id);
}

export async function listAssetRecords(pack?: string): Promise<Array<Omit<AssetPackRecord, 'blob'>>> {
  const db = await getOfflineDb();
  if (!db) return [];
  const rows = pack
    ? await db.getAllFromIndex('assetPacks', 'by-pack', pack)
    : await db.getAll('assetPacks');
  return rows.map(({ blob: _blob, ...meta }) => meta);
}

export async function deleteAssetRecord(id: string): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.delete('assetPacks', id);
}

// ---------------------------------------------------------------------------
// Reagent Cache
// ---------------------------------------------------------------------------

export async function putReagentsCache(
  reagents: Reagent[],
  source = 'local-bundle',
  id = 'default'
): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.put('reagentCache', {
    id,
    updatedAt: Date.now(),
    source,
    reagents,
  });
}

export async function getReagentsCache(id = 'default'): Promise<ReagentCacheRecord | undefined> {
  const db = await getOfflineDb();
  if (!db) return undefined;
  return db.get('reagentCache', id);
}

// ---------------------------------------------------------------------------
// Meta & Storage Helpers
// ---------------------------------------------------------------------------

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await db.put('meta', { key, value, updatedAt: Date.now() });
}

export async function getMeta<T = unknown>(key: string): Promise<T | undefined> {
  const db = await getOfflineDb();
  if (!db) return undefined;
  const row = await db.get('meta', key);
  return row?.value as T | undefined;
}

export interface StorageSummary {
  usageBytes: number;
  quotaBytes: number;
  benchCount: number;
  replayCount: number;
  assetCount: number;
  assetBytes: number;
  reagentCount: number;
}

export async function getStorageSummary(): Promise<StorageSummary> {
  let usageBytes = 0;
  let quotaBytes = 0;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    } catch {
      // Ignore estimate errors in restricted contexts
    }
  }

  const db = await getOfflineDb();
  if (!db) {
    return {
      usageBytes,
      quotaBytes,
      benchCount: 0,
      replayCount: 0,
      assetCount: 0,
      assetBytes: 0,
      reagentCount: 0,
    };
  }

  const [benches, replays, assets, reagentRec] = await Promise.all([
    db.count('benches'),
    db.count('replays'),
    db.getAll('assetPacks'),
    db.get('reagentCache', 'default'),
  ]);

  const assetBytes = assets.reduce((sum, item) => sum + (item.sizeBytes || item.blob.size || 0), 0);

  return {
    usageBytes,
    quotaBytes,
    benchCount: benches,
    replayCount: replays,
    assetCount: assets.length,
    assetBytes,
    reagentCount: reagentRec?.reagents.length ?? 0,
  };
}

export async function clearAllOfflineData(): Promise<void> {
  const db = await getOfflineDb();
  if (!db) return;
  await Promise.all([
    db.clear('benches'),
    db.clear('replays'),
    db.clear('assetPacks'),
    db.clear('reagentCache'),
    db.clear('meta'),
  ]);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** exp;
  return `${val < 10 && exp > 0 ? val.toFixed(1) : Math.round(val)} ${units[exp]}`;
}
