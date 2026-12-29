import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudOff,
  Database,
  Download,
  Film,
  HardDrive,
  RefreshCw,
  Save,
  Trash2,
  Wifi,
  WifiOff,
  X,
  Box,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  clearAllOfflineData,
  deleteBench,
  deleteReplay,
  formatBytes,
  getStorageSummary,
  listBenches,
  listReplays,
  type SavedBenchRecord,
  type SavedReplayRecord,
  type StorageSummary,
} from '@/lib/offlineDb';
import { AssetRegistry, type ModelManifestEntry } from '@/scene/AssetRegistry';
import { cn } from '@/lib/utils';

type SwState = 'dev' | 'registering' | 'ready' | 'update-available' | 'error';

export interface OfflineStatusBadgeProps {
  onClick: () => void;
  className?: string;
}

export interface OfflineManagerProps {
  open: boolean;
  onClose: () => void;
  onLoadBench?: (bench: SavedBenchRecord) => void;
  onLoadReplay?: (replay: SavedReplayRecord) => void;
  onSaveCurrentBench?: (name: string) => Promise<void> | void;
}

let swRegistrationRef: ServiceWorkerRegistration | null = null;
let sharedSwState: SwState = import.meta.env.PROD ? 'registering' : 'dev';
let swInitStarted = false;
const swListeners = new Set<(state: SwState) => void>();

function notifySwListeners(state: SwState): void {
  sharedSwState = state;
  for (const fn of swListeners) fn(state);
}

function initServiceWorkerOnce(): void {
  if (swInitStarted) return;
  swInitStarted = true;
  if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    notifySwListeners('dev');
    return;
  }

  import('workbox-window')
    .then(({ Workbox }) => {
      const baseUrl = import.meta.env.BASE_URL || '/';
      const wb = new Workbox(`${baseUrl}sw.js`, { scope: baseUrl });
      wb.addEventListener('activated', () => {
        notifySwListeners('ready');
      });
      wb.addEventListener('waiting', () => {
        notifySwListeners('update-available');
      });
      wb.register()
        .then((reg) => {
          swRegistrationRef = reg ?? null;
          if (reg?.active) {
            notifySwListeners('ready');
          }
        })
        .catch(() => {
          notifySwListeners('error');
        });
    })
    .catch(() => {
      notifySwListeners('error');
    });
}

function useNetworkOnline(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  return online;
}

function useServiceWorkerState(): SwState {
  const [swState, setSwState] = useState<SwState>(sharedSwState);
  useEffect(() => {
    swListeners.add(setSwState);
    initServiceWorkerOnce();
    return () => {
      swListeners.delete(setSwState);
    };
  }, []);
  return swState;
}

export const OfflineStatusBadge: React.FC<OfflineStatusBadgeProps> = ({ onClick, className }) => {
  const online = useNetworkOnline();
  const swState = useServiceWorkerState();

  const label = !online
    ? 'Offline'
    : swState === 'update-available'
      ? 'Update Ready'
      : swState === 'ready'
        ? 'Offline Ready'
        : 'Local Ready';

  return (
    <button
      type="button"
      onClick={onClick}
      title="Open Offline & Asset Manager"
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-all cursor-pointer backdrop-blur-md',
        !online
          ? 'border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
          : swState === 'update-available'
            ? 'border-violet-500/45 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
            : swState === 'ready'
              ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20'
              : 'border-slate-700/70 bg-slate-900/75 text-slate-300 hover:border-cyan-500/45 hover:text-cyan-200',
        className
      )}
    >
      {online ? (
        <Wifi className="h-3 w-3 shrink-0" />
      ) : (
        <WifiOff className="h-3 w-3 shrink-0" />
      )}
      <span>{label}</span>
    </button>
  );
};

