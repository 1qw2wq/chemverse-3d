import { create } from 'zustand';
import type {
  AppMode,
  CameraPresetId,
  FluidPlume,
  FluidPlumeKind,
  LabLightingMode,
  Phase,
  ReactionRule,
  Reagent,
  VesselKind,
  VesselState,
} from '@/engine/types';
import {
  getReactionRules,
  getReagentById,
  stepSimulationLocal,
} from '@/engine/workerClient';
import { useTelemetryStore, type ExtraVesselMetrics } from './telemetryStore';

let cachedComputeVesselMetrics: ((v: VesselState) => ExtraVesselMetrics) | null = null;
if (typeof window !== 'undefined') {
  import('@/engine/workerClient')
    .then((mod) => {
      const fn = (mod as { computeVesselMetrics?: (v: VesselState) => ExtraVesselMetrics }).computeVesselMetrics;
      if (typeof fn === 'function') cachedComputeVesselMetrics = fn;
    })
    .catch(() => {
      // Fallback estimator in telemetryStore stays active
    });
}

// Registered by replayStore.ts so resetBench() clears replay playback synchronously without circular imports
let onResetReplayCallback: (() => void) | null = null;
export function registerResetReplayCallback(fn: (() => void) | null): void {
  onResetReplayCallback = fn;
}

// Throttled chemistry solver clock (runs stepSimulationLocal at ~5 Hz when a vessel has >= 2 reagents)
let chemSimAccum = 0;

// Solid particles cache (for 3D granules in solution)
const MAX_SOLID_PARTICLES = 180;
const ALKALI_METALS = new Set(['na', 'k', 'li', 'rb', 'cs']);
const EFFERVESCENT_SOLIDS = new Set([
  'mg',
  'zn',
  'fe',
  'al',
  'ca',
  'na',
  'k',
  'li',
  'caco3',
  'nahco3',
  'na2co3',
  'cac2',
  'co2_solid',
]);
const SOLUBLE_SALTS_COLOR: Record<string, string> = {
  cuso4: '#1c7ca6',
  cucl2: '#1c8566',
  kmno4: '#5c116e',
  k2cro4: '#d4a017',
  k2cr2o7: '#c45b18',
  fecl3: '#a65c14',
  feso4: '#5c8f68',
  niso4: '#2f855a',
  cocl2: '#a6365c',
  k3fecn6: '#b56e14',
  k4fecn6: '#d4be68',
  ki: '#e6e2c8',
  naoh: '#e6eff5',
  na_acetate: '#e6ecf2',
  starch: '#0d1024',
  phenolphthalein: '#c41e68',
  red_cabbage: '#7d2858',
  methylene_blue: '#1f4e8c',
};

export type DispenseToolMode = 'pour' | 'pipette' | 'spoon';

export interface StagedReagentState {
  reagentId: string;
  name: string;
  formula: string;
  phase: Phase;
  category: string;
  colorHex: string;
  opacity: number;
  position: [number, number, number];
  toolMode: DispenseToolMode;
  isDispensing: boolean;
  totalAddedMol: number;
  totalAddedMl: number;
  scoopCount: number;
  targetVesselId: string | null;
}

export interface VesselSolidChunk {
  id: string;
  vesselId: string;
  reagentId: string;
  colorHex: string;
  localPos: [number, number, number];
  velY: number;
  size: number;
  remainingFrac: number;
  reactive: boolean;
  effervescent: boolean;
  floating: boolean;
}

export interface ActiveVesselReactionInfo {
  ruleId: string;
  name: string;
  equation: string;
  category: string;
  deltaH: number;
  rate: number;
  description: string;
  visualSummary: string;
}

function summarizeReactionVisual(rule: ReactionRule): string {
  const parts: string[] = [];
  if (rule.producesFoam) parts.push('expanding foam');
  if (rule.precipitateColorHex) parts.push('precipitate settling');
  if (rule.glowColorHex) parts.push('chemiluminescence');
  if (rule.smokeGasId) parts.push(`evolves ${rule.smokeGasId.toUpperCase()} gas/vapor`);
  if (rule.deltaHrxnKjPerMol < -15) parts.push('exothermic warming');
  if (rule.deltaHrxnKjPerMol > 15) parts.push('endothermic cooling');
  if (parts.length === 0) {
    if (rule.category === 'acid_base') parts.push('neutralization / pH shift');
    else if (rule.category === 'precipitation') parts.push('insoluble solid forms');
    else if (rule.category === 'redox') parts.push('electron transfer');
    else parts.push('solution color / mixing');
  }
  return parts.join(' • ');
}

/**
 * Returns rich descriptive info for active reactions inside a vessel,
 * combining solver-reported `activeReactionRates` and matching `reactionRules.json` pairs.
 */
export function getActiveVesselReactions(
  vessel: VesselState
): ActiveVesselReactionInfo[] {
  const rules = getReactionRules();
  const ruleMap = new Map<string, ReactionRule>();
  for (const r of rules) ruleMap.set(r.id, r);

  const out: ActiveVesselReactionInfo[] = [];
  const seen = new Set<string>();

  for (const [ruleId, rate] of Object.entries(vessel.activeReactionRates)) {
    if (!Number.isFinite(rate) || rate <= 1e-7) continue;
    const rule = ruleMap.get(ruleId);
    if (rule) {
      seen.add(rule.id);
      out.push({
        ruleId: rule.id,
        name: rule.name,
        equation: rule.equation,
        category: rule.category,
        deltaH: rule.deltaHrxnKjPerMol,
        rate,
        description: rule.description ?? `${rule.category.replace('_', ' ')} reaction active inside vessel.`,
        visualSummary: summarizeReactionVisual(rule),
      });
    } else {
      seen.add(ruleId);
      out.push({
        ruleId,
        name: ruleId.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
        equation: 'Active dynamic process',
        category: 'demo',
        deltaH: 0,
        rate,
        description: 'Observed reaction active inside this vessel.',
        visualSummary: 'live reaction',
      });
    }
  }

  // Also detect reactive reactant pairs currently present even if rate hasn't been ticked yet
  for (const rule of rules) {
    if (seen.has(rule.id)) continue;
    const reactantEntries = Object.entries(rule.reactants);
    if (reactantEntries.length === 0) continue;
    const allPresent = reactantEntries.every(([rid]) => (vessel.contents[rid] ?? 0) > 1e-6);
    if (allPresent) {
      seen.add(rule.id);
      out.push({
        ruleId: rule.id,
        name: rule.name,
        equation: rule.equation,
        category: rule.category,
        deltaH: rule.deltaHrxnKjPerMol,
        rate: vessel.activeReactionRates[rule.id] ?? 0,
        description: rule.description ?? `Reactants present for ${rule.name}.`,
        visualSummary: summarizeReactionVisual(rule),
      });
      if (out.length >= 6) break;
    }
  }

  return out;
}

function buildSolidChunksForAddition(
  vesselId: string,
  reagentId: string,
  colorHex: string,
  count: number,
  vesselContents: Record<string, number>
): VesselSolidChunk[] {
  const isFloating = ALKALI_METALS.has(reagentId);
  const hasAcid =
    (vesselContents['hcl'] ?? 0) > 0.002 ||
    (vesselContents['h2so4'] ?? 0) > 0.002 ||
    (vesselContents['hno3'] ?? 0) > 0.002 ||
    (vesselContents['acetic_acid'] ?? 0) > 0.005;
  const hasWater = (vesselContents['h2o'] ?? 0) > 0.01;
  const isEffervescent =
    (EFFERVESCENT_SOLIDS.has(reagentId) && (hasAcid || isFloating || reagentId === 'cac2' || reagentId === 'co2_solid'));
  const isReactive =
    isEffervescent ||
    reagentId === 'ki' ||
    reagentId === 'zn' ||
    reagentId === 'fe' ||
    reagentId === 'cuso4';

  const chunks: VesselSolidChunk[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.random() * 0.42;
    const angle = Math.random() * Math.PI * 2;
    chunks.push({
      id: makeId('sol'),
      vesselId,
      reagentId,
      colorHex,
      localPos: [
        Math.cos(angle) * r,
        1.08 + Math.random() * 0.14,
        Math.sin(angle) * r,
      ],
      velY: -0.18 - Math.random() * 0.18,
      size: 0.72 + Math.random() * 0.65,
      remainingFrac: 1,
      reactive: isReactive,
      effervescent: isEffervescent && (hasWater || hasAcid),
      floating: isFloating,
    });
  }
  return chunks;
}

function detectInitialMobileMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.innerWidth < 768 ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

