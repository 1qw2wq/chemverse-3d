import { create } from 'zustand';
import type { VesselState } from '@/engine/types';

export interface TelemetryPoint {
  t: number; // simulation time in seconds
  vesselId: string;
  temperatureC: number;
  pressureKpa: number;
  pH: number;
  volumeMl: number;
  reactionRate: number; // sum of active reaction rates mol/(L·s)
  titrationBaseMl: number; // proxy cumulative NaOH volume for titration plot
  absorbanceAu: number; // Beer-Lambert absorbance (AU)
  gasEvolvedMl: number; // estimated evolved gas volume (mL)
  conductivityMsCm: number; // solution conductivity (mS/cm)
  voltageV: number;
  currentMa: number;
  powerMw: number;
  speciesConcM: Record<string, number>;
}

export interface ExtraVesselMetrics {
  absorbanceAu: number;
  gasEvolvedMl: number;
  conductivityMsCm: number;
  speciesConcM: Record<string, number>;
}

export interface UserPlotConfig {
  id: string;
  title: string;
  xKey: string;
  yKeys: string[];
  showDerivative?: boolean;
  source: 'user' | 'curriculum';
  minimized?: boolean;
  note?: string;
}

export interface RecommendedPlotSpec {
  title: string;
  xKey: string;
  yKeys: string[];
  showDerivative?: boolean;
  note?: string;
}

export const TELEMETRY_CHANNELS: Array<{ key: string; label: string; unit: string; color: string }> = [
  { key: 't', label: 'Time', unit: 's', color: '#94a3b8' },
  { key: 'temperatureC', label: 'Temperature', unit: '°C', color: '#f59e0b' },
  { key: 'pressureKpa', label: 'Pressure', unit: 'kPa', color: '#22d3ee' },
  { key: 'pH', label: 'pH', unit: 'pH', color: '#ec4899' },
  { key: 'titrationBaseMl', label: 'Base Added', unit: 'mL', color: '#f472b6' },
  { key: 'volumeMl', label: 'Volume', unit: 'mL', color: '#38bdf8' },
  { key: 'reactionRate', label: 'Reaction Rate', unit: 'mol/(L·s)', color: '#a78bfa' },
  { key: 'absorbanceAu', label: 'Absorbance', unit: 'AU', color: '#14b8a6' },
  { key: 'gasEvolvedMl', label: 'Gas Evolved', unit: 'mL', color: '#60a5fa' },
  { key: 'conductivityMsCm', label: 'Conductivity', unit: 'mS/cm', color: '#fbbf24' },
  { key: 'voltageV', label: 'Voltage', unit: 'V', color: '#22d3ee' },
  { key: 'currentMa', label: 'Current', unit: 'mA', color: '#facc15' },
  { key: 'powerMw', label: 'Power', unit: 'mW', color: '#34d399' },
];

