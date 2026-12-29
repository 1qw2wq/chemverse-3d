/**
 * ChemVerse 3D — 3D Asset Registry & Offline GLB Cache
 *
 * Loads optional Draco/WebP-optimized .glb models listed in /models/manifest.json,
 * caches downloaded binaries in IndexedDB via offlineDb, and automatically falls
 * back to procedural Three.js builders when a model is absent, offline, or uncached.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import {
  getAssetBlob,
  listAssetRecords,
  putAssetBlob,
  deleteAssetRecord,
} from '@/lib/offlineDb';

export interface ModelManifestEntry {
  id: string;
  name: string;
  category: 'glassware' | 'equipment' | 'electronics' | 'bio';
  url: string;
  fallback: string;
  license: string;
  source: 'procedural' | 'sketchfab' | 'polypizza' | 'blenderkit';
  author: string;
  sourceUrl?: string;
  triangleCount: number;
  sizeBytes: number;
  pack: 'core' | 'equipment' | 'electro_bio' | 'community';
}

export interface ModelManifest {
  version: string;
  updatedAt: string;
  models: ModelManifestEntry[];
}

export interface LoadedAssetResult {
  id: string;
  object: THREE.Object3D;
  source: 'glb-network' | 'glb-cache' | 'procedural';
  entry?: ModelManifestEntry;
}

export interface PackDownloadProgress {
  pack: string;
  completed: number;
  total: number;
  currentId?: string;
  bytesDownloaded: number;
}

const BASE_URL = import.meta.env.BASE_URL || '/';
const MANIFEST_URL = `${BASE_URL}models/manifest.json`;

class AssetRegistryImpl {
  private manifestPromise: Promise<ModelManifest> | null = null;
  private gltfLoader: GLTFLoader | null = null;
  private dracoLoader: DRACOLoader | null = null;
  private memoryCache = new Map<string, THREE.Group>();
  private inflightLoads = new Map<string, Promise<THREE.Group | null>>();

  private getLoader(): GLTFLoader {
    if (!this.gltfLoader) {
      this.gltfLoader = new GLTFLoader();
      this.dracoLoader = new DRACOLoader();
      // Uses local decoder if present; skips Draco decoding cleanly if unindexed
      this.dracoLoader.setDecoderPath(`${BASE_URL}wasm/draco/`);
      this.gltfLoader.setDRACOLoader(this.dracoLoader);
    }
    return this.gltfLoader;
  }

  async getManifest(forceRefresh = false): Promise<ModelManifest> {
    if (!this.manifestPromise || forceRefresh) {
      this.manifestPromise = fetch(MANIFEST_URL, { cache: 'no-cache' })
        .then(async (res) => {
          if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
          return (await res.json()) as ModelManifest;
        })
        .catch(() => ({
          version: '1.0.0',
          updatedAt: new Date(0).toISOString(),
          models: [],
        }));
    }
    return this.manifestPromise;
  }

  async listEntriesByPack(pack?: string): Promise<ModelManifestEntry[]> {
    const manifest = await this.getManifest();
    return pack ? manifest.models.filter((m) => m.pack === pack) : manifest.models;
  }

  async getCachedAssetIds(pack?: string): Promise<Set<string>> {
    const records = await listAssetRecords(pack);
    return new Set(records.map((r) => r.id));
  }

  private async parseGlbFromBlob(blob: Blob): Promise<THREE.Group> {
    const loader = this.getLoader();
    const arrayBuffer = await blob.arrayBuffer();
    return new Promise<THREE.Group>((resolve, reject) => {
      loader.parse(
        arrayBuffer,
        '',
        (gltf) => {
          resolve(gltf.scene);
        },
        (err) => {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      );
    });
  }

  private cloneScene(scene: THREE.Group): THREE.Group {
    return scene.clone(true);
  }

  /**
   * Loads a model by manifest ID. Returns a cloned GLB group from memory cache,
   * IndexedDB cache, or network — or falls back seamlessly to proceduralFallback().
   */
  async loadModel(
    id: string,
    proceduralFallback: () => THREE.Object3D
  ): Promise<LoadedAssetResult> {
    const cachedMem = this.memoryCache.get(id);
    if (cachedMem) {
      return { id, object: this.cloneScene(cachedMem), source: 'glb-cache' };
    }

    const manifest = await this.getManifest();
    const entry = manifest.models.find((m) => m.id === id);

    // Avoid needless 404 console errors when manifest uses procedural built-in geometry
    if (!entry || (entry.source === 'procedural' && entry.sizeBytes === 0)) {
      return { id, object: proceduralFallback(), source: 'procedural', entry };
    }

    // Check IndexedDB binary cache first
    try {
      const stored = await getAssetBlob(id);
      if (stored && stored.blob.size > 0) {
        const parsed = await this.parseGlbFromBlob(stored.blob);
        this.memoryCache.set(id, parsed);
        return { id, object: this.cloneScene(parsed), source: 'glb-cache', entry };
      }
    } catch {
      // Proceed to network or fallback
    }

    // Deduplicate concurrent network loads
    let loadPromise = this.inflightLoads.get(id);
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const res = await fetch(entry.url);
          if (!res.ok) return null;
          const contentType = res.headers.get('content-type') ?? 'model/gltf-binary';
          // Guard against SPA HTML fallback responses
          if (contentType.includes('text/html')) return null;
          const blob = await res.blob();
          if (blob.size < 12) return null;
          const parsed = await this.parseGlbFromBlob(blob);
          this.memoryCache.set(id, parsed);
          await putAssetBlob({
            id: entry.id,
            pack: entry.pack,
            url: entry.url,
            mimeType: 'model/gltf-binary',
            sizeBytes: blob.size,
            cachedAt: Date.now(),
            blob,
          });
          return parsed;
        } catch {
          return null;
        } finally {
          this.inflightLoads.delete(id);
        }
      })();
      this.inflightLoads.set(id, loadPromise);
    }

    const loaded = await loadPromise;
    if (loaded) {
      return { id, object: this.cloneScene(loaded), source: 'glb-network', entry };
    }

    return { id, object: proceduralFallback(), source: 'procedural', entry };
  }

  /**
   * Prefetches all downloadable GLB assets belonging to a pack into IndexedDB.
   * Procedural-only entries are immediately accounted for as ready.
   */
  async downloadPack(
    pack: string,
    onProgress?: (progress: PackDownloadProgress) => void
  ): Promise<{ downloaded: number; procedural: number; failed: number }> {
    const entries = await this.listEntriesByPack(pack);
    let completed = 0;
    let downloaded = 0;
    let procedural = 0;
    let failed = 0;
    let bytesDownloaded = 0;

    for (const entry of entries) {
      onProgress?.({
        pack,
        completed,
        total: entries.length,
        currentId: entry.id,
        bytesDownloaded,
      });

      if (entry.source === 'procedural' && entry.sizeBytes === 0) {
        procedural++;
        completed++;
        continue;
      }

      try {
        const res = await fetch(entry.url);
        const contentType = res.headers.get('content-type') ?? '';
        if (!res.ok || contentType.includes('text/html')) {
          failed++;
        } else {
          const blob = await res.blob();
          bytesDownloaded += blob.size;
          await putAssetBlob({
            id: entry.id,
            pack: entry.pack,
            url: entry.url,
            mimeType: 'model/gltf-binary',
            sizeBytes: blob.size,
            cachedAt: Date.now(),
            blob,
          });
          downloaded++;
        }
      } catch {
        failed++;
      }
      completed++;
    }

    onProgress?.({
      pack,
      completed: entries.length,
      total: entries.length,
      bytesDownloaded,
    });

    return { downloaded, procedural, failed };
  }

  async evictPack(pack: string): Promise<number> {
    const records = await listAssetRecords(pack);
    for (const rec of records) {
      await deleteAssetRecord(rec.id);
      const cached = this.memoryCache.get(rec.id);
      if (cached) {
        this.disposeObject(cached);
        this.memoryCache.delete(rec.id);
      }
    }
    return records.length;
  }

  disposeObject(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          for (const val of Object.values(mat)) {
            if (val instanceof THREE.Texture) {
              val.dispose();
            }
          }
          mat.dispose();
        }
      }
    });
  }

  disposeAll(): void {
    for (const group of this.memoryCache.values()) {
      this.disposeObject(group);
    }
    this.memoryCache.clear();
    this.dracoLoader?.dispose();
    this.dracoLoader = null;
    this.gltfLoader = null;
  }
}

export const AssetRegistry = new AssetRegistryImpl();