export interface CameraPresetConfig {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPresetConfig> = {
  overview: {
    id: 'overview',
    label: 'Lab Overview',
    position: [0.0, 1.55, 2.55],
    target: [0.0, 0.72, -0.1],
  },
  bench_focus: {
    id: 'bench_focus',
    label: 'Bench Focus',
    position: [-0.22, 1.18, 1.48],
    target: [-0.18, 0.84, 0.08],
  },
  fume_hood: {
    id: 'fume_hood',
    label: 'Fume Hood',
    position: [0.92, 1.24, 1.38],
    target: [0.85, 0.92, -0.18],
  },
  flask_closeup: {
    id: 'flask_closeup',
    label: 'Swirl Close-Up',
    position: [-0.36, 1.03, 0.78],
    target: [-0.36, 0.86, 0.14],
  },
  overhead: {
    id: 'overhead',
    label: 'Overhead',
    position: [0.0, 2.55, 0.52],
    target: [0.0, 0.78, 0.02],
  },
};

export const BENCH_TOP_Y = 0.78;
export const FUME_HOOD_FLOOR_Y = 0.805;

export type PresetDemoId =
  | 'titration_swirl'
  | 'pbi2_precipitate'
  | 'dry_ice_fog'
  | 'nh3_hcl_smoke'
  | 'luminol_glow'
  | 'elephant_toothpaste'
  | 'iodine_clock'
  | 'hot_ice'
  | 'over_pressure_shatter'
  | 'prussian_blue'
  | 'blood_red_complex'
  | 'chromate_dichromate'
  | 'blue_bottle'
  | 'chemical_chameleon'
  | 'copper_ammonia'
  | 'liquid_nitrogen_fog'
  | 'calcium_carbide_gas'
  | 'red_cabbage_rainbow';

export type BenchItemModel =
  | 'crucible'
  | 'evaporating_dish'
  | 'petri_dish'
  | 'buchner_funnel'
  | 'mortar_pestle'
  | 'reagent_bottle'
  | 'dropper_pipette'
  | 'test_tube_rack'
  | 'condenser'
  | 'ice_bath'
  | 'centrifuge'
  | 'uv_vis_spec'
  | 'wash_bottle'
  | 'ph_strip_pack'
  | 'spatula'
  | 'stir_rod'
  | 'crucible_tongs'
  | 'calorimeter_cup'
  | 'gas_syringe'
  | 'water_bath'
  | 'distillation_rig'
  | 'kipp_generator'
  | 'pipette_pump';

export interface SpawnedBenchItem {
  id: string;
  toolId: string;
  name: string;
  category: string;
  itemModel: BenchItemModel;
  position: [number, number, number];
  rotation: [number, number, number];
  colorHex: string;
  active: boolean;
  statusText: string;
  sampledColorHex?: string;
  numericValue?: number;
  actionHint?: string;
  lastUsedAt: number;
}

export interface BenchItemSpawnInput {
  id: string;
  name: string;
  category: string;
  itemModel?: string;
  colorHex?: string;
  actionHint?: string;
}

const VALID_BENCH_MODELS = new Set<BenchItemModel>([
  'crucible',
  'evaporating_dish',
  'petri_dish',
  'buchner_funnel',
  'mortar_pestle',
  'reagent_bottle',
  'dropper_pipette',
  'test_tube_rack',
  'condenser',
  'ice_bath',
  'centrifuge',
  'uv_vis_spec',
  'wash_bottle',
  'ph_strip_pack',
  'spatula',
  'stir_rod',
  'crucible_tongs',
  'calorimeter_cup',
  'gas_syringe',
  'water_bath',
  'distillation_rig',
  'kipp_generator',
  'pipette_pump',
]);

function phToUniversalHex(pH: number): string {
  if (pH < 2.5) return '#a61c2e';
  if (pH < 4.5) return '#c4452b';
  if (pH < 6.0) return '#c9881c';
  if (pH < 7.6) return '#3a8056';
  if (pH < 9.5) return '#27648f';
  if (pH < 11.5) return '#3a3b7d';
  return '#4f286e';
}

function inferBenchItemModel(tool: BenchItemSpawnInput): BenchItemModel {
  if (tool.itemModel && VALID_BENCH_MODELS.has(tool.itemModel as BenchItemModel)) {
    return tool.itemModel as BenchItemModel;
  }
  const key = `${tool.id} ${tool.name}`.toLowerCase();
  if (key.includes('crucible') && key.includes('tong')) return 'crucible_tongs';
  if (key.includes('crucible')) return 'crucible';
  if (key.includes('evaporat')) return 'evaporating_dish';
  if (key.includes('petri')) return 'petri_dish';
  if (key.includes('buchner') || key.includes('funnel')) return 'buchner_funnel';
  if (key.includes('mortar') || key.includes('pestle')) return 'mortar_pestle';
  if (key.includes('wash bottle')) return 'wash_bottle';
  if (key.includes('bottle')) return 'reagent_bottle';
  if (key.includes('dropper') || key.includes('pipette')) return 'dropper_pipette';
  if (key.includes('rack')) return 'test_tube_rack';
  if (key.includes('condenser')) return 'condenser';
  if (key.includes('ice')) return 'ice_bath';
  if (key.includes('centrifuge')) return 'centrifuge';
  if (key.includes('uv') || key.includes('spec')) return 'uv_vis_spec';
  if (key.includes('ph strip') || key.includes('indicator strip')) return 'ph_strip_pack';
  if (key.includes('calorimet')) return 'calorimeter_cup';
  if (key.includes('syringe')) return 'gas_syringe';
  if (key.includes('water bath')) return 'water_bath';
  if (key.includes('distill')) return 'distillation_rig';
  if (key.includes('kipp')) return 'kipp_generator';
  if (key.includes('pipette pump') || key.includes('filler')) return 'pipette_pump';
  if (key.includes('spatula')) return 'spatula';
  if (key.includes('rod')) return 'stir_rod';
  return 'reagent_bottle';
}

export type SmokeMode =
  | 'white_fog'
  | 'dry_ice'
  | 'no2'
  | 'br2'
  | 'i2'
  | 'steam'
  | 'tyndall_mist';

export interface BurnerControlState {
  enabled: boolean;
  airCollarOpen: number;
  gasFlow: number;
  position: [number, number, number];
  attachedVesselId: string | null;
  flameSaltId: string | null;
}

export interface HotplateControlState {
  enabled: boolean;
  targetTempK: number;
  stirRpm: number;
  position: [number, number, number];
  vesselId: string | null;
}

export interface BuretteControlState {
  visible: boolean;
  stopcockOpen: number;
  volumeMl: number;
  capacityMl: number;
  reagentId: string;
  reagentName: string;
  mountedOnStand: boolean;
  position: [number, number, number];
  targetVesselId: string | null;
  dropping: boolean;
  colorHex: string;
}

export interface SmokeGeneratorControlState {
  enabled: boolean;
  rate: number;
  mode: SmokeMode;
  temperatureK: number;
  position: [number, number, number];
}

export interface LaserPointerControlState {
  enabled: boolean;
  colorHex: string;
  wavelengthNm: number;
  origin: [number, number, number];
  target: [number, number, number];
}

export interface BalanceControlState {
  enabled: boolean;
  taredOffsetG: number;
  position: [number, number, number];
  vesselId: string | null;
}

export interface ProbesControlState {
  thermometer: boolean;
  thermometerPos: [number, number, number];
  thermometerVesselId: string | null;
  ph: boolean;
  pressure: boolean;
  conductivity: boolean;
  vesselId: string | null;
}

export interface ActivePourControlState {
  sourceId: string;
  targetId: string | null;
  tiltAngle: number;
  colorHex: string;
  flowRate: number;
}

export interface SimEventEntry {
  t: number;
  vesselId: string;
  tag: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface ElectroBioCircuitState {
  activeTab: 'none' | 'electro' | 'biolab' | 'circuits';
  anodeMetal: 'Zn' | 'Cu' | 'Ag' | 'Fe' | 'Mg' | 'Pt' | 'C';
  cathodeMetal: 'Zn' | 'Cu' | 'Ag' | 'Fe' | 'Mg' | 'Pt' | 'C';
  electrolyteConcM: number;
  cellMode: 'galvanic' | 'electrolytic';
  supplyVoltageV: number;
  resistorOhm: number;
  switchClosed: boolean;
  ledColorHex: string;
  ledBrightness: number;
  ledBurnedOut: boolean;
  cellVoltageV: number;
  cellCurrentMa: number;
  enzymeId: 'catalase' | 'amylase' | 'lactase';
  substrateConcMm: number;
  inhibitorType: 'none' | 'competitive' | 'non_competitive';
  gelVoltageV: number;
  gelRunning: boolean;
  gelProgress: number;
}

const E0_MAP: Record<ElectroBioCircuitState['anodeMetal'], number> = {
  Mg: -2.372,
  Zn: -0.7618,
  Fe: -0.447,
  Cu: 0.3419,
  Ag: 0.7996,
  Pt: 1.2,
  C: 0.8,
};

function computeSimpleSandboxElectrical(s: ElectroBioCircuitState): {
  cellVoltageV: number;
  cellCurrentMa: number;
  ledBrightness: number;
  ledBurnedOut: boolean;
} {
  const eAnode = E0_MAP[s.anodeMetal];
  const eCathode = E0_MAP[s.cathodeMetal];
  const nernstCellV =
    s.cellMode === 'galvanic'
      ? Math.abs(eCathode - eAnode) + 0.0128 * Math.log(Math.max(0.01, s.electrolyteConcM))
      : s.supplyVoltageV;

  const totalV = s.cellMode === 'galvanic' ? Math.max(nernstCellV, 0) : s.supplyVoltageV;
  const r = Math.max(10, s.resistorOhm);
  const currentMa = s.switchClosed ? (totalV / r) * 1000 : 0;

  // Allow galvanic Zn/Cu (~1.1V) with booster/low-Vf indicator model to visibly light indicator LED
  const effectiveThresholdV = 0.8;
  const conducting = s.switchClosed && totalV >= effectiveThresholdV && !s.ledBurnedOut;
  const burnedOut = s.ledBurnedOut || (s.switchClosed && currentMa > 45);
  const brightness =
    burnedOut || !conducting
      ? 0
      : Math.min(1, Math.max(0.15, currentMa / 15));

  return {
    cellVoltageV: Number(totalV.toFixed(3)),
    cellCurrentMa: Number(currentMa.toFixed(2)),
    ledBrightness: Number(brightness.toFixed(2)),
    ledBurnedOut: burnedOut,
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createInitialVessels(): VesselState[] {
  return [
    {
      id: 'vessel-erlenmeyer-1',
      label: '250 mL Erlenmeyer',
      kind: 'erlenmeyer',
      capacityMl: 250,
      volumeMl: 165,
      position: [-0.36, BENCH_TOP_Y, 0.14],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: true,
      temperatureK: 296.15,
      pressurePa: 101325,
      stirRpm: 420,
      heatPower: 0.15,
      contents: { h2o: 9.1, hcl: 0.012, phenolphthalein: 0.0002 },
      pH: 8.4,
      baseColorHex: '#e6eff5',
      baseOpacity: 0.24,
      emissiveIntensity: 0.0,
      plumes: [
        {
          id: 'seed-plume-pink',
          originLocal: [0.08, 0.82, 0.06],
          colorHex: '#c41e68',
          radius: 0.62,
          intensity: 0.95,
          ageSec: 0.4,
          kind: 'diffusion',
        },
        {
          id: 'seed-plume-violet',
          originLocal: [-0.22, 0.46, -0.14],
          colorHex: '#a32461',
          radius: 0.78,
          intensity: 0.62,
          ageSec: 1.6,
          kind: 'diffusion',
        },
      ],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#b8890f',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: { acid_base_demo: 0.0042 },
    },
    {
      id: 'vessel-beaker-precip',
      label: '400 mL Beaker (PbI₂)',
      kind: 'beaker',
      capacityMl: 400,
      volumeMl: 260,
      position: [0.0, BENCH_TOP_Y, 0.08],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: true,
      temperatureK: 298.65,
      pressurePa: 101325,
      stirRpm: 160,
      heatPower: 0.0,
      contents: { h2o: 14.2, pb_no3_2: 0.015, ki: 0.03 },
      pH: 6.7,
      baseColorHex: '#eae7cf',
      baseOpacity: 0.34,
      emissiveIntensity: 0.0,
      plumes: [
        {
          id: 'seed-plume-pbi2',
          originLocal: [0.04, 0.62, 0.02],
          colorHex: '#d19b12',
          radius: 0.85,
          intensity: 0.92,
          ageSec: 1.1,
          kind: 'precipitate_cloud',
        },
        {
          id: 'seed-plume-pbi2-b',
          originLocal: [-0.26, 0.34, 0.18],
          colorHex: '#c49010',
          radius: 0.72,
          intensity: 0.75,
          ageSec: 2.2,
          kind: 'precipitate_cloud',
        },
      ],
      smokeEmissions: [],
      sedimentHeight: 0.14,
      sedimentColorHex: '#b8890f',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: { pbi2_precip: 0.0085 },
    },
    {
      id: 'vessel-rbf-luminol',
      label: '500 mL Round-Bottom (Luminol)',
      kind: 'round_bottom',
      capacityMl: 500,
      volumeMl: 340,
      position: [0.24, BENCH_TOP_Y, 0.22],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: true,
      temperatureK: 299.15,
      pressurePa: 101325,
      stirRpm: 520,
      heatPower: 0.28,
      contents: { h2o: 18.0, luminol: 0.004, h2o2: 0.08, naoh: 0.05 },
      pH: 11.2,
      baseColorHex: '#1b3654',
      baseOpacity: 0.38,
      emissiveGlowHex: '#1d63e6',
      emissiveIntensity: 0.45,
      plumes: [
        {
          id: 'seed-plume-lum-a',
          originLocal: [0.12, 0.66, 0.1],
          colorHex: '#1d63e6',
          radius: 0.92,
          intensity: 0.72,
          ageSec: 0.7,
          kind: 'glow',
        },
        {
          id: 'seed-plume-lum-b',
          originLocal: [-0.18, 0.36, -0.08],
          colorHex: '#2563c9',
          radius: 0.76,
          intensity: 0.55,
          ageSec: 1.8,
          kind: 'glow',
        },
      ],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#1d63e6',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: { luminol_glow: 0.0029 },
    },
    {
      id: 'vessel-cylinder-biphasic',
      label: '100 mL Graduated Cylinder',
      kind: 'graduated_cylinder',
      capacityMl: 100,
      volumeMl: 78,
      position: [-0.69, BENCH_TOP_Y, 0.04],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: false,
      temperatureK: 295.15,
      pressurePa: 101325,
      stirRpm: 0,
      heatPower: 0.0,
      contents: { h2o: 2.6, cuso4: 0.02, hexane: 0.24 },
      pH: 5.8,
      baseColorHex: '#1c7ca6',
      baseOpacity: 0.48,
      emissiveIntensity: 0.0,
      layers: [
        {
          phaseGroup: 'aqueous',
          fraction: 0.66,
          colorHex: '#1c7ca6',
          opacity: 0.5,
        },
        {
          phaseGroup: 'nonpolar',
          fraction: 0.34,
          colorHex: '#e8e4d8',
          opacity: 0.28,
        },
      ],
      plumes: [
        {
          id: 'seed-plume-layer',
          originLocal: [0.0, 0.68, 0.0],
          colorHex: '#237da3',
          radius: 0.45,
          intensity: 0.4,
          ageSec: 1.4,
          kind: 'diffusion',
        },
      ],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#e6ecf2',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: {},
    },
    {
      id: 'vessel-hood-clock',
      label: '250 mL Hood Beaker (Clock)',
      kind: 'beaker',
      capacityMl: 250,
      volumeMl: 175,
      position: [0.85, FUME_HOOD_FLOOR_Y, -0.18],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: true,
      hasStirBar: true,
      temperatureK: 294.15,
      pressurePa: 101325,
      stirRpm: 240,
      heatPower: 0.0,
      contents: { h2o: 9.7, kio3: 0.01, starch: 0.002 },
      pH: 5.2,
      baseColorHex: '#e4ebf0',
      baseOpacity: 0.22,
      emissiveIntensity: 0.0,
      plumes: [
        {
          id: 'seed-plume-clock',
          originLocal: [0.0, 0.14, 0.0],
          colorHex: '#0d1024',
          radius: 0.42,
          intensity: 0.95,
          ageSec: 0.6,
          kind: 'clock_wave',
        },
      ],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#0d1024',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: {},
    },
  ];
}

function approximateBulkPh(contents: Record<string, number>): number {
  const strongAcid =
    (contents['hcl'] ?? 0) +
    (contents['hno3'] ?? 0) +
    2 * (contents['h2so4'] ?? 0);
  const weakAcid = (contents['acetic_acid'] ?? 0) * 0.04;
  const strongBase =
    (contents['naoh'] ?? 0) +
    (contents['koh'] ?? 0) +
    2 * (contents['ba_oh_2'] ?? 0);
  const weakBase = (contents['nh3'] ?? 0) * 0.04;
  const volL = Math.max(0.05, (contents['h2o'] ?? 5) * 0.018);

  const netH = (strongAcid + weakAcid - (strongBase + weakBase)) / volL;
  if (Math.abs(netH) < 1e-6) return 7.0;
  if (netH > 0) return Math.max(0.1, Math.min(6.95, -Math.log10(netH)));
  const pOH = -Math.log10(-netH);
  return Math.max(7.05, Math.min(13.9, 14 - pOH));
}

export interface LabStoreState {
  // Phase 1 core fields (100% backwards-compatible)
  appMode: AppMode;
  lightingMode: LabLightingMode;
  cameraPreset: CameraPresetId;
  cameraTransitionNonce: number;
  selectedVesselId: string | null;
  selectedBenchItemId: string | null;
  showGrid: boolean;
  vessels: VesselState[];
  fpsEstimate: number;

  // Phase 2-6 extended simulation fields
  simulationTime: number;
  simulationRunning: boolean;
  backendId: string;
  lastEvents: SimEventEntry[];

  // Equipment states (matching sceneBridge.ts exact keys)
  burner: BurnerControlState;
  hotplate: HotplateControlState;
  burette: BuretteControlState;
  smokeGenerator: SmokeGeneratorControlState;
  laserPointer: LaserPointerControlState;
  balance: BalanceControlState;
  probes: ProbesControlState;
  activePour: ActivePourControlState | null;
  standMountedVesselId: string | null;
  benchItems: SpawnedBenchItem[];
  stagedReagent: StagedReagentState | null;
  solidParticles: VesselSolidChunk[];
  clearVfxNonce: number;
  equipment: {
    burnerOn: boolean;
    hotplateOn: boolean;
    buretteOpen: boolean;
    smokeGeneratorOn: boolean;
    laserOn: boolean;
  };
  showElectroSandbox: boolean;
  activeModule: string | null;

  // Electro / Bio / Circuit state
  sandbox: ElectroBioCircuitState;

  // UI Drawer / Modal states
  inventoryOpen: boolean;
  telemetryOpen: boolean;
  curriculumOpen: boolean;
  molecularModalOpen: boolean;
  offlineModalOpen: boolean;
  molecularSmiles: string;

  // Phase 1 actions
  setAppMode: (mode: AppMode) => void;
  setLightingMode: (mode: LabLightingMode) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  selectVessel: (id: string | null) => void;
  selectBenchItem: (id: string | null) => void;
  toggleGrid: () => void;
  setFpsEstimate: (fps: number) => void;
  updateVesselParam: (
    vesselId: string,
    patch: Partial<
      Pick<
        VesselState,
        | 'stirRpm'
        | 'heatPower'
        | 'temperatureK'
        | 'sedimentHeight'
        | 'emissiveIntensity'
        | 'baseOpacity'
        | 'sealed'
      >
    >
  ) => void;
  spawnPlume: (
    vesselId: string,
    kind: FluidPlumeKind,
    colorHex: string,
    originLocal?: [number, number, number]
  ) => void;
  clearPlumes: (vesselId: string) => void;
  advancePlumes: (dt: number) => void;
  resetBench: () => void;
  loadShowcaseBench: () => void;
  loadCourseSetup: (labId: string) => void;

  // Extended vessel / equipment / simulation actions
  setSimulationRunning: (running: boolean) => void;
  setBackendId: (id: string) => void;
  moveVessel: (
    vesselId: string,
    position: [number, number, number],
    rotation?: [number, number, number]
  ) => void;
  addReagent: (
    vesselId: string,
    reagentId: string,
    moles: number,
    originLocal?: [number, number, number]
  ) => void;
  pourVessel: (
    sourceId: string,
    targetId: string,
    volumeMl: number
  ) => void;
  spawnVessel: (kind: VesselKind, label: string, capacityMl?: number) => string;
  removeVessel: (vesselId: string) => void;
  spawnBenchItem: (tool: BenchItemSpawnInput) => string;
  moveBenchItem: (id: string, position: [number, number, number]) => void;
  removeBenchItem: (id: string) => void;
  clearBenchItems: () => void;
  deleteSelected: () => void;
  interactBenchItem: (id: string) => void;
  setBurner: (patch: Partial<BurnerControlState>) => void;
  setHotplate: (patch: Partial<HotplateControlState>) => void;
  setBurette: (patch: Partial<BuretteControlState>) => void;
  setSmokeGenerator: (patch: Partial<SmokeGeneratorControlState>) => void;
  setLaserPointer: (patch: Partial<LaserPointerControlState>) => void;
  setBalance: (patch: Partial<BalanceControlState>) => void;
  setProbes: (patch: Partial<ProbesControlState>) => void;
  dispenseBuretteDrop: (volumeMl?: number) => void;
  fillBurette: (reagentId: string, volumeMl?: number, reagentName?: string, colorHex?: string) => void;
  setBuretteMounted: (mounted: boolean, position?: [number, number, number]) => void;
  mountVesselOnStand: (vesselId: string | null) => void;
  moveThermometer: (pos: [number, number, number], attachedVesselId: string | null) => void;
  toggleThermometer: () => void;
  stageReagentBottle: (reagentId: string, preferredMode?: DispenseToolMode) => void;
  setStagedToolMode: (mode: DispenseToolMode) => void;
  setStagedDispensing: (active: boolean) => void;
  dispenseFromStaged: (amountMol?: number) => void;
  dismissStagedBottle: () => void;
  setActivePour: (pour: ActivePourControlState | null) => void;
  setShowElectroSandbox: (show: boolean) => void;
  setActiveModule: (moduleId: string | null) => void;
  updateSandbox: (patch: Partial<ElectroBioCircuitState>) => void;
  setInventoryOpen: (open: boolean) => void;
  setTelemetryOpen: (open: boolean) => void;
  setCurriculumOpen: (open: boolean) => void;
  setMolecularModalOpen: (open: boolean, smiles?: string) => void;
  setOfflineModalOpen: (open: boolean) => void;
  mobileMode: boolean;
  zenMinimized: boolean;
  setMobileMode: (mobile: boolean) => void;
  setZenMinimized: (zen: boolean) => void;
  setMolecularSmiles: (smiles: string) => void;
  triggerPresetDemo: (presetId: PresetDemoId) => void;
}

const DEFAULT_SANDBOX: ElectroBioCircuitState = {
  activeTab: 'none',
  anodeMetal: 'Zn',
  cathodeMetal: 'Cu',
  electrolyteConcM: 1.0,
  cellMode: 'galvanic',
  supplyVoltageV: 3.3,
  resistorOhm: 100,
  switchClosed: true,
  ledColorHex: '#22d3ee',
  ledBrightness: 0.73,
  ledBurnedOut: false,
  cellVoltageV: 1.102,
  cellCurrentMa: 11.02,
  enzymeId: 'catalase',
  substrateConcMm: 25,
  inhibitorType: 'none',
  gelVoltageV: 120,
  gelRunning: false,
  gelProgress: 0.35,
};

export const useLabStore = create<LabStoreState>((set, get) => ({
  appMode: 'sandbox',
  lightingMode: 'daylight',
  cameraPreset: 'overview',
  cameraTransitionNonce: 0,
  selectedVesselId: null,
  selectedBenchItemId: null,
  showGrid: true,
  vessels: [],
  fpsEstimate: 60,

  simulationTime: 0,
  simulationRunning: true,
  backendId: 'local-ts',
  lastEvents: [],

  burner: {
    enabled: false,
    airCollarOpen: 0.85,
    gasFlow: 0.65,
    position: [-0.98, BENCH_TOP_Y, 0.18],
    attachedVesselId: null,
    flameSaltId: null,
  },
  hotplate: {
    enabled: false,
    targetTempK: 338.15,
    stirRpm: 0,
    position: [-0.36, BENCH_TOP_Y, 0.14],
    vesselId: null,
  },
  burette: {
    visible: false,
    stopcockOpen: 0,
    volumeMl: 48.5,
    capacityMl: 50,
    reagentId: 'naoh',
    reagentName: 'Sodium Hydroxide (1M)',
    mountedOnStand: true,
    position: [-0.36, BENCH_TOP_Y, 0.14],
    targetVesselId: null,
    dropping: false,
    colorHex: '#e6eff5',
  },
  smokeGenerator: {
    enabled: false,
    rate: 0.6,
    mode: 'dry_ice',
    temperatureK: 210,
    position: [0.64, FUME_HOOD_FLOOR_Y, -0.18],
  },
  laserPointer: {
    enabled: false,
    colorHex: '#22c55e',
    wavelengthNm: 532,
    origin: [-0.92, BENCH_TOP_Y + 0.11, 0.34],
    target: [0.42, BENCH_TOP_Y + 0.11, 0.06],
  },
  balance: {
    enabled: false,
    taredOffsetG: 0,
    position: [-1.14, BENCH_TOP_Y, -0.08],
    vesselId: null,
  },
  probes: {
    thermometer: false,
    thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
    thermometerVesselId: null,
    ph: false,
    pressure: false,
    conductivity: false,
    vesselId: null,
  },
  activePour: null,
  standMountedVesselId: null,
  benchItems: [],
  stagedReagent: null,
  solidParticles: [],
  clearVfxNonce: 0,
  equipment: {
    burnerOn: false,
    hotplateOn: false,
    buretteOpen: false,
    smokeGeneratorOn: false,
    laserOn: false,
  },
  showElectroSandbox: false,
  activeModule: null,

  sandbox: DEFAULT_SANDBOX,

  inventoryOpen: false,
  telemetryOpen: false,
  curriculumOpen: false,
  molecularModalOpen: false,
  offlineModalOpen: false,
  molecularSmiles: 'CCO',
  mobileMode: detectInitialMobileMode(),
  zenMinimized: false,

  setAppMode: (appMode) =>
    set({ appMode, curriculumOpen: appMode === 'curriculum' }),
  setLightingMode: (lightingMode) => set({ lightingMode }),
  setCameraPreset: (cameraPreset) =>
    set((s) => ({
      cameraPreset,
      cameraTransitionNonce: s.cameraTransitionNonce + 1,
    })),
  selectVessel: (selectedVesselId) =>
    set({ selectedVesselId, selectedBenchItemId: null }),
  selectBenchItem: (selectedBenchItemId) =>
    set({ selectedBenchItemId }),
  toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),
  setFpsEstimate: (fpsEstimate) => set({ fpsEstimate }),

  updateVesselParam: (vesselId, patch) =>
    set((s) => ({
      vessels: s.vessels.map((v) => (v.id === vesselId ? { ...v, ...patch } : v)),
    })),

  spawnPlume: (vesselId, kind, colorHex, originLocal) =>
    set((s) => ({
      vessels: s.vessels.map((v) => {
        if (v.id !== vesselId) return v;
        const origin: [number, number, number] =
          originLocal ??
          (kind === 'clock_wave'
            ? [(Math.random() - 0.5) * 0.2, 0.12, (Math.random() - 0.5) * 0.2]
            : [
                (Math.random() - 0.5) * 0.44,
                kind === 'diffusion' ? 0.92 : 0.65,
                (Math.random() - 0.5) * 0.44,
              ]);

        const plume: FluidPlume = {
          id: makeId('plume'),
          originLocal: origin,
          colorHex,
          radius: kind === 'clock_wave' ? 0.16 : 0.18,
          intensity: kind === 'glow' ? 0.8 : 0.95,
          ageSec: 0,
          kind,
        };

        const nextPlumes = [...v.plumes.slice(-7), plume];
        return {
          ...v,
          plumes: nextPlumes,
          emissiveGlowHex: kind === 'glow' ? colorHex : v.emissiveGlowHex,
          emissiveIntensity:
            kind === 'glow'
              ? Math.max(v.emissiveIntensity, 0.45)
              : v.emissiveIntensity,
          sedimentHeight:
            kind === 'precipitate_cloud'
              ? Math.min(0.32, v.sedimentHeight + 0.04)
              : v.sedimentHeight,
          sedimentColorHex:
            kind === 'precipitate_cloud' ? colorHex : v.sedimentColorHex,
        };
      }),
    })),

  clearPlumes: (vesselId) =>
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vesselId ? { ...v, plumes: [] } : v
      ),
    })),