export function extractChannelValue(p: TelemetryPoint, key: string): number {
  if (key.startsWith('species:')) {
    const sp = key.slice('species:'.length);
    return p.speciesConcM[sp] ?? 0;
  }
  const val = (p as unknown as Record<string, unknown>)[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

const MAX_POINTS = 1200; // 120 seconds at 10 Hz
const MIN_INTERVAL_SEC = 0.1; // 10 Hz throttle
const UI_PUBLISH_INTERVAL_MS = 650; // ~1.5 Hz UI publish when TelemetryDock is open

// Non-reactive internal ring buffer (zero React re-renders while TelemetryDock is closed/minimized)
let rawPoints: TelemetryPoint[] = [];
let rawLastSampleTime = -1;
let lastUiPublishMs = 0;
let uiSubscribed = false;

export interface TelemetryStoreState {
  points: TelemetryPoint[];
  lastSampleTime: number;
  isLogging: boolean;
  plots: UserPlotConfig[];
  preferredTab: string | null;

  recordSample: (
    simTime: number,
    vessel: VesselState | undefined,
    circuit?: { voltageV: number; currentMa: number; powerMw: number },
    extra?: ExtraVesselMetrics,
    explicitTitrationMl?: number
  ) => void;
  flushPoints: () => void;
  getPoints: () => TelemetryPoint[];
  setUiSubscribed: (subscribed: boolean) => void;
  setLogging: (logging: boolean) => void;
  setPreferredTab: (tab: string | null) => void;
  clearTelemetry: () => void;
  exportCsv: () => string;

  addPlot: (cfg: Omit<UserPlotConfig, 'id'> & { id?: string }) => string;
  removePlot: (id: string) => void;
  togglePlotMinimized: (id: string) => void;
  loadCurriculumPlots: (labId: string, specs: RecommendedPlotSpec[]) => void;
  getAvailableSpeciesKeys: () => string[];
}

export interface EquivalenceResult {
  volumeMl: number;
  pH: number;
  maxDerivative: number;
}

/**
 * Computes the first derivative dpH/dV across a titration trace and returns
 * the equivalence point estimate (maximum slope magnitude).
 */
export function findTitrationEquivalence(
  points: TelemetryPoint[]
): EquivalenceResult | null {
  const sorted = [...points]
    .filter((p) => Number.isFinite(p.titrationBaseMl) && Number.isFinite(p.pH))
    .sort((a, b) => a.titrationBaseMl - b.titrationBaseMl);

  if (sorted.length < 3) return null;

  let bestIdx = -1;
  let maxDeriv = 0;

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (!prev || !curr) continue;
    const dv = curr.titrationBaseMl - prev.titrationBaseMl;
    if (dv <= 1e-5) continue;
    const dpH = Math.abs(curr.pH - prev.pH);
    const deriv = dpH / dv;
    if (deriv > maxDeriv) {
      maxDeriv = deriv;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  const peak = sorted[bestIdx];
  if (!peak) return null;
  return {
    volumeMl: peak.titrationBaseMl,
    pH: peak.pH,
    maxDerivative: maxDeriv,
  };
}

function estimateFallbackMetrics(vessel: VesselState): ExtraVesselMetrics {
  const volL = Math.max(0.05, vessel.volumeMl / 1000);
  const speciesConcM: Record<string, number> = {};
  let ionicStrength = 0;
  let coloredSoluteM = 0;
  for (const [k, mol] of Object.entries(vessel.contents)) {
    if (k === 'h2o' || mol <= 0) continue;
    const m = Number((mol / volL).toFixed(4));
    speciesConcM[k] = m;
    if (/hcl|naoh|koh|h2so4|cuso4|ki|kscn|fecl3|kio3|pb_no3_2|na2s2o3|kmno4/i.test(k)) {
      ionicStrength += m;
    }
    if (/cuso4|kmno4|fecl3|k2cro4|k2cr2o7|phenolphthalein|red_cabbage|methylene|starch/i.test(k)) {
      coloredSoluteM += m;
    }
  }
  const gasRate = vessel.smokeEmissions.reduce((a, sm) => a + sm.rateMolPerSec, 0);
  const gasEvolvedMl = Number((gasRate * 24465 * 0.1).toFixed(2));
  const absorbanceAu = Number(Math.min(2.5, Math.max(0, coloredSoluteM * 8.5)).toFixed(4));
  const conductivityMsCm = Number((0.05 + ionicStrength * 42).toFixed(2));
  return { absorbanceAu, gasEvolvedMl, conductivityMsCm, speciesConcM };
}

export const useTelemetryStore = create<TelemetryStoreState>((set, get) => ({
  points: [],
  lastSampleTime: -1,
  isLogging: true,
  plots: [],
  preferredTab: null,

  setPreferredTab: (preferredTab) => set({ preferredTab }),

  recordSample: (simTime, vessel, circuit, extra, explicitTitrationMl) => {
    const state = get();
    if (!state.isLogging || !vessel) return;
    if (
      explicitTitrationMl === undefined &&
      rawLastSampleTime >= 0 &&
      simTime - rawLastSampleTime < MIN_INTERVAL_SEC
    ) {
      return;
    }

    const totalRate = Object.values(vessel.activeReactionRates).reduce(
      (acc, r) => acc + (Number.isFinite(r) ? r : 0),
      0
    );

    const naohMol = vessel.contents['naoh'] ?? 0;
    const titrationBaseMl =
      explicitTitrationMl !== undefined ? explicitTitrationMl : naohMol * 1000;
    const metrics = extra ?? estimateFallbackMetrics(vessel);

    const point: TelemetryPoint = {
      t: Number(simTime.toFixed(2)),
      vesselId: vessel.id,
      temperatureC: Number((vessel.temperatureK - 273.15).toFixed(2)),
      pressureKpa: Number((vessel.pressurePa / 1000).toFixed(2)),
      pH: Number(vessel.pH.toFixed(3)),
      volumeMl: Number(vessel.volumeMl.toFixed(2)),
      reactionRate: Number(totalRate.toFixed(6)),
      titrationBaseMl: Number(titrationBaseMl.toFixed(2)),
      absorbanceAu: Number(metrics.absorbanceAu.toFixed(4)),
      gasEvolvedMl: Number(metrics.gasEvolvedMl.toFixed(2)),
      conductivityMsCm: Number(metrics.conductivityMsCm.toFixed(2)),
      voltageV: Number((circuit?.voltageV ?? 0).toFixed(3)),
      currentMa: Number((circuit?.currentMa ?? 0).toFixed(2)),
      powerMw: Number((circuit?.powerMw ?? 0).toFixed(2)),
      speciesConcM: metrics.speciesConcM,
    };

    rawPoints.push(point);
    if (rawPoints.length > MAX_POINTS) {
      rawPoints = rawPoints.slice(rawPoints.length - MAX_POINTS);
    }
    rawLastSampleTime = simTime;

    // Publish to React only for initial few samples, explicit titration drops, or <=1.5 Hz while TelemetryDock is open
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      explicitTitrationMl !== undefined ||
      rawPoints.length <= 5 ||
      (uiSubscribed && now - lastUiPublishMs >= UI_PUBLISH_INTERVAL_MS)
    ) {
      lastUiPublishMs = now;
      set({
        points: rawPoints.slice(),
        lastSampleTime: simTime,
      });
    }
  },

  flushPoints: () => {
    lastUiPublishMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    set({
      points: rawPoints.slice(),
      lastSampleTime: rawLastSampleTime,
    });
  },

  getPoints: () => rawPoints.slice(),

  setUiSubscribed: (subscribed) => {
    uiSubscribed = subscribed;
    if (subscribed) {
      get().flushPoints();
    }
  },

  setLogging: (isLogging) => set({ isLogging }),

  clearTelemetry: () => {
    rawPoints = [];
    rawLastSampleTime = -1;
    lastUiPublishMs = 0;
    set({ points: [], lastSampleTime: -1 });
  },

  exportCsv: () => {
    const pts = rawPoints;
    const header =
      'time_s,vessel_id,temp_C,pressure_kPa,pH,volume_mL,rate_mol_L_s,base_mL,absorbance_AU,gas_mL,conductivity_mS_cm,voltage_V,current_mA,power_mW';
    const rows = pts.map((p) =>
      [
        p.t,
        p.vesselId,
        p.temperatureC,
        p.pressureKpa,
        p.pH,
        p.volumeMl,
        p.reactionRate,
        p.titrationBaseMl,
        p.absorbanceAu,
        p.gasEvolvedMl,
        p.conductivityMsCm,
        p.voltageV,
        p.currentMa,
        p.powerMw,
      ].join(',')
    );
    return [header, ...rows].join('\n');
  },

  addPlot: (cfg) => {
    const id = cfg.id ?? `plot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextPlot: UserPlotConfig = {
      id,
      title: cfg.title,
      xKey: cfg.xKey,
      yKeys: cfg.yKeys.slice(0, 3),
      showDerivative: cfg.showDerivative,
      source: cfg.source,
      minimized: cfg.minimized ?? false,
      note: cfg.note,
    };
    set((s) => {
      const exists = s.plots.some((p) => p.id === id);
      return {
        plots: exists
          ? s.plots.map((p) => (p.id === id ? nextPlot : p))
          : [...s.plots, nextPlot],
      };
    });
    return id;
  },

  removePlot: (id) =>
    set((s) => ({
      plots: s.plots.filter((p) => p.id !== id),
    })),

  togglePlotMinimized: (id) =>
    set((s) => ({
      plots: s.plots.map((p) =>
        p.id === id ? { ...p, minimized: !p.minimized } : p
      ),
    })),

  loadCurriculumPlots: (labId, specs) =>
    set((s) => {
      const userPlots = s.plots.filter((p) => p.source === 'user');
      const currPlots: UserPlotConfig[] = specs.map((sp, i) => ({
        id: `curr-${labId}-${i}`,
        title: sp.title,
        xKey: sp.xKey,
        yKeys: sp.yKeys.slice(0, 3),
        showDerivative: sp.showDerivative,
        source: 'curriculum',
        minimized: false,
        note: sp.note,
      }));
      return { plots: [...currPlots, ...userPlots] };
    }),

  getAvailableSpeciesKeys: () => {
    const setKeys = new Set<string>();
    const pts = rawPoints;
    for (let i = Math.max(0, pts.length - 40); i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      for (const k of Object.keys(p.speciesConcM)) {
        setKeys.add(`species:${k}`);
      }
    }
    return [...setKeys].sort();
  },
}));