export const OfflineManager: React.FC<OfflineManagerProps> = ({
  open,
  onClose,
  onLoadBench,
  onLoadReplay,
  onSaveCurrentBench,
}) => {
  const online = useNetworkOnline();
  const swState = useServiceWorkerState();

  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [benches, setBenches] = useState<SavedBenchRecord[]>([]);
  const [replays, setReplays] = useState<SavedReplayRecord[]>([]);
  const [manifestEntries, setManifestEntries] = useState<ModelManifestEntry[]>([]);
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set());
  const [benchName, setBenchName] = useState('');
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    const [sum, bList, rList, entries, cached] = await Promise.all([
      getStorageSummary(),
      listBenches(),
      listReplays(),
      AssetRegistry.listEntriesByPack(),
      AssetRegistry.getCachedAssetIds(),
    ]);
    setSummary(sum);
    setBenches(bList);
    setReplays(rList);
    setManifestEntries(entries);
    setCachedIds(cached);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshAll();
  }, [open, refreshAll]);

  if (!open) return null;

  const usagePct =
    summary && summary.quotaBytes > 0
      ? Math.min(100, (summary.usageBytes / summary.quotaBytes) * 100)
      : 0;

  const packNames = Array.from(new Set(manifestEntries.map((m) => m.pack)));
  const packsToShow = packNames.length > 0 ? packNames : ['core', 'equipment'];

  const handleCheckUpdate = async () => {
    if (swRegistrationRef) {
      try {
        await swRegistrationRef.update();
        setStatusNote('Checked Service Worker for updates.');
      } catch {
        setStatusNote('Unable to check for updates right now.');
      }
    } else {
      setStatusNote('Service Worker activates automatically in production PWA builds.');
    }
  };

  const handleDownloadPack = async (pack: string) => {
    setBusyPack(pack);
    setStatusNote(`Syncing "${pack}" asset pack...`);
    try {
      const result = await AssetRegistry.downloadPack(pack);
      setStatusNote(
        `Pack "${pack}": ${result.downloaded} GLB cached, ${result.procedural} built-in procedural${
          result.failed > 0 ? `, ${result.failed} unavailable` : ''
        }.`
      );
      await refreshAll();
    } finally {
      setBusyPack(null);
    }
  };

  const handleEvictPack = async (pack: string) => {
    setBusyPack(pack);
    try {
      const removed = await AssetRegistry.evictPack(pack);
      setStatusNote(`Removed ${removed} cached model(s) from "${pack}".`);
      await refreshAll();
    } finally {
      setBusyPack(null);
    }
  };

  const handleSaveBench = async () => {
    if (!onSaveCurrentBench) return;
    const trimmed = benchName.trim() || `Lab Bench ${new Date().toLocaleTimeString()}`;
    await onSaveCurrentBench(trimmed);
    setBenchName('');
    setStatusNote(`Saved "${trimmed}" to IndexedDB.`);
    await refreshAll();
  };

  const handleDeleteBench = async (id: string) => {
    await deleteBench(id);
    await refreshAll();
  };

  const handleDeleteReplay = async (id: string) => {
    await deleteReplay(id);
    await refreshAll();
  };

  const handleClearAll = async () => {
    await clearAllOfflineData();
    AssetRegistry.disposeAll();
    setStatusNote('Cleared all IndexedDB benches, replays, reagent caches, and asset packs.');
    await refreshAll();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <Card className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden border border-cyan-500/25 shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        <CardHeader className="flex-row items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/12 text-cyan-300">
              <Database className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Offline & Asset Manager</CardTitle>
              <p className="text-[11px] text-slate-400">
                IndexedDB persistence, PWA Service Worker cache & GLB asset packs
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={online ? 'success' : 'warning'}>
              {online ? <Wifi className="h-3 w-3" /> : <CloudOff className="h-3 w-3" />}
              {online ? 'Online' : 'Offline Mode'}
            </Badge>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close offline manager">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="flex-1 space-y-4 overflow-y-auto p-4">
          {statusNote && (
            <div className="flex items-center justify-between rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100">
              <span>{statusNote}</span>
              <button
                type="button"
                onClick={() => setStatusNote(null)}
                className="text-cyan-300 hover:text-white cursor-pointer"
                aria-label="Dismiss message"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Storage & Service Worker Row */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/55 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <HardDrive className="h-3.5 w-3.5 text-cyan-300" />
                  Browser Storage
                </span>
                <span className="text-[11px] text-slate-400">
                  {summary ? `${formatBytes(summary.usageBytes)} / ${formatBytes(summary.quotaBytes)}` : 'Calculating...'}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-400 transition-all"
                  style={{ width: `${Math.max(usagePct, summary && summary.usageBytes > 0 ? 2 : 0)}%` }}
                />
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-2 text-center text-[10px] text-slate-400">
                <div className="rounded-lg bg-slate-800/60 py-1.5">
                  <div className="text-xs font-semibold text-slate-100">{summary?.benchCount ?? 0}</div>
                  Benches
                </div>
                <div className="rounded-lg bg-slate-800/60 py-1.5">
                  <div className="text-xs font-semibold text-slate-100">{summary?.replayCount ?? 0}</div>
                  Replays
                </div>
                <div className="rounded-lg bg-slate-800/60 py-1.5">
                  <div className="text-xs font-semibold text-slate-100">{summary?.assetCount ?? 0}</div>
                  Cached GLBs
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-slate-700/60 bg-slate-900/55 p-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                    Service Worker (PWA)
                  </span>
                  <Badge
                    variant={
                      swState === 'ready'
                        ? 'success'
                        : swState === 'update-available'
                          ? 'accent'
                          : 'secondary'
                    }
                  >
                    {swState === 'ready'
                      ? 'Active'
                      : swState === 'update-available'
                        ? 'Update Ready'
                        : swState === 'dev'
                          ? 'Dev Mode'
                          : swState === 'registering'
                            ? 'Registering'
                            : 'Unavailable'}
                  </Badge>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Caches app shell, chemistry data, RDKit WASM, and <code className="text-slate-300">/models/*.glb</code> assets via Workbox CacheFirst for full offline labs.
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={handleCheckUpdate}>
                  <RefreshCw className="h-3 w-3" />
                  Check Update
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void refreshAll()}>
                  Refresh Stats
                </Button>
              </div>
            </div>
          </div>

          {/* 3D Asset Packs */}
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/55 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <Box className="h-3.5 w-3.5 text-violet-300" />
                3D Model Asset Packs
              </span>
              <span className="text-[11px] text-slate-400">
                {manifestEntries.length} registered · {cachedIds.size} cached in IDB
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {packsToShow.map((pack) => {
                const items = manifestEntries.filter((m) => m.pack === pack);
                const cachedCount = items.filter((m) => cachedIds.has(m.id)).length;
                const proceduralCount = items.filter(
                  (m) => m.source === 'procedural' && m.sizeBytes === 0
                ).length;
                return (
                  <div
                    key={pack}
                    className="flex items-center justify-between rounded-lg border border-slate-700/50 bg-slate-800/45 px-3 py-2"
                  >
                    <div>
                      <div className="text-xs font-medium capitalize text-slate-100">
                        {pack.replace('_', ' ')} pack
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {items.length} assets · {proceduralCount} procedural · {cachedCount} cached
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyPack !== null}
                        onClick={() => void handleDownloadPack(pack)}
                      >
                        <Download className="h-3 w-3" />
                        {busyPack === pack ? '...' : 'Sync'}
                      </Button>
                      {cachedCount > 0 && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-slate-400 hover:text-rose-300"
                          disabled={busyPack !== null}
                          onClick={() => void handleEvictPack(pack)}
                          title={`Evict cached ${pack} models`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Saved Benches */}
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/55 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <Save className="h-3.5 w-3.5 text-cyan-300" />
                Saved Lab Benches
              </span>
              {onSaveCurrentBench && (
                <div className="flex items-center gap-1.5">
                  <input
                    value={benchName}
                    onChange={(e) => setBenchName(e.target.value)}
                    placeholder="Bench snapshot name..."
                    className="h-7 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
                  />
                  <Button size="sm" variant="default" onClick={() => void handleSaveBench()}>
                    Save Current
                  </Button>
                </div>
              )}
            </div>
            {benches.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No saved benches yet. Save your active vessel setup for instant offline recall.
              </p>
            ) : (
              <div className="space-y-1.5">
                {benches.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg border border-slate-700/50 bg-slate-800/45 px-3 py-1.5"
                  >
                    <div>
                      <div className="text-xs font-medium text-slate-100">{b.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {b.vessels.length} vessels · {new Date(b.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {onLoadBench && (
                        <Button size="sm" variant="secondary" onClick={() => onLoadBench(b)}>
                          Load
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-slate-400 hover:text-rose-300"
                        onClick={() => void handleDeleteBench(b.id)}
                        aria-label={`Delete bench ${b.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Saved Replays */}
          <div className="rounded-xl border border-slate-700/60 bg-slate-900/55 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <Film className="h-3.5 w-3.5 text-amber-300" />
              Saved 3D Replay Captures
            </div>
            {replays.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No saved replays yet. Record a reaction in Replay Studio and click Save to IndexedDB.
              </p>
            ) : (
              <div className="space-y-1.5">
                {replays.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border border-slate-700/50 bg-slate-800/45 px-3 py-1.5"
                  >
                    <div>
                      <div className="text-xs font-medium text-slate-100">{r.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {r.durationSec.toFixed(1)}s · {r.keyframeCount} keyframes ·{' '}
                        {new Date(r.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {onLoadReplay && (
                        <Button size="sm" variant="secondary" onClick={() => onLoadReplay(r)}>
                          Open
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-slate-400 hover:text-rose-300"
                        onClick={() => void handleDeleteReplay(r.id)}
                        aria-label={`Delete replay ${r.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Danger Zone */}
          <div className="flex items-center justify-between rounded-xl border border-rose-500/25 bg-rose-500/5 px-3 py-2.5">
            <span className="text-[11px] text-slate-300">
              Clear all local IndexedDB data (benches, replays, reagent cache, GLB blobs).
            </span>
            <Button size="sm" variant="destructive" onClick={() => void handleClearAll()}>
              <Trash2 className="h-3 w-3" />
              Clear Local Data
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