  advancePlumes: (dt) => {
    const state = useLabStore.getState();
    const clampedDt = Math.min(dt, 0.05);
    const nextSimTime = state.simulationRunning
      ? state.simulationTime + clampedDt
      : state.simulationTime;

    for (let i = 0; i < state.vessels.length; i++) {
      const v = state.vessels[i];
      if (!v) continue;
      const stirBoost = 1 + (v.stirRpm / 400) * 1.35;
      const heatBoost = 1 + v.heatPower * 0.7;
      for (let j = v.plumes.length - 1; j >= 0; j--) {
        const p = v.plumes[j];
        if (!p) continue;
        p.ageSec += clampedDt;
        const speed =
          p.kind === 'clock_wave'
            ? 0.42
            : p.kind === 'precipitate_cloud'
              ? 0.14 * heatBoost
              : 0.22 * stirBoost * heatBoost;
        p.radius = Math.min(2.3, p.radius + speed * clampedDt);
        if (p.kind === 'precipitate_cloud') {
          p.originLocal[1] = Math.max(0.08, p.originLocal[1] - 0.06 * clampedDt);
        }
        if (p.ageSec > 18 && p.kind !== 'glow') {
          p.intensity = Math.max(0.18, p.intensity - clampedDt * 0.08);
        }
      }

      // Advance active heating gently when simulation is running
      if (state.simulationRunning && !v.shattered) {
        const burnerHeating =
          state.burner.enabled && state.burner.attachedVesselId === v.id
            ? 0.65 * state.burner.gasFlow
            : 0;
        const hotplateHeating =
          state.hotplate.enabled && state.hotplate.vesselId === v.id
            ? Math.max(0, (state.hotplate.targetTempK - v.temperatureK) * 0.025)
            : 0;
        if (burnerHeating > 0) {
          v.temperatureK = Math.min(395, v.temperatureK + burnerHeating * clampedDt * 4);
        } else if (hotplateHeating > 0) {
          v.temperatureK = Math.min(
            state.hotplate.targetTempK,
            v.temperatureK + hotplateHeating * clampedDt * 8
          );
        }
        if (v.sealed && v.temperatureK > 330) {
          v.pressurePa = Math.min(900000, v.pressurePa + clampedDt * 18000);
          if (v.pressurePa > 420000) {
            v.shattered = true;
          }
        }
      }
    }

    // Advance solid particles inside vessels (gravity, drag, swirl, dissolution, effervescence)
    const solids = state.solidParticles;
    if (solids.length > 0) {
      const vesselMap = new Map<string, VesselState>();
      for (const v of state.vessels) vesselMap.set(v.id, v);
      for (let i = solids.length - 1; i >= 0; i--) {
        const chunk = solids[i];
        if (!chunk) continue;
        const v = vesselMap.get(chunk.vesselId);
        if (!v) {
          solids.splice(i, 1);
          continue;
        }
        const liquidTop = 0.96;
        if (chunk.floating && chunk.localPos[1] <= liquidTop) {
          chunk.localPos[1] = liquidTop - 0.02 + Math.sin(nextSimTime * 9 + i) * 0.02;
          chunk.velY = 0;
          const ang = nextSimTime * 3.8 + i * 2.1;
          chunk.localPos[0] = Math.max(-0.55, Math.min(0.55, chunk.localPos[0] + Math.cos(ang) * clampedDt * 0.48));
          chunk.localPos[2] = Math.max(-0.55, Math.min(0.55, chunk.localPos[2] + Math.sin(ang) * clampedDt * 0.48));
        } else if (chunk.localPos[1] > 0.05) {
          const inLiquid = chunk.localPos[1] <= liquidTop;
          const g = inLiquid ? -0.32 : -2.6;
          chunk.velY = Math.max(inLiquid ? -0.22 : -1.8, chunk.velY + g * clampedDt);
          chunk.localPos[1] = Math.max(0.05, chunk.localPos[1] + chunk.velY * clampedDt);
        } else {
          chunk.velY = 0;
        }
        // Circular swirl from magnetic stir bar
        if (v.stirRpm > 5 && chunk.localPos[1] <= liquidTop) {
          const omega = (v.stirRpm / 320) * clampedDt * 1.4;
          const cx = chunk.localPos[0];
          const cz = chunk.localPos[2];
          const cosO = Math.cos(omega);
          const sinO = Math.sin(omega);
          chunk.localPos[0] = cx * cosO - cz * sinO;
          chunk.localPos[2] = cx * sinO + cz * cosO;
        }
        // Dissolution / reaction shrink
        if (chunk.localPos[1] <= liquidTop) {
          const dissolveRate = chunk.effervescent
            ? 0.065
            : chunk.reactive
              ? 0.022
              : 0.008;
          chunk.remainingFrac -= dissolveRate * clampedDt * (1 + v.stirRpm / 500);
          if (chunk.remainingFrac <= 0.05) {
            solids.splice(i, 1);
          }
        }
      }
    }

    // Throttled chemistry step (~5 Hz) for vessels with >= 2 reagents so manual mixing triggers live reactions
    if (state.simulationRunning) {
      chemSimAccum += clampedDt;
      if (chemSimAccum >= 0.2) {
        const simDt = Math.min(0.25, chemSimAccum);
        chemSimAccum = 0;
        const hasMix = state.vessels.some(
          (v) => Object.keys(v.contents).length >= 2 && !v.shattered
        );
        if (hasMix) {
          try {
            const res = stepSimulationLocal(state.vessels, simDt, 295.15);
            for (let i = 0; i < state.vessels.length; i++) {
              const target = state.vessels[i];
              const nextV = res.vessels[i];
              if (!target || !nextV) continue;
              // Sync activeReactionRates & gentle thermo without destroying seeded showcase visuals on idle frames
              if (Object.keys(nextV.activeReactionRates).length > 0) {
                target.activeReactionRates = {
                  ...target.activeReactionRates,
                  ...nextV.activeReactionRates,
                };
              }
            }
          } catch {
            // keep running cleanly
          }
        }
      }
    }

    // Mutate simulationTime silently for 60Hz consumers without React re-render storm
    (state as { simulationTime: number }).simulationTime = nextSimTime;

    // 10 Hz throttled telemetry logging (ALWAYS logs even when TelemetryDock is closed/minimized)
    const selected = state.vessels.find((v) => v.id === state.selectedVesselId);
    if (selected && state.simulationRunning) {
      const extra = cachedComputeVesselMetrics ? cachedComputeVesselMetrics(selected) : undefined;
      useTelemetryStore.getState().recordSample(
        nextSimTime,
        selected,
        {
          voltageV: state.sandbox.cellVoltageV,
          currentMa: state.sandbox.cellCurrentMa,
          powerMw: state.sandbox.cellVoltageV * state.sandbox.cellCurrentMa,
        },
        extra
      );
    }
  },

