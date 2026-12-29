#!/usr/bin/env tsx
/**
 * ChemVerse 3D — Online 3D Model Fetcher & GLTF Optimizer
 *
 * Searches Sketchfab API v3 and Poly Pizza for CC0 / CC-BY lab equipment &
 * glassware models, downloads GLB files, optimizes them via @gltf-transform/cli
 * (Draco mesh compression + WebP textures), and updates public/models/manifest.json.
 *
 * Environment variables (optional for dry-run):
 *   SKETCHFAB_TOKEN     — Sketchfab API v3 OAuth/Personal token
 *   POLY_PIZZA_API_KEY  — Poly Pizza API v1.1 key
 *
 * Usage:
 *   npx tsx tools/fetch-online-models.ts --dry-run
 *   npx tsx tools/fetch-online-models.ts --source polypizza --query "beaker" --limit 5
 *   npx tsx tools/fetch-online-models.ts --source all --query "microscope" --limit 3
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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

interface CliOptions {
  dryRun: boolean;
  source: 'sketchfab' | 'polypizza' | 'all';
  query: string;
  limit: number;
  category: ModelManifestEntry['category'];
  outDir: string;
  manifestPath: string;
  skipOptimize: boolean;
}

interface CandidateModel {
  id: string;
  name: string;
  author: string;
  license: string;
  source: 'sketchfab' | 'polypizza';
  sourceUrl: string;
  downloadUrl: string;
  triangleCount: number;
}

const DEFAULT_OUT_DIR = path.resolve(process.cwd(), 'public/models');
const DEFAULT_MANIFEST = path.join(DEFAULT_OUT_DIR, 'manifest.json');
const ALLOWED_LICENSES = ['cc0', 'cc-by', 'cc by', 'public domain', 'attribution'];

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    source: 'all',
    query: 'chemistry laboratory glassware',
    limit: 5,
    category: 'equipment',
    outDir: DEFAULT_OUT_DIR,
    manifestPath: DEFAULT_MANIFEST,
    skipOptimize: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--skip-optimize') opts.skipOptimize = true;
    else if (arg === '--source' && argv[i + 1]) {
      const s = argv[++i]!.toLowerCase();
      if (s === 'sketchfab' || s === 'polypizza' || s === 'all') opts.source = s;
    } else if (arg === '--query' && argv[i + 1]) opts.query = argv[++i]!;
    else if (arg === '--limit' && argv[i + 1]) opts.limit = Math.max(1, Number(argv[++i]) || 5);
    else if (arg === '--category' && argv[i + 1]) {
      const c = argv[++i]!;
      if (c === 'glassware' || c === 'equipment' || c === 'electronics' || c === 'bio') {
        opts.category = c;
      }
    } else if (arg === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]!);
    else if (arg === '--manifest' && argv[i + 1]) opts.manifestPath = path.resolve(argv[++i]!);
  }
  return opts;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function isPermissiveLicense(label: string): boolean {
  const norm = label.toLowerCase();
  return ALLOWED_LICENSES.some((ok) => norm.includes(ok));
}

async function searchSketchfab(query: string, limit: number): Promise<CandidateModel[]> {
  const token = process.env.SKETCHFAB_TOKEN;
  const params = new URLSearchParams({
    type: 'models',
    q: query,
    downloadable: 'true',
    license: 'cc0',
    count: String(Math.min(limit, 24)),
    sort_by: '-likeCount',
  });
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Token ${token}`;

  const res = await fetch(`https://api.sketchfab.com/v3/search?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Sketchfab search failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      uid: string;
      name: string;
      faceCount?: number;
      viewerUrl?: string;
      license?: { label?: string; slug?: string };
      user?: { displayName?: string; username?: string };
    }>;
  };

  const out: CandidateModel[] = [];
  for (const item of data.results ?? []) {
    const license = item.license?.label ?? item.license?.slug ?? 'CC0';
    if (!isPermissiveLicense(license)) continue;
    out.push({
      id: `sf_${slugify(item.name)}_${item.uid.slice(0, 6)}`,
      name: item.name,
      author: item.user?.displayName ?? item.user?.username ?? 'Unknown',
      license,
      source: 'sketchfab',
      sourceUrl: item.viewerUrl ?? `https://sketchfab.com/3d-models/${item.uid}`,
      downloadUrl: `https://api.sketchfab.com/v3/models/${item.uid}/download`,
      triangleCount: item.faceCount ?? 0,
    });
  }
  return out.slice(0, limit);
}

async function searchPolyPizza(query: string, limit: number): Promise<CandidateModel[]> {
  const apiKey = process.env.POLY_PIZZA_API_KEY;
  if (!apiKey) {
    console.warn('[fetch-models] POLY_PIZZA_API_KEY not set — skipping live Poly Pizza request.');
    return [];
  }
  const url = `https://api.poly.pizza/v1.1/search/${encodeURIComponent(query)}?Limit=${Math.min(limit, 32)}`;
  const res = await fetch(url, {
    headers: { 'X-Auth-Token': apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Poly Pizza search failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    results?: Array<{
      ID?: string;
      Title?: string;
      Creator?: { Username?: string };
      Licence?: string;
      Download?: string;
      TriCount?: number;
    }>;
  };

  const out: CandidateModel[] = [];
  for (const item of data.results ?? []) {
    const license = item.Licence ?? 'CC-BY';
    if (!isPermissiveLicense(license) || !item.Download || !item.ID) continue;
    out.push({
      id: `pp_${slugify(item.Title ?? item.ID)}_${item.ID.slice(0, 6)}`,
      name: item.Title ?? item.ID,
      author: item.Creator?.Username ?? 'Poly Pizza Creator',
      license,
      source: 'polypizza',
      sourceUrl: `https://poly.pizza/m/${item.ID}`,
      downloadUrl: item.Download,
      triangleCount: item.TriCount ?? 0,
    });
  }
  return out.slice(0, limit);
}

async function resolveDownloadUrl(candidate: CandidateModel): Promise<string> {
  if (candidate.source !== 'sketchfab') return candidate.downloadUrl;
  const token = process.env.SKETCHFAB_TOKEN;
  if (!token) {
    throw new Error('SKETCHFAB_TOKEN is required to download Sketchfab GLB archives.');
  }
  const res = await fetch(candidate.downloadUrl, {
    headers: { Authorization: `Token ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Sketchfab download endpoint failed: HTTP ${res.status}`);
  const data = (await res.json()) as { glb?: { url?: string }; gltf?: { url?: string } };
  const resolved = data.glb?.url ?? data.gltf?.url;
  if (!resolved) throw new Error(`No downloadable GLB URL returned for ${candidate.id}`);
  return resolved;
}

async function optimizeGlb(inputPath: string, outputPath: string): Promise<void> {
  const cliBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  await execFileAsync(
    cliBin,
    [
      'gltf-transform',
      'optimize',
      inputPath,
      outputPath,
      '--compress',
      'draco',
      '--texture-compress',
      'webp',
      '--texture-size',
      '1024',
    ],
    { timeout: 120000 }
  );
}

async function loadManifest(manifestPath: string): Promise<ModelManifest> {
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    return JSON.parse(raw) as ModelManifest;
  } catch {
    return {
      version: '1.0.0',
      updatedAt: new Date().toISOString(),
      models: [],
    };
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  console.log(
    `[fetch-models] source=${opts.source} query="${opts.query}" limit=${opts.limit} dryRun=${opts.dryRun}`
  );

  const manifest = await loadManifest(opts.manifestPath);
  if (opts.dryRun) {
    console.log(
      `[fetch-models] Dry run: manifest has ${manifest.models.length} models at ${opts.manifestPath}`
    );
    console.log(
      `[fetch-models] Tokens configured: SKETCHFAB_TOKEN=${Boolean(process.env.SKETCHFAB_TOKEN)}, POLY_PIZZA_API_KEY=${Boolean(process.env.POLY_PIZZA_API_KEY)}`
    );
    console.log(
      '[fetch-models] Optimizer command: npx gltf-transform optimize <in.glb> <out.glb> --compress draco --texture-compress webp --texture-size 1024'
    );
    return;
  }

  const candidates: CandidateModel[] = [];
  if (opts.source === 'sketchfab' || opts.source === 'all') {
    try {
      candidates.push(...(await searchSketchfab(opts.query, opts.limit)));
    } catch (err) {
      console.warn('[fetch-models] Sketchfab warning:', err instanceof Error ? err.message : err);
    }
  }
  if (opts.source === 'polypizza' || opts.source === 'all') {
    try {
      candidates.push(...(await searchPolyPizza(opts.query, opts.limit)));
    } catch (err) {
      console.warn('[fetch-models] Poly Pizza warning:', err instanceof Error ? err.message : err);
    }
  }

  if (candidates.length === 0) {
    console.log('[fetch-models] No downloadable CC0/CC-BY candidates found.');
    return;
  }

  await fs.mkdir(opts.outDir, { recursive: true });
  const existingById = new Map(manifest.models.map((m) => [m.id, m]));
  let savedCount = 0;

  for (const cand of candidates) {
    try {
      const url = await resolveDownloadUrl(cand);
      const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());

      const rawPath = path.join(opts.outDir, `${cand.id}.raw.glb`);
      const finalPath = path.join(opts.outDir, `${cand.id}.glb`);
      await fs.writeFile(rawPath, buf);

      if (!opts.skipOptimize) {
        try {
          await optimizeGlb(rawPath, finalPath);
          await fs.unlink(rawPath).catch(() => undefined);
        } catch (optErr) {
          console.warn(
            `[fetch-models] Optimize fallback for ${cand.id}:`,
            optErr instanceof Error ? optErr.message : optErr
          );
          await fs.rename(rawPath, finalPath);
        }
      } else {
        await fs.rename(rawPath, finalPath);
      }

      const stat = await fs.stat(finalPath);
      existingById.set(cand.id, {
        id: cand.id,
        name: cand.name,
        category: opts.category,
        url: `/models/${cand.id}.glb`,
        fallback: `procedural:${opts.category}`,
        license: cand.license,
        source: cand.source,
        author: cand.author,
        sourceUrl: cand.sourceUrl,
        triangleCount: cand.triangleCount,
        sizeBytes: stat.size,
        pack: 'community',
      });
      savedCount++;
      console.log(`[fetch-models] Saved ${cand.id}.glb (${(stat.size / 1024).toFixed(1)} KiB)`);
    } catch (err) {
      console.warn(
        `[fetch-models] Skipped ${cand.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  manifest.models = Array.from(existingById.values());
  manifest.updatedAt = new Date().toISOString();
  await fs.mkdir(path.dirname(opts.manifestPath), { recursive: true });
  await fs.writeFile(opts.manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `[fetch-models] Updated ${opts.manifestPath} (${savedCount} downloaded, ${manifest.models.length} total)`
  );
}

main().catch((err) => {
  console.error('[fetch-models] Fatal error:', err);
  process.exit(1);
});