  resetBench: () => {
    if (onResetReplayCallback) {
      try {
        onResetReplayCallback();
      } catch {
        // safe no-op
      }
    }
    chemSimAccum = 0;
    set((s) => ({
      vessels: [],
      benchItems: [],
      stagedReagent: null,
      solidParticles: [],
      selectedVesselId: null,
      selectedBenchItemId: null,
      showElectroSandbox: false,
      sandbox: { ...s.sandbox, activeTab: 'none' },
      burner: { ...s.burner, enabled: false, attachedVesselId: null },
      hotplate: { ...s.hotplate, enabled: false, stirRpm: 0, vesselId: null },
      burette: {
        ...s.burette,
        visible: false,
        mountedOnStand: true,
        stopcockOpen: 0,
        dropping: false,
        targetVesselId: null,
      },
      smokeGenerator: { ...s.smokeGenerator, enabled: false },
      laserPointer: { ...s.laserPointer, enabled: false },
      balance: { ...s.balance, enabled: false, vesselId: null },
      probes: {
        thermometer: false,
        ph: false,
        pressure: false,
        conductivity: false,
        thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
        thermometerVesselId: null,
        vesselId: null,
      },
      equipment: {
        burnerOn: false,
        hotplateOn: false,
        buretteOpen: false,
        smokeGeneratorOn: false,
        laserOn: false,
      },
      standMountedVesselId: null,
      clearVfxNonce: s.clearVfxNonce + 1,
      simulationTime: 0,
      lastEvents: [],
      activePour: null,
    }));
  },

  loadShowcaseBench: () =>
    set((s) => ({
      vessels: createInitialVessels(),
      benchItems: [],
      stagedReagent: null,
      solidParticles: [],
      selectedVesselId: 'vessel-erlenmeyer-1',
      selectedBenchItemId: null,
      showElectroSandbox: false,
      sandbox: { ...s.sandbox, activeTab: 'none' },
      hotplate: { ...s.hotplate, enabled: true, stirRpm: 420, vesselId: 'vessel-erlenmeyer-1' },
      burette: { ...s.burette, visible: true, targetVesselId: 'vessel-erlenmeyer-1', dropping: false, stopcockOpen: 0 },
      probes: { thermometer: true, ph: true, pressure: false, conductivity: false, thermometerPos: [-0.36, BENCH_TOP_Y + 0.08, 0.14], thermometerVesselId: 'vessel-erlenmeyer-1', vesselId: 'vessel-erlenmeyer-1' },
      standMountedVesselId: null,
      clearVfxNonce: s.clearVfxNonce + 1,
      simulationTime: 0,
      lastEvents: [],
      activePour: null,
    })),

  loadCourseSetup: (labId) => {
    const state = get();
    state.resetBench();

    const makeItem = (
      itemModel: BenchItemModel,
      name: string,
      position: [number, number, number],
      colorHex: string,
      actionHint: string
    ): SpawnedBenchItem => ({
      id: makeId(`course-${itemModel}`),
      toolId: `course-${itemModel}`,
      name,
      category: 'course',
      itemModel,
      position,
      rotation: [0, 0, 0],
      colorHex,
      active: false,
      statusText: actionHint,
      sampledColorHex: itemModel === 'ph_strip_pack' ? '#d4c98c' : undefined,
      numericValue: itemModel === 'uv_vis_spec' || itemModel === 'gas_syringe' ? 0 : undefined,
      actionHint,
      lastUsedAt: Date.now(),
    });

    const makeVessel = (
      id: string,
      label: string,
      kind: VesselKind,
      capacityMl: number,
      volumeMl: number,
      position: [number, number, number],
      contents: Record<string, number>,
      pH: number,
      baseColorHex: string,
      baseOpacity: number,
      opts?: Partial<VesselState>
    ): VesselState => ({
      id,
      label,
      kind,
      capacityMl,
      volumeMl,
      position,
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: opts?.inFumeHood ?? false,
      hasStirBar: kind === 'beaker' || kind === 'erlenmeyer' || kind === 'round_bottom',
      temperatureK: 295.15,
      pressurePa: 101325,
      stirRpm: opts?.stirRpm ?? 0,
      heatPower: opts?.heatPower ?? 0,
      contents,
      pH,
      baseColorHex,
      baseOpacity,
      emissiveIntensity: 0,
      plumes: opts?.plumes ?? [],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#e6ecf2',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: {},
      ...opts,
    });

    if (labId === 'ap-titration' || labId === 'al-standard-titration') {
      const v = makeVessel(
        'vessel-erlenmeyer-1',
        '250 mL Erlenmeyer',
        'erlenmeyer',
        250,
        150,
        [-0.36, BENCH_TOP_Y, 0.14],
        { h2o: 8.3, hcl: 0.012, phenolphthalein: 0.0002 },
        1.9,
        '#e6eff5',
        0.24,
        { stirRpm: 280 }
      );
      set((s) => ({
        vessels: [v],
        selectedVesselId: v.id,
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
        burette: { ...s.burette, visible: true, mountedOnStand: true, targetVesselId: v.id, stopcockOpen: 0, dropping: false },
        hotplate: { ...s.hotplate, enabled: true, stirRpm: 280, vesselId: v.id },
        probes: { thermometer: false, ph: true, pressure: false, conductivity: false, thermometerPos: [-0.12, BENCH_TOP_Y, 0.34], thermometerVesselId: null, vesselId: v.id },
      }));
      return;
    }

    if (labId === 'ap-beer-lambert') {
      const v = makeVessel(
        'vessel-cylinder-biphasic',
        '100 mL Graduated Cylinder',
        'graduated_cylinder',
        100,
        65,
        [-0.22, BENCH_TOP_Y, 0.12],
        { h2o: 3.5, cuso4: 0.008 },
        5.8,
        '#1c7ca6',
        0.44
      );
      const spec = makeItem('uv_vis_spec', 'UV-Vis Spectrophotometer', [0.16, BENCH_TOP_Y, 0.14], '#cbd5e1', 'Click to measure A');
      set((s) => ({
        vessels: [v],
        benchItems: [spec],
        selectedVesselId: v.id,
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      }));
      return;
    }

    if (labId === 'ap-calorimetry-hess' || labId === 'ib-sl-neutralization') {
      const v = makeVessel(
        'vessel-erlenmeyer-1',
        '250 mL Erlenmeyer',
        'erlenmeyer',
        250,
        150,
        [-0.22, BENCH_TOP_Y, 0.14],
        { h2o: 8.3, hcl: 0.02 },
        1.7,
        '#e6eff5',
        0.24,
        { stirRpm: 240 }
      );
      const cup = makeItem('calorimeter_cup', 'Insulated Calorimeter Cup', [0.14, BENCH_TOP_Y, 0.14], '#e2e8f0', 'Click to measure q');
      set((s) => ({
        vessels: [v],
        benchItems: [cup],
        selectedVesselId: v.id,
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
        probes: { thermometer: true, ph: false, pressure: false, conductivity: false, thermometerPos: [v.position[0], BENCH_TOP_Y + 0.08, v.position[2]], thermometerVesselId: v.id, vesselId: v.id },
      }));
      return;
    }

    if (labId === 'ap-iodine-clock') {
      const v = makeVessel(
        'vessel-hood-clock',
        '250 mL Hood Beaker (Clock)',
        'beaker',
        250,
        160,
        [0.85, FUME_HOOD_FLOOR_Y, -0.18],
        { h2o: 8.9, kio3: 0.012, starch: 0.002 },
        5.2,
        '#e4ebf0',
        0.22,
        { inFumeHood: true, stirRpm: 220 }
      );
      set((s) => ({
        vessels: [v],
        selectedVesselId: v.id,
        cameraPreset: 'fume_hood',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      }));
      return;
    }

    if (
      labId === 'ap-galvanic-nernst' ||
      labId === 'ib-hl-voltaic-electrolytic' ||
      labId === 'al-electrode-potentials'
    ) {
      const mode = labId === 'ib-hl-voltaic-electrolytic' ? 'electrolytic' : 'galvanic';
      set((s) => ({
        vessels: [],
        benchItems: [],
        selectedVesselId: null,
        showElectroSandbox: true,
        sandbox: { ...s.sandbox, activeTab: 'electro', cellMode: mode },
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      }));
      return;
    }

    if (labId === 'ib-sl-molar-volume-h2' || labId === 'al-gas-evolution-rate') {
      const id = labId === 'ib-sl-molar-volume-h2' ? 'vessel-beaker-precip' : 'vessel-rbf-luminol';
      const label = labId === 'ib-sl-molar-volume-h2' ? '400 mL Beaker (Mg+HCl)' : '500 mL Round-Bottom (H₂O₂)';
      const kind: VesselKind = labId === 'ib-sl-molar-volume-h2' ? 'beaker' : 'round_bottom';
      const contents: Record<string, number> =
        labId === 'ib-sl-molar-volume-h2'
          ? { h2o: 10, hcl: 0.04 }
          : { h2o: 12, h2o2: 0.08 };
      const v = makeVessel(id, label, kind, labId === 'ib-sl-molar-volume-h2' ? 400 : 500, 180, [-0.24, BENCH_TOP_Y, 0.14], contents, 2.2, '#e6eff5', 0.24);
      const syringe = makeItem('gas_syringe', 'Gas Syringe (100 mL)', [0.16, BENCH_TOP_Y, 0.14], '#cbd5e1', 'Click to collect gas');
      set((s) => ({
        vessels: [v],
        benchItems: [syringe],
        selectedVesselId: v.id,
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      }));
      return;
    }

    if (labId === 'ib-hl-esterification') {
      const v = makeVessel(
        'vessel-rbf-luminol',
        '500 mL Round-Bottom (Ester)',
        'round_bottom',
        500,
        220,
        [-0.36, BENCH_TOP_Y, 0.14],
        { h2o: 4, ethanol: 0.12, acetic_acid: 0.12 },
        3.2,
        '#eceae2',
        0.26,
        { stirRpm: 240, heatPower: 0.4 }
      );
      const rig = makeItem('distillation_rig', 'Reflux Distillation Rig', [0.16, BENCH_TOP_Y, 0.14], '#cbd5e1', 'Click to reflux');
      set((s) => ({
        vessels: [v],
        benchItems: [rig],
        selectedVesselId: v.id,
        hotplate: { ...s.hotplate, enabled: true, targetTempK: 338.15, stirRpm: 240, vesselId: v.id },
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      }));
      return;
    }

    if (labId === 'al-displacement-enthalpy') {
      const v = makeVessel(
        'vessel-beaker-precip',
        '400 mL Beaker (CuSO₄)',
        'beaker',
        400,
        200,
        [-0.22, BENCH_TOP_Y, 0.14],
        { h2o: 11, cuso4: 0.04 },
        5.5,
        '#1c7ca6',
        0.48,
        { stirRpm: 180 }
      );
      const cup = makeItem('calorimeter_cup', 'Insulated Calorimeter Cup', [0.16, BENCH_TOP_Y, 0.14], '#e2e8f0', 'Click to measure q');
      set((s) => ({
        vessels: [v],
        benchItems: [cup],
        selectedVesselId: v.id,
        cameraPreset: 'bench_focus',
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
        probes: { thermometer: true, ph: false, pressure: false, conductivity: false, thermometerPos: [v.position[0], BENCH_TOP_Y + 0.08, v.position[2]], thermometerVesselId: v.id, vesselId: v.id },
      }));
      return;
    }

    const v = makeVessel('vessel-erlenmeyer-1', '250 mL Erlenmeyer', 'erlenmeyer', 250, 120, [-0.2, BENCH_TOP_Y, 0.14], { h2o: 6.7 }, 7.0, '#e6eff5', 0.24);
    set({ vessels: [v], selectedVesselId: v.id });
  },

  setSimulationRunning: (simulationRunning) => set({ simulationRunning }),
  setBackendId: (backendId) => set({ backendId }),

  moveVessel: (vesselId, position, rotation) =>
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vesselId
          ? {
              ...v,
              position,
              rotation: rotation ?? v.rotation,
              inFumeHood: position[0] > 0.42 && position[2] < 0.22,
            }
          : v
      ),
    })),

  addReagent: (vesselId, reagentId, moles, originLocal) =>
    set((s) => {
      const nextVessels = s.vessels.map((v) => {
        if (v.id !== vesselId) return v;
        const nextContents: Record<string, number> = {
          ...v.contents,
          [reagentId]: Math.max(0, (v.contents[reagentId] ?? 0) + moles),
        };
        const deltaMl = Math.min(v.capacityMl - v.volumeMl, Math.max(0.5, moles * 20));
        const nextPh = approximateBulkPh(nextContents);
        let tempK = v.temperatureK;
        let nextColor = v.baseColorHex;
        let nextEmissive = v.emissiveIntensity;
        let nextGlow = v.emissiveGlowHex;
        let nextSediment = v.sedimentHeight;
        let nextCrystal = v.crystalProgress;
        let nextFoam = v.foamExpansion;
        let nextSmoke = v.smokeEmissions;
        let plumeKind: FluidPlumeKind = 'diffusion';
        let plumeColor = '#1c7ca6';

        // Exothermic & visual feedback for key demo reagents
        if (reagentId === 'naoh' || reagentId === 'koh') {
          if ((v.contents['hcl'] ?? 0) > 0.001) {
            tempK += Math.min(18, moles * 350);
          }
          if ((v.contents['phenolphthalein'] ?? 0) > 0 && nextPh >= 8.2) {
            plumeColor = '#c41e68';
            nextColor = '#edd6e1';
          }
        } else if (reagentId === 'ki' && (v.contents['pb_no3_2'] ?? 0) > 0) {
          plumeKind = 'precipitate_cloud';
          plumeColor = '#d19b12';
          nextSediment = Math.min(0.32, nextSediment + 0.06);
        } else if (reagentId === 'ki' && (v.contents['h2o2'] ?? 0) > 0.01) {
          tempK += 12;
          nextFoam = Math.min(1.4, nextFoam + 0.55);
          plumeColor = '#e2d4ae';
        } else if (reagentId === 'mg' && (v.contents['hcl'] ?? 0) > 0.005) {
          tempK += 8;
          nextSmoke = [
            {
              gasId: 'h2',
              rateMolPerSec: 0.04,
              molarMass: 2.016,
              temperatureK: tempK,
              colorHex: '#d4d8dd',
              opacity: 0.28,
              buoyancyFactor: 0.93,
            },
          ];
        } else if (reagentId === 'zn' && (v.contents['cuso4'] ?? 0) > 0.005) {
          tempK += 11;
          nextSediment = Math.min(0.28, nextSediment + 0.05);
          plumeColor = '#8f4716';
          plumeKind = 'precipitate_cloud';
        } else if (reagentId === 'luminol') {
          plumeKind = 'glow';
          plumeColor = '#1d63e6';
          nextGlow = '#1d63e6';
          nextEmissive = Math.max(nextEmissive, 0.45);
        } else if (reagentId === 'na_acetate') {
          nextCrystal = Math.min(1.0, nextCrystal + 0.35);
          tempK += 9;
        } else if (reagentId === 'co2_solid') {
          tempK = Math.max(205, tempK - 22);
          nextSmoke = [
            {
              gasId: 'co2',
              rateMolPerSec: 0.14,
              molarMass: 44.01,
              temperatureK: 215,
              colorHex: '#cbd5e1',
              opacity: 0.78,
              buoyancyFactor: -1.1,
            },
          ];
        } else if (reagentId === 'cuso4') {
          plumeColor = '#1c7ca6';
        } else if (reagentId === 'phenolphthalein' && nextPh >= 8.2) {
          plumeColor = '#c41e68';
        }

        const origin: [number, number, number] =
          originLocal ?? [(Math.random() - 0.5) * 0.3, 0.78, (Math.random() - 0.5) * 0.3];

        const nextPlumes: FluidPlume[] = [
          ...v.plumes.slice(-7),
          {
            id: makeId('add'),
            originLocal: origin,
            colorHex: plumeColor,
            radius: 0.2,
            intensity: plumeKind === 'glow' ? 0.8 : 0.95,
            ageSec: 0,
            kind: plumeKind,
          },
        ];

        return {
          ...v,
          contents: nextContents,
          volumeMl: Number((v.volumeMl + deltaMl).toFixed(1)),
          pH: Number(nextPh.toFixed(2)),
          temperatureK: tempK,
          baseColorHex: nextColor,
          emissiveIntensity: nextEmissive,
          emissiveGlowHex: nextGlow,
          sedimentHeight: nextSediment,
          crystalProgress: nextCrystal,
          foamExpansion: nextFoam,
          smokeEmissions: nextSmoke,
          plumes: nextPlumes,
        };
      });

      const evt: SimEventEntry = {
        t: s.simulationTime,
        vesselId,
        tag: `Added ${moles} mol ${reagentId}`,
        severity: 'info',
      };

      // Spawn visible 3D solid granules/chunks whenever a solid reagent is added
      const meta = getReagentById(reagentId);
      const targetAfter = nextVessels.find((v) => v.id === vesselId);
      const spawnSolids =
        meta && meta.phase === 'solid' && targetAfter
          ? buildSolidChunksForAddition(
              vesselId,
              reagentId,
              SOLUBLE_SALTS_COLOR[reagentId] ?? meta.colorHex ?? '#cbd5e1',
              Math.min(16, Math.max(8, Math.round(moles * 240))),
              targetAfter.contents
            )
          : [];
      const nextSolids =
        spawnSolids.length > 0
          ? [...s.solidParticles.slice(-(MAX_SOLID_PARTICLES - spawnSolids.length)), ...spawnSolids]
          : s.solidParticles;

      return {
        vessels: nextVessels,
        solidParticles: nextSolids,
        lastEvents: [...s.lastEvents.slice(-24), evt],
      };
    }),

  pourVessel: (sourceId, targetId, volumeMl) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === sourceId);
    const dst = state.vessels.find((v) => v.id === targetId);
    if (!src || !dst || src.id === dst.id || src.volumeMl <= 0) return;
    const poured = Math.min(volumeMl, src.volumeMl, dst.capacityMl - dst.volumeMl);
    if (poured <= 0) return;
    const ratio = poured / src.volumeMl;

    set((s) => ({
      activePour: {
        sourceId,
        targetId,
        tiltAngle: 0.95,
        colorHex: src.baseColorHex,
        flowRate: 0.75,
      },
      vessels: s.vessels.map((v) => {
        if (v.id === sourceId) {
          const nextContents: Record<string, number> = {};
          for (const [k, mol] of Object.entries(v.contents)) {
            nextContents[k] = mol * (1 - ratio);
          }
          return {
            ...v,
            volumeMl: Number((v.volumeMl - poured).toFixed(1)),
            contents: nextContents,
          };
        }
        if (v.id === targetId) {
          const nextContents: Record<string, number> = { ...v.contents };
          for (const [k, mol] of Object.entries(src.contents)) {
            nextContents[k] = (nextContents[k] ?? 0) + mol * ratio;
          }
          return {
            ...v,
            volumeMl: Number((v.volumeMl + poured).toFixed(1)),
            contents: nextContents,
            pH: Number(approximateBulkPh(nextContents).toFixed(2)),
          };
        }
        return v;
      }),
    }));

    window.setTimeout(() => {
      if (useLabStore.getState().activePour?.sourceId === sourceId) {
        useLabStore.setState({ activePour: null });
      }
    }, 1200);
  },

  spawnVessel: (kind, label, capacityMl = 250) => {
    const id = makeId(`vessel-${kind}`);
    const count = get().vessels.length;
    const offsetX = Math.min(0.4, -0.55 + (count % 5) * 0.24);
    const vessel: VesselState = {
      id,
      label,
      kind,
      capacityMl,
      volumeMl: 0,
      position: [offsetX, BENCH_TOP_Y, 0.22],
      rotation: [0, 0, 0],
      sealed: kind === 'pressure_flask',
      inFumeHood: false,
      hasStirBar: kind === 'beaker' || kind === 'erlenmeyer' || kind === 'round_bottom',
      temperatureK: 295.15,
      pressurePa: 101325,
      stirRpm: 0,
      heatPower: 0,
      contents: {},
      pH: 7.0,
      baseColorHex: '#e6eff5',
      baseOpacity: 0.22,
      emissiveIntensity: 0,
      plumes: [],
      smokeEmissions: [],
      sedimentHeight: 0,
      sedimentColorHex: '#e6ecf2',
      crystalProgress: 0,
      foamExpansion: 0,
      activeReactionRates: {},
    };
    set((s) => ({ vessels: [...s.vessels, vessel], selectedVesselId: id }));
    return id;
  },

  removeVessel: (vesselId) =>
    set((s) => {
      const nextVessels = s.vessels.filter((v) => v.id !== vesselId);
      const nextSelected =
        s.selectedVesselId === vesselId
          ? (nextVessels[0]?.id ?? null)
          : s.selectedVesselId;
      return {
        vessels: nextVessels,
        selectedVesselId: nextSelected,
      };
    }),

  spawnBenchItem: (tool) => {
    const rawModel = (tool.itemModel ?? '').toLowerCase();
    const state = get();
    // Route built-in equipment rigs cleanly instead of duplicating meshes
    if (rawModel === 'burner') {
      state.setBurner({ enabled: !state.burner.enabled });
      return 'builtin-burner';
    }
    if (rawModel === 'hotplate') {
      state.setHotplate({ enabled: !state.hotplate.enabled });
      return 'builtin-hotplate';
    }
    if (rawModel === 'smoke_gen') {
      state.setSmokeGenerator({ enabled: !state.smokeGenerator.enabled });
      return 'builtin-smoke-gen';
    }
    if (rawModel === 'laser') {
      state.setLaserPointer({ enabled: !state.laserPointer.enabled });
      return 'builtin-laser';
    }
    if (rawModel === 'balance') {
      state.setBalance({ taredOffsetG: 0, vesselId: state.selectedVesselId });
      return 'builtin-balance';
    }
    if (rawModel === 'probe') {
      state.setProbes({
        thermometer: true,
        ph: true,
        pressure: true,
        conductivity: true,
        vesselId: state.selectedVesselId,
      });
      return 'builtin-probe';
    }

    const itemModel = inferBenchItemModel(tool);
    const id = makeId(`item-${itemModel}`);
    // Curated non-overlapping benchtop slots clear of all default vessels
    const SAFE_SLOTS: ReadonlyArray<[number, number]> = [
      [-0.88, 0.40],
      [-0.62, 0.40],
      [-0.36, 0.40],
      [-0.10, 0.40],
      [0.16, 0.40],
      [0.36, 0.40],
      [-0.86, -0.26],
      [-0.58, -0.26],
      [-0.30, -0.26],
      [-0.02, -0.26],
      [0.20, -0.26],
    ];
    const idx = state.benchItems.length;
    const baseSlot = SAFE_SLOTS[idx % SAFE_SLOTS.length] ?? [-0.88, 0.40];
    const wrapRow = Math.floor(idx / SAFE_SLOTS.length);
    const x = Math.min(0.38, Math.max(-1.02, baseSlot[0] + wrapRow * 0.06));
    const z = baseSlot[1] + (baseSlot[1] > 0 ? wrapRow * 0.06 : -wrapRow * 0.06);
    const item: SpawnedBenchItem = {
      id,
      toolId: tool.id,
      name: tool.name,
      category: tool.category,
      itemModel,
      position: [x, BENCH_TOP_Y, z],
      rotation: [0, (idx % 3 - 1) * 0.08, 0],
      colorHex: tool.colorHex ?? (itemModel === 'wash_bottle' ? '#dce4ea' : '#cbd5e1'),
      active: false,
      statusText: tool.actionHint ?? 'Ready',
      sampledColorHex: itemModel === 'ph_strip_pack' ? '#d4c98c' : undefined,
      numericValue: itemModel === 'uv_vis_spec' ? 0 : undefined,
      actionHint: tool.actionHint,
      lastUsedAt: Date.now(),
    };
    set((s) => ({
      benchItems: [...s.benchItems, item],
      lastEvents: [
        ...s.lastEvents.slice(-24),
        { t: s.simulationTime, vesselId: id, tag: `Spawned ${tool.name}`, severity: 'info' },
      ],
    }));
    return id;
  },

  moveBenchItem: (id, position) =>
    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === id ? { ...it, position } : it
      ),
    })),

  removeBenchItem: (id) =>
    set((s) => ({
      benchItems: s.benchItems.filter((it) => it.id !== id),
      selectedBenchItemId:
        s.selectedBenchItemId === id ? null : s.selectedBenchItemId,
    })),

  clearBenchItems: () =>
    set({
      benchItems: [],
      selectedBenchItemId: null,
    }),

  deleteSelected: () => {
    const s = get();
    if (s.selectedBenchItemId) {
      s.removeBenchItem(s.selectedBenchItemId);
    } else if (s.selectedVesselId) {
      s.removeVessel(s.selectedVesselId);
    }
  },

  interactBenchItem: (id) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === id);
    if (!item) return;
    const targetId = state.selectedVesselId ?? state.vessels[0]?.id ?? null;
    const target = targetId ? state.vessels.find((v) => v.id === targetId) : undefined;
    let statusText = 'Used';
    let sampledColorHex = item.sampledColorHex;
    let numericValue = item.numericValue;
    let active = !item.active;

    if (item.itemModel === 'wash_bottle' && target) {
      state.addReagent(target.id, 'h2o', 0.83, [0, 0.9, 0]);
      statusText = `Added 15 mL H₂O`;
      active = true;
    } else if (item.itemModel === 'ice_bath' && target) {
      const nextT = Math.max(255, target.temperatureK - 15);
      state.updateVesselParam(target.id, { temperatureK: nextT });
      statusText = `Chilled to ${(nextT - 273.15).toFixed(1)} °C`;
      active = true;
    } else if (item.itemModel === 'ph_strip_pack' && target) {
      sampledColorHex = phToUniversalHex(target.pH);
      statusText = `Sampled pH ${target.pH.toFixed(2)}`;
      numericValue = Number(target.pH.toFixed(2));
      active = true;
    } else if (item.itemModel === 'uv_vis_spec' && target) {
      const soluteMol = Object.entries(target.contents)
        .filter(([k]) => k !== 'h2o')
        .reduce((acc, [, v]) => acc + v, 0);
      const concM = soluteMol / Math.max(0.05, target.volumeMl / 1000);
      const absorbance = Number(Math.min(2.4, Math.max(0.01, concM * 1.45)).toFixed(3));
      numericValue = absorbance;
      sampledColorHex = target.baseColorHex;
      statusText = `A = ${absorbance.toFixed(3)} AU`;
      active = true;
    } else if (item.itemModel === 'centrifuge' && target) {
      const nextSed = Math.min(0.32, target.sedimentHeight + 0.06);
      state.updateVesselParam(target.id, { sedimentHeight: nextSed });
      numericValue = active ? 3600 : 0;
      statusText = active ? 'Spinning 3600 RPM • Settled' : 'Stopped';
    } else if (item.itemModel === 'mortar_pestle' && target) {
      state.updateVesselParam(target.id, { stirRpm: Math.min(1200, target.stirRpm + 180) });
      statusText = 'Ground solid • +rate';
      active = true;
    } else if (item.itemModel === 'dropper_pipette' && target) {
      state.spawnPlume(target.id, 'diffusion', '#1c7ca6', [0, 0.9, 0]);
      statusText = 'Dispensed 1 drop';
      active = true;
    } else if (item.itemModel === 'stir_rod' && target) {
      state.updateVesselParam(target.id, { stirRpm: Math.min(1200, target.stirRpm + 220) });
      statusText = 'Stirred mixture';
    } else if (item.itemModel === 'calorimeter_cup' && target) {
      const deltaC = Number((target.temperatureK - 295.15).toFixed(1));
      const dHKj = Number((-(target.volumeMl * 4.184 * deltaC) / 1000).toFixed(2));
      numericValue = dHKj;
      statusText = `Insulated • q = ${dHKj.toFixed(2)} kJ`;
      active = true;
    } else if (item.itemModel === 'gas_syringe' && target) {
      const gasRate = target.smokeEmissions.reduce((a, sm) => a + sm.rateMolPerSec, 0);
      const addedMl = Math.max(4.5, Number((gasRate * 240).toFixed(1)));
      numericValue = Math.min(100, Number(((item.numericValue ?? 0) + addedMl).toFixed(1)));
      statusText = `Collected ${numericValue.toFixed(1)} mL gas`;
      active = true;
    } else if (item.itemModel === 'water_bath' && target) {
      const nextT = Math.max(target.temperatureK, 333.15);
      state.updateVesselParam(target.id, { temperatureK: nextT, heatPower: 0.45 });
      numericValue = Number((nextT - 273.15).toFixed(1));
      statusText = `Heating bath → ${numericValue.toFixed(1)} °C`;
      active = true;
    } else if (item.itemModel === 'distillation_rig' && target) {
      state.updateVesselParam(target.id, { temperatureK: Math.max(target.temperatureK, 351.15), heatPower: 0.72 });
      statusText = 'Reflux condensing vapor';
      active = true;
    } else if (item.itemModel === 'kipp_generator' && target) {
      state.spawnPlume(target.id, 'diffusion', '#e6eff5', [0, 0.85, 0]);
      numericValue = (item.numericValue ?? 0) + 12;
      statusText = 'CO₂ / H₂ bubbling on demand';
      active = true;
    } else if (item.itemModel === 'pipette_pump' && target) {
      state.addReagent(target.id, 'h2o', 0.28, [0, 0.9, 0]);
      statusText = 'Dispensed 5.0 mL aliquot';
      active = true;
    }

    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === id
          ? {
              ...it,
              active,
              statusText,
              sampledColorHex,
              numericValue,
              lastUsedAt: Date.now(),
            }
          : it
      ),
      lastEvents: [
        ...s.lastEvents.slice(-24),
        { t: s.simulationTime, vesselId: id, tag: `${item.name}: ${statusText}`, severity: 'info' },
      ],
    }));
  },

  setBurner: (patch) =>
    set((s) => {
      const nextBurner = { ...s.burner, ...patch };
      const targetId = nextBurner.attachedVesselId ?? s.standMountedVesselId ?? s.selectedVesselId;
      return {
        burner: nextBurner,
        vessels: targetId
          ? s.vessels.map((v) =>
              v.id === targetId
                ? { ...v, heatPower: nextBurner.enabled ? Math.min(1, Math.max(0.1, nextBurner.gasFlow)) : 0 }
                : v
            )
          : s.vessels,
      };
    }),
  setHotplate: (patch) =>
    set((s) => {
      const nextHp = { ...s.hotplate, ...patch };
      const targetId = nextHp.vesselId ?? s.selectedVesselId;
      const heatPower = nextHp.enabled
        ? Math.min(1, Math.max(0, (nextHp.targetTempK - 298.15) / 325))
        : 0;
      return {
        hotplate: nextHp,
        vessels: targetId
          ? s.vessels.map((v) =>
              v.id === targetId
                ? {
                    ...v,
                    stirRpm: nextHp.enabled ? nextHp.stirRpm : 0,
                    heatPower,
                    ...(patch.targetTempK !== undefined && nextHp.enabled
                      ? { temperatureK: Math.min(nextHp.targetTempK, Math.max(v.temperatureK, 295.15 + heatPower * 80)) }
                      : {}),
                  }
                : v
            )
          : s.vessels,
      };
    }),
  setBurette: (patch) => set((s) => ({ burette: { ...s.burette, ...patch } })),
  setSmokeGenerator: (patch) =>
    set((s) => ({ smokeGenerator: { ...s.smokeGenerator, ...patch } })),
  setLaserPointer: (patch) =>
    set((s) => ({ laserPointer: { ...s.laserPointer, ...patch } })),
  setBalance: (patch) => set((s) => ({ balance: { ...s.balance, ...patch } })),
  setProbes: (patch) => set((s) => ({ probes: { ...s.probes, ...patch } })),

  fillBurette: (reagentId, volumeMl = 10, reagentName, colorHex) =>
    set((s) => {
      const nextVol = Math.min(s.burette.capacityMl, Number((s.burette.volumeMl + volumeMl).toFixed(2)));
      return {
        burette: {
          ...s.burette,
          visible: true,
          reagentId,
          reagentName: reagentName ?? reagentId,
          colorHex: colorHex ?? s.burette.colorHex,
          volumeMl: nextVol,
        },
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'burette', tag: `Filled burette +${volumeMl} mL ${reagentName ?? reagentId}`, severity: 'info' },
        ],
      };
    }),

  setBuretteMounted: (mounted, position) =>
    set((s) => ({
      burette: {
        ...s.burette,
        visible: true,
        mountedOnStand: mounted,
        position: mounted
          ? [-0.36, BENCH_TOP_Y, 0.14]
          : (position ?? [0.06, BENCH_TOP_Y, 0.36]),
      },
      standMountedVesselId: mounted ? null : s.standMountedVesselId,
    })),

  mountVesselOnStand: (vesselId) =>
    set((s) => ({
      standMountedVesselId: vesselId,
      burette: vesselId ? { ...s.burette, mountedOnStand: false } : s.burette,
      vessels: vesselId
        ? s.vessels.map((v) =>
            v.id === vesselId
              ? { ...v, position: [-0.36, BENCH_TOP_Y + 0.18, 0.14] }
              : v
          )
        : s.vessels,
    })),

  moveThermometer: (pos, attachedVesselId) =>
    set((s) => ({
      probes: {
        ...s.probes,
        thermometer: true,
        thermometerPos: pos,
        thermometerVesselId: attachedVesselId,
        vesselId: attachedVesselId ?? s.probes.vesselId,
      },
    })),

  toggleThermometer: () =>
    set((s) => ({
      probes: {
        ...s.probes,
        thermometer: !s.probes.thermometer,
      },
    })),

  stageReagentBottle: (reagentId, preferredMode) => {
    const state = get();
    const meta: Reagent | undefined = getReagentById(reagentId);
    const phase: Phase = meta?.phase ?? 'aqueous';
    const category = meta?.category ?? 'salt';
    const name = meta?.name ?? reagentId;
    const formula = meta?.formula ?? reagentId;
    const colorHex = meta?.colorHex ?? '#e6eff5';
    const opacity = meta?.opacity ?? 0.55;

    // Auto-spawn a clean 250 mL beaker if the table is empty
    let targetId = state.selectedVesselId ?? state.vessels[0]?.id ?? null;
    if (!targetId) {
      targetId = state.spawnVessel('beaker', '250 mL Beaker', 250);
      set((s) => ({
        vessels: s.vessels.map((v) =>
          v.id === targetId
            ? {
                ...v,
                volumeMl: 100,
                contents: { h2o: 5.55 },
                baseColorHex: '#e6eff5',
                baseOpacity: 0.22,
              }
            : v
        ),
      }));
    }

    const target = get().vessels.find((v) => v.id === targetId);
    const bx = target ? Math.min(0.32, target.position[0] + 0.19) : 0.12;
    const bz = target ? target.position[2] + 0.04 : 0.18;

    const mode: DispenseToolMode =
      preferredMode ??
      (phase === 'solid'
        ? 'spoon'
        : category === 'indicator' || category === 'fluorophore'
          ? 'pipette'
          : 'pour');

    set({
      stagedReagent: {
        reagentId,
        name,
        formula,
        phase,
        category,
        colorHex,
        opacity,
        position: [bx, BENCH_TOP_Y, bz],
        toolMode: mode,
        isDispensing: false,
        totalAddedMol: 0,
        totalAddedMl: 0,
        scoopCount: 0,
        targetVesselId: targetId,
      },
    });
  },

  setStagedToolMode: (toolMode) =>
    set((s) => ({
      stagedReagent: s.stagedReagent
        ? { ...s.stagedReagent, toolMode, isDispensing: false }
        : null,
    })),

  setStagedDispensing: (isDispensing) =>
    set((s) => ({
      stagedReagent: s.stagedReagent
        ? { ...s.stagedReagent, isDispensing }
        : null,
    })),

  dispenseFromStaged: (amountMol) => {
    const state = get();
    const staged = state.stagedReagent;
    if (!staged) return;
    const targetId =
      staged.targetVesselId ??
      state.selectedVesselId ??
      state.vessels[0]?.id ??
      null;
    if (!targetId) return;

    const mode = staged.toolMode;
    const mol =
      amountMol ??
      (mode === 'pipette' ? 0.002 : mode === 'spoon' ? 0.02 : 0.015);
    const ml = mode === 'pipette' ? 0.25 : mode === 'spoon' ? 1.0 : 4.0;

    state.addReagent(targetId, staged.reagentId, mol, [
      (Math.random() - 0.5) * 0.22,
      0.92,
      (Math.random() - 0.5) * 0.22,
    ]);

    // If user explicitly scooped with Spoon on a salt whose catalog entry is 'aqueous', still spawn visible 3D solid crystals
    if (mode === 'spoon' && staged.phase !== 'solid') {
      const targetAfter = get().vessels.find((v) => v.id === targetId);
      if (targetAfter) {
        const extra = buildSolidChunksForAddition(
          targetId,
          staged.reagentId,
          SOLUBLE_SALTS_COLOR[staged.reagentId] ?? staged.colorHex,
          10,
          targetAfter.contents
        );
        set((s) => ({
          solidParticles: [
            ...s.solidParticles.slice(-(MAX_SOLID_PARTICLES - extra.length)),
            ...extra,
          ],
        }));
      }
    }

    set((s) => ({
      stagedReagent: s.stagedReagent
        ? {
            ...s.stagedReagent,
            totalAddedMol: Number((s.stagedReagent.totalAddedMol + mol).toFixed(4)),
            totalAddedMl: Number((s.stagedReagent.totalAddedMl + ml).toFixed(2)),
            scoopCount:
              mode === 'spoon'
                ? s.stagedReagent.scoopCount + 1
                : s.stagedReagent.scoopCount,
          }
        : null,
    }));
  },

  dismissStagedBottle: () => set({ stagedReagent: null }),

  dispenseBuretteDrop: (volumeMl = 0.05) => {
    const state = get();
    const targetId = state.burette.targetVesselId ?? state.selectedVesselId ?? state.vessels[0]?.id ?? null;
    if (!targetId || state.burette.volumeMl <= 0) return;
    const actualVol = Math.min(volumeMl, state.burette.volumeMl);
    const moles = actualVol * 0.05; // ~0.05 mol per mL concentrated demo step scaled cleanly
    set((s) => ({
      burette: {
        ...s.burette,
        volumeMl: Math.max(0, Number((s.burette.volumeMl - actualVol).toFixed(2))),
        dropping: true,
      },
    }));
    state.addReagent(targetId, state.burette.reagentId, Math.max(0.0025, moles), [0, 0.94, 0]);
    window.setTimeout(() => {
      set((s) => ({ burette: { ...s.burette, dropping: false } }));
    }, 280);
  },

  setActivePour: (activePour) => set({ activePour }),
  setShowElectroSandbox: (showElectroSandbox) => set({ showElectroSandbox }),
  setActiveModule: (activeModule) =>
    set({
      activeModule,
      showElectroSandbox:
        activeModule === 'electro' ||
        activeModule === 'biolab' ||
        activeModule === 'circuits',
    }),

  updateSandbox: (patch) =>
    set((s) => {
      const merged: ElectroBioCircuitState = { ...s.sandbox, ...patch };
      // If user explicitly resets burnout via patch
      if (patch.ledBurnedOut === false) {
        merged.ledBurnedOut = false;
      }
      const elec = computeSimpleSandboxElectrical(merged);
      return {
        sandbox: {
          ...merged,
          cellVoltageV: elec.cellVoltageV,
          cellCurrentMa: elec.cellCurrentMa,
          ledBrightness: elec.ledBrightness,
          ledBurnedOut: elec.ledBurnedOut,
        },
        showElectroSandbox: merged.activeTab !== 'none' || s.showElectroSandbox,
      };
    }),

  setInventoryOpen: (inventoryOpen) => set({ inventoryOpen }),
  setTelemetryOpen: (telemetryOpen) => set({ telemetryOpen }),
  setCurriculumOpen: (curriculumOpen) => set({ curriculumOpen }),
  setMolecularModalOpen: (molecularModalOpen, smiles) =>
    set((s) => ({
      molecularModalOpen,
      molecularSmiles: smiles ?? s.molecularSmiles,
    })),
  setOfflineModalOpen: (offlineModalOpen) => set({ offlineModalOpen }),
  setMobileMode: (mobileMode) => set({ mobileMode }),
  setZenMinimized: (zenMinimized) => set({ zenMinimized }),
  setMolecularSmiles: (molecularSmiles) => set({ molecularSmiles }),

  triggerPresetDemo: (presetId) => {
    const pushEvent = (vesselId: string, tag: string, severity: SimEventEntry['severity'] = 'info') => {
      set((s) => ({
        lastEvents: [...s.lastEvents.slice(-24), { t: s.simulationTime, vesselId, tag, severity }],
      }));
    };

    // Ensure target vessel exists on the bench even when starting from an empty table
    const ensureVessel = (id: string) => {
      const current = get().vessels;
      if (current.some((v) => v.id === id)) return;
      const seed = createInitialVessels().find((v) => v.id === id);
      if (seed) {
        set((s) => ({ vessels: [...s.vessels, seed] }));
      }
    };

    const DEMO_TARGET: Record<PresetDemoId, string> = {
      titration_swirl: 'vessel-erlenmeyer-1',
      pbi2_precipitate: 'vessel-beaker-precip',
      dry_ice_fog: 'vessel-hood-clock',
      nh3_hcl_smoke: 'vessel-hood-clock',
      luminol_glow: 'vessel-rbf-luminol',
      elephant_toothpaste: 'vessel-rbf-luminol',
      iodine_clock: 'vessel-hood-clock',
      hot_ice: 'vessel-beaker-precip',
      over_pressure_shatter: 'vessel-rbf-luminol',
      prussian_blue: 'vessel-beaker-precip',
      blood_red_complex: 'vessel-erlenmeyer-1',
      chromate_dichromate: 'vessel-erlenmeyer-1',
      blue_bottle: 'vessel-erlenmeyer-1',
      chemical_chameleon: 'vessel-beaker-precip',
      copper_ammonia: 'vessel-cylinder-biphasic',
      liquid_nitrogen_fog: 'vessel-hood-clock',
      calcium_carbide_gas: 'vessel-beaker-precip',
      red_cabbage_rainbow: 'vessel-erlenmeyer-1',
    };
    ensureVessel(DEMO_TARGET[presetId]);

    switch (presetId) {
      case 'titration_swirl': {
        set((s) => ({
          selectedVesselId: 'vessel-erlenmeyer-1',
          cameraPreset: 'flask_closeup',
          cameraTransitionNonce: s.cameraTransitionNonce + 1,
          burette: { ...s.burette, targetVesselId: 'vessel-erlenmeyer-1', dropping: true },
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-erlenmeyer-1'
              ? {
                  ...v,
                  stirRpm: 560,
                  pH: 8.6,
                  contents: { ...v.contents, hcl: 0.012, naoh: 0.0122, phenolphthalein: 0.0003 },
                  baseColorHex: '#edd6e1',
                  emissiveIntensity: 0,
                  plumes: [
                    ...v.plumes.slice(-6),
                    {
                      id: makeId('tit'),
                      originLocal: [0.02, 0.9, 0.02],
                      colorHex: '#c41e68',
                      radius: 0.25,
                      intensity: 1.0,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-erlenmeyer-1', 'Titration Swirl demo triggered');
        break;
      }

      case 'pbi2_precipitate': {
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  stirRpm: 180,
                  emissiveIntensity: 0,
                  sedimentHeight: 0.22,
                  sedimentColorHex: '#b8890f',
                  plumes: [
                    ...v.plumes.slice(-5),
                    {
                      id: makeId('pbi2'),
                      originLocal: [0.0, 0.72, 0.0],
                      colorHex: '#d19b12',
                      radius: 0.35,
                      intensity: 1.0,
                      ageSec: 0,
                      kind: 'precipitate_cloud',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-beaker-precip', 'PbI2 golden precipitate cascade');
        break;
      }

      case 'dry_ice_fog': {
        set((s) => ({
          selectedVesselId: 'vessel-hood-clock',
          cameraPreset: 'fume_hood',
          cameraTransitionNonce: s.cameraTransitionNonce + 1,
          smokeGenerator: {
            ...s.smokeGenerator,
            enabled: true,
            mode: 'dry_ice',
            rate: 0.9,
            temperatureK: 195,
          },
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-hood-clock'
              ? {
                  ...v,
                  temperatureK: 263.15,
                  smokeEmissions: [
                    {
                      gasId: 'co2',
                      rateMolPerSec: 0.2,
                      molarMass: 44.01,
                      temperatureK: 205,
                      colorHex: '#cbd5e1',
                      opacity: 0.82,
                      buoyancyFactor: -1.35,
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-hood-clock', 'Dry Ice heavy CO2 fog cascading');
        break;
      }

      case 'nh3_hcl_smoke': {
        set((s) => ({
          selectedVesselId: 'vessel-hood-clock',
          cameraPreset: 'fume_hood',
          cameraTransitionNonce: s.cameraTransitionNonce + 1,
          smokeGenerator: {
            ...s.smokeGenerator,
            enabled: true,
            mode: 'white_fog',
            rate: 0.85,
            temperatureK: 298,
          },
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-hood-clock'
              ? {
                  ...v,
                  smokeEmissions: [
                    {
                      gasId: 'nh4cl',
                      rateMolPerSec: 0.16,
                      molarMass: 53.49,
                      temperatureK: 305,
                      colorHex: '#d4d8dd',
                      opacity: 0.78,
                      buoyancyFactor: 0.22,
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-hood-clock', 'NH3 + HCl white NH4Cl smoke');
        break;
      }

      case 'luminol_glow': {
        set((s) => ({
          lightingMode: 'uv_darkroom',
          selectedVesselId: 'vessel-rbf-luminol',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-rbf-luminol'
              ? {
                  ...v,
                  baseColorHex: '#1b3654',
                  emissiveGlowHex: '#1d63e6',
                  emissiveIntensity: 0.45,
                  stirRpm: 620,
                  plumes: [
                    ...v.plumes.slice(-6),
                    {
                      id: makeId('lum'),
                      originLocal: [0.05, 0.55, 0.05],
                      colorHex: '#1d63e6',
                      radius: 0.45,
                      intensity: 0.85,
                      ageSec: 0,
                      kind: 'glow',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-rbf-luminol', 'Luminol chemiluminescence peak');
        break;
      }

      case 'elephant_toothpaste': {
        set((s) => ({
          selectedVesselId: 'vessel-rbf-luminol',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-rbf-luminol'
              ? {
                  ...v,
                  temperatureK: 328.15,
                  foamExpansion: 1.38,
                  sedimentColorHex: '#e2d4ae',
                  contents: { ...v.contents, h2o2: 0.35, ki: 0.05 },
                  activeReactionRates: { elephant_toothpaste: 0.085 },
                }
              : v
          ),
        }));
        pushEvent('vessel-rbf-luminol', 'Elephant Toothpaste catalytic foam eruption', 'warning');
        break;
      }

      case 'iodine_clock': {
        set((s) => ({
          selectedVesselId: 'vessel-hood-clock',
          cameraPreset: 'fume_hood',
          cameraTransitionNonce: s.cameraTransitionNonce + 1,
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-hood-clock'
              ? {
                  ...v,
                  stirRpm: 280,
                  emissiveIntensity: 0,
                  contents: { ...v.contents, kio3: 0.02, starch: 0.004, na2s2o3: 0.015 },
                  baseColorHex: '#181c36',
                  baseOpacity: 0.86,
                  plumes: [
                    {
                      id: makeId('clk'),
                      originLocal: [0, 0.12, 0],
                      colorHex: '#0d1024',
                      radius: 0.28,
                      intensity: 1.0,
                      ageSec: 0,
                      kind: 'clock_wave',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-hood-clock', 'Iodine Clock dark blue wave front');
        break;
      }

      case 'hot_ice': {
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  temperatureK: 319.15,
                  crystalProgress: 0.92,
                  contents: { ...v.contents, na_acetate: 0.5 },
                  sedimentHeight: 0.2,
                  sedimentColorHex: '#e6ecf2',
                }
              : v
          ),
        }));
        pushEvent('vessel-beaker-precip', 'Hot Ice sodium acetate crystallization');
        break;
      }

      case 'over_pressure_shatter': {
        set((s) => ({
          selectedVesselId: 'vessel-rbf-luminol',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-rbf-luminol'
              ? {
                  ...v,
                  sealed: true,
                  temperatureK: 382.15,
                  pressurePa: 465000,
                  shattered: true,
                }
              : v
          ),
        }));
        pushEvent('vessel-rbf-luminol', 'OVER-PRESSURE SHATTER (> 420 kPa)', 'critical');
        break;
      }

      case 'prussian_blue': {
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  baseColorHex: '#122954',
                  baseOpacity: 0.78,
                  sedimentHeight: 0.18,
                  sedimentColorHex: '#0d2042',
                  stirRpm: 190,
                  contents: { h2o: 12, fecl3: 0.02, k4fecn6: 0.015 },
                  plumes: [
                    {
                      id: makeId('pb'),
                      originLocal: [0, 0.72, 0],
                      colorHex: '#14316b',
                      radius: 0.34,
                      intensity: 1.0,
                      ageSec: 0,
                      kind: 'precipitate_cloud',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-beaker-precip', 'Prussian Blue Fe₄[Fe(CN)₆]₃ precipitate');
        break;
      }

      case 'blood_red_complex': {
        set((s) => ({
          selectedVesselId: 'vessel-erlenmeyer-1',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-erlenmeyer-1'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  baseColorHex: '#7c1515',
                  baseOpacity: 0.68,
                  stirRpm: 340,
                  contents: { h2o: 10, fecl3: 0.01, kscn: 0.03 },
                  plumes: [
                    {
                      id: makeId('fesc'),
                      originLocal: [0.05, 0.78, 0.04],
                      colorHex: '#6b1111',
                      radius: 0.28,
                      intensity: 1.0,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-erlenmeyer-1', 'Blood-red Fe(SCN)²⁺ complex formed');
        break;
      }

      case 'chromate_dichromate': {
        set((s) => ({
          selectedVesselId: 'vessel-erlenmeyer-1',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-erlenmeyer-1'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  pH: 3.1,
                  baseColorHex: '#c45b18',
                  baseOpacity: 0.62,
                  contents: { h2o: 10, k2cro4: 0.02, h2so4: 0.015 },
                  plumes: [
                    {
                      id: makeId('cr'),
                      originLocal: [0, 0.74, 0],
                      colorHex: '#d4a017',
                      radius: 0.36,
                      intensity: 0.9,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-erlenmeyer-1', 'Chromate ⇄ Dichromate pH equilibrium shift');
        break;
      }

      case 'blue_bottle': {
        set((s) => ({
          selectedVesselId: 'vessel-erlenmeyer-1',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-erlenmeyer-1'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  stirRpm: 600,
                  baseColorHex: '#1f4e8c',
                  baseOpacity: 0.56,
                  contents: { h2o: 10, naoh: 0.04, glucose: 0.03, methylene_blue: 0.001 },
                  plumes: [
                    {
                      id: makeId('bb'),
                      originLocal: [0.02, 0.8, 0.0],
                      colorHex: '#255c99',
                      radius: 0.32,
                      intensity: 0.95,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-erlenmeyer-1', 'Blue Bottle redox cycle activated');
        break;
      }

      case 'chemical_chameleon': {
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  stirRpm: 380,
                  baseColorHex: '#2c7a4b',
                  baseOpacity: 0.64,
                  contents: { h2o: 12, kmno4: 0.01, naoh: 0.03, sucrose: 0.02 },
                  plumes: [
                    {
                      id: makeId('ch1'),
                      originLocal: [-0.1, 0.72, 0.05],
                      colorHex: '#5c116e',
                      radius: 0.3,
                      intensity: 0.95,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                    {
                      id: makeId('ch2'),
                      originLocal: [0.12, 0.42, -0.04],
                      colorHex: '#8a5d1c',
                      radius: 0.36,
                      intensity: 0.85,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-beaker-precip', 'Chemical Chameleon Mn⁷⁺ → Mn⁶⁺ → Mn⁴⁺');
        break;
      }

      case 'copper_ammonia': {
        set((s) => ({
          selectedVesselId: 'vessel-cylinder-biphasic',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-cylinder-biphasic'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  baseColorHex: '#153a7a',
                  baseOpacity: 0.74,
                  contents: { h2o: 4, cuso4: 0.02, nh3: 0.1 },
                  plumes: [
                    {
                      id: makeId('cua'),
                      originLocal: [0, 0.72, 0],
                      colorHex: '#184694',
                      radius: 0.32,
                      intensity: 0.98,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-cylinder-biphasic', 'Deep royal-blue [Cu(NH₃)₄]²⁺ complex');
        break;
      }

      case 'liquid_nitrogen_fog': {
        set((s) => ({
          selectedVesselId: 'vessel-hood-clock',
          cameraPreset: 'fume_hood',
          cameraTransitionNonce: s.cameraTransitionNonce + 1,
          smokeGenerator: {
            ...s.smokeGenerator,
            enabled: true,
            mode: 'dry_ice',
            rate: 1.0,
            temperatureK: 95,
          },
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-hood-clock'
              ? {
                  ...v,
                  temperatureK: 195.15,
                  contents: { ...v.contents, ln2: 0.4 },
                  smokeEmissions: [
                    {
                      gasId: 'n2_cold',
                      rateMolPerSec: 0.25,
                      molarMass: 28.01,
                      temperatureK: 110,
                      colorHex: '#cbd5e1',
                      opacity: 0.84,
                      buoyancyFactor: -1.45,
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-hood-clock', 'Liquid N₂ cryogenic fog & frost');
        break;
      }

      case 'calcium_carbide_gas': {
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  temperatureK: 312.15,
                  stirRpm: 160,
                  baseColorHex: '#d9dce0',
                  baseOpacity: 0.56,
                  sedimentHeight: 0.12,
                  sedimentColorHex: '#c8cdd3',
                  contents: { h2o: 12, cac2: 0.04 },
                  smokeEmissions: [
                    {
                      gasId: 'c2h2',
                      rateMolPerSec: 0.1,
                      molarMass: 26.04,
                      temperatureK: 315,
                      colorHex: '#d4d8dd',
                      opacity: 0.42,
                      buoyancyFactor: 0.35,
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-beaker-precip', 'CaC₂ + H₂O acetylene gas evolution');
        break;
      }

      case 'red_cabbage_rainbow': {
        set((s) => ({
          selectedVesselId: 'vessel-erlenmeyer-1',
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-erlenmeyer-1'
              ? {
                  ...v,
                  emissiveIntensity: 0,
                  emissiveGlowHex: undefined,
                  layers: undefined,
                  sedimentHeight: 0,
                  crystalProgress: 0,
                  foamExpansion: 0,
                  smokeEmissions: [],
                  stirRpm: 360,
                  pH: 4.5,
                  baseColorHex: '#7d2858',
                  baseOpacity: 0.6,
                  contents: { h2o: 10, red_cabbage: 0.01, citric_acid: 0.02 },
                  plumes: [
                    {
                      id: makeId('rc1'),
                      originLocal: [-0.22, 0.72, 0.0],
                      colorHex: '#a6263c',
                      radius: 0.35,
                      intensity: 0.9,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                    {
                      id: makeId('rc2'),
                      originLocal: [0.18, 0.52, 0.06],
                      colorHex: '#2c5c8a',
                      radius: 0.32,
                      intensity: 0.85,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                    {
                      id: makeId('rc3'),
                      originLocal: [0.02, 0.32, -0.08],
                      colorHex: '#3c7a57',
                      radius: 0.3,
                      intensity: 0.8,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
        pushEvent('vessel-erlenmeyer-1', 'Red Cabbage anthocyanin rainbow pH');
        break;
      }
    }
  },
}));
