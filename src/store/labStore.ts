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
import {
  computeLiquidVisuals,
  getIndicatorColorForPH,
  lerpHex,
} from '@/engine/chemistry/colorMixer';
import { solveExactPH } from '@/engine/chemistry/phSolver';
import { computeSolutionConductivityMsCm } from '@/engine/chemistry/metrics';
import {
  computeBunsenFlameZone,
  computeLighterFlameZone,
  type FlameZoneResult,
} from '@/engine/chemistry/flameZones';
import {
  getRackSlotLocalOffset,
  resolveToolBehavior,
} from '@/engine/chemistry/toolSpecs';
import {
  createDefaultElectroCellConfig,
  evaluateElectroCell,
} from '@/engine/electrochem/electrochemSolver';
import {
  createBreadboardNetlist,
  solveCircuitMNA,
} from '@/engine/circuits/mnaSolver';
import { useTelemetryStore, type ExtraVesselMetrics } from './telemetryStore';
import { soundEngine } from '@/lib/soundEngine';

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
let rxnUiSyncAccum = 0;
let toolSyncAccum = 0;
let pourPlumeAccum = 0;
let pourSnapshotTimer = 0;
let hpUiSyncAccum = 0;
const lastRxnEventTimes = new Map<string, number>();

// Smooth Beer-Lambert optical convergence cache (recomputed at ~5 Hz per vessel, lerped at 60 Hz)
const targetColorCache = new Map<
  string,
  { hex: string; opacity: number; lastCheckTime: number }
>();

// Solid particles cache (for 3D granules/crystals/flocs in solution)
const MAX_SOLID_PARTICLES = 4000;
const ALKALI_METALS = new Set(['na', 'k', 'li', 'rb', 'cs', 'sodium_metal_piece']);
const REACTIVE_METALS = new Set([
  'na', 'k', 'li', 'sodium_metal_piece', 'ca', 'mg', 'al', 'zn', 'fe', 'steel_wool',
]);
const METAL_SOLIDS = new Set([
  'na', 'k', 'li', 'rb', 'cs', 'sodium_metal_piece', 'ca', 'mg', 'al', 'zn', 'fe', 'steel_wool',
  'cu', 'copper_wire', 'ag', 'pb', 'sn', 'ni', 'cr', 'au', 'pt',
]);
const CRYSTAL_SOLIDS = new Set([
  'cuso4', 'cucl2', 'kmno4', 'k2cr2o7', 'k2cro4', 'nacl', 'ki', 'kcl',
  'fecl3', 'feso4', 'cocl2', 'niso4', 'crcl3', 'na_acetate', 'sucrose',
  'glucose', 'citric_acid', 'oxalic_acid', 'pb_no3_2', 'agno3',
  'k3fecn6', 'k4fecn6', 'k3fe_cn_6', 'k4fe_cn_6',
]);
const ACID_REAGENTS = ['hcl', 'h2so4', 'hno3', 'h3po4', 'acetic_acid'] as const;
const EFFERVESCENT_SOLIDS = new Set([
  'mg',
  'zn',
  'fe',
  'al',
  'ca',
  'na',
  'sodium_metal_piece',
  'k',
  'li',
  'caco3',
  'nahco3',
  'na2co3',
  'cac2',
  'co2_solid',
]);
const SOLUBLE_SALTS_COLOR: Record<string, string> = {
  na: '#8f98a6',
  sodium_metal_piece: '#c4ccd8',
  k: '#9ba4b2',
  li: '#7c8490',
  mg: '#c2cad4',
  al: '#bfc7d1',
  zn: '#86909c',
  fe: '#4d535c',
  steel_wool: '#4d535c',
  cu: '#b5623a',
  copper_wire: '#b5623a',
  ca: '#8a8f96',
  pb: '#545c66',
  ag: '#d4dae2',
  cuso4: '#1868b8',
  cucl2: '#1c8566',
  kmno4: '#3d144d',
  k2cro4: '#d9ad14',
  k2cr2o7: '#cf4a12',
  i2: '#2c1a38',
  s: '#d4b81e',
  mno2: '#22252a',
  cuo: '#242629',
  fe2o3: '#7c2d1d',
  fecl3: '#8f5416',
  feso4: '#5c8f68',
  niso4: '#1f8a64',
  cocl2: '#9e2246',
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

export const PIECE_METALS = new Set([
  'na', 'k', 'li', 'mg', 'zn', 'cu', 'ca', 'al', 'fe', 'pb', 'ag', 'sn', 'ni',
  'sodium_metal_piece', 'copper_wire', 'steel_wool',
]);

const CRYSTALLINE_AQUEOUS_SALTS = new Set([
  'cuso4', 'k2cr2o7', 'k2cro4', 'niso4', 'cocl2', 'fecl3', 'ki', 'naoh', 'koh', 'na_acetate',
]);

const INSOLUBLE_SOLIDS = new Set([
  'caco3', 'mno2', 'cuo', 'fe2o3', 's', 'agcl', 'pbi2', 'baso4', 'prussian_blue',
  'cds', 'cus', 'pbs', 'ags', 'fes', 'fe_oh_3', 'cu_oh_2', 'mg_oh_2', 'al_oh_3',
]);

const SOLID_SOLUBILITY_MOL_PER_L: Record<string, number> = {
  nacl: 6.1,
  kcl: 4.6,
  cuso4: 1.4,
  cucl2: 5.5,
  kmno4: 0.48,
  k2cr2o7: 0.5,
  k2cro4: 3.2,
  ki: 8.5,
  fecl3: 4.5,
  feso4: 1.9,
  cocl2: 4.0,
  niso4: 2.6,
  crcl3: 3.5,
  na_acetate: 5.5,
  sucrose: 5.8,
  glucose: 5.0,
  citric_acid: 3.8,
  oxalic_acid: 1.1,
  pb_no3_2: 1.6,
  agno3: 13.0,
  naoh: 25.0,
  koh: 21.0,
  nahco3: 1.1,
  na2co3: 2.8,
  nh4no3: 24.0,
  nh4cl: 7.0,
  baoh2: 0.25,
  nh4scn: 21.0,
  kio3: 0.43,
  na2s2o3: 4.4,
  starch: 0.25,
};

export interface VesselSolidState {
  /** Packed granular solid bed volume in mL (random close packing ~1.52x intrinsic volume) */
  undissolvedSolidMl: number;
  /** Total mass of undissolved solid grains + sediment in grams */
  totalSolidMassG: number;
  /** Normalized solid bed fill fraction of vessel capacity (0..0.95) */
  bedFillFrac: number;
  /** Weighted color of the undissolved solid bed */
  dominantColorHex: string;
  /** Morphology of dominant undissolved solid */
  dominantKind: 'metal' | 'crystal' | 'powder';
  /** Per-reagent fraction of moles currently exceeding aqueous solubility (0..1) */
  speciesUndissolvedFrac: Record<string, number>;
  /** Total mL occupied inside vessel (max of liquid+displaced meniscus vs dry solid pile) */
  totalOccupiedMl: number;
}

/**
 * Computes physically realistic undissolved solid volume, solubility saturation,
 * and granular bed fill height for any dry or wet container.
 */
export function computeVesselSolidState(vessel: VesselState): VesselSolidState {
  const tempK = Number.isFinite(vessel.temperatureK) ? vessel.temperatureK : 298.15;
  const tempFactor = Math.max(0.35, Math.min(3.2, Math.exp(0.016 * (tempK - 298.15))));
  let aqSolventL = Math.max(0, (vessel.contents['h2o'] ?? 0) * 0.018015);
  if (aqSolventL < 1e-4 && vessel.volumeMl >= 1) {
    // Account for aqueous acid/liquid stock solutions when explicit h2o key is small
    const hasLiq = Object.entries(vessel.contents).some(([id, m]) => {
      if (m <= 1e-6) return false;
      const cm = getReagentById(id);
      return cm?.phase === 'liquid' || cm?.phase === 'aqueous';
    });
    if (hasLiq) aqSolventL = vessel.volumeMl * 0.00085;
  }

  let undissolvedSolidMl = 0;
  let totalSolidMassG = 0;
  let sumWeight = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let metalWeight = 0;
  let crystalWeight = 0;
  let powderWeight = 0;
  const speciesUndissolvedFrac: Record<string, number> = {};

  for (const [rid, mol] of Object.entries(vessel.contents)) {
    if (!Number.isFinite(mol) || mol <= 1e-7) continue;
    const key = rid.toLowerCase();
    const meta = getReagentById(rid) ?? getReagentById(key);
    const isMetal = METAL_SOLIDS.has(key);
    const isInsoluble = INSOLUBLE_SOLIDS.has(key);
    const isCatalogSolid = meta?.phase === 'solid';
    // Include crystalline salts scooped as solids when dry or supersaturated
    const isSaltSolid = CRYSTAL_SOLIDS.has(key) || key in SOLID_SOLUBILITY_MOL_PER_L;
    if (!isCatalogSolid && !isMetal && !isInsoluble && !(isSaltSolid && (aqSolventL < 1e-4 || mol > aqSolventL * (SOLID_SOLUBILITY_MOL_PER_L[key] ?? 2.2) * tempFactor))) {
      continue;
    }

    let maxDissolvedMol = 0;
    if (!isMetal && !isInsoluble && key !== 'cac2' && key !== 'co2_solid') {
      const solM = (SOLID_SOLUBILITY_MOL_PER_L[key] ?? 2.2) * tempFactor;
      maxDissolvedMol = aqSolventL * solM;
    }
    const undissolvedMol = Math.max(0, mol - maxDissolvedMol);
    const frac = mol > 1e-9 ? Math.min(1, undissolvedMol / mol) : 0;
    speciesUndissolvedFrac[rid] = frac;
    speciesUndissolvedFrac[key] = frac;

    if (undissolvedMol <= 1e-7) continue;
    const molarMass = meta?.molarMass || 60;
    const density = Math.max(0.5, meta?.density || 2.0);
    const massG = undissolvedMol * molarMass;
    const intrinsicMl = massG / density;
    const packedMl = intrinsicMl * 1.52;
    undissolvedSolidMl += packedMl;
    totalSolidMassG += massG;

    const hex = SOLUBLE_SALTS_COLOR[key] ?? meta?.colorHex ?? '#cbd5e1';
    const cleanHex = hex.startsWith('#') && hex.length === 7 ? hex : '#cbd5e1';
    const cr = parseInt(cleanHex.slice(1, 3), 16) || 200;
    const cg = parseInt(cleanHex.slice(3, 5), 16) || 210;
    const cb = parseInt(cleanHex.slice(5, 7), 16) || 220;
    sumR += cr * packedMl;
    sumG += cg * packedMl;
    sumB += cb * packedMl;
    sumWeight += packedMl;

    if (isMetal) metalWeight += packedMl;
    else if (CRYSTAL_SOLIDS.has(key)) crystalWeight += packedMl;
    else powderWeight += packedMl;
  }

  if (vessel.sedimentHeight > 0.01) {
    const sedMl = vessel.sedimentHeight * vessel.capacityMl * 0.68;
    if (sedMl > undissolvedSolidMl) {
      const extra = sedMl - undissolvedSolidMl;
      undissolvedSolidMl = sedMl;
      totalSolidMassG += extra * 1.4;
      const sHex =
        vessel.sedimentColorHex && vessel.sedimentColorHex.length === 7
          ? vessel.sedimentColorHex
          : '#d4a017';
      sumR += (parseInt(sHex.slice(1, 3), 16) || 212) * extra;
      sumG += (parseInt(sHex.slice(3, 5), 16) || 160) * extra;
      sumB += (parseInt(sHex.slice(5, 7), 16) || 23) * extra;
      sumWeight += extra;
      powderWeight += extra;
    }
  }

  const cap = Math.max(1, vessel.capacityMl);
  const clampedSolidMl = Number(Math.max(0, Math.min(cap, undissolvedSolidMl)).toFixed(2));
  const bedFillFrac = Number(Math.min(0.95, clampedSolidMl / cap).toFixed(4));

  let dominantColorHex = '#cbd5e1';
  if (sumWeight > 1e-5) {
    const rr = Math.max(0, Math.min(255, Math.round(sumR / sumWeight)));
    const gg = Math.max(0, Math.min(255, Math.round(sumG / sumWeight)));
    const bb = Math.max(0, Math.min(255, Math.round(sumB / sumWeight)));
    dominantColorHex = `#${rr.toString(16).padStart(2, '0')}${gg.toString(16).padStart(2, '0')}${bb.toString(16).padStart(2, '0')}`;
  }

  const dominantKind: 'metal' | 'crystal' | 'powder' =
    metalWeight >= crystalWeight && metalWeight > powderWeight
      ? 'metal'
      : crystalWeight >= powderWeight && crystalWeight > 0
        ? 'crystal'
        : 'powder';

  const totalOccupiedMl = Number(
    Math.min(cap, Math.max(vessel.volumeMl, clampedSolidMl)).toFixed(2)
  );

  return {
    undissolvedSolidMl: clampedSolidMl,
    totalSolidMassG: Number(Math.max(0, totalSolidMassG).toFixed(2)),
    bedFillFrac,
    dominantColorHex,
    dominantKind,
    speciesUndissolvedFrac,
    totalOccupiedMl,
  };
}

/**
 * Returns the physically valid dispense tools for a given reagent and phase.
 * Piece metals -> Forceps ('spoon') only; dry powders/crystals -> Spoon + Shake ('pour');
 * pure liquids/acids -> Pour + Pipette; crystalline aqueous stocks -> all three.
 */
export function getAllowedDispenseModes(
  reagentId: string,
  phase: Phase
): DispenseToolMode[] {
  const id = reagentId.toLowerCase();
  if (PIECE_METALS.has(id)) return ['spoon'];
  if (phase === 'solid') return ['spoon', 'pour'];
  if (CRYSTALLINE_AQUEOUS_SALTS.has(id)) return ['pour', 'pipette', 'spoon'];
  return ['pour', 'pipette'];
}
export type LeftPanelKind = 'none' | 'inventory' | 'curriculum';
export type WorkspaceTab = 'chem' | 'courses' | 'electro' | 'biolab' | 'circuits';

export interface CameraFocusTarget {
  position: [number, number, number];
  target: [number, number, number];
  label: string;
}

export interface BenchObstacle {
  x: number;
  z: number;
  r: number;
}

/**
 * Pure 2D collision & bounds resolver preventing vessels/items from overlapping
 * or clipping through the fume-hood left wall (x in [0.365, 0.465] when z < 0.24).
 */
export function resolveSafeBenchPos(
  desiredX: number,
  desiredZ: number,
  radius: number,
  existing: BenchObstacle[],
  allowHood = true
): [number, number, number] {
  const safeR = Math.max(0.03, Number.isFinite(radius) ? radius : 0.06);
  let x = Number.isFinite(desiredX) ? desiredX : 0;
  let z = Number.isFinite(desiredZ) ? desiredZ : 0.14;

  const clampCoords = (cx: number, cz: number): [number, number] => {
    let nx = Math.max(-1.24 + safeR * 0.5, Math.min(allowHood ? 1.20 - safeR * 0.5 : 0.36 - safeR * 0.5, cx));
    let nz = Math.max(-0.44 + safeR * 0.5, Math.min(0.44 - safeR * 0.5, cz));
    // Exclude fume-hood left glass/steel divider wall
    if (nz < 0.24) {
      const wallMin = 0.365 - safeR * 0.35;
      const wallMax = 0.465 + safeR * 0.35;
      if (nx > wallMin && nx < wallMax) {
        nx = nx < 0.415 ? wallMin : wallMax;
      }
    }
    return [nx, nz];
  };

  const minClearance = (cx: number, cz: number): number => {
    let worst = Number.POSITIVE_INFINITY;
    for (let i = 0; i < existing.length; i++) {
      const o = existing[i];
      if (!o) continue;
      const gap = Math.hypot(cx - o.x, cz - o.z) - (safeR + o.r + 0.015);
      if (gap < worst) worst = gap;
    }
    return worst;
  };

  [x, z] = clampCoords(x, z);

  // 12-pass circle separation
  for (let pass = 0; pass < 12; pass++) {
    let moved = false;
    for (let i = 0; i < existing.length; i++) {
      const o = existing[i];
      if (!o) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const minDist = safeR + o.r + 0.015;
      const dist = Math.hypot(dx, dz);
      if (dist < minDist) {
        const nx = dist > 1e-4 ? dx / dist : Math.cos(i * 1.7 + pass);
        const nz = dist > 1e-4 ? dz / dist : Math.sin(i * 1.7 + pass);
        const push = (minDist - dist) + 0.002;
        x += nx * push;
        z += nz * push;
        moved = true;
      }
    }
    [x, z] = clampCoords(x, z);
    if (!moved) break;
  }

  // Fallback candidate grid scan if boundary clamping wedged the object into an obstacle
  if (existing.length > 0 && minClearance(x, z) < -0.005) {
    let bestX = x;
    let bestZ = z;
    let bestClear = minClearance(x, z);
    let bestDistToDesired = Math.hypot(x - desiredX, z - desiredZ);
    const maxX = allowHood ? 1.12 : 0.30;
    for (let gx = -1.12; gx <= maxX + 1e-4; gx += 0.14) {
      for (const gz of [0.34, 0.16, -0.02, -0.22, -0.34]) {
        const [cx, cz] = clampCoords(gx, gz);
        const clr = minClearance(cx, cz);
        const dDesired = Math.hypot(cx - desiredX, cz - desiredZ);
        if (
          (clr >= 0 && bestClear < 0) ||
          (clr >= 0 && bestClear >= 0 && dDesired < bestDistToDesired) ||
          (bestClear < 0 && clr > bestClear)
        ) {
          bestX = cx;
          bestZ = cz;
          bestClear = clr;
          bestDistToDesired = dDesired;
        }
      }
    }
    x = bestX;
    z = bestZ;
  }

  const inHood = allowHood && x > 0.465 && z < 0.22;
  return [
    Number(x.toFixed(4)),
    inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y,
    Number(z.toFixed(4)),
  ];
}

function estimateVesselRadius(capacityMl: number): number {
  const s = Math.max(0.68, Math.min(1.38, Math.pow(Math.max(25, capacityMl) / 250, 0.3)));
  return 0.068 * s;
}

const SPAWN_BENCH_ITEM_RADIUS: Partial<Record<BenchItemModel, number>> = {
  crucible: 0.045,
  evaporating_dish: 0.06,
  petri_dish: 0.058,
  buchner_funnel: 0.065,
  mortar_pestle: 0.066,
  reagent_bottle: 0.048,
  dropper_pipette: 0.068,
  test_tube_rack: 0.115,
  condenser: 0.08,
  ice_bath: 0.105,
  centrifuge: 0.10,
  uv_vis_spec: 0.115,
  wash_bottle: 0.048,
  ph_strip_pack: 0.044,
  spatula: 0.085,
  stir_rod: 0.088,
  crucible_tongs: 0.088,
  calorimeter_cup: 0.065,
  gas_syringe: 0.108,
  water_bath: 0.118,
  distillation_rig: 0.132,
  kipp_generator: 0.072,
  pipette_pump: 0.048,
  ph_meter_console: 0.098,
  vortex_mixer: 0.072,
  conductivity_meter: 0.095,
  heating_mantle: 0.09,
  vacuum_pump: 0.106,
};

function estimateBenchItemRadius(model: BenchItemModel): number {
  return SPAWN_BENCH_ITEM_RADIUS[model] ?? 0.075;
}

function collectBuiltInEquipmentObstacles(
  state: {
    burner: BurnerControlState;
    hotplate: HotplateControlState;
    balance: BalanceControlState;
    retortStand: RetortStandState;
    burette?: BuretteControlState;
    smokeGenerator: SmokeGeneratorControlState;
    laserPointer: LaserPointerControlState;
    selectedEquipment: BuiltinEquipmentId | null;
    vessels?: VesselState[];
  },
  exclude?: { equipment?: BuiltinEquipmentId }
): BenchObstacle[] {
  const out: BenchObstacle[] = [];
  if (exclude?.equipment !== 'burner') {
    if (
      state.burner.enabled ||
      state.selectedEquipment === 'burner' ||
      state.retortStand.underStandHeat === 'burner'
    ) {
      out.push({ x: state.burner.position[0], z: state.burner.position[2], r: 0.145 });
    }
  }
  if (exclude?.equipment !== 'hotplate' && isHotplateVisible(state)) {
    out.push({ x: state.hotplate.position[0], z: state.hotplate.position[2], r: 0.135 });
  }
  if (
    exclude?.equipment !== 'balance' &&
    (state.balance.enabled || state.selectedEquipment === 'balance')
  ) {
    out.push({ x: state.balance.position[0], z: state.balance.position[2], r: 0.115 });
  }
  if (
    exclude?.equipment !== 'stand' &&
    (state.retortStand.visible ||
      state.selectedEquipment === 'stand' ||
      state.selectedEquipment === 'burette')
  ) {
    out.push({ x: state.retortStand.position[0], z: state.retortStand.position[2], r: 0.11 });
  }
  if (
    exclude?.equipment !== 'burette' &&
    state.burette?.visible &&
    !state.burette.mountedOnStand
  ) {
    out.push({ x: state.burette.position[0], z: state.burette.position[2], r: 0.075 });
  }
  if (
    exclude?.equipment !== 'smoke_gen' &&
    (state.smokeGenerator.enabled || state.selectedEquipment === 'smoke_gen')
  ) {
    out.push({ x: state.smokeGenerator.position[0], z: state.smokeGenerator.position[2], r: 0.09 });
  }
  if (
    exclude?.equipment !== 'laser' &&
    (state.laserPointer.enabled || state.selectedEquipment === 'laser')
  ) {
    out.push({ x: state.laserPointer.origin[0], z: state.laserPointer.origin[2], r: 0.075 });
  }
  return out;
}

export const EQUIPMENT_DISPLAY_NAMES: Record<BuiltinEquipmentId, string> = {
  burner: 'Bunsen Burner',
  hotplate: 'Hotplate & Stirrer',
  balance: 'Analytical Balance',
  burette: '50 mL Burette',
  stand: 'Retort Stand',
  thermometer: 'Thermometer',
  lighter: 'Lab Lighter',
  smoke_gen: 'Smoke Generator',
  laser: 'Laser Pointer',
};

export function getEquipmentDisplayName(eq: BuiltinEquipmentId): string {
  return EQUIPMENT_DISPLAY_NAMES[eq] ?? eq;
}

function isBottleActivelyDispensing(s: {
  activeStagedReagentId: string | null;
  stagedReagents: StagedReagentState[];
}): boolean {
  return Boolean(
    s.activeStagedReagentId &&
      s.stagedReagents.some((b) => b.id === s.activeStagedReagentId && b.isDispensing)
  );
}

function clampTempK(t: number): number {
  return Number.isFinite(t) ? Math.max(77, Math.min(1800, t)) : 295.15;
}

function clampPressurePa(p: number): number {
  return Number.isFinite(p) ? Math.max(0, Math.min(1_200_000, p)) : 101325;
}

const MAX_VESSELS = 20;
const MAX_BENCH_ITEMS = 24;
const MAX_STAGED_BOTTLES = 8;

export interface LighterControlState {
  enabled: boolean;
  targetVesselId: string | null;
  flamePower: number;
}

export type ThermalSourceKind =
  | 'hotplate'
  | 'burner'
  | 'lighter'
  | 'ice_bath'
  | 'exothermic'
  | 'ambient';

export type ThermometerMedium = 'liquid' | 'vapor' | 'flame' | 'air';

export interface VesselThermalStatus {
  source: ThermalSourceKind;
  label: string;
  rateCPerSec: number;
  boilingPointK: number;
  isBoiling: boolean;
  isSuperheating: boolean;
  isFreezing: boolean;
  powerWatts: number;
  powerInWatts: number;
  powerLossWatts: number;
  hotplateSurfaceC: number;
  evapRateMlPerMin: number;
  dryHeatingWarning: boolean;
  ambientK: number;
  flameZone?: FlameZoneResult;
}

export const AMBIENT_TEMP_K = 295.15;
export const HOTPLATE_HEAT_RADIUS = 0.13;
export const HOTPLATE_TOP_HEIGHT = 0.044;
export const HOTPLATE_VISIBLE_TEMP_K = 302;
export const BURNER_HEAT_RADIUS = 0.14;
export const ICE_BATH_RADIUS = 0.16;
export const BURNER_TRIPOD_HEIGHT_OFFSET = 0.185;
export const STAND_RING_HEIGHT_OFFSET = 0.195;

/**
 * Single source of truth for whether `<MagneticHotplate3D />` is physically
 * rendered on the bench. Shared across `LabScene`, grounding reconciliation,
 * drag snapping, obstacle avoidance, and thermal contact so a vessel can NEVER
 * clip inside a still-rendered cooling/selected hotplate nor float above a
 * hidden one.
 */
export function isHotplateVisible(state: {
  hotplate?: {
    enabled?: boolean;
    currentTempK?: number;
    position?: [number, number, number];
  };
  equipment?: { hotplateOn?: boolean };
  selectedEquipment?: BuiltinEquipmentId | null;
}): boolean {
  const hp = state.hotplate;
  return Boolean(
    hp?.enabled ||
      state.equipment?.hotplateOn ||
      state.selectedEquipment === 'hotplate' ||
      (hp?.currentTempK ?? AMBIENT_TEMP_K) > HOTPLATE_VISIBLE_TEMP_K
  );
}

/**
 * Whether `<BunsenBurner3D />` remains rendered independently of a tripod-attached
 * vessel (lit flame, selected 3D toolbar, or positioned under the Retort Stand).
 */
function isBurnerActiveWithoutAttachment(state: {
  burner?: { enabled?: boolean };
  equipment?: { burnerOn?: boolean };
  selectedEquipment?: BuiltinEquipmentId | null;
  retortStand?: { underStandHeat?: 'none' | 'burner' | 'lighter' };
}): boolean {
  return Boolean(
    state.burner?.enabled ||
      state.equipment?.burnerOn ||
      state.selectedEquipment === 'burner' ||
      state.retortStand?.underStandHeat === 'burner'
  );
}

/**
 * Single source of truth for whether `<BunsenBurner3D />` is physically
 * rendered on the bench. Shared across `LabScene`, grounding reconciliation,
 * drag snapping, and obstacle avoidance so a vessel can NEVER clip into a
 * still-rendered burner barrel nor float above a hidden one.
 */
export function isBurnerVisible(state: {
  burner?: { enabled?: boolean; attachedVesselId?: string | null };
  equipment?: { burnerOn?: boolean };
  selectedEquipment?: BuiltinEquipmentId | null;
  retortStand?: { underStandHeat?: 'none' | 'burner' | 'lighter' };
}): boolean {
  return Boolean(state.burner?.attachedVesselId || isBurnerActiveWithoutAttachment(state));
}

export interface RetortStandState {
  visible: boolean;
  position: [number, number, number];
  ringHeight: number;
  mountedVesselId: string | null;
  mountedBottleId: string | null;
  mountedBenchItemIds: string[];
  underStandHeat: 'none' | 'burner' | 'lighter';
}

export function computeObjectMassG(vessel: VesselState): number {
  const glassTareG = Math.max(10, vessel.capacityMl * 0.42);
  let contentMassG = 0;
  for (const [rid, mol] of Object.entries(vessel.contents)) {
    if (!Number.isFinite(mol) || mol <= 0) continue;
    const meta = getReagentById(rid);
    const molarMass = meta?.molarMass || 18.015;
    contentMassG += mol * molarMass;
  }
  if (contentMassG <= 1e-4 && vessel.volumeMl > 0) {
    contentMassG = vessel.volumeMl * 1.0;
  }
  return Number((glassTareG + contentMassG).toFixed(2));
}

const BENCH_ITEM_MASS_G: Partial<Record<BenchItemModel, number>> = {
  crucible: 38.5,
  evaporating_dish: 42.0,
  mortar_pestle: 185.0,
  calorimeter_cup: 64.0,
  petri_dish: 18.5,
  reagent_bottle: 85.0,
  dropper_pipette: 12.5,
  pipette_pump: 148.0,
  test_tube_rack: 120.0,
  buchner_funnel: 96.0,
  gas_syringe: 54.0,
  spatula: 18.0,
  stir_rod: 22.0,
  crucible_tongs: 78.0,
};

function transferLiquidStep(
  state: { solidParticles: VesselSolidChunk[] },
  src: VesselState,
  dst: VesselState,
  requestedMl: number,
  emitPlume: boolean
): number {
  const poured = Math.max(
    0,
    Math.min(requestedMl, src.volumeMl, dst.capacityMl - dst.volumeMl)
  );
  if (!Number.isFinite(poured) || poured <= 0 || src.volumeMl <= 0) return 0;
  const ratio = poured / src.volumeMl;

  const hasWaterInSrc = (src.contents['h2o'] ?? 0) > 1e-4;
  const hasAcidInSrc = ACID_REAGENTS.some((a) => (src.contents[a] ?? 0) > 1e-4);

  const prevSrcContents = src.contents;
  const nextSrcContents: Record<string, number> = {};
  const nextDstContents: Record<string, number> = { ...dst.contents };
  for (const [k, mol] of Object.entries(prevSrcContents)) {
    const moved = mol * ratio;
    if (moved > 1e-12) nextDstContents[k] = (nextDstContents[k] ?? 0) + moved;
    const rem = mol - moved;
    if (rem > 1e-12) nextSrcContents[k] = rem;
  }

  const nextSrcVol = Number(Math.max(0, src.volumeMl - poured).toFixed(4));
  const nextDstVol = Number((dst.volumeMl + poured).toFixed(4));
  const tMix = clampTempK(
    (dst.volumeMl * dst.temperatureK + poured * src.temperatureK) /
      Math.max(0.01, dst.volumeMl + poured)
  );

  const hasAlkaliInDst = Object.keys(dst.contents).some(
    (k) => ALKALI_METALS.has(k) && (dst.contents[k] ?? 0) > 1e-4
  );
  const triggersAlkali = hasAlkaliInDst && (hasWaterInSrc || hasAcidInSrc);

  src.contents = nextSrcContents;
  src.volumeMl = nextSrcVol;
  src.pH = nextSrcVol > 0.1
    ? Number(solveExactPH(nextSrcContents, nextSrcVol, src.temperatureK).toFixed(2))
    : 7.0;

  dst.contents = nextDstContents;
  dst.volumeMl = nextDstVol;
  dst.temperatureK = triggersAlkali ? clampTempK(tMix + 10) : tMix;
  dst.pH = Number(solveExactPH(nextDstContents, Math.max(1, nextDstVol), dst.temperatureK).toFixed(2));

  if (triggersAlkali && !dst.smokeEmissions.some((em) => em.gasId === 'h2')) {
    dst.smokeEmissions = [
      ...dst.smokeEmissions.slice(-2),
      {
        gasId: 'h2',
        rateMolPerSec: 0.14,
        molarMass: 2.016,
        temperatureK: tMix + 12,
        colorHex: '#e2e8f0',
        opacity: 0.45,
        buoyancyFactor: 0.94,
      },
    ];
  }

  if (hasWaterInSrc || hasAcidInSrc) {
    for (const sp of state.solidParticles) {
      if (sp.vesselId !== dst.id) continue;
      const triggers = hasAcidInSrc
        ? REACTIVE_METALS.has(sp.reagentId)
        : ALKALI_METALS.has(sp.reagentId);
      if (triggers) sp.effervescent = true;
    }
  }

  // Proportionally transfer suspended / settled solid particles & sediment with the poured slurry
  const srcParticles = state.solidParticles.filter((sp) => sp.vesselId === src.id);
  if (srcParticles.length > 0 && ratio > 0.01) {
    const moveCount = ratio >= 0.96 ? srcParticles.length : Math.round(srcParticles.length * ratio);
    const hasWaterInDst = (nextDstContents['h2o'] ?? 0) > 1e-4;
    const hasAcidInDst = ACID_REAGENTS.some((a) => (nextDstContents[a] ?? 0) > 1e-4);
    for (let k = 0; k < moveCount; k++) {
      const sp = srcParticles[k];
      if (!sp) continue;
      sp.vesselId = dst.id;
      sp.localPos = [
        (Math.random() - 0.5) * 0.42,
        0.92 + Math.random() * 0.12,
        (Math.random() - 0.5) * 0.42,
      ];
      sp.vel = [(Math.random() - 0.5) * 0.1, -0.28, (Math.random() - 0.5) * 0.1];
      sp.velY = -0.28;
      if (
        (hasAcidInDst && REACTIVE_METALS.has(sp.reagentId)) ||
        (hasWaterInDst && ALKALI_METALS.has(sp.reagentId))
      ) {
        sp.effervescent = true;
      }
    }
  }
  if (src.sedimentHeight > 0.005) {
    const movedSed = src.sedimentHeight * ratio;
    src.sedimentHeight = Math.max(0, Number((src.sedimentHeight - movedSed).toFixed(4)));
    dst.sedimentHeight = Math.min(0.34, Number((dst.sedimentHeight + movedSed * 0.85).toFixed(4)));
    if (src.sedimentColorHex) dst.sedimentColorHex = src.sedimentColorHex;
  }

  if (emitPlume) {
    dst.plumes = [
      ...dst.plumes.slice(-7),
      {
        id: makeId('pour'),
        originLocal: [0, 0.88, 0],
        colorHex: src.baseOpacity <= 0.3 ? '#d8e4ec' : src.baseColorHex,
        radius: 0.22,
        intensity: src.baseOpacity <= 0.3 ? 0.18 : 0.88,
        ageSec: 0,
        kind: 'diffusion',
      },
    ];
  }

  targetColorCache.delete(src.id);
  targetColorCache.delete(dst.id);
  return poured;
}

export function findTargetVesselForItem(
  item: SpawnedBenchItem,
  state: {
    vessels: VesselState[];
    selectedVesselId: string | null;
    lastVesselId?: string | null;
  }
): VesselState | undefined {
  let closest: VesselState | undefined;
  let closestDist = 0.24;
  for (const v of state.vessels) {
    if (v.shattered) continue;
    const d = Math.hypot(v.position[0] - item.position[0], v.position[2] - item.position[2]);
    if (d <= closestDist) {
      closestDist = d;
      closest = v;
    }
  }
  if (closest) return closest;
  const preferredId = state.selectedVesselId ?? state.lastVesselId ?? null;
  if (preferredId) {
    const sel = state.vessels.find((v) => v.id === preferredId && !v.shattered);
    if (sel) return sel;
  }
  return state.vessels.find((v) => !v.shattered);
}

function findVesselNearProbeTip(
  item: SpawnedBenchItem,
  vessels: VesselState[],
  maxDist: number
): VesselState | undefined {
  const tipX = item.position[0] + 0.168;
  const tipZ = item.position[2] + 0.014;
  let best: VesselState | undefined;
  let bestDist = maxDist;
  for (const v of vessels) {
    if (v.shattered) continue;
    const d = Math.hypot(v.position[0] - tipX, v.position[2] - tipZ);
    if (d <= bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best;
}

export function computeBalanceGrossMassG(state: {
  balance: BalanceControlState;
  vessels: VesselState[];
  stagedReagents: StagedReagentState[];
  benchItems: SpawnedBenchItem[];
}): number {
  const bx = state.balance.position[0];
  const bz = state.balance.position[2];
  let total = 0;
  for (const v of state.vessels) {
    if (v.shattered) continue;
    if (Math.hypot(v.position[0] - bx, v.position[2] - bz) < 0.10) {
      total += computeObjectMassG(v);
    }
  }
  for (const b of state.stagedReagents) {
    if (Math.hypot(b.position[0] - bx, b.position[2] - bz) < 0.10) {
      total += 85 + b.totalAddedMl * 0.1;
    }
  }
  for (const it of state.benchItems) {
    if (Math.hypot(it.position[0] - bx, it.position[2] - bz) < 0.10) {
      const spec = resolveToolBehavior(it.toolId, it.name, it.itemModel);
      const baseMass = spec.massG ?? BENCH_ITEM_MASS_G[it.itemModel] ?? 32;
      const liquidMass =
        it.itemModel === 'dropper_pipette' || it.itemModel === 'pipette_pump'
          ? (it.pipettePayload?.volumeMl ?? 0)
          : 0;
      total += baseMass + liquidMass;
    }
  }
  return Number(total.toFixed(4));
}
const STEFAN_BOLTZMANN = 5.670374419e-8;
const GLASS_HEAT_CAP_JK = 55;
const LATENT_HEAT_WATER_J_PER_ML = 2260;

const SPECIFIC_HEAT_MAP: Record<string, number> = {
  h2o: 4184,
  ethanol: 2440,
  methanol: 2530,
  acetone: 2180,
  mineral_oil: 1970,
  oil: 1970,
};

export function computeVesselHeatCapacityJK(vessel: VesselState): number {
  let totalC = 0;
  let totalMassKg = 0;
  for (const [id, mol] of Object.entries(vessel.contents)) {
    if (!Number.isFinite(mol) || mol <= 0) continue;
    const meta = getReagentById(id);
    const molarMass = meta?.molarMass || 18.015;
    const massKg = (mol * molarMass) / 1000;
    const cp = SPECIFIC_HEAT_MAP[id] ?? 2500;
    totalC += massKg * cp;
    totalMassKg += massKg;
  }
  if (totalMassKg < 0.005 && vessel.volumeMl > 0) {
    totalC = (vessel.volumeMl / 1000) * 4184;
  }
  return Math.max(25, totalC) + GLASS_HEAT_CAP_JK;
}

export function getSolventBoilingPointK(contents: Record<string, number>): number {
  const acetone = contents['acetone'] ?? 0;
  const methanol = contents['methanol'] ?? 0;
  const ethanol = contents['ethanol'] ?? 0;
  const water = contents['h2o'] ?? 0;
  const total = acetone + methanol + ethanol + water;
  if (total <= 0) return 373.15;
  if (acetone > 0.001 && acetone >= methanol && acetone >= ethanol && acetone >= water * 0.25) {
    return 329.3;
  }
  if (methanol > 0.001 && methanol >= ethanol && methanol >= water * 0.25) {
    return 337.8;
  }
  if (ethanol > 0.001 && ethanol >= water * 0.25) {
    return 351.5;
  }
  return 373.15;
}

export function getVesselThermalStatus(
  vessel: VesselState,
  state: {
    hotplate: HotplateControlState;
    burner: BurnerControlState;
    lighter: LighterControlState;
    benchItems: SpawnedBenchItem[];
    retortStand?: RetortStandState;
  }
): VesselThermalStatus {
  const distXZ = (a: [number, number, number], b: [number, number, number]) =>
    Math.hypot(a[0] - b[0], a[2] - b[2]);

  const heatCapJK = computeVesselHeatCapacityJK(vessel);
  const boilingPointK = getSolventBoilingPointK(vessel.contents);

  const plateTempK = state.hotplate.currentTempK;
  const physicallyOnHotplate = distXZ(vessel.position, state.hotplate.position) < HOTPLATE_HEAT_RADIUS;
  const onHotplate =
    physicallyOnHotplate && (state.hotplate.enabled || plateTempK > HOTPLATE_VISIBLE_TEMP_K);
  const overBurner =
    state.burner.enabled && distXZ(vessel.position, state.burner.position) < BURNER_HEAT_RADIUS;
  const underLighter =
    state.lighter.enabled &&
    (state.lighter.targetVesselId === vessel.id ||
      (state.retortStand?.underStandHeat === 'lighter' &&
        state.retortStand.mountedVesselId === vessel.id));
  const iceItem = state.benchItems.find((item) => {
    if (distXZ(vessel.position, item.position) >= ICE_BATH_RADIUS) return false;
    const sp = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    return item.itemModel === 'ice_bath' || sp.kind === 'ice_bath' || sp.kind === 'dewar_ln2';
  });
  const iceSpec = iceItem
    ? resolveToolBehavior(iceItem.toolId, iceItem.name, iceItem.itemModel)
    : undefined;
  const inIceBath = Boolean(iceItem);
  const iceTargetC = iceItem?.customTempC ?? iceSpec?.targetTempC ?? 0;

  const bathItem = state.benchItems.find(
    (item) =>
      item.itemModel === 'water_bath' &&
      item.active &&
      distXZ(vessel.position, item.position) < 0.16
  );
  const bathSpec = bathItem
    ? resolveToolBehavior(bathItem.toolId, bathItem.name, bathItem.itemModel)
    : undefined;
  const inWaterBath = Boolean(bathItem);
  const bathTargetC = bathItem?.customTempC ?? bathSpec?.targetTempC ?? 60;
  const bathLabel =
    bathSpec?.bathLabel === 'OIL BATH' || bathTargetC > 100
      ? `Oil Bath ${bathTargetC}°C`
      : `Water Bath ${bathTargetC}°C`;

  const mantleItem = state.benchItems.find(
    (item) =>
      item.itemModel === 'heating_mantle' &&
      item.active &&
      distXZ(vessel.position, item.position) < 0.14
  );
  const onHeatingMantle = Boolean(mantleItem);

  const heightAboveBenchM = Math.max(0, vessel.position[1] - BENCH_TOP_Y);
  const burnerFlameZone = overBurner
    ? computeBunsenFlameZone(heightAboveBenchM, state.burner.airCollarOpen, state.burner.gasFlow)
    : undefined;
  const lighterFlameZone = underLighter
    ? computeLighterFlameZone(heightAboveBenchM, Math.max(0.1, Math.min(1, state.lighter.flamePower)))
    : undefined;
  const activeFlameZone = burnerFlameZone ?? lighterFlameZone;

  const pHotplate = onHotplate ? 5.5 * (plateTempK - vessel.temperatureK) : 0;
  const pMantle = mantleItem ? (mantleItem.customTempC ? Math.max(80, Math.min(600, mantleItem.customTempC * 1.4)) : 420) : 0;
  const pBath = inWaterBath ? 6.0 * (bathTargetC + 273.15 - vessel.temperatureK) : 0;
  const pBurner = burnerFlameZone ? burnerFlameZone.powerWatts : 0;
  const pLighter = lighterFlameZone ? lighterFlameZone.powerWatts : 0;
  const pIce = inIceBath ? 6.5 * (iceTargetC + 273.15 - vessel.temperatureK) : 0;

  // Stefan–Boltzmann radiative + convective ambient loss
  const hA = 0.85 * (1 + Math.min(0.6, vessel.stirRpm / 1200));
  const pConv = hA * (vessel.temperatureK - AMBIENT_TEMP_K);
  const pRad =
    0.88 *
    STEFAN_BOLTZMANN *
    0.025 *
    (Math.pow(vessel.temperatureK, 4) - Math.pow(AMBIENT_TEMP_K, 4));
  const pAmbient = -(pConv + pRad);

  const powerInWatts =
    Math.max(0, pHotplate) +
    Math.max(0, pMantle) +
    Math.max(0, pBath) +
    Math.max(0, pBurner) +
    Math.max(0, pLighter);
  const powerLossWatts =
    Math.max(0, -pAmbient) +
    Math.max(0, -pIce) +
    Math.max(0, -pBath) +
    Math.max(0, -pHotplate);
  const pExternal = pHotplate + pMantle + pBath + pBurner + pLighter + pIce;
  const pNet = pExternal + pAmbient;

  let source: ThermalSourceKind = 'ambient';
  let label = `Ambient Cooling ${(AMBIENT_TEMP_K - 273.15).toFixed(0)}°C`;

  if (overBurner && burnerFlameZone) {
    source = 'burner';
    label = `Burner · ${burnerFlameZone.label} ${burnerFlameZone.flameTempC}°C`;
  } else if (onHeatingMantle) {
    source = 'hotplate';
    label = 'Heating Mantle 420 W';
  } else if (inWaterBath) {
    source = 'hotplate';
    label = bathLabel;
  } else if (onHotplate) {
    source = 'hotplate';
    label = state.hotplate.enabled
      ? `On Hotplate ${Math.round(plateTempK - 273.15)}°C`
      : `Hotplate Residual ${Math.round(plateTempK - 273.15)}°C`;
  } else if (underLighter && lighterFlameZone) {
    source = 'lighter';
    label = `Lighter · ${lighterFlameZone.label} ${lighterFlameZone.flameTempC}°C`;
  } else if (inIceBath) {
    source = 'ice_bath';
    label =
      iceSpec?.kind === 'dewar_ln2'
        ? 'LN₂ Dewar -196°C'
        : iceTargetC <= -70
          ? `Cryo Bath ${iceTargetC}°C`
          : iceTargetC < 0
            ? `Salt-Ice Bath ${iceTargetC}°C`
            : 'Ice Bath 0°C';
  } else {
    const activeEntries = Object.entries(vessel.activeReactionRates).filter(([, r]) => r > 1e-6);
    if (activeEntries.length > 0) {
      const rules = getReactionRules();
      const hasExo = activeEntries.some(([id]) => {
        const r = rules.find((rule) => rule.id === id);
        return r ? r.deltaHrxnKjPerMol < -5 : false;
      });
      const hasEndo = activeEntries.some(([id]) => {
        const r = rules.find((rule) => rule.id === id);
        return r ? r.deltaHrxnKjPerMol > 5 : false;
      });
      if (hasExo) {
        source = 'exothermic';
        label = 'Exothermic Rxn';
      } else if (hasEndo) {
        source = 'ambient';
        label = 'Endothermic Rxn';
      } else if (vessel.temperatureK > AMBIENT_TEMP_K + 1.5) {
        source = 'exothermic';
        label = 'Exothermic Rxn';
      }
    }
  }

  const isBoiling = !vessel.sealed && vessel.volumeMl > 0.5 && vessel.temperatureK >= boilingPointK - 0.35 && pNet > 0;
  const isSuperheating = vessel.sealed && vessel.temperatureK >= boilingPointK;
  const isFreezing = vessel.temperatureK <= 273.3;
  const evapRateMlPerMin = isBoiling ? (pNet / LATENT_HEAT_WATER_J_PER_ML) * 60 : 0;
  const dryHeatingWarning =
    vessel.volumeMl < 2 && (onHotplate || overBurner || underLighter) && vessel.temperatureK > 340;

  return {
    source,
    label,
    rateCPerSec: isBoiling ? 0 : pNet / heatCapJK,
    boilingPointK,
    isBoiling,
    isSuperheating,
    isFreezing,
    powerWatts: pNet,
    powerInWatts,
    powerLossWatts,
    hotplateSurfaceC: plateTempK - 273.15,
    evapRateMlPerMin,
    dryHeatingWarning,
    ambientK: AMBIENT_TEMP_K,
    flameZone: activeFlameZone,
  };
}

export interface StagedReagentState {
  id: string;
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
  /** Unified pour flow rate in mL/s (0.5..35, default 10 — matches vessel-to-vessel pour!) */
  flowRateMlPerSec?: number;
  /** Optional measured pour target volume in mL (auto-stops when reached) */
  targetVolumeMl?: number | null;
  /** Cumulative mL poured during the current measured/continuous bottle pour session */
  pouredSessionMl?: number;
  /** True when placed independently on the bench without requiring a container */
  standalone?: boolean;
}

export type SolidParticleKind = 'metal' | 'crystal' | 'powder' | 'floc';

export interface VesselSolidChunk {
  id: string;
  vesselId: string;
  reagentId: string;
  colorHex: string;
  localPos: [number, number, number];
  vel: [number, number, number];
  velY: number;
  size: number;
  remainingFrac: number;
  reactive: boolean;
  effervescent: boolean;
  floating: boolean;
  kind: SolidParticleKind;
  trailAccum: number;
}

export interface ActiveVesselReactionInfo {
  ruleId: string;
  name: string;
  equation: string;
  ionicEquation?: string;
  category: string;
  deltaH: number;
  rate: number;
  rateConstantK?: number;
  limitingReagent?: string;
  progressPct?: number;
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
function enrichRuleMetrics(
  rule: ReactionRule,
  vessel: VesselState
): Pick<ActiveVesselReactionInfo, 'limitingReagent' | 'progressPct' | 'rateConstantK' | 'ionicEquation'> {
  let limitingReagent: string | undefined;
  let minExtent = Number.POSITIVE_INFINITY;
  let maxExtent = 0;
  for (const [rid, coeff] of Object.entries(rule.reactants)) {
    const mol = vessel.contents[rid] ?? 0;
    const ext = coeff > 0 ? mol / coeff : 0;
    if (ext < minExtent) {
      minExtent = ext;
      limitingReagent = rid;
    }
    if (ext > maxExtent) maxExtent = ext;
  }
  const progressPct =
    maxExtent > 1e-6 && Number.isFinite(minExtent)
      ? Math.round(Math.max(0, Math.min(100, (1 - minExtent / maxExtent) * 100)))
      : 0;
  const rGas = 8.314462618;
  const eaJ = rule.activationEnergyKjPerMol * 1000;
  const rateConstantK =
    rule.arrheniusA * Math.exp(-eaJ / (rGas * Math.max(100, vessel.temperatureK)));
  return {
    limitingReagent,
    progressPct,
    rateConstantK: Number.isFinite(rateConstantK) ? rateConstantK : 0,
    ionicEquation: rule.category === 'acid_base'
      ? 'H⁺(aq) + OH⁻(aq) → H₂O(l)'
      : rule.category === 'precipitation'
        ? `Precipitation (${rule.equation.split('→')[1]?.trim() ?? 'solid'})`
        : undefined,
  };
}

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
      const extra = enrichRuleMetrics(rule, vessel);
      out.push({
        ruleId: rule.id,
        name: rule.name,
        equation: rule.equation,
        category: rule.category,
        deltaH: rule.deltaHrxnKjPerMol,
        rate,
        description: rule.description ?? `${rule.category.replace('_', ' ')} reaction active inside vessel.`,
        visualSummary: summarizeReactionVisual(rule),
        ...extra,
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
      const extra = enrichRuleMetrics(rule, vessel);
      out.push({
        ruleId: rule.id,
        name: rule.name,
        equation: rule.equation,
        category: rule.category,
        deltaH: rule.deltaHrxnKjPerMol,
        rate: vessel.activeReactionRates[rule.id] ?? 0,
        description: rule.description ?? `Reactants present for ${rule.name}.`,
        visualSummary: summarizeReactionVisual(rule),
        ...extra,
      });
      if (out.length >= 6) break;
    }
  }

  // Emergent fallback detector for reactive metal + acid / alkali metal + water
  if (out.length < 6) {
    const metalEntries = [
      { id: 'na', sym: 'Na', ion: 'Na', ox: 1 },
      { id: 'sodium_metal_piece', sym: 'Na', ion: 'Na', ox: 1 },
      { id: 'k', sym: 'K', ion: 'K', ox: 1 },
      { id: 'li', sym: 'Li', ion: 'Li', ox: 1 },
      { id: 'ca', sym: 'Ca', ion: 'Ca', ox: 2 },
      { id: 'mg', sym: 'Mg', ion: 'Mg', ox: 2 },
      { id: 'al', sym: 'Al', ion: 'Al', ox: 3 },
      { id: 'zn', sym: 'Zn', ion: 'Zn', ox: 2 },
      { id: 'fe', sym: 'Fe', ion: 'Fe', ox: 2 },
    ] as const;
    const acidEntries = [
      { id: 'h2so4', formula: 'H₂SO₄', anion: 'SO₄', valence: 2, deltaH: -480 },
      { id: 'hcl', formula: 'HCl', anion: 'Cl', valence: 1, deltaH: -460 },
      { id: 'hno3', formula: 'HNO₃', anion: 'NO₃', valence: 1, deltaH: -475 },
      { id: 'h3po4', formula: 'H₃PO₄', anion: 'PO₄', valence: 3, deltaH: -360 },
      { id: 'acetic_acid', formula: 'CH₃COOH', anion: 'CH₃COO', valence: 1, deltaH: -320 },
    ] as const;

    for (const m of metalEntries) {
      const mMol = vessel.contents[m.id] ?? 0;
      if (mMol <= 1e-6) continue;
      let matchedAcid = false;
      for (const a of acidEntries) {
        const aMol = vessel.contents[a.id] ?? 0;
        if (aMol <= 1e-6) continue;
        matchedAcid = true;
        const alreadyCovered = out.some(
          (info) =>
            info.ruleId.includes(m.id) && info.ruleId.includes(a.id)
        );
        if (alreadyCovered) continue;
        const fallbackId = `emergent_${m.id}_${a.id}`;
        if (seen.has(fallbackId)) continue;
        seen.add(fallbackId);
        const limitingReagent = mMol <= aMol ? m.id : a.id;
        const maxM = Math.max(mMol, aMol);
        const minM = Math.min(mMol, aMol);
        out.push({
          ruleId: fallbackId,
          name: `${m.sym} + ${a.formula} Single Displacement`,
          equation: `${m.ox === 1 && a.valence === 2 ? '2' : ''}${m.sym}(s) + ${m.ox === 2 && a.valence === 1 ? '2' : ''}${a.formula}(aq) → ${m.sym}${a.valence > m.ox ? '₂' : ''}${a.anion}${m.ox > a.valence ? (m.ox === 2 ? '₂' : '₃') : ''}(aq) + H₂(g)↑`,
          ionicEquation: `${m.sym}(s) + H⁺(aq) → ${m.ion}${m.ox === 1 ? '⁺' : m.ox === 2 ? '²⁺' : '³⁺'}(aq) + ½H₂(g)↑`,
          category: 'redox',
          deltaH: ALKALI_METALS.has(m.id) ? a.deltaH : Math.round(a.deltaH * 0.55),
          rate: vessel.activeReactionRates[fallbackId] ?? 0.08,
          limitingReagent,
          progressPct: maxM > 1e-6 ? Math.round(Math.max(0, Math.min(100, (1 - minM / maxM) * 100))) : 0,
          description: `Vigorous exothermic redox reaction releasing H₂ gas bubbles.`,
          visualSummary: 'evolves H2 gas/vapor • exothermic warming',
        });
        if (out.length >= 6) break;
      }
      if (!matchedAcid && ALKALI_METALS.has(m.id) && (vessel.contents['h2o'] ?? 0) > 1e-6) {
        const alreadyCovered = out.some(
          (info) => info.ruleId.includes(m.id) && info.ruleId.includes('h2o')
        );
        const fallbackId = `emergent_${m.id}_h2o`;
        if (!alreadyCovered && !seen.has(fallbackId)) {
          seen.add(fallbackId);
          out.push({
            ruleId: fallbackId,
            name: `${m.sym} + Water Reaction`,
            equation: `2${m.sym}(s) + 2H₂O(l) → 2${m.sym}OH(aq) + H₂(g)↑`,
            ionicEquation: `2${m.sym}(s) + 2H₂O(l) → 2${m.ion}⁺(aq) + 2OH⁻(aq) + H₂(g)↑`,
            category: 'redox',
            deltaH: -368,
            rate: vessel.activeReactionRates[fallbackId] ?? 0.06,
            limitingReagent: m.id,
            progressPct: 35,
            description: `Alkali metal reacts vigorously with water, producing alkaline hydroxide and H₂ gas.`,
            visualSummary: 'evolves H2 gas/vapor • exothermic warming',
          });
        }
      }
      if (out.length >= 6) break;
    }
  }

  return out;
}

function classifySolidKind(reagentId: string): SolidParticleKind {
  if (METAL_SOLIDS.has(reagentId)) return 'metal';
  if (CRYSTAL_SOLIDS.has(reagentId)) return 'crystal';
  return 'powder';
}

function buildPrecipitateFlocs(
  vesselId: string,
  colorHex: string,
  count = 110,
  originLocal: [number, number, number] = [0, 0.65, 0]
): VesselSolidChunk[] {
  const flocs: VesselSolidChunk[] = [];
  for (let i = 0; i < count; i++) {
    const r = 0.08 + Math.pow(Math.random(), 0.7) * 0.66;
    const angle = Math.random() * Math.PI * 2;
    const ox = Math.max(-0.74, Math.min(0.74, originLocal[0] * 0.25 + Math.cos(angle) * r));
    const oz = Math.max(-0.74, Math.min(0.74, originLocal[2] * 0.25 + Math.sin(angle) * r));
    const oy = Math.max(0.10, Math.min(0.92, 0.18 + Math.random() * 0.72));
    const vy = -0.035 - Math.random() * 0.085;
    const tx = -Math.sin(angle);
    const tz = Math.cos(angle);
    const swirl = 0.06 + Math.random() * 0.12;
    flocs.push({
      id: makeId('floc'),
      vesselId,
      reagentId: 'precip_floc',
      colorHex,
      localPos: [ox, oy, oz],
      vel: [tx * swirl + (Math.random() - 0.5) * 0.06, vy, tz * swirl + (Math.random() - 0.5) * 0.06],
      velY: vy,
      size: 0.22 + Math.random() * 0.30,
      remainingFrac: 1,
      reactive: false,
      effervescent: false,
      floating: false,
      kind: 'floc',
      trailAccum: 0,
    });
  }
  return flocs;
}

function buildSolidChunksForAddition(
  vesselId: string,
  reagentId: string,
  colorHex: string,
  count: number,
  vesselContents: Record<string, number>
): VesselSolidChunk[] {
  const isFloating = ALKALI_METALS.has(reagentId);
  const kind = classifySolidKind(reagentId);
  const actualCount = isFloating
    ? Math.max(2, Math.min(8, count))
    : Math.max(1, count);
  const hasAcid =
    (vesselContents['hcl'] ?? 0) > 0.002 ||
    (vesselContents['h2so4'] ?? 0) > 0.002 ||
    (vesselContents['hno3'] ?? 0) > 0.002 ||
    (vesselContents['acetic_acid'] ?? 0) > 0.005;
  const hasWater = (vesselContents['h2o'] ?? 0) > 0.01;
  const hasLiquid =
    hasWater ||
    hasAcid ||
    Object.entries(vesselContents).some(([id, m]) => {
      if (m <= 1e-4) return false;
      const cm = getReagentById(id);
      return cm?.phase === 'liquid' || cm?.phase === 'aqueous';
    });
  const isEffervescent =
    (EFFERVESCENT_SOLIDS.has(reagentId) && (hasAcid || isFloating || reagentId === 'cac2' || reagentId === 'co2_solid'));
  const isReactive =
    isEffervescent ||
    reagentId === 'ki' ||
    reagentId === 'zn' ||
    reagentId === 'fe' ||
    reagentId === 'cuso4' ||
    reagentId === 'kmno4';

  const chunks: VesselSolidChunk[] = [];
  for (let i = 0; i < actualCount; i++) {
    const r = !hasLiquid
      ? 0.28 + Math.random() * 0.34
      : isFloating
        ? 0.22 + (i / Math.max(1, actualCount)) * 0.48
        : Math.random() * 0.56;
    const angle = isFloating
      ? (i / actualCount) * Math.PI * 2 + Math.random() * 0.5
      : Math.random() * Math.PI * 2;
    const vy = !hasLiquid ? -0.35 - Math.random() * 0.15 : -0.24 - Math.random() * 0.24;
    const jetSpeed = isFloating ? 0.55 + Math.random() * 0.45 : 0.08;
    const vx = !hasLiquid
      ? (Math.random() - 0.5) * 0.08
      : Math.cos(angle + 1.1) * jetSpeed * (Math.random() > 0.5 ? 1 : -1);
    const vz = !hasLiquid
      ? (Math.random() - 0.5) * 0.08
      : Math.sin(angle + 1.1) * jetSpeed * (Math.random() > 0.5 ? 1 : -1);
    chunks.push({
      id: makeId('sol'),
      vesselId,
      reagentId,
      colorHex,
      localPos: [
        Math.cos(angle) * r,
        1.04 + Math.random() * 0.14,
        Math.sin(angle) * r,
      ],
      vel: [vx, vy, vz],
      velY: vy,
      size: isFloating
        ? 0.85 + Math.random() * 0.45
        : kind === 'crystal'
          ? 0.62 + Math.random() * 0.58
          : 0.72 + Math.random() * 0.62,
      remainingFrac: 1,
      reactive: isReactive,
      effervescent: isEffervescent && (hasWater || hasAcid),
      floating: isFloating,
      kind,
      trailAccum: Math.random() * 0.35,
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
  | 'pipette_pump'
  | 'ph_meter_console'
  | 'vortex_mixer'
  | 'conductivity_meter'
  | 'heating_mantle'
  | 'vacuum_pump';

export interface PipettePayload {
  volumeMl: number;
  capacityMl: number;
  contents: Record<string, number>;
  colorHex: string;
  sourceLabel: string;
}

export type PipetteControlMode = 'auto' | 'draw' | 'dispense';

export interface ActivePipetteAction {
  itemId: string;
  phase: 'aspirating' | 'dispensing' | 'poised';
  targetVesselId: string;
  targetWorldPos?: [number, number, number];
  targetRimY?: number;
  volumeMl: number;
  colorHex: string;
  startedAtMs: number;
  durationMs: number;
}

export type ToolAnimKind =
  | 'squirt'
  | 'pour_bottle'
  | 'stir'
  | 'dip_strip'
  | 'grind'
  | 'grip'
  | 'retrieve_bar';

export interface ActiveToolAction {
  itemId: string;
  kind: ToolAnimKind;
  targetWorldPos: [number, number, number];
  targetRimY: number;
  colorHex: string;
  startedAtMs: number;
  durationMs: number;
}

export type BuiltinEquipmentId =
  | 'hotplate'
  | 'burner'
  | 'balance'
  | 'stand'
  | 'burette'
  | 'thermometer'
  | 'lighter'
  | 'smoke_gen'
  | 'laser';

export type LabObjectKind =
  | 'vessel'
  | 'bench_item'
  | 'staged_bottle'
  | BuiltinEquipmentId;

export interface ActiveObjectRef {
  kind: LabObjectKind;
  id: string;
  label: string;
}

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
  pipettePayload?: PipettePayload;
  pipetteTargetVesselId?: string | null;
  pipetteMode?: PipetteControlMode;
  customTempC?: number;
  customRpm?: number;
  customVolumeMl?: number;
  customWavelengthNm?: number;
  customReagentId?: string;
  linkedItemId?: string | null;
  rackedVesselIds?: string[];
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
  'ph_meter_console',
  'vortex_mixer',
  'conductivity_meter',
  'heating_mantle',
  'vacuum_pump',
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
  if (key.includes('ph meter') || key.includes('benchtop ph')) return 'ph_meter_console';
  if (key.includes('vortex')) return 'vortex_mixer';
  if (key.includes('conductivity') || key.includes('tds meter')) return 'conductivity_meter';
  if (key.includes('heating mantle') || key.includes('mantle')) return 'heating_mantle';
  if (key.includes('vacuum pump') || key.includes('filtration pump')) return 'vacuum_pump';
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
  currentTempK: number;
  stirRpm: number;
  position: [number, number, number];
  vesselId: string | null;
}

export type BuretteFlowMode = 'closed' | 'dropwise' | 'stream';

export interface BuretteControlState {
  visible: boolean;
  stopcockOpen: number;
  flowMode: BuretteFlowMode;
  volumeMl: number;
  deliveredMl: number;
  titrantMolarity: number;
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
  precisionDecimals?: number;
}

export interface ProbesControlState {
  thermometer: boolean;
  thermometerPos: [number, number, number];
  thermometerVesselId: string | null;
  thermometerImmersed: boolean;
  thermometerTempK: number;
  thermometerMedium: ThermometerMedium;
  ph: boolean;
  pressure: boolean;
  conductivity: boolean;
  vesselId: string | null;
}

export interface ActivePourControlState {
  sourceId: string;
  targetId: string | null;
  tiltAngle: number;              // 0.18 (poised/staged) -> 1.15 rad (fast pour)
  colorHex: string;
  flowRate: number;               // mL/s (0.5..35)
  isStreaming: boolean;           // true while liquid is actively flowing
  staged: boolean;                // true while source vessel is lifted & poised above target rim
  targetVolumeMl?: number | null; // optional exact target pour cap
  pouredSoFarMl: number;          // live cumulative mL transferred in this pour session
  isDrySolidPour?: boolean;       // true when pouring dry solid particles between containers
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
  seriesCellCount: 1 | 2 | 3;
  saltBridge: 'KCl' | 'KNO3' | 'none';
  powerMode: 'galvanic' | 'dc_supply';
  cellMode: 'galvanic' | 'electrolytic';
  supplyVoltageV: number;
  resistorOhm: number;
  potentiometerOhm: number;
  switchClosed: boolean;
  ledForwardVoltageV: number;
  ledColorHex: string;
  ledBrightness: number;
  ledBurnedOut: boolean;
  cellVoltageV: number;
  cellCurrentMa: number;
  temperatureK: number;
  platedMassMg: number;
  corrodedMassMg: number;
  enzymeId: 'catalase' | 'amylase' | 'lactase';
  substrateConcMm: number;
  enzymeTempC: number;
  enzymePh: number;
  inhibitorType: 'none' | 'competitive' | 'non_competitive';
  assayId: 'benedicts' | 'biuret' | 'lugols' | 'sudan_iii';
  gelVoltageV: number;
  gelRunning: boolean;
  gelProgress: number;
}

function computeSimpleSandboxElectrical(s: ElectroBioCircuitState): {
  cellVoltageV: number;
  cellCurrentMa: number;
  ledBrightness: number;
  ledBurnedOut: boolean;
} {
  try {
    const cellCfg = createDefaultElectroCellConfig({
      mode: s.cellMode,
      leftElectrode: s.anodeMetal,
      rightElectrode: s.cathodeMetal,
      leftConcentrationM: Math.max(0.01, s.electrolyteConcM),
      rightConcentrationM: Math.max(0.01, s.electrolyteConcM),
      temperatureK: Math.max(250, s.temperatureK),
      saltBridge: s.saltBridge,
      seriesCellCount: s.seriesCellCount,
      appliedVoltageV: s.supplyVoltageV,
      externalLoadOhm: Math.max(10, s.resistorOhm + s.potentiometerOhm),
    });
    const electro = evaluateElectroCell(cellCfg);
    const netlist = createBreadboardNetlist({
      powerMode: s.powerMode,
      dcSupplyVoltageV: s.supplyVoltageV,
      galvanicCellVoltageV: electro.openCircuitStackVoltageV,
      galvanicInternalResistanceOhm: Math.max(0.5, electro.internalResistanceOhm),
      seriesResistorOhm: Math.max(1, s.resistorOhm),
      potentiometerOhm: Math.max(0, s.potentiometerOhm),
      switchClosed: s.switchClosed,
      ledForwardVoltageV: s.ledForwardVoltageV,
      ledMaxCurrentMa: 35,
      ledColorHex: s.ledColorHex,
    });
    const res = solveCircuitMNA(netlist, {
      burnedOutLedIds: s.ledBurnedOut ? ['led_1'] : [],
      ledNominalCurrentMa: 15,
    });
    const led = res.leds['led_1'];
    const srcV = s.powerMode === 'galvanic' ? electro.openCircuitStackVoltageV : s.supplyVoltageV;
    return {
      cellVoltageV: Number(srcV.toFixed(3)),
      cellCurrentMa: Number(Math.abs(led?.currentMa ?? 0).toFixed(2)),
      ledBrightness: Number((led?.brightness ?? 0).toFixed(2)),
      ledBurnedOut: Boolean(led?.burnedOut || s.ledBurnedOut),
    };
  } catch {
    return {
      cellVoltageV: s.cellVoltageV,
      cellCurrentMa: 0,
      ledBrightness: 0,
      ledBurnedOut: s.ledBurnedOut,
    };
  }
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

export interface LabStoreState {
  // Phase 1 core fields (100% backwards-compatible)
  appMode: AppMode;
  lightingMode: LabLightingMode;
  cameraPreset: CameraPresetId;
  cameraFocusTarget: CameraFocusTarget | null;
  cameraTransitionNonce: number;
  selectedVesselId: string | null;
  lastVesselId: string | null;
  selectedBenchItemId: string | null;
  selectedEquipment: BuiltinEquipmentId | null;
  armedObject: ActiveObjectRef | null;
  activeToolAction: ActiveToolAction | null;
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
  lighter: LighterControlState;
  burette: BuretteControlState;
  smokeGenerator: SmokeGeneratorControlState;
  laserPointer: LaserPointerControlState;
  balance: BalanceControlState;
  probes: ProbesControlState;
  activePour: ActivePourControlState | null;
  activePipetteAction: ActivePipetteAction | null;
  standMountedVesselId: string | null;
  retortStand: RetortStandState;
  benchItems: SpawnedBenchItem[];
  stagedReagent: StagedReagentState | null;
  stagedReagents: StagedReagentState[];
  activeStagedReagentId: string | null;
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
  activeLeftPanel: LeftPanelKind;
  activeWorkspace: WorkspaceTab;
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
  focusCameraOnPoint: (targetPos: [number, number, number], label: string, distance?: number) => void;
  selectVessel: (id: string | null) => void;
  selectBenchItem: (id: string | null) => void;
  selectEquipment: (eq: BuiltinEquipmentId | null) => void;
  clearSelection: () => void;
  handleObjectClick: (target: ActiveObjectRef, opts?: { selectOnly?: boolean }) => void;
  interactBetweenObjects: (source: ActiveObjectRef, target: ActiveObjectRef) => boolean;
  pourDrySolidsBetweenVessels: (sourceId: string, targetId: string, fraction?: number) => number;
  emptyVessel: (vesselId: string) => void;
  quickGetSolvent: (reagentId: string, amountMlOrMol?: number, forceNewVessel?: boolean) => string;
  stageStandaloneBottle: (reagentId: string, preferredMode?: DispenseToolMode) => string;
  loadSolventIntoPipette: (itemId: string, reagentId: string, volumeMl?: number) => void;
  aspiratePipetteFromBottle: (itemId: string, bottleId: string, volumeMl?: number) => void;
  setPipetteMode: (itemId: string, mode: PipetteControlMode) => void;
  updateBenchItemConfig: (
    itemId: string,
    patch: Partial<
      Pick<
        SpawnedBenchItem,
        | 'customTempC'
        | 'customRpm'
        | 'customVolumeMl'
        | 'customWavelengthNm'
        | 'customReagentId'
        | 'sampledColorHex'
        | 'active'
        | 'statusText'
        | 'numericValue'
      >
    >
  ) => void;
  injectGasSyringe: (itemId: string, vesselId?: string) => void;
  collectDistillate: (itemId: string, vesselId?: string) => string | null;
  toggleGrid: () => void;
  setFpsEstimate: (fps: number) => void;
  updateVesselParam: (
    vesselId: string,
    patch: Partial<
      Pick<
        VesselState,
        | 'stirRpm'
        | 'hasStirBar'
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
    originLocal?: [number, number, number],
    explicitDeltaMl?: number
  ) => void;
  pourVessel: (
    sourceId: string,
    targetId: string,
    volumeMl: number
  ) => void;
  pourVesselIntoBurette: (sourceId: string, volumeMl: number) => void;
  stagePour: (sourceId: string, targetId: string) => void;
  setPourTarget: (targetId: string) => void;
  setPourFlow: (flowRateMlPerSec: number, isStreaming?: boolean) => void;
  startContinuousPour: (
    sourceId: string,
    targetId: string,
    flowRateMlPerSec?: number,
    targetVolumeMl?: number | null
  ) => void;
  stopPour: (keepStaged?: boolean) => void;
  aspiratePipette: (itemId: string, vesselId?: string, volumeMl?: number) => void;
  dispensePipette: (itemId: string, vesselId?: string, volumeMl?: number) => void;
  setPipetteTarget: (itemId: string, vesselId: string | null) => void;
  clearPipetteAction: () => void;
  emptyPipette: (itemId: string) => void;
  drainSeparatoryLayer: (vesselId: string) => void;
  dispenseFromBuretteVessel: (vesselId: string, volumeMl?: number) => void;
  spawnVessel: (
    kind: VesselKind,
    label: string,
    capacityMl?: number,
    opts?: { focusToolbar?: boolean }
  ) => string;
  removeVessel: (vesselId: string) => void;
  spawnBenchItem: (tool: BenchItemSpawnInput) => string;
  moveBenchItem: (id: string, position: [number, number, number]) => void;
  removeBenchItem: (id: string) => void;
  clearBenchItems: () => void;
  deleteSelected: () => void;
  interactBenchItem: (
    id: string,
    explicitTargetVesselId?: string,
    opts?: { forceActive?: boolean }
  ) => void;
  rackVesselInSlot: (rackId: string, vesselId?: string) => string | null;
  unrackVessel: (vesselId: string) => void;
  setBurner: (patch: Partial<BurnerControlState>) => void;
  setHotplate: (patch: Partial<HotplateControlState>) => void;
  setLighter: (patch: Partial<LighterControlState>) => void;
  placeVesselOnHotplate: (vesselId: string) => void;
  placeVesselOverBurner: (vesselId: string) => void;
  moveVesselOffHeat: (vesselId: string) => void;
  setBurette: (patch: Partial<BuretteControlState>) => void;
  setSmokeGenerator: (patch: Partial<SmokeGeneratorControlState>) => void;
  setLaserPointer: (patch: Partial<LaserPointerControlState>) => void;
  setBalance: (patch: Partial<BalanceControlState>) => void;
  moveBalance: (pos: [number, number, number]) => void;
  tareBalance: () => void;
  moveHotplate: (pos: [number, number, number]) => void;
  moveSmokeGenerator: (pos: [number, number, number]) => void;
  moveLaserPointer: (origin: [number, number, number]) => void;
  setProbes: (patch: Partial<ProbesControlState>) => void;
  dispenseBuretteDrop: (volumeMl?: number) => void;
  fillBurette: (reagentId: string, volumeMl?: number, reagentName?: string, colorHex?: string) => void;
  refillBurette: (reagentId?: string, molarity?: number) => void;
  setupTitrationBench: (preset: 'strong_acid' | 'weak_acid') => void;
  setBuretteMounted: (mounted: boolean, position?: [number, number, number]) => void;
  setRetortStandVisible: (visible: boolean) => void;
  moveRetortStand: (position: [number, number, number]) => void;
  setRetortStandHeight: (heightM: number) => void;
  mountVesselOnStand: (vesselId: string | null) => void;
  mountBottleOnStand: (bottleId: string | null) => void;
  toggleBenchItemOnStand: (itemId: string) => void;
  placeBurnerUnderStand: () => void;
  placeLighterUnderStand: () => void;
  removeHeatUnderStand: () => void;
  moveThermometer: (pos: [number, number, number], attachedVesselId: string | null) => void;
  toggleThermometer: () => void;
  setThermometerImmersed: (immersed: boolean) => void;
  syncThermometerReading: (tempK: number, medium: ThermometerMedium) => void;
  stageReagentBottle: (reagentId: string, preferredMode?: DispenseToolMode) => void;
  selectStagedBottle: (bottleId: string | null) => void;
  moveStagedBottle: (bottleId: string, position: [number, number, number], targetVesselId?: string | null) => void;
  setStagedToolMode: (mode: DispenseToolMode) => void;
  setStagedDispensing: (active: boolean) => void;
  setStagedPourFlow: (flowRateMlPerSec: number) => void;
  startStagedMeasuredPour: (volumeMl: number, flowRateMlPerSec?: number) => void;
  dispenseFromStaged: (amountMol?: number, explicitVolumeMl?: number) => void;
  dismissStagedBottle: (bottleId?: string) => void;
  setActivePour: (pour: ActivePourControlState | null) => void;
  setShowElectroSandbox: (show: boolean) => void;
  setActiveModule: (moduleId: string | null) => void;
  updateSandbox: (patch: Partial<ElectroBioCircuitState>) => void;
  setActiveLeftPanel: (panel: LeftPanelKind) => void;
  selectWorkspace: (tab: WorkspaceTab) => void;
  setInventoryOpen: (open: boolean) => void;
  setTelemetryOpen: (open: boolean) => void;
  setCurriculumOpen: (open: boolean) => void;
  setMolecularModalOpen: (open: boolean, smiles?: string) => void;
  setOfflineModalOpen: (open: boolean) => void;
  mobileMode: boolean;
  zenMinimized: boolean;
  showLandingPage: boolean;
  soundMuted: boolean;
  soundVolume: number;
  setMobileMode: (mobile: boolean) => void;
  setZenMinimized: (zen: boolean) => void;
  setShowLandingPage: (show: boolean) => void;
  setSoundMuted: (muted: boolean) => void;
  setSoundVolume: (volume: number) => void;
  setMolecularSmiles: (smiles: string) => void;
  triggerPresetDemo: (presetId: PresetDemoId) => void;
}

const DEFAULT_SANDBOX_BASE: ElectroBioCircuitState = {
  activeTab: 'none',
  anodeMetal: 'Zn',
  cathodeMetal: 'Cu',
  electrolyteConcM: 1.0,
  seriesCellCount: 2,
  saltBridge: 'KCl',
  powerMode: 'galvanic',
  cellMode: 'galvanic',
  supplyVoltageV: 3.3,
  resistorOhm: 68,
  potentiometerOhm: 0,
  switchClosed: true,
  ledForwardVoltageV: 1.85,
  ledColorHex: '#22c55e',
  ledBrightness: 0.45,
  ledBurnedOut: false,
  cellVoltageV: 2.207,
  cellCurrentMa: 4.5,
  temperatureK: 298.15,
  platedMassMg: 0,
  corrodedMassMg: 0,
  enzymeId: 'catalase',
  substrateConcMm: 25,
  enzymeTempC: 37,
  enzymePh: 7.0,
  inhibitorType: 'none',
  assayId: 'benedicts',
  gelVoltageV: 120,
  gelRunning: true,
  gelProgress: 0.35,
};
const _initElec = computeSimpleSandboxElectrical(DEFAULT_SANDBOX_BASE);
const DEFAULT_SANDBOX: ElectroBioCircuitState = {
  ...DEFAULT_SANDBOX_BASE,
  cellVoltageV: _initElec.cellVoltageV,
  cellCurrentMa: _initElec.cellCurrentMa,
  ledBrightness: _initElec.ledBrightness,
  ledBurnedOut: _initElec.ledBurnedOut,
};

function reconcileEquipmentGrounding(
  prev: LabStoreState,
  partial: Partial<LabStoreState>
): Partial<LabStoreState> {
  if (
    partial.hotplate === undefined &&
    partial.burner === undefined &&
    partial.retortStand === undefined &&
    partial.selectedEquipment === undefined &&
    partial.equipment === undefined &&
    partial.vessels === undefined &&
    partial.benchItems === undefined &&
    partial.stagedReagents === undefined
  ) {
    return partial;
  }

  const nextHotplate = partial.hotplate ?? prev.hotplate;
  const nextSelectedEquipment =
    partial.selectedEquipment !== undefined ? partial.selectedEquipment : prev.selectedEquipment;
  const nextEquipment = partial.equipment ?? prev.equipment;
  let nextVessels = partial.vessels ?? prev.vessels;
  const nextRetortStand = partial.retortStand ?? prev.retortStand;
  let nextBurner = partial.burner ?? prev.burner;
  const nextBalance = partial.balance ?? prev.balance;
  let nextBenchItems = partial.benchItems ?? prev.benchItems;
  let nextStagedReagents = partial.stagedReagents ?? prev.stagedReagents;

  const wasHotplateVisible = isHotplateVisible({
    hotplate: prev.hotplate,
    equipment: prev.equipment,
    selectedEquipment: prev.selectedEquipment,
  });
  const hotplateVisible = isHotplateVisible({
    hotplate: nextHotplate,
    equipment: nextEquipment,
    selectedEquipment: nextSelectedEquipment,
  });

  const hpX = nextHotplate.position[0];
  const hpZ = nextHotplate.position[2];
  const prevHpX = prev.hotplate.position[0];
  const prevHpZ = prev.hotplate.position[2];
  const hpMoved = Math.abs(hpX - prevHpX) > 1e-4 || Math.abs(hpZ - prevHpZ) > 1e-4;
  const plateTopY = BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT;

  let vesselsChanged = false;
  let benchItemsChanged = false;
  let stagedChanged = false;
  let burnerChanged = false;

  // --- 1) Bunsen Burner visibility <-> tripod vessel grounding sync ---
  const burnerActiveWithoutAttach = isBurnerActiveWithoutAttachment({
    burner: nextBurner,
    equipment: nextEquipment,
    selectedEquipment: nextSelectedEquipment,
    retortStand: nextRetortStand,
  });
  const deselectedExtinguishedBurner =
    prev.selectedEquipment === 'burner' &&
    nextSelectedEquipment !== 'burner' &&
    !burnerActiveWithoutAttach;
  const detachedUnderStandBurner =
    prev.retortStand.underStandHeat === 'burner' &&
    nextRetortStand.underStandHeat !== 'burner' &&
    !burnerActiveWithoutAttach;

  if ((deselectedExtinguishedBurner || detachedUnderStandBurner) && nextBurner.attachedVesselId) {
    const bp = nextBurner.position;
    const prevAttached = nextBurner.attachedVesselId;
    nextBurner = { ...nextBurner, attachedVesselId: null };
    burnerChanged = true;
    nextVessels = nextVessels.map((v) => {
      if (v.shattered || v.id === nextRetortStand.mountedVesselId) return v;
      const wasOnTripod =
        v.id === prevAttached ||
        (Math.hypot(v.position[0] - bp[0], v.position[2] - bp[2]) < 0.145 &&
          v.position[1] > BENCH_TOP_Y + 0.1);
      if (!wasOnTripod) return v;
      vesselsChanged = true;
      const surfaceY =
        v.position[0] > 0.465 && v.position[2] < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
      return {
        ...v,
        position: [v.position[0], surfaceY, v.position[2]] as [number, number, number],
      };
    });
  }

  const burnerVisible = isBurnerVisible({
    burner: nextBurner,
    equipment: nextEquipment,
    selectedEquipment: nextSelectedEquipment,
    retortStand: nextRetortStand,
  });

  if (burnerVisible) {
    const bp = nextBurner.position;
    let promotedBurnerVid = nextBurner.attachedVesselId;
    nextVessels = nextVessels.map((v) => {
      if (v.shattered || v.id === nextRetortStand.mountedVesselId) return v;
      const inBurnerFootprint =
        Math.hypot(v.position[0] - bp[0], v.position[2] - bp[2]) < 0.135;
      if (inBurnerFootprint && Math.abs(v.position[1] - BENCH_TOP_Y) < 0.015) {
        vesselsChanged = true;
        if (!promotedBurnerVid) promotedBurnerVid = v.id;
        return {
          ...v,
          position: [bp[0], BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET, bp[2]] as [
            number,
            number,
            number,
          ],
          inFumeHood: false,
        };
      }
      return v;
    });
    if (promotedBurnerVid !== nextBurner.attachedVesselId) {
      nextBurner = { ...nextBurner, attachedVesselId: promotedBurnerVid };
      burnerChanged = true;
    }
  }

  // --- 2) Hotplate bench item & staged bottle anti-intersection ---
  if (
    hotplateVisible &&
    (!wasHotplateVisible ||
      hpMoved ||
      partial.benchItems !== undefined ||
      partial.stagedReagents !== undefined)
  ) {
    const mountedItemSet = new Set(nextRetortStand.mountedBenchItemIds);
    const carriedOffsets: Array<{ oldX: number; oldZ: number; dx: number; dz: number }> = [];

    const displacedItems = nextBenchItems.map((it) => {
      if (mountedItemSet.has(it.id) || it.position[1] > BENCH_TOP_Y + 0.04) return it;
      const itemR = estimateBenchItemRadius(it.itemModel);
      if (Math.hypot(it.position[0] - hpX, it.position[2] - hpZ) >= 0.135 + itemR - 0.005) {
        return it;
      }
      const obstacles: BenchObstacle[] = [
        { x: hpX, z: hpZ, r: 0.135 },
        ...(burnerVisible ? [{ x: nextBurner.position[0], z: nextBurner.position[2], r: 0.145 }] : []),
        ...(nextBalance.enabled || nextSelectedEquipment === 'balance'
          ? [{ x: nextBalance.position[0], z: nextBalance.position[2], r: 0.115 }]
          : []),
        ...nextBenchItems
          .filter((other) => other.id !== it.id)
          .map((other) => ({
            x: other.position[0],
            z: other.position[2],
            r: estimateBenchItemRadius(other.itemModel),
          })),
      ];
      const safePos = resolveSafeBenchPos(it.position[0], it.position[2], itemR, obstacles, true);
      benchItemsChanged = true;
      if (
        it.itemModel === 'water_bath' ||
        it.itemModel === 'ice_bath' ||
        it.itemModel === 'heating_mantle' ||
        it.itemModel === 'vortex_mixer' ||
        it.itemModel === 'test_tube_rack'
      ) {
        carriedOffsets.push({
          oldX: it.position[0],
          oldZ: it.position[2],
          dx: safePos[0] - it.position[0],
          dz: safePos[2] - it.position[2],
        });
      }
      return { ...it, position: safePos };
    });

    if (benchItemsChanged) {
      nextBenchItems = displacedItems;
      if (carriedOffsets.length > 0) {
        nextVessels = nextVessels.map((v) => {
          if (v.shattered || v.id === nextRetortStand.mountedVesselId || v.position[1] <= BENCH_TOP_Y + 0.01) {
            return v;
          }
          const carrier = carriedOffsets.find(
            (c) => Math.hypot(v.position[0] - c.oldX, v.position[2] - c.oldZ) < 0.11
          );
          if (!carrier) return v;
          vesselsChanged = true;
          return {
            ...v,
            position: [
              Number((v.position[0] + carrier.dx).toFixed(4)),
              v.position[1],
              Number((v.position[2] + carrier.dz).toFixed(4)),
            ] as [number, number, number],
          };
        });
      }
    }

    const displacedBottles = nextStagedReagents.map((b) => {
      if (b.id === nextRetortStand.mountedBottleId || b.position[1] > BENCH_TOP_Y + 0.04) return b;
      if (Math.hypot(b.position[0] - hpX, b.position[2] - hpZ) >= 0.135 + 0.052) return b;
      const obstacles: BenchObstacle[] = [
        { x: hpX, z: hpZ, r: 0.135 },
        ...(burnerVisible ? [{ x: nextBurner.position[0], z: nextBurner.position[2], r: 0.145 }] : []),
        ...nextBenchItems.map((it) => ({
          x: it.position[0],
          z: it.position[2],
          r: estimateBenchItemRadius(it.itemModel),
        })),
        ...nextStagedReagents
          .filter((other) => other.id !== b.id)
          .map((other) => ({ x: other.position[0], z: other.position[2], r: 0.058 })),
      ];
      const safePos = resolveSafeBenchPos(b.position[0], b.position[2], 0.055, obstacles, true);
      stagedChanged = true;
      return { ...b, position: safePos };
    });

    if (stagedChanged) {
      nextStagedReagents = displacedBottles;
    }
  }

  // --- 3) Hotplate vessel visibility <-> elevation sync ---
  let seatedVesselId: string | null = nextHotplate.vesselId;

  const hasOtherElevationSupport = (vx: number, vz: number): boolean => {
    if (
      nextBalance.enabled &&
      Math.hypot(vx - nextBalance.position[0], vz - nextBalance.position[2]) <= 0.105
    ) {
      return true;
    }
    return nextBenchItems.some(
      (bi) =>
        (bi.itemModel === 'vortex_mixer' ||
          bi.itemModel === 'heating_mantle' ||
          bi.itemModel === 'water_bath' ||
          bi.itemModel === 'test_tube_rack') &&
        Math.hypot(vx - bi.position[0], vz - bi.position[2]) <= 0.14
    );
  };

  const reconciledVessels = nextVessels.map((v) => {
    if (
      v.shattered ||
      v.id === nextRetortStand.mountedVesselId ||
      v.id === nextBurner.attachedVesselId
    ) {
      return v;
    }
    const onPlateXZ = Math.hypot(v.position[0] - hpX, v.position[2] - hpZ) < HOTPLATE_HEAT_RADIUS;
    const wasOnOldPlateXZ =
      hpMoved && Math.hypot(v.position[0] - prevHpX, v.position[2] - prevHpZ) < HOTPLATE_HEAT_RADIUS;

    if (onPlateXZ) {
      if (hotplateVisible) {
        // Hotplate mesh IS rendered (ON, cooling > 302 K, or selected):
        // keep any bench-level vessel in its footprint cleanly ON TOP of the ceramic plate
        // so it NEVER clips/intersects inside the hotplate body.
        if (Math.abs(v.position[1] - BENCH_TOP_Y) < 0.015) {
          vesselsChanged = true;
          if (!seatedVesselId) seatedVesselId = v.id;
          return {
            ...v,
            position: [v.position[0], plateTopY, v.position[2]] as [number, number, number],
            inFumeHood: false,
          };
        }
        if (Math.abs(v.position[1] - plateTopY) < 0.015 && !seatedVesselId) {
          seatedVesselId = v.id;
        }
        return v;
      }
      // Hotplate mesh is NOT rendered: drop any vessel that was sitting at plate height
      // back to BENCH_TOP_Y so it NEVER floats in empty air!
      if (
        v.position[1] > BENCH_TOP_Y + 0.01 &&
        v.position[1] < BENCH_TOP_Y + 0.09 &&
        !hasOtherElevationSupport(v.position[0], v.position[2])
      ) {
        vesselsChanged = true;
        return {
          ...v,
          position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number],
          stirRpm: 0,
          heatPower: 0,
        };
      }
      return v;
    }

    if (
      wasOnOldPlateXZ &&
      v.position[1] > BENCH_TOP_Y + 0.01 &&
      v.position[1] < BENCH_TOP_Y + 0.09 &&
      !hasOtherElevationSupport(v.position[0], v.position[2])
    ) {
      vesselsChanged = true;
      return {
        ...v,
        position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number],
        stirRpm: 0,
        heatPower: 0,
      };
    }

    return v;
  });

  const nextVesselId = hotplateVisible ? seatedVesselId : null;
  const hotplateChanged = nextVesselId !== nextHotplate.vesselId;

  if (!vesselsChanged && !hotplateChanged && !burnerChanged && !benchItemsChanged && !stagedChanged) {
    return partial;
  }

  const nextActiveBottleId =
    partial.activeStagedReagentId !== undefined
      ? partial.activeStagedReagentId
      : prev.activeStagedReagentId;

  return {
    ...partial,
    ...(vesselsChanged ? { vessels: reconciledVessels } : {}),
    ...(hotplateChanged ? { hotplate: { ...nextHotplate, vesselId: nextVesselId } } : {}),
    ...(burnerChanged ? { burner: nextBurner } : {}),
    ...(benchItemsChanged ? { benchItems: nextBenchItems } : {}),
    ...(stagedChanged
      ? {
          stagedReagents: nextStagedReagents,
          stagedReagent:
            nextStagedReagents.find((b) => b.id === nextActiveBottleId) ??
            (partial.stagedReagent !== undefined ? partial.stagedReagent : prev.stagedReagent),
        }
      : {}),
  };
}

export const useLabStore = create<LabStoreState>((rawSet, get, api) => {
  const set: typeof rawSet = (partial, replace) => {
    const wrapped = (prev: LabStoreState) => {
      const next = typeof partial === 'function' ? partial(prev) : partial;
      if (!next || next === prev) return next;
      return reconcileEquipmentGrounding(prev, next);
    };
    if (replace === true) {
      rawSet(wrapped as (state: LabStoreState) => LabStoreState, true);
    } else {
      rawSet(wrapped);
    }
  };
  // Wrap external `useLabStore.setState(...)` as well so direct state patches never bypass grounding.
  api.setState = set;
  return {
  appMode: 'sandbox',
  lightingMode: 'daylight',
  cameraPreset: 'overview',
  cameraFocusTarget: null,
  cameraTransitionNonce: 0,
  selectedVesselId: null,
  lastVesselId: null,
  selectedBenchItemId: null,
  selectedEquipment: null,
  armedObject: null,
  activeToolAction: null,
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
    currentTempK: AMBIENT_TEMP_K,
    stirRpm: 0,
    position: [-0.36, BENCH_TOP_Y, 0.14],
    vesselId: null,
  },
  lighter: {
    enabled: false,
    targetVesselId: null,
    flamePower: 0.7,
  },
  burette: {
    visible: false,
    stopcockOpen: 0,
    flowMode: 'closed',
    volumeMl: 50.0,
    deliveredMl: 0,
    titrantMolarity: 0.10,
    capacityMl: 50,
    reagentId: 'naoh',
    reagentName: 'Sodium Hydroxide (0.10 M)',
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
    position: [-0.78, BENCH_TOP_Y, 0.14],
    vesselId: null,
    precisionDecimals: 4,
  },
  probes: {
    thermometer: false,
    thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
    thermometerVesselId: null,
    thermometerImmersed: true,
    thermometerTempK: AMBIENT_TEMP_K,
    thermometerMedium: 'air',
    ph: false,
    pressure: false,
    conductivity: false,
    vesselId: null,
  },
  activePour: null,
  activePipetteAction: null,
  standMountedVesselId: null,
  retortStand: {
    visible: false,
    position: [-0.36, BENCH_TOP_Y, 0.14],
    ringHeight: STAND_RING_HEIGHT_OFFSET,
    mountedVesselId: null,
    mountedBottleId: null,
    mountedBenchItemIds: [],
    underStandHeat: 'none',
  },
  benchItems: [],
  stagedReagent: null,
  stagedReagents: [],
  activeStagedReagentId: null,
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

  activeLeftPanel: 'none',
  activeWorkspace: 'chem',
  inventoryOpen: false,
  telemetryOpen: false,
  curriculumOpen: false,
  molecularModalOpen: false,
  offlineModalOpen: false,
  molecularSmiles: 'CCO',
  mobileMode: detectInitialMobileMode(),
  zenMinimized: false,
  showLandingPage: true,
  soundMuted: soundEngine.isMuted(),
  soundVolume: soundEngine.getVolume(),

  setAppMode: (appMode) =>
    set({
      appMode,
      activeWorkspace: appMode === 'curriculum' ? 'courses' : 'chem',
      activeLeftPanel: appMode === 'curriculum' ? 'curriculum' : 'none',
      curriculumOpen: appMode === 'curriculum',
      inventoryOpen: false,
      showElectroSandbox: false,
    }),
  setLightingMode: (lightingMode) => set({ lightingMode }),
  setCameraPreset: (cameraPreset) =>
    set((s) => ({
      cameraPreset,
      cameraFocusTarget: null,
      cameraTransitionNonce: s.cameraTransitionNonce + 1,
    })),
  focusCameraOnPoint: (targetPos, label, distance = 0.52) =>
    set((s) => {
      const tx = Math.max(-1.2, Math.min(1.18, Number.isFinite(targetPos[0]) ? targetPos[0] : 0));
      const ty = Math.max(0.75, Math.min(1.6, Number.isFinite(targetPos[1]) ? targetPos[1] : BENCH_TOP_Y + 0.1));
      const tz = Math.max(-0.42, Math.min(0.45, Number.isFinite(targetPos[2]) ? targetPos[2] : 0.14));
      const dist = Math.max(0.34, Math.min(1.6, Number.isFinite(distance) ? distance : 0.52));
      // Keep camera slightly forward & elevated, clear of fume-hood left wall
      let cx = tx + (tx > 0.45 ? 0.06 : 0.08);
      if (tz < 0.22 && cx > 0.32 && cx < 0.50) {
        cx = tx >= 0.415 ? 0.56 : 0.26;
      }
      const cy = Math.min(1.75, ty + dist * 0.42);
      const cz = Math.min(2.4, tz + dist * 0.96);
      return {
        cameraFocusTarget: {
          position: [Number(cx.toFixed(3)), Number(cy.toFixed(3)), Number(cz.toFixed(3))],
          target: [Number(tx.toFixed(3)), Number(ty.toFixed(3)), Number(tz.toFixed(3))],
          label,
        },
        cameraTransitionNonce: s.cameraTransitionNonce + 1,
      };
    }),
  selectVessel: (selectedVesselId) =>
    set((s) => {
      const keepBottle = isBottleActivelyDispensing(s);
      const found = selectedVesselId
        ? s.vessels.find((v) => v.id === selectedVesselId)
        : undefined;
      const nextArmed =
        selectedVesselId === null
          ? null
          : s.armedObject && s.armedObject.kind !== 'vessel'
            ? found
              ? { kind: 'vessel' as const, id: found.id, label: found.label }
              : null
            : s.armedObject && s.armedObject.kind === 'vessel' && s.armedObject.id !== selectedVesselId
              ? found
                ? { kind: 'vessel' as const, id: found.id, label: found.label }
                : null
              : s.armedObject;
      return {
        selectedVesselId,
        ...(selectedVesselId ? { lastVesselId: selectedVesselId } : {}),
        selectedBenchItemId: null,
        selectedEquipment: null,
        ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
        armedObject: nextArmed,
      };
    }),
  selectBenchItem: (selectedBenchItemId) =>
    set((s) => {
      const keepBottle = isBottleActivelyDispensing(s);
      const keepVessel = Boolean(s.activePour);
      const found = selectedBenchItemId
        ? s.benchItems.find((b) => b.id === selectedBenchItemId)
        : undefined;
      const nextArmed =
        selectedBenchItemId === null
          ? null
          : s.armedObject &&
              (s.armedObject.kind !== 'bench_item' || s.armedObject.id !== selectedBenchItemId)
            ? found
              ? { kind: 'bench_item' as const, id: found.id, label: found.name }
              : null
            : s.armedObject;
      return {
        selectedBenchItemId,
        selectedEquipment: null,
        ...(keepVessel ? {} : { selectedVesselId: null }),
        ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
        armedObject: nextArmed,
      };
    }),
  selectEquipment: (selectedEquipment) =>
    set((s) => {
      const keepBottle = isBottleActivelyDispensing(s);
      const keepVessel = Boolean(s.activePour);
      return {
        selectedEquipment,
        selectedBenchItemId: null,
        ...(keepVessel ? {} : { selectedVesselId: null }),
        ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
        ...(selectedEquipment
          ? {
              armedObject: {
                kind: selectedEquipment,
                id: selectedEquipment,
                label: getEquipmentDisplayName(selectedEquipment),
              },
            }
          : { armedObject: null }),
      };
    }),
  clearSelection: () =>
    set((s) => ({
      selectedVesselId: null,
      selectedBenchItemId: null,
      selectedEquipment: null,
      ...(isBottleActivelyDispensing(s)
        ? {}
        : { activeStagedReagentId: null, stagedReagent: null }),
      armedObject: null,
      activePipetteAction: null,
    })),
  toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),
  setFpsEstimate: (fpsEstimate) => set({ fpsEstimate }),

  updateVesselParam: (vesselId, patch) =>
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vesselId
          ? {
              ...v,
              ...patch,
              ...(patch.temperatureK !== undefined
                ? { temperatureK: clampTempK(patch.temperatureK) }
                : {}),
              ...(patch.stirRpm !== undefined
                ? { stirRpm: Number.isFinite(patch.stirRpm) ? Math.max(0, Math.min(1200, patch.stirRpm)) : v.stirRpm }
                : {}),
              ...(patch.sedimentHeight !== undefined
                ? { sedimentHeight: Number.isFinite(patch.sedimentHeight) ? Math.max(0, Math.min(0.35, patch.sedimentHeight)) : v.sedimentHeight }
                : {}),
            }
          : v
      ),
    })),

  spawnPlume: (vesselId, kind, colorHex, originLocal) =>
    set((s) => {
      const origin: [number, number, number] =
        originLocal ??
        (kind === 'clock_wave'
          ? [(Math.random() - 0.5) * 0.2, 0.12, (Math.random() - 0.5) * 0.2]
          : [
              (Math.random() - 0.5) * 0.44,
              kind === 'diffusion' ? 0.92 : 0.65,
              (Math.random() - 0.5) * 0.44,
            ]);
      const nextFlocs =
        kind === 'precipitate_cloud'
          ? buildPrecipitateFlocs(vesselId, colorHex, 110, origin)
          : [];
      return {
        vessels: s.vessels.map((v) => {
          if (v.id !== vesselId) return v;
          const plume: FluidPlume = {
            id: makeId('plume'),
            originLocal: origin,
            colorHex,
            radius: kind === 'clock_wave' ? 0.16 : 0.18,
            intensity: kind === 'glow' ? 0.8 : 0.95,
            ageSec: 0,
            kind,
          };
          return {
            ...v,
            plumes: [...v.plumes.slice(-7), plume],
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
        ...(nextFlocs.length > 0
          ? {
              solidParticles: [
                ...s.solidParticles.slice(-(MAX_SOLID_PARTICLES - nextFlocs.length)),
                ...nextFlocs,
              ],
            }
          : {}),
      };
    }),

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
      // Active vortex_mixer within 0.14 m holds stirRpm = 1200 & accelerates plume mixing
      const onActiveVortex =
        state.simulationRunning &&
        !v.shattered &&
        state.benchItems.some(
          (it) =>
            it.itemModel === 'vortex_mixer' &&
            it.active &&
            Math.hypot(it.position[0] - v.position[0], it.position[2] - v.position[2]) < 0.14
        );
      if (onActiveVortex) {
        v.stirRpm = 1200;
      } else if (state.simulationRunning && !v.shattered) {
        for (const it of state.benchItems) {
          if (it.itemModel !== 'water_bath' || !it.active) continue;
          if (Math.hypot(it.position[0] - v.position[0], it.position[2] - v.position[2]) < 0.16) {
            const bSpec = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            if (bSpec.shakingRpm && bSpec.shakingRpm > v.stirRpm) {
              v.stirRpm = bSpec.shakingRpm;
            }
          }
        }
      }
      const stirBoost = 1 + (v.stirRpm / 400) * 1.35 + (onActiveVortex ? 0.65 : 0);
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
        if (p.ageSec > 10 && p.kind !== 'glow') {
          p.intensity -= clampedDt * 0.14;
          if (p.intensity <= 0.02) {
            v.plumes.splice(j, 1);
            continue;
          }
        }
      }

      // Real continuous multi-node thermal simulation (hotplate ramp/residual heat, multi-component Cp, Stefan-Boltzmann loss, boiling evaporation)
      if (state.simulationRunning && !v.shattered) {
        const thermal = getVesselThermalStatus(v, state);
        const heatCapJK = computeVesselHeatCapacityJK(v);
        const dT = (thermal.powerWatts / heatCapJK) * clampedDt;

        let nextTemp = v.temperatureK + dT;
        if (!v.sealed && nextTemp >= thermal.boilingPointK && v.volumeMl > 0.5) {
          nextTemp = thermal.boilingPointK;
          // Active condenser / distillation_rig within 0.25 m refluxes vapor: zero boiling volume loss & damps steam
          const hasRefluxCondenser = state.benchItems.some(
            (it) =>
              (it.itemModel === 'condenser' || it.itemModel === 'distillation_rig') &&
              it.active &&
              Math.hypot(it.position[0] - v.position[0], it.position[2] - v.position[2]) < 0.25
          );
          if (hasRefluxCondenser) {
            if (v.smokeEmissions.some((em) => em.gasId === 'h2o_steam')) {
              v.smokeEmissions = v.smokeEmissions.filter((em) => em.gasId !== 'h2o_steam');
            }
          } else {
            // Real latent heat evaporation when boiling an open vessel
            if (thermal.powerWatts > 0) {
              const evapMl = (thermal.powerWatts / LATENT_HEAT_WATER_J_PER_ML) * clampedDt;
              v.volumeMl = Math.max(0, Number((v.volumeMl - evapMl).toFixed(4)));
            }
            // Emit full boiling steam
            const hasSteam = v.smokeEmissions.some((em) => em.gasId === 'h2o_steam');
            if (!hasSteam && thermal.powerWatts > 0) {
              v.smokeEmissions = [
                ...v.smokeEmissions.slice(-2),
                {
                  gasId: 'h2o_steam',
                  rateMolPerSec: Math.min(0.18, Math.max(0.03, thermal.powerWatts / 6500)),
                  molarMass: 18.015,
                  temperatureK: thermal.boilingPointK,
                  colorHex: '#e2e8f0',
                  opacity: 0.42,
                  buoyancyFactor: 0.9,
                },
              ];
            }
          }
        } else if (!v.sealed && v.volumeMl > 1 && nextTemp >= thermal.boilingPointK - 25) {
          // Gentle sub-boiling vapor wisps above T_boil - 25 K (e.g. > 75 °C for water)
          const hasSteam = v.smokeEmissions.some((em) => em.gasId === 'h2o_steam');
          if (!hasSteam) {
            v.smokeEmissions = [
              ...v.smokeEmissions.slice(-2),
              {
                gasId: 'h2o_steam',
                rateMolPerSec: 0.02,
                molarMass: 18.015,
                temperatureK: nextTemp,
                colorHex: '#e2e8f0',
                opacity: 0.18,
                buoyancyFactor: 0.85,
              },
            ];
          }
        } else if (v.temperatureK < thermal.boilingPointK - 26) {
          // Fade out steam cleanly when cooled well below boiling
          if (v.smokeEmissions.some((em) => em.gasId === 'h2o_steam')) {
            v.smokeEmissions = v.smokeEmissions.filter((em) => em.gasId !== 'h2o_steam');
          }
        }

        // Update visual heatPower purely from physical external heating power
        const activeHeatWatts =
          thermal.source === 'hotplate' ||
          thermal.source === 'burner' ||
          thermal.source === 'lighter'
            ? Math.max(0, thermal.powerWatts)
            : 0;
        const targetHeatPower = thermal.isBoiling
          ? Math.max(0.7, Math.min(1, activeHeatWatts / 900))
          : Math.min(1, activeHeatWatts / 900);
        v.heatPower = v.heatPower + (targetHeatPower - v.heatPower) * Math.min(1, clampedDt * 4);

        // Sealed vessel vapor pressure buildup via Clausius-Clapeyron approximation
        if (v.sealed && nextTemp > 330) {
          const excessK = nextTemp - 330;
          const vaporPa = 101325 * Math.exp(Math.min(2.4, excessK * 0.024));
          v.pressurePa = clampPressurePa(Math.max(v.pressurePa, vaporPa) + (nextTemp > thermal.boilingPointK ? clampedDt * 26000 : 0));
          if (v.pressurePa > 420000 && !v.shattered) {
            v.shattered = true;
            soundEngine.playGlassShatter();
          }
        } else if (v.sealed && nextTemp <= 330 && v.pressurePa > 101325) {
          v.pressurePa = clampPressurePa(v.pressurePa - clampedDt * 8000);
        }

        v.temperatureK = clampTempK(nextTemp);
        v.pressurePa = clampPressurePa(v.pressurePa);
      }

      // Smooth Beer-Lambert optical color convergence (zero instant snaps, realistic mixing speed)
      if (v.volumeMl > 0.5 && !v.shattered && Object.keys(v.contents).length > 0) {
        let cached = targetColorCache.get(v.id);
        if (!cached || nextSimTime - cached.lastCheckTime >= 0.2) {
          const optics = computeLiquidVisuals(v.contents, v.pH);
          cached = {
            hex: optics.baseColorHex,
            opacity: optics.baseOpacity,
            lastCheckTime: nextSimTime,
          };
          targetColorCache.set(v.id, cached);
          if (optics.layers) {
            v.layers = optics.layers;
          } else if (v.layers && v.layers.length > 0) {
            v.layers = undefined;
          }
        }
        const kMix = Math.min(1, clampedDt * (0.45 + (v.stirRpm / 320) * 1.85));
        if (v.baseColorHex.toLowerCase() !== cached.hex.toLowerCase()) {
          v.baseColorHex = lerpHex(v.baseColorHex, cached.hex, kMix);
        }
        if (Math.abs(v.baseOpacity - cached.opacity) > 0.002) {
          v.baseOpacity = v.baseOpacity + (cached.opacity - v.baseOpacity) * kMix;
        }
      }

      // Smooth progressive visual evolution for precipitate, crystals, and foam
      const hasPrecipRate = Object.keys(v.activeReactionRates).some((k) =>
        /precip|pbi2|prussian|agcl|baso4|cds|fe_oh/i.test(k)
      );
      if (hasPrecipRate && v.sedimentHeight < 0.22) {
        v.sedimentHeight = Math.min(0.22, v.sedimentHeight + clampedDt * 0.012);
      }
      const hasCrystalRate = Object.keys(v.activeReactionRates).some((k) =>
        /crystal|hot_ice|silver/i.test(k)
      );
      if (hasCrystalRate && v.crystalProgress < 0.92) {
        const prevCrys = v.crystalProgress;
        v.crystalProgress = Math.min(0.92, v.crystalProgress + clampedDt * 0.08);
        if (prevCrys < 0.12 && v.crystalProgress >= 0.12) {
          soundEngine.playCrystalChime();
        }
      }
      const hasFoamRate = Object.keys(v.activeReactionRates).some((k) =>
        /foam|toothpaste/i.test(k)
      );
      if (hasFoamRate && v.foamExpansion < 1.32) {
        const prevFoam = v.foamExpansion;
        v.foamExpansion = Math.min(1.32, v.foamExpansion + clampedDt * 0.16);
        if (prevFoam < 0.15 && v.foamExpansion >= 0.15) {
          soundEngine.playFoamWhoosh();
        }
      }
    }

    // Real 3D hydrodynamic in-water & dry granular particle physics (Rankine vortex, rising solid bed, solubility saturation!)
    const solids = state.solidParticles;
    if (solids.length > 0) {
      const vesselMap = new Map<string, VesselState>();
      const solidStateMap = new Map<string, VesselSolidState>();
      for (const v of state.vessels) {
        vesselMap.set(v.id, v);
        solidStateMap.set(v.id, computeVesselSolidState(v));
      }
      const liquidTop = 0.95;

      for (let i = solids.length - 1; i >= 0; i--) {
        const chunk = solids[i];
        if (!chunk) continue;
        const v = vesselMap.get(chunk.vesselId);
        if (!v) {
          solids.splice(i, 1);
          continue;
        }
        const vSolidState = solidStateMap.get(v.id)!;

        const x = chunk.localPos[0];
        const y = chunk.localPos[1];
        const z = chunk.localPos[2];
        const r = Math.hypot(x, z);
        const invR = r > 1e-4 ? 1 / r : 0;
        const hasLiquidInVessel = v.volumeMl >= 1;
        const inLiquid = hasLiquidInVessel && y <= liquidTop + 0.015;
        const grainHash = ((chunk.id.charCodeAt(chunk.id.length - 1) || i) % 13) / 13;

        // Rising granular solid bed floor (exact match to BorosilicateVessel buildSolidBedGeometry dome!)
        const bedFrac = vSolidState.bedFillFrac;
        const edgeNorm = bedFrac > 0.015 ? bedFrac * 0.92 : 0;
        const crownNorm = Math.min(0.11, edgeNorm * 0.24);
        const surfaceNorm =
          edgeNorm > 0
            ? Math.min(0.95, edgeNorm + crownNorm * Math.cos(Math.min(1, r) * Math.PI * 0.5))
            : 0;
        const dryBedBase =
          surfaceNorm > 0
            ? Math.min(0.94, 0.045 + surfaceNorm + (grainHash - 0.35) * 0.022)
            : 0.045;
        const liqFill = Math.max(0.04, Math.min(0.96, v.volumeMl / Math.max(1, v.capacityMl)));
        const effectiveWetFill = Math.max(liqFill, bedFrac);
        const wetBedRatio =
          surfaceNorm > 0
            ? Math.min(0.92, surfaceNorm / Math.max(0.04, effectiveWetFill))
            : v.sedimentHeight * 0.78;
        const wetBedBase = Math.max(
          0.036,
          Math.min(0.92, 0.036 + wetBedRatio + (grainHash - 0.35) * 0.02)
        );

        if (chunk.floating && inLiquid) {
          // Alkali metal independent erratic H2-jet propulsion across the entire meniscus
          chunk.localPos[1] = liquidTop - 0.012 + Math.sin(nextSimTime * 11 + i * 1.7) * 0.01;
          chunk.vel[1] = 0;
          chunk.velY = 0;

          const seed = (chunk.id.charCodeAt(chunk.id.length - 1) || i) * 1.73 + i * 4.19;
          const steerAng =
            nextSimTime * (2.6 + (i % 4) * 0.55) +
            seed +
            Math.sin(nextSimTime * 6.3 + seed) * 1.8;
          const jetAccel = chunk.effervescent ? 3.2 : 0.65;
          let vx = chunk.vel[0] + Math.cos(steerAng) * jetAccel * clampedDt;
          let vz = chunk.vel[2] + Math.sin(steerAng) * jetAccel * clampedDt;

          if (v.stirRpm > 10 && r > 1e-4) {
            const vTheta = (v.stirRpm / 360) * (r / (0.18 + r * r));
            vx += (-z * invR) * vTheta * clampedDt * 1.4;
            vz += (x * invR) * vTheta * clampedDt * 1.4;
          }

          const drag = Math.exp(-2.1 * clampedDt);
          vx *= drag;
          vz *= drag;

          let nx = x + vx * clampedDt;
          let nz = z + vz * clampedDt;
          const nr = Math.hypot(nx, nz);
          const maxR = 0.86;
          if (nr > maxR) {
            const ux = nx / nr;
            const uz = nz / nr;
            nx = ux * maxR;
            nz = uz * maxR;
            const vn = vx * ux + vz * uz;
            if (vn > 0) {
              vx -= 1.75 * vn * ux;
              vz -= 1.75 * vn * uz;
            }
          }
          chunk.localPos[0] = nx;
          chunk.localPos[2] = nz;
          chunk.vel[0] = vx;
          chunk.vel[2] = vz;

          // Keep surface splash churn + steam vapor coupled to active skittering alkali metals
          if (chunk.effervescent) {
            chunk.trailAccum += clampedDt;
            if (chunk.trailAccum >= 0.45 && v.plumes.length < 8) {
              chunk.trailAccum = 0;
              v.plumes.push({
                id: makeId('spl'),
                originLocal: [nx, liquidTop - 0.02, nz],
                colorHex: '#e6eff5',
                radius: 0.14,
                intensity: 0.28,
                ageSec: 0,
                kind: 'diffusion',
              });
            }
            if (!v.smokeEmissions.some((em) => em.gasId === 'h2o_steam') && v.temperatureK > 305) {
              v.smokeEmissions = [
                ...v.smokeEmissions.slice(-2),
                {
                  gasId: 'h2o_steam',
                  rateMolPerSec: 0.05,
                  molarMass: 18.015,
                  temperatureK: Math.max(335, v.temperatureK),
                  colorHex: '#e2e8f0',
                  opacity: 0.26,
                  buoyancyFactor: 0.9,
                },
              ];
            }
          }
        } else if (inLiquid) {
          // Real submerged physics: heavy crystals sink briskly when unstirred and settle ON TOP of rising solid bed!
          let vFluidX = 0;
          let vFluidY = 0;
          let vFluidZ = 0;
          let extraAccelX = 0;
          let extraAccelY = 0;
          let extraAccelZ = 0;

          if (chunk.kind === 'floc') {
            // Divergence-free 3D curl turbulence for billowing precipitate rain
            const freq = 3.2;
            const ct = nextSimTime * 0.65;
            const cx = Math.sin(y * freq + ct) * Math.cos(z * freq - ct * 0.7);
            const cy = Math.sin(z * freq + ct * 0.8) * Math.cos(x * freq + ct * 0.5);
            const cz = Math.sin(x * freq - ct * 0.6) * Math.cos(y * freq + ct * 0.9);
            vFluidX += cx * 0.09;
            vFluidY += cy * 0.055;
            vFluidZ += cz * 0.09;
          }

          if (v.stirRpm > 5) {
            const omega = v.stirRpm / 240;
            const vTheta = omega * (r / (0.14 + r * r));
            const tx = r > 1e-4 ? -z * invR : Math.cos(i * 1.3);
            const tz = r > 1e-4 ? x * invR : Math.sin(i * 1.3);
            vFluidX += tx * vTheta;
            vFluidZ += tz * vTheta;

            // Centrifugal outward push on heavier crystals/metals
            if ((chunk.kind === 'crystal' || chunk.kind === 'metal') && r > 0.04) {
              const cent = omega * omega * r * 0.28;
              extraAccelX += (x * invR) * cent;
              extraAccelZ += (z * invR) * cent;
            }

            // High-RPM stir-bar blade wake kicks settled crystals off bed into helical orbits
            if (v.stirRpm > 250) {
              const stirBoost = Math.min(1.8, (v.stirRpm - 200) / 400);
              if (y < wetBedBase + 0.12) {
                extraAccelY += (1.1 + 0.7 * Math.sin(nextSimTime * 14 + i * 2.1)) * stirBoost;
              }
              if (r > 0.46) vFluidY += 0.22 * stirBoost;
              else if (r < 0.32) vFluidY -= 0.16 * stirBoost;
              if (y < wetBedBase + 0.18 && r > 0.08) {
                vFluidX -= (x * invR) * 0.18 * stirBoost;
                vFluidZ -= (z * invR) * 0.18 * stirBoost;
              } else if (y > 0.74 && r < 0.72) {
                vFluidX += (x * invR) * 0.11 * stirBoost;
                vFluidZ += (z * invR) * 0.11 * stirBoost;
              }
            }
          }

          const thermalLift =
            (v.heatPower > 0.12 ? v.heatPower * 0.30 : 0) +
            (v.temperatureK > 330 ? Math.min(0.28, (v.temperatureK - 330) * 0.005) : 0);
          if (thermalLift > 0) {
            vFluidY += thermalLift * (0.4 + 0.6 * Math.sin(nextSimTime * 2.4 + i * 1.9));
          }

          // Physically scaled effective gravity (rho_s - rho_w)/rho_s
          const g =
            chunk.kind === 'metal'
              ? -1.6
              : chunk.kind === 'crystal'
                ? -0.95
                : chunk.kind === 'powder'
                  ? -0.28
                  : -0.075; // slow Stokes settling for fine PbI2/AgCl micro-flocs
          const dragK =
            chunk.kind === 'metal'
              ? 4.0
              : chunk.kind === 'crystal'
                ? 3.8
                : chunk.kind === 'powder'
                  ? 5.0
                  : 6.4;
          const kDrag = Math.min(1, dragK * clampedDt);

          let vx = chunk.vel[0] + (vFluidX - chunk.vel[0]) * kDrag + extraAccelX * clampedDt;
          let vy = chunk.vel[1] + (vFluidY - chunk.vel[1]) * kDrag + (g + extraAccelY) * clampedDt;
          let vz = chunk.vel[2] + (vFluidZ - chunk.vel[2]) * kDrag + extraAccelZ * clampedDt;

          let nx = x + vx * clampedDt;
          let ny = y + vy * clampedDt;
          let nz = z + vz * clampedDt;

          if (ny < wetBedBase) {
            ny = wetBedBase;
            vy = Math.max(0, -vy * 0.16);
            // Slight radial avalanche roll off heap peak when unstirred
            if (v.stirRpm < 30 && wetBedRatio > 0.08 && r > 0.02 && r < 0.76) {
              vx += (x * invR) * 0.18 * clampedDt;
              vz += (z * invR) * 0.18 * clampedDt;
            }
            vx *= 0.82;
            vz *= 0.82;
          } else if (ny > liquidTop) {
            ny = liquidTop;
            vy = Math.min(0, vy);
          }

          const nr = Math.hypot(nx, nz);
          const maxR = 0.84;
          if (nr > maxR) {
            const ux = nx / nr;
            const uz = nz / nr;
            nx = ux * maxR;
            nz = uz * maxR;
            const vn = vx * ux + vz * uz;
            if (vn > 0) {
              vx -= 1.4 * vn * ux;
              vz -= 1.4 * vn * uz;
            }
          }

          chunk.localPos[0] = nx;
          chunk.localPos[1] = ny;
          chunk.localPos[2] = nz;
          chunk.vel[0] = vx;
          chunk.vel[1] = vy;
          chunk.vel[2] = vz;
          chunk.velY = vy;
        } else {
          // Dry/airborne physics: gravity, damped bounce onto rising dry solid bed, angle-of-repose avalanche roll!
          let vx = chunk.vel[0];
          let vy = Math.max(-2.4, chunk.vel[1] - 3.2 * clampedDt);
          let vz = chunk.vel[2];
          let nx = x + vx * clampedDt;
          let ny = y + vy * clampedDt;
          let nz = z + vz * clampedDt;

          if (ny <= dryBedBase) {
            ny = dryBedBase;
            vy = Math.abs(vy) > 0.25 ? -vy * 0.16 : 0;
            // Gentle radial angle-of-repose slide down the pile crown so grains spread naturally across the beaker
            if (vSolidState.bedFillFrac > 0.04 && r < 0.72) {
              const dirX = r > 1e-4 ? x * invR : Math.cos(i * 2.4);
              const dirZ = r > 1e-4 ? z * invR : Math.sin(i * 2.4);
              if (Math.abs(vx) + Math.abs(vz) > 0.02) {
                vx += dirX * 0.24 * clampedDt;
                vz += dirZ * 0.24 * clampedDt;
              }
            }
            const fric = Math.exp(-10 * clampedDt);
            vx *= fric;
            vz *= fric;
            if (Math.abs(vx) < 0.005) vx = 0;
            if (Math.abs(vz) < 0.005) vz = 0;
          }

          const maxR = 0.76;
          const nr = Math.hypot(nx, nz);
          if (nr > maxR) {
            const ux = nx / nr;
            const uz = nz / nr;
            nx = ux * maxR;
            nz = uz * maxR;
            const vn = vx * ux + vz * uz;
            if (vn > 0) {
              vx -= 1.4 * vn * ux;
              vz -= 1.4 * vn * uz;
            }
          }

          if (!hasLiquidInVessel && v.hasStirBar && ny <= 0.08) {
            if (Math.abs(nx) < 0.26 && Math.abs(nz) < 0.14) {
              nz = (nz >= 0 ? 1 : -1) * 0.18;
            }
          }

          chunk.localPos[0] = nx;
          chunk.localPos[1] = ny;
          chunk.localPos[2] = nz;
          chunk.vel[0] = vx;
          chunk.vel[1] = vy;
          chunk.vel[2] = vz;
          chunk.velY = vy;
        }

        const ridLower = chunk.reagentId.toLowerCase();
        const undissolvedFrac =
          vSolidState.speciesUndissolvedFrac[chunk.reagentId] ??
          vSolidState.speciesUndissolvedFrac[ridLower] ??
          0;
        const isSaturatedOrInsoluble =
          undissolvedFrac > 0.05 ||
          INSOLUBLE_SOLIDS.has(ridLower) ||
          (METAL_SOLIDS.has(ridLower) &&
            !chunk.effervescent &&
            !Object.keys(v.activeReactionRates).some(
              (rk) => rk.includes(ridLower) && (v.activeReactionRates[rk] ?? 0) > 1e-6
            ));

        // Dissolution plume trail from colored soluble crystals ONLY while actively dissolving (undersaturated)
        if (
          inLiquid &&
          !isSaturatedOrInsoluble &&
          chunk.kind === 'crystal' &&
          SOLUBLE_SALTS_COLOR[chunk.reagentId] &&
          v.plumes.length < 8
        ) {
          chunk.trailAccum += clampedDt * (1 + v.stirRpm / 400);
          if (chunk.trailAccum >= 0.65) {
            chunk.trailAccum = 0;
            v.plumes.push({
              id: makeId('diss'),
              originLocal: [chunk.localPos[0], chunk.localPos[1], chunk.localPos[2]],
              colorHex: SOLUBLE_SALTS_COLOR[chunk.reagentId]!,
              radius: 0.14,
              intensity: 0.52,
              ageSec: 0,
              kind: 'diffusion',
            });
          }
        }

        // Realistic Solubility- & Reaction-Gated Dissolution:
        // Excess / saturated / insoluble / unreactive solid particles NEVER disappear — they build up the container!
        if (inLiquid) {
          if (chunk.kind === 'floc') {
            // Precipitate flocs stay intact while fluttering down; once settled on sediment bed, persist unless recycling
            if (chunk.localPos[1] <= wetBedBase + 0.02 && solids.length > MAX_SOLID_PARTICLES * 0.8) {
              chunk.remainingFrac -= 0.06 * clampedDt;
              v.sedimentHeight = Math.min(0.34, v.sedimentHeight + 0.0004 * clampedDt);
            }
          } else if (chunk.floating && (v.contents[chunk.reagentId] ?? 0) > 1e-4) {
            chunk.remainingFrac = Math.max(0.32, chunk.remainingFrac - 0.012 * clampedDt);
          } else if (isSaturatedOrInsoluble) {
            // Saturated solution or insoluble metal/mineral: stop shrinking so particles pile up & fill the container!
            const minKeepFrac = Math.max(0.58, undissolvedFrac * 0.95);
            if (chunk.remainingFrac > minKeepFrac) {
              chunk.remainingFrac = Math.max(
                minKeepFrac,
                chunk.remainingFrac - 0.012 * clampedDt
              );
            }
          } else {
            const tempBoost = Math.max(0.6, 1 + (v.temperatureK - 298.15) * 0.018);
            const dissolveRate = chunk.effervescent
              ? 0.055
              : chunk.reactive
                ? 0.022 * tempBoost
                : 0.012 * tempBoost;
            chunk.remainingFrac -= dissolveRate * clampedDt * (1 + v.stirRpm / 450);
          }
          if (chunk.remainingFrac <= 0.05) {
            solids.splice(i, 1);
          }
        }
      }

      // Fast O(N) per-vessel 3D spatial hash grid collision & separation pass
      // (prevents overlapping/clumping while keeping 60 FPS even with thousands of real particles!)
      const cellSize = 0.16;
      const grid = new Map<string, number[]>();
      const cellKey = (vid: string, cx: number, cy: number, cz: number) =>
        `${vid}|${cx},${cy},${cz}`;
      for (let i = 0; i < solids.length; i++) {
        const pt = solids[i];
        if (!pt || pt.kind === 'floc') continue;
        const cx = Math.floor(pt.localPos[0] / cellSize);
        const cy = Math.floor(pt.localPos[1] / cellSize);
        const cz = Math.floor(pt.localPos[2] / cellSize);
        const k = cellKey(pt.vesselId, cx, cy, cz);
        let bucket = grid.get(k);
        if (!bucket) {
          bucket = [];
          grid.set(k, bucket);
        }
        bucket.push(i);
      }

      const clampPair = (pt: VesselSolidChunk) => {
        const vObj = vesselMap.get(pt.vesselId);
        const vSol = solidStateMap.get(pt.vesselId);
        let minY = 0.045;
        if (vObj && vSol && vSol.bedFillFrac > 0.015) {
          const rPt = Math.hypot(pt.localPos[0], pt.localPos[2]);
          const edgeN = vSol.bedFillFrac * 0.78;
          const crownN = Math.min(0.09, edgeN * 0.2);
          const surfN = edgeN + crownN * Math.cos(Math.min(1, rPt) * Math.PI * 0.5);
          if (vObj.volumeMl < 1) {
            minY = Math.min(0.94, 0.045 + surfN);
          } else {
            const lFill = Math.max(0.04, Math.min(0.96, vObj.volumeMl / Math.max(1, vObj.capacityMl)));
            const effF = Math.max(lFill, vSol.bedFillFrac);
            minY = Math.min(0.92, 0.036 + surfN / Math.max(0.04, effF));
          }
        }
        if (pt.localPos[1] < minY) pt.localPos[1] = minY;
        const pr = Math.hypot(pt.localPos[0], pt.localPos[2]);
        if (pr > 0.86) {
          pt.localPos[0] = (pt.localPos[0] / pr) * 0.86;
          pt.localPos[2] = (pt.localPos[2] / pr) * 0.86;
        }
      };

      for (let i = 0; i < solids.length; i++) {
        const a = solids[i];
        if (!a || a.kind === 'floc') continue;
        const cx0 = Math.floor(a.localPos[0] / cellSize);
        const cy0 = Math.floor(a.localPos[1] / cellSize);
        const cz0 = Math.floor(a.localPos[2] / cellSize);
        let checks = 0;
        for (let ox = -1; ox <= 1 && checks < 10; ox++) {
          for (let oy = -1; oy <= 1 && checks < 10; oy++) {
            for (let oz = -1; oz <= 1 && checks < 10; oz++) {
              const bucket = grid.get(cellKey(a.vesselId, cx0 + ox, cy0 + oy, cz0 + oz));
              if (!bucket) continue;
              for (let bi = 0; bi < bucket.length && checks < 10; bi++) {
                const j = bucket[bi]!;
                if (j <= i) continue;
                const b = solids[j];
                if (!b || b.kind === 'floc') continue;
                checks++;
                const dx = b.localPos[0] - a.localPos[0];
                const dy = b.localPos[1] - a.localPos[1];
                const dz = b.localPos[2] - a.localPos[2];
                const minDist = (a.size + b.size) * 0.095;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < minDist * minDist) {
                  const dist = Math.sqrt(Math.max(1e-6, dSq));
                  const nx = dist > 1e-4 ? dx / dist : Math.cos(i * 1.9 + j);
                  const ny = dist > 1e-4 ? dy / dist : 0;
                  const nz = dist > 1e-4 ? dz / dist : Math.sin(i * 1.9 + j);
                  const push = (minDist - dist) * 0.52;
                  a.localPos[0] -= nx * push;
                  a.localPos[1] -= ny * push * 0.35;
                  a.localPos[2] -= nz * push;
                  b.localPos[0] += nx * push;
                  b.localPos[1] += ny * push * 0.35;
                  b.localPos[2] += nz * push;
                  const kick = a.floating && b.floating ? 0.24 : 0.06;
                  a.vel[0] -= nx * kick;
                  a.vel[2] -= nz * kick;
                  b.vel[0] += nx * kick;
                  b.vel[2] += nz * kick;
                  clampPair(a);
                  clampPair(b);
                }
              }
            }
          }
        }
      }
    }

    // Throttled chemistry step (~5 Hz) for vessels with >= 2 reagents so manual mixing triggers live reactions
    if (state.simulationRunning) {
      chemSimAccum += clampedDt;
      rxnUiSyncAccum += clampedDt;
      let anyRxnUpdated = false;
      const newEvents: SimEventEntry[] = [];

      if (chemSimAccum >= 0.2) {
        const simDt = Math.min(0.25, chemSimAccum);
        chemSimAccum = 0;
        const knownRuleIds = new Set(getReactionRules().map((r) => r.id));

        for (let i = 0; i < state.vessels.length; i++) {
          const target = state.vessels[i];
          if (!target || target.shattered || Object.keys(target.contents).length < 2) continue;
          try {
            const prevTemp = target.temperatureK;
            const res = stepSimulationLocal([target], simDt, prevTemp);
            const nextV = res.vessels[0];
            if (!nextV) continue;

            const activeEntries = Object.entries(nextV.activeReactionRates).filter(
              ([, r]) => Number.isFinite(r) && r > 1e-7
            );

            if (activeEntries.length > 0) {
              // Apply reaction-only enthalpy ΔT (no double-counted ambient cooling!)
              const rxnDeltaT = nextV.temperatureK - prevTemp;
              if (Math.abs(rxnDeltaT) > 1e-4) {
                target.temperatureK = clampTempK(prevTemp + rxnDeltaT);
              }
              target.contents = nextV.contents;
              target.pH = solveExactPH(
                nextV.contents,
                Math.max(1, target.volumeMl),
                target.temperatureK
              );
              target.activeReactionRates = { ...nextV.activeReactionRates };
              targetColorCache.delete(target.id);

              // Merge reaction gas emissions while keeping boiling steam if active
              if (nextV.smokeEmissions.length > 0) {
                const mergedSmoke = target.smokeEmissions.filter((em) => em.gasId === 'h2o_steam');
                for (const em of nextV.smokeEmissions) {
                  const existing = mergedSmoke.find((m) => m.gasId === em.gasId);
                  if (existing) {
                    existing.rateMolPerSec = Math.max(existing.rateMolPerSec, em.rateMolPerSec);
                    existing.opacity = Math.max(existing.opacity, em.opacity);
                  } else {
                    mergedSmoke.push({ ...em });
                  }
                }
                target.smokeEmissions = mergedSmoke.slice(-4);
              }

              if (nextV.sedimentHeight > target.sedimentHeight) {
                const deltaSed = nextV.sedimentHeight - target.sedimentHeight;
                target.sedimentHeight = nextV.sedimentHeight;
                if (nextV.sedimentColorHex) {
                  target.sedimentColorHex = nextV.sedimentColorHex;
                }
                if (deltaSed > 0.004 && solids.length < MAX_SOLID_PARTICLES - 12) {
                  const flocBurst = Math.min(80, Math.max(12, Math.round(deltaSed * 520)));
                  solids.push(
                    ...buildPrecipitateFlocs(
                      target.id,
                      target.sedimentColorHex || '#d4a017',
                      flocBurst
                    )
                  );
                }
              }
              if (nextV.foamExpansion > target.foamExpansion) {
                target.foamExpansion = nextV.foamExpansion;
              }
              if (nextV.crystalProgress > target.crystalProgress) {
                target.crystalProgress = nextV.crystalProgress;
              }

              // Merge any newly created plumes from chemistry engine
              if (nextV.plumes.length > 0) {
                const existingIds = new Set(target.plumes.map((p) => p.id));
                for (const pl of nextV.plumes) {
                  if (!existingIds.has(pl.id)) {
                    target.plumes.push(pl);
                    existingIds.add(pl.id);
                  }
                }
                if (target.plumes.length > 8) {
                  target.plumes = target.plumes.slice(-8);
                }
              }

              // Bulk color glides smoothly via Beer-Lambert convergence cache (zero instant snap)

              anyRxnUpdated = true;

              // Throttled live event feed (max once per 4s per vessel+rule)
              for (const [ruleId] of activeEntries) {
                const evtKey = `${target.id}:${ruleId}`;
                const lastT = lastRxnEventTimes.get(evtKey) ?? -999;
                if (nextSimTime - lastT >= 4.0) {
                  lastRxnEventTimes.set(evtKey, nextSimTime);
                  const rule = getReactionRules().find((r) => r.id === ruleId);
                  newEvents.push({
                    t: nextSimTime,
                    vesselId: target.id,
                    tag: rule ? `${rule.name} (${rule.deltaHrxnKjPerMol < 0 ? 'exo' : 'endo'})` : `Reaction: ${ruleId}`,
                    severity: 'info',
                  });
                }
              }
            } else {
              // Remove finished solver-owned rule rates (preserve seeded showcase demo keys)
              const prevKeys = Object.keys(target.activeReactionRates);
              if (prevKeys.some((k) => knownRuleIds.has(k))) {
                const cleaned: Record<string, number> = {};
                for (const [k, rate] of Object.entries(target.activeReactionRates)) {
                  if (!knownRuleIds.has(k)) cleaned[k] = rate;
                }
                target.activeReactionRates = cleaned;
                anyRxnUpdated = true;
              }
            }
          } catch {
            // keep running cleanly
          }
        }
      }

      // Sync live HUD (~2.5 Hz) when reactions are actively updating
      if (anyRxnUpdated && (rxnUiSyncAccum >= 0.4 || newEvents.length > 0)) {
        rxnUiSyncAccum = 0;
        useLabStore.setState((s) => ({
          vessels: s.vessels.map((v) => ({ ...v })),
          ...(newEvents.length > 0
            ? { lastEvents: [...s.lastEvents.slice(-(24 - newEvents.length)), ...newEvents] }
            : {}),
        }));
      }
    }

    // Hotplate ceramic surface thermal inertia (ramps up smoothly & retains residual heat when off!)
    let hotplateJustCooledHidden = false;
    let hotplateTempNeedsUiSync = false;
    let nextHpTempK = state.hotplate.currentTempK;
    if (state.simulationRunning) {
      const hp = state.hotplate;
      const prevTempK = hp.currentTempK;
      const wasHotplateVisible = isHotplateVisible(state);
      if (hp.enabled) {
        if (prevTempK < hp.targetTempK) {
          nextHpTempK = Math.min(hp.targetTempK, prevTempK + 18 * clampedDt);
        } else if (prevTempK > hp.targetTempK) {
          nextHpTempK = Math.max(hp.targetTempK, prevTempK - 5.5 * clampedDt);
        }
      } else if (prevTempK > AMBIENT_TEMP_K) {
        nextHpTempK = Math.max(AMBIENT_TEMP_K, prevTempK - 5.5 * clampedDt);
      }
      hotplateJustCooledHidden =
        wasHotplateVisible &&
        !isHotplateVisible({
          hotplate: { ...hp, currentTempK: nextHpTempK },
          equipment: state.equipment,
          selectedEquipment: state.selectedEquipment,
        });
      if (Math.abs(nextHpTempK - prevTempK) > 1e-4) {
        hpUiSyncAccum += clampedDt;
        const justReachedEnd = hp.enabled
          ? nextHpTempK === hp.targetTempK
          : nextHpTempK === AMBIENT_TEMP_K;
        if (hpUiSyncAccum >= 0.5 || justReachedEnd) {
          hpUiSyncAccum = 0;
          hotplateTempNeedsUiSync = true;
        }
      }
      // On intermediate 60Hz ticks between UI syncs, update in place to avoid React re-render churn;
      // on UI sync / hide-transition ticks, defer to `set(...)` below so `prev.hotplate.currentTempK`
      // remains immutable for Zustand subscribers and grounding reconciliation.
      if (!hotplateJustCooledHidden && !hotplateTempNeedsUiSync) {
        hp.currentTempK = nextHpTempK;
      }

      // Realistic first-order lagged thermometer bulb physics (measures ONLY the medium it actually touches!)
      const p = state.probes;
      let targetBulbT = AMBIENT_TEMP_K;
      let tau = 6.0;
      let medium: ThermometerMedium = 'air';

      const attachedVessel = p.thermometerVesselId
        ? state.vessels.find((v) => v.id === p.thermometerVesselId && !v.shattered)
        : undefined;
      if (attachedVessel) {
        const bulbTouchesLiquid = attachedVessel.volumeMl >= 15 && p.thermometerImmersed;
        if (bulbTouchesLiquid) {
          medium = 'liquid';
          targetBulbT = attachedVessel.temperatureK;
          tau = attachedVessel.stirRpm > 40 ? 1.1 : 1.9;
        } else {
          medium = 'vapor';
          tau = 5.2;
          const tBoil = getSolventBoilingPointK(attachedVessel.contents);
          const isSteaming =
            attachedVessel.temperatureK >= tBoil - 2 ||
            attachedVessel.smokeEmissions.some((em) => em.gasId === 'h2o_steam');
          if (attachedVessel.volumeMl < 1) {
            targetBulbT = AMBIENT_TEMP_K + (attachedVessel.temperatureK - AMBIENT_TEMP_K) * 0.15;
          } else if (isSteaming) {
            targetBulbT = AMBIENT_TEMP_K + (attachedVessel.temperatureK - AMBIENT_TEMP_K) * 0.55;
          } else {
            targetBulbT = AMBIENT_TEMP_K + (attachedVessel.temperatureK - AMBIENT_TEMP_K) * 0.18;
          }
        }
      } else {
        const overBurnerProbe =
          state.burner.enabled &&
          Math.hypot(
            p.thermometerPos[0] - state.burner.position[0],
            p.thermometerPos[2] - state.burner.position[2]
          ) < BURNER_HEAT_RADIUS;
        const overHotplateProbe =
          nextHpTempK > 305 &&
          Math.hypot(
            p.thermometerPos[0] - hp.position[0],
            p.thermometerPos[2] - hp.position[2]
          ) < HOTPLATE_HEAT_RADIUS;
        if (overBurnerProbe || overHotplateProbe) {
          medium = 'flame';
          targetBulbT = overBurnerProbe ? 430 : nextHpTempK * 0.85;
          tau = 2.0;
        }
      }

      p.thermometerMedium = medium;
      p.thermometerTempK = clampTempK(
        p.thermometerTempK + (targetBulbT - p.thermometerTempK) * Math.min(1, clampedDt / tau)
      );

      // Continuous interactive tilt-pouring inside advancePlumes (60Hz smooth stoichiometric stream)
      // Do NOT terminate dry-solid pour animations (src.volumeMl is 0 for dry solids; their timer clears activePour!)
      if (state.activePour?.isStreaming && state.activePour.targetId && !state.activePour.isDrySolidPour) {
        const ap = state.activePour;
        const src = state.vessels.find((vv) => vv.id === ap.sourceId && !vv.shattered);
        if (!src || src.volumeMl <= 0.001) {
          useLabStore.setState({
            activePour: {
              ...ap,
              isStreaming: false,
              tiltAngle: 0.22,
              targetVolumeMl: null,
            },
          });
        } else {
          const capRem =
            ap.targetVolumeMl != null
              ? Math.max(0, ap.targetVolumeMl - ap.pouredSoFarMl)
              : Infinity;
          const requestedMl = Math.min(ap.flowRate * clampedDt, capRem, src.volumeMl);
          if (requestedMl <= 0.0001) {
            useLabStore.setState({
              activePour: {
                ...ap,
                isStreaming: false,
                tiltAngle: 0.22,
                targetVolumeMl: null,
              },
            });
          } else if (ap.targetId === '__burette__') {
            const room = Math.max(0, state.burette.capacityMl - state.burette.volumeMl);
            const stepMl = Math.min(requestedMl, room);
            if (stepMl <= 0.0001) {
              useLabStore.setState({
                activePour: { ...ap, isStreaming: false, tiltAngle: 0.22, targetVolumeMl: null },
              });
            } else {
              const ratio = stepMl / src.volumeMl;
              const nextSrcContents: Record<string, number> = {};
              for (const [k, mol] of Object.entries(src.contents)) {
                const rem = mol * (1 - ratio);
                if (rem > 1e-9) nextSrcContents[k] = rem;
              }
              src.contents = nextSrcContents;
              src.volumeMl = Number(Math.max(0, src.volumeMl - stepMl).toFixed(4));
              src.pH = src.volumeMl > 0.1
                ? Number(solveExactPH(nextSrcContents, src.volumeMl, src.temperatureK).toFixed(2))
                : 7.0;
              const primarySolute =
                Object.entries(src.contents)
                  .filter(([k, m]) => k !== 'h2o' && m > 1e-5)
                  .sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'h2o';
              const meta = getReagentById(primarySolute);
              const nextBurVol = Number(Math.min(state.burette.capacityMl, state.burette.volumeMl + stepMl).toFixed(4));
              const nextPoured = Number((ap.pouredSoFarMl + stepMl).toFixed(3));
              const done =
                src.volumeMl <= 0.01 ||
                nextBurVol >= state.burette.capacityMl - 0.01 ||
                (ap.targetVolumeMl != null && nextPoured >= ap.targetVolumeMl - 0.01);
              state.burette.visible = true;
              state.burette.volumeMl = nextBurVol;
              state.burette.reagentId = primarySolute;
              state.burette.reagentName = meta ? `${meta.name}` : primarySolute;
              state.burette.colorHex = src.baseColorHex;
              ap.pouredSoFarMl = nextPoured;
              ap.colorHex = src.baseColorHex;
              pourSnapshotTimer += clampedDt;
              if (done || pourSnapshotTimer >= 0.08) {
                pourSnapshotTimer = 0;
                useLabStore.setState((s) => ({
                  vessels: s.vessels.map((vv) => ({ ...vv })),
                  burette: { ...s.burette },
                  activePour: {
                    ...ap,
                    isStreaming: done ? false : true,
                    tiltAngle: done ? 0.22 : ap.tiltAngle,
                    targetVolumeMl: done ? null : ap.targetVolumeMl,
                  },
                }));
              }
            }
          } else {
            const dst = state.vessels.find((vv) => vv.id === ap.targetId && !vv.shattered);
            if (!dst || dst.id === src.id) {
              useLabStore.setState({
                activePour: { ...ap, isStreaming: false, tiltAngle: 0.22, targetVolumeMl: null },
              });
            } else {
              pourPlumeAccum += clampedDt;
              const emitPlume = pourPlumeAccum >= 0.22;
              if (emitPlume) pourPlumeAccum = 0;
              const transferred = transferLiquidStep(state, src, dst, requestedMl, emitPlume);
              const nextPoured = Number((ap.pouredSoFarMl + transferred).toFixed(3));
              const done =
                transferred <= 0.0001 ||
                src.volumeMl <= 0.01 ||
                dst.volumeMl >= dst.capacityMl - 0.01 ||
                (ap.targetVolumeMl != null && nextPoured >= ap.targetVolumeMl - 0.01);
              ap.pouredSoFarMl = nextPoured;
              ap.colorHex = src.baseColorHex;
              pourSnapshotTimer += clampedDt;
              if (done || pourSnapshotTimer >= 0.08) {
                pourSnapshotTimer = 0;
                useLabStore.setState((s) => ({
                  vessels: s.vessels.map((vv) => ({ ...vv })),
                  solidParticles: [...s.solidParticles],
                  activePour: {
                    ...ap,
                    isStreaming: done ? false : true,
                    tiltAngle: done ? 0.22 : ap.tiltAngle,
                    targetVolumeMl: done ? null : ap.targetVolumeMl,
                  },
                }));
              }
            }
          }
        }
      }

      // Cross-tool continuous coupling (gas_syringe collection, crucible stand heating, ~2 Hz sensor live-sync)
      if (state.benchItems.length > 0) {
        toolSyncAccum += clampedDt;
        const doSensorSync = toolSyncAccum >= 0.5;
        if (doSensorSync) toolSyncAccum = 0;
        let anyBenchToolChanged = false;

        for (let i = 0; i < state.benchItems.length; i++) {
          const it = state.benchItems[i];
          if (!it) continue;

          if (it.itemModel === 'gas_syringe') {
            const gSpec = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            const capMl = gSpec.capacityMl ?? 100;
            let totalRate = 0;
            for (const other of state.benchItems) {
              if (
                other.itemModel === 'kipp_generator' &&
                other.active &&
                Math.hypot(other.position[0] - it.position[0], other.position[2] - it.position[2]) < 0.26
              ) {
                totalRate += 0.08;
              }
            }
            for (const vv of state.vessels) {
              if (
                !vv.shattered &&
                vv.smokeEmissions.length > 0 &&
                Math.hypot(vv.position[0] - it.position[0], vv.position[2] - it.position[2]) < 0.26
              ) {
                totalRate += vv.smokeEmissions.reduce((acc, em) => acc + em.rateMolPerSec, 0);
              }
            }
            if (totalRate > 0 && (it.numericValue ?? 0) < capMl) {
              const fillMl = Math.max(2.5, totalRate * 160) * clampedDt;
              const nextVal = Math.min(capMl, Number(((it.numericValue ?? 0) + fillMl).toFixed(2)));
              if (nextVal !== it.numericValue) {
                it.numericValue = nextVal;
                it.active = true;
                it.statusText = `Collecting gas: ${nextVal.toFixed(1)} / ${capMl} mL`;
                anyBenchToolChanged = true;
              }
            }
          } else if (it.itemModel === 'crucible') {
            const cSpec = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            const maxC = cSpec.maxTempC ?? 1050;
            const onStand =
              state.retortStand.mountedBenchItemIds.includes(it.id) ||
              (state.retortStand.visible &&
                Math.hypot(
                  it.position[0] - state.retortStand.position[0],
                  it.position[2] - state.retortStand.position[2]
                ) < 0.12 &&
                it.position[1] > BENCH_TOP_Y + 0.08);
            const hAbove = Math.max(0, it.position[1] - BENCH_TOP_Y);
            const fz =
              onStand && state.retortStand.underStandHeat === 'burner' && state.burner.enabled
                ? computeBunsenFlameZone(hAbove, state.burner.airCollarOpen, state.burner.gasFlow)
                : onStand && state.retortStand.underStandHeat === 'lighter' && state.lighter.enabled
                  ? computeLighterFlameZone(hAbove, Math.max(0.1, Math.min(1, state.lighter.flamePower)))
                  : undefined;
            if (fz && fz.flameTempC > 30) {
              const targetC = Math.min(maxC, fz.flameTempC);
              const curC = it.numericValue ?? 22;
              const nextC = Number((curC + (targetC - curC) * Math.min(1, clampedDt * 0.6)).toFixed(1));
              it.numericValue = nextC;
              it.active = true;
              it.statusText = `Calcining @ ${Math.round(nextC)} °C (${fz.label})`;
              anyBenchToolChanged = true;
            }
          } else if (doSensorSync) {
            if (it.itemModel === 'ph_meter_console') {
              const pVessel = findVesselNearProbeTip(it, state.vessels, 0.26);
              if (!pVessel) {
                if (it.active || it.statusText !== 'Standby — place beaker under probe') {
                  it.active = false;
                  it.numericValue = undefined;
                  it.statusText = 'Standby — place beaker under probe';
                  anyBenchToolChanged = true;
                }
              } else {
                const nextPh = Number(pVessel.pH.toFixed(2));
                const mv = Number((59.16 * (7 - nextPh)).toFixed(1));
                const nextHex = phToUniversalHex(nextPh);
                if (!it.active || it.numericValue !== nextPh || it.sampledColorHex !== nextHex) {
                  it.active = true;
                  it.numericValue = nextPh;
                  it.sampledColorHex = nextHex;
                  it.statusText = `pH ${nextPh.toFixed(2)} • ${mv >= 0 ? '+' : ''}${mv.toFixed(1)} mV`;
                  anyBenchToolChanged = true;
                }
              }
            } else if (it.itemModel === 'conductivity_meter') {
              const pVessel = findVesselNearProbeTip(it, state.vessels, 0.26);
              if (!pVessel) {
                if (it.active || it.statusText !== 'Standby — place beaker under probe') {
                  it.active = false;
                  it.numericValue = undefined;
                  it.statusText = 'Standby — place beaker under probe';
                  anyBenchToolChanged = true;
                }
              } else {
                const condMsCm = Number(
                  computeSolutionConductivityMsCm(
                    pVessel.contents,
                    pVessel.volumeMl,
                    pVessel.temperatureK
                  ).toFixed(2)
                );
                const cls = condMsCm >= 10 ? 'Strong' : condMsCm >= 0.5 ? 'Weak' : 'Nonelectrolyte';
                if (!it.active || it.numericValue !== condMsCm) {
                  it.active = true;
                  it.numericValue = condMsCm;
                  it.statusText = `${condMsCm.toFixed(2)} mS/cm • ${cls}`;
                  anyBenchToolChanged = true;
                }
              }
            } else if (it.active && it.itemModel === 'uv_vis_spec') {
              const tVessel = findTargetVesselForItem(it, state);
              if (!tVessel) continue;
              const wl = it.customWavelengthNm ?? 525;
              const soluteMol = Object.entries(tVessel.contents)
                .filter(([k]) => k !== 'h2o')
                .reduce((acc, [, val]) => acc + val, 0);
              const concM = soluteMol / Math.max(0.05, tVessel.volumeMl / 1000);
              const hex = (tVessel.baseColorHex || '#e6eff5').replace('#', '');
              const rC = parseInt(hex.slice(0, 2), 16) || 230;
              const gC = parseInt(hex.slice(2, 4), 16) || 239;
              const bC = parseInt(hex.slice(4, 6), 16) || 245;
              const domWl = bC > rC + 25 ? 620 : rC > bC + 25 ? 490 : gC > rC + 15 ? 430 : 525;
              const wlFactor = 0.45 + 0.95 * Math.exp(-Math.pow((wl - domWl) / 95, 2));
              const abs = Number(Math.min(2.8, Math.max(0.005, concM * 1.45 * wlFactor)).toFixed(3));
              const nextStatus = `${wl} nm • A = ${abs.toFixed(3)} AU`;
              if (it.numericValue !== abs || it.sampledColorHex !== tVessel.baseColorHex || it.statusText !== nextStatus) {
                it.numericValue = abs;
                it.sampledColorHex = tVessel.baseColorHex;
                it.statusText = nextStatus;
                anyBenchToolChanged = true;
              }
            }
          }
        }

        if (anyBenchToolChanged && (doSensorSync || rxnUiSyncAccum >= 0.25)) {
          useLabStore.setState((s) => ({
            benchItems: s.benchItems.map((b) => ({ ...b })),
          }));
        }
      }
    }

    // When a cooling hotplate finishes cooling past HOTPLATE_VISIBLE_TEMP_K and hides,
    // commit a fresh hotplate reference + drop any seated vessels to BENCH_TOP_Y on the exact same frame!
    // Also sync active heating/cooling temperatures to React UI at ~2 Hz so HUD & 3D toolbar stay live.
    if (hotplateJustCooledHidden) {
      hpUiSyncAccum = 0;
      set((s) => ({
        hotplate: { ...s.hotplate, currentTempK: nextHpTempK, vesselId: null },
      }));
    } else if (hotplateTempNeedsUiSync) {
      set((s) => ({
        hotplate: { ...s.hotplate, currentTempK: nextHpTempK },
      }));
    }

    // Mutate simulationTime silently for 60Hz consumers without React re-render storm
    (get() as { simulationTime: number }).simulationTime = nextSimTime;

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
    rxnUiSyncAccum = 0;
    toolSyncAccum = 0;
    pourPlumeAccum = 0;
    pourSnapshotTimer = 0;
    hpUiSyncAccum = 0;
    lastRxnEventTimes.clear();
    targetColorCache.clear();
    set((s) => ({
      vessels: [],
      benchItems: [],
      stagedReagent: null,
      stagedReagents: [],
      activeStagedReagentId: null,
      solidParticles: [],
      selectedVesselId: null,
      lastVesselId: null,
      selectedBenchItemId: null,
      selectedEquipment: null,
      armedObject: null,
      activeToolAction: null,
      showElectroSandbox: false,
      sandbox: { ...s.sandbox, activeTab: 'none' },
      burner: { ...s.burner, enabled: false, attachedVesselId: null, position: [-0.98, BENCH_TOP_Y, 0.18] },
      hotplate: {
        ...s.hotplate,
        enabled: false,
        currentTempK: AMBIENT_TEMP_K,
        stirRpm: 0,
        position: [-0.36, BENCH_TOP_Y, 0.14],
        vesselId: null,
      },
      lighter: { enabled: false, targetVesselId: null, flamePower: 0.7 },
      burette: {
        ...s.burette,
        visible: false,
        mountedOnStand: true,
        stopcockOpen: 0,
        flowMode: 'closed',
        volumeMl: 50.0,
        deliveredMl: 0,
        titrantMolarity: 0.10,
        dropping: false,
        targetVesselId: null,
      },
      smokeGenerator: { ...s.smokeGenerator, enabled: false },
      laserPointer: { ...s.laserPointer, enabled: false },
      balance: { ...s.balance, enabled: false, vesselId: null, taredOffsetG: 0, position: [-0.78, BENCH_TOP_Y, 0.14] },
      probes: {
        thermometer: false,
        ph: false,
        pressure: false,
        conductivity: false,
        thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
        thermometerVesselId: null,
        thermometerImmersed: true,
        thermometerTempK: AMBIENT_TEMP_K,
        thermometerMedium: 'air',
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
      retortStand: {
        visible: false,
        position: [-0.36, BENCH_TOP_Y, 0.14],
        ringHeight: STAND_RING_HEIGHT_OFFSET,
        mountedVesselId: null,
        mountedBottleId: null,
        mountedBenchItemIds: [],
        underStandHeat: 'none',
      },
      cameraFocusTarget: null,
      clearVfxNonce: s.clearVfxNonce + 1,
      simulationTime: 0,
      lastEvents: [],
      activePour: null,
      activePipetteAction: null,
    }));
  },

  loadShowcaseBench: () =>
    set((s) => ({
      vessels: createInitialVessels(),
      benchItems: [],
      stagedReagent: null,
      stagedReagents: [],
      activeStagedReagentId: null,
      solidParticles: [],
      selectedVesselId: 'vessel-erlenmeyer-1',
      selectedBenchItemId: null,
      showElectroSandbox: false,
      sandbox: { ...s.sandbox, activeTab: 'none' },
      hotplate: { ...s.hotplate, enabled: true, currentTempK: s.hotplate.targetTempK, stirRpm: 420, vesselId: 'vessel-erlenmeyer-1' },
      lighter: { enabled: false, targetVesselId: null, flamePower: 0.7 },
      burette: { ...s.burette, visible: true, targetVesselId: 'vessel-erlenmeyer-1', dropping: false, stopcockOpen: 0 },
      probes: {
        thermometer: true,
        ph: true,
        pressure: false,
        conductivity: false,
        thermometerPos: [-0.36, BENCH_TOP_Y + 0.08, 0.14],
        thermometerVesselId: 'vessel-erlenmeyer-1',
        thermometerImmersed: true,
        thermometerTempK: AMBIENT_TEMP_K,
        thermometerMedium: 'liquid',
        vesselId: 'vessel-erlenmeyer-1',
      },
      standMountedVesselId: null,
      retortStand: {
        visible: true,
        position: [-0.36, BENCH_TOP_Y, 0.14],
        ringHeight: STAND_RING_HEIGHT_OFFSET,
        mountedVesselId: null,
        mountedBottleId: null,
        mountedBenchItemIds: [],
        underStandHeat: 'none',
      },
      cameraFocusTarget: null,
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
        { h2o: 8.3, hcl: 0.012 },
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
        retortStand: {
          visible: true,
          position: [-0.36, BENCH_TOP_Y, 0.14],
          ringHeight: STAND_RING_HEIGHT_OFFSET,
          mountedVesselId: null,
          mountedBottleId: null,
          mountedBenchItemIds: [],
          underStandHeat: 'none',
        },
        burette: {
          ...s.burette,
          visible: true,
          mountedOnStand: true,
          targetVesselId: v.id,
          stopcockOpen: 0,
          flowMode: 'closed',
          volumeMl: 50.0,
          deliveredMl: 0,
          titrantMolarity: 0.10,
          dropping: false,
        },
        hotplate: { ...s.hotplate, enabled: true, stirRpm: 280, vesselId: v.id },
        probes: {
          thermometer: false,
          ph: true,
          pressure: false,
          conductivity: false,
          thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
          thermometerVesselId: null,
          thermometerImmersed: true,
          thermometerTempK: AMBIENT_TEMP_K,
          thermometerMedium: 'air',
          vesselId: v.id,
        },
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
        probes: {
          thermometer: true,
          ph: false,
          pressure: false,
          conductivity: false,
          thermometerPos: [v.position[0], BENCH_TOP_Y + 0.08, v.position[2]],
          thermometerVesselId: v.id,
          thermometerImmersed: true,
          thermometerTempK: AMBIENT_TEMP_K,
          thermometerMedium: 'liquid',
          vesselId: v.id,
        },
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
        probes: {
          thermometer: true,
          ph: false,
          pressure: false,
          conductivity: false,
          thermometerPos: [v.position[0], BENCH_TOP_Y + 0.08, v.position[2]],
          thermometerVesselId: v.id,
          thermometerImmersed: true,
          thermometerTempK: AMBIENT_TEMP_K,
          thermometerMedium: 'liquid',
          vesselId: v.id,
        },
      }));
      return;
    }

    const v = makeVessel('vessel-erlenmeyer-1', '250 mL Erlenmeyer', 'erlenmeyer', 250, 120, [-0.2, BENCH_TOP_Y, 0.14], { h2o: 6.7 }, 7.0, '#e6eff5', 0.24);
    set({ vessels: [v], selectedVesselId: v.id });
  },

  setSimulationRunning: (simulationRunning) => set({ simulationRunning }),
  setBackendId: (backendId) => set({ backendId }),

  moveVessel: (vesselId, position, rotation) =>
    set((s) => {
      const target = s.vessels.find((v) => v.id === vesselId);
      if (!target || target.shattered) return s;

      // Moving a bench-level vessel within 0.135 m of the Bunsen burner elevates it onto the tripod gauze
      // AND sets burner.attachedVesselId so LabScene ALWAYS renders the physical tripod beneath it (never floating!).
      const distToBurner = Math.hypot(
        position[0] - s.burner.position[0],
        position[2] - s.burner.position[2]
      );
      if (position[1] < BENCH_TOP_Y + 0.14 && distToBurner < 0.135) {
        const tripodPos: [number, number, number] = [
          s.burner.position[0],
          BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
          s.burner.position[2],
        ];
        const unmountedStand = s.retortStand.mountedVesselId === vesselId;
        return {
          standMountedVesselId:
            s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
          retortStand: unmountedStand
            ? { ...s.retortStand, mountedVesselId: null }
            : s.retortStand,
          burner: { ...s.burner, attachedVesselId: vesselId },
          hotplate:
            s.hotplate.vesselId === vesselId
              ? { ...s.hotplate, vesselId: null }
              : s.hotplate,
          vessels: s.vessels.map((v) =>
            v.id === vesselId
              ? {
                  ...v,
                  position: tripodPos,
                  rotation: rotation ?? v.rotation,
                  inFumeHood: false,
                }
              : v
          ),
        };
      }

      // If a test_tube is dropped within 0.13 m of a test_tube_rack, snap it into an open slot!
      if (target.kind === 'test_tube') {
        const currentRack = s.benchItems.find((it) => it.rackedVesselIds?.includes(vesselId));
        if (currentRack) {
          const distFromCurrentRack = Math.hypot(
            position[0] - currentRack.position[0],
            position[2] - currentRack.position[2]
          );
          if (distFromCurrentRack <= 0.14) {
            return {
              vessels: s.vessels.map((v) =>
                v.id === vesselId ? { ...v, position, rotation: rotation ?? v.rotation } : v
              ),
            };
          }
        }
        const nearRack = s.benchItems.find((it) => {
          const sp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          if (sp.kind !== 'test_tube_rack') return false;
          const cap = sp.slotCount ?? 6;
          const occupied = (it.rackedVesselIds ?? []).filter((rid) => rid !== vesselId && s.vessels.some((v) => v.id === rid));
          if (occupied.length >= cap) return false;
          return Math.hypot(position[0] - it.position[0], position[2] - it.position[2]) <= 0.13;
        });
        if (nearRack) {
          const sp = resolveToolBehavior(nearRack.toolId, nearRack.name, nearRack.itemModel);
          const cap = sp.slotCount ?? 6;
          const occupied = (nearRack.rackedVesselIds ?? []).filter((rid) => rid !== vesselId && s.vessels.some((v) => v.id === rid));
          const slotIdx = occupied.length;
          const [ox, oy, oz] = getRackSlotLocalOffset(cap, slotIdx);
          const slotPos: [number, number, number] = [
            Number((nearRack.position[0] + ox).toFixed(4)),
            Number((nearRack.position[1] + oy).toFixed(4)),
            Number((nearRack.position[2] + oz).toFixed(4)),
          ];
          const nextIds = [...occupied, vesselId];
          return {
            vessels: s.vessels.map((v) =>
              v.id === vesselId
                ? { ...v, position: slotPos, rotation: [0, 0, 0], inFumeHood: false }
                : v
            ),
            activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
              if (it.id === nearRack.id) {
                return {
                  ...it,
                  rackedVesselIds: nextIds,
                  statusText: `${nextIds.length}/${cap} tubes seated`,
                  active: true,
                };
              }
              if (it.rackedVesselIds?.includes(vesselId)) {
                const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
                const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
                return {
                  ...it,
                  rackedVesselIds: rem,
                  statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
                };
              }
              return it;
            }),
          };
        }
      }

      // Moving a bench-level vessel within HOTPLATE_HEAT_RADIUS of a VISIBLE hotplate (ON, cooling, or selected)
      // seats it cleanly on top of the ceramic plate so it NEVER clips inside the mesh or floats over a hidden one!
      const hotplateVisible = isHotplateVisible(s);
      const distToHotplate = Math.hypot(
        position[0] - s.hotplate.position[0],
        position[2] - s.hotplate.position[2]
      );
      if (
        hotplateVisible &&
        position[1] < BENCH_TOP_Y + 0.14 &&
        distToHotplate < HOTPLATE_HEAT_RADIUS &&
        distToHotplate < distToBurner
      ) {
        const hpPos: [number, number, number] = [
          s.hotplate.position[0],
          BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
          s.hotplate.position[2],
        ];
        const unmountedStand = s.retortStand.mountedVesselId === vesselId;
        return {
          standMountedVesselId:
            s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
          retortStand: unmountedStand
            ? { ...s.retortStand, mountedVesselId: null }
            : s.retortStand,
          hotplate: { ...s.hotplate, vesselId },
          burner:
            s.burner.attachedVesselId === vesselId
              ? { ...s.burner, attachedVesselId: null }
              : s.burner,
          vessels: s.vessels.map((v) =>
            v.id === vesselId
              ? { ...v, position: hpPos, rotation: rotation ?? v.rotation, inFumeHood: false }
              : v
          ),
          activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
            if (!it.rackedVesselIds?.includes(vesselId)) return it;
            const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
            const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            return { ...it, rackedVesselIds: rem, statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated` };
          }),
        };
      }

      // If elevated on the retort stand and dragged away (> 0.15 m), detach cleanly from stand
      const distFromStand = Math.hypot(
        position[0] - s.retortStand.position[0],
        position[2] - s.retortStand.position[2]
      );
      const detachedFromStand =
        s.retortStand.mountedVesselId === vesselId && distFromStand > 0.15;
      const isStandPos = s.retortStand.mountedVesselId === vesselId && !detachedFromStand;
      // STRICT ANTI-FLOATING INVARIANT: only allow elevated Y when physically supported by
      // an active retort stand, active balance pan, active burner tripod, or active hotplate!
      const onActiveBalance =
        !isStandPos &&
        s.balance.enabled &&
        Math.hypot(position[0] - s.balance.position[0], position[2] - s.balance.position[2]) <= 0.1;
      const obstacles: BenchObstacle[] = [
        ...(isBurnerVisible(s)
          ? [{ x: s.burner.position[0], z: s.burner.position[2], r: 0.068 }]
          : []),
        ...(hotplateVisible
          ? [{ x: s.hotplate.position[0], z: s.hotplate.position[2], r: 0.125 }]
          : []),
        ...s.vessels
          .filter((v) => v.id !== vesselId && v.id !== s.standMountedVesselId)
          .map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
        ...s.benchItems
          .filter((it) => it.itemModel !== 'heating_mantle' && it.itemModel !== 'petri_dish')
          .map((it) => {
            const sp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            return sp.kind === 'titration_tile' || sp.kind === 'watch_glass'
              ? null
              : { x: it.position[0], z: it.position[2], r: 0.065 };
          })
          .filter((o): o is BenchObstacle => o !== null),
      ];
      const safePos: [number, number, number] = isStandPos
        ? [s.retortStand.position[0], s.retortStand.position[1] + s.retortStand.ringHeight, s.retortStand.position[2]]
        : onActiveBalance
          ? [s.balance.position[0], BENCH_TOP_Y + 0.056, s.balance.position[2]]
          : resolveSafeBenchPos(position[0], position[2], estimateVesselRadius(target.capacityMl), obstacles, true);
      const keepY = safePos[1];
      soundEngine.playGlassClink(0.55);
      return {
        standMountedVesselId: detachedFromStand ? null : s.standMountedVesselId,
        retortStand: detachedFromStand
          ? { ...s.retortStand, mountedVesselId: null }
          : s.retortStand,
        burner:
          s.burner.attachedVesselId === vesselId && distToBurner >= 0.135
            ? { ...s.burner, attachedVesselId: null }
            : s.burner,
        hotplate:
          s.hotplate.vesselId === vesselId && distToHotplate >= HOTPLATE_HEAT_RADIUS
            ? { ...s.hotplate, vesselId: null }
            : s.hotplate,
        balance: onActiveBalance
          ? { ...s.balance, vesselId }
          : s.balance.vesselId === vesselId
            ? { ...s.balance, vesselId: null }
            : s.balance,
        vessels: s.vessels.map((v) =>
          v.id === vesselId
            ? {
                ...v,
                position: [safePos[0], keepY, safePos[2]],
                rotation: rotation ?? v.rotation,
                inFumeHood: safePos[0] > 0.465 && safePos[2] < 0.22,
              }
            : v
        ),
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (!it.rackedVesselIds?.includes(vesselId)) return it;
          const distR = Math.hypot(safePos[0] - it.position[0], safePos[2] - it.position[2]);
          if (distR <= 0.14) return it;
          const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
          const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          return { ...it, rackedVesselIds: rem, statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated` };
        }),
      };
    }),

  addReagent: (vesselId, reagentId, moles, originLocal, explicitDeltaMl) =>
    set((s) => {
      if (!Number.isFinite(moles) || moles <= 0) return s;
      const meta = getReagentById(reagentId);
      const spawnedFlocs: VesselSolidChunk[] = [];
      const nextVessels = s.vessels.map((v) => {
        if (v.id !== vesselId || v.shattered) return v;
        const isDrySolidAddition =
          (meta?.phase === 'solid' || explicitDeltaMl === 0) &&
          v.volumeMl < 1 &&
          !(
            meta?.phase === 'solid' &&
            Object.entries(v.contents).some(([id, m]) => {
              if (m <= 1e-6) return false;
              const cm = getReagentById(id);
              return cm?.phase === 'liquid';
            })
          );
        // Clamp solid addition (both dry AND wet) if granular/occupied volume already reached vessel capacity!
        let effectiveMoles = moles;
        if (meta?.phase === 'solid' || isDrySolidAddition) {
          const preSolid = computeVesselSolidState(v);
          const roomSolidMl = isDrySolidAddition
            ? Math.max(0, v.capacityMl - preSolid.undissolvedSolidMl)
            : Math.max(0, v.capacityMl - preSolid.totalOccupiedMl);
          const packedPerMol =
            ((meta?.molarMass || 60) / Math.max(0.5, meta?.density || 2.0)) *
            (isDrySolidAddition ? 1.52 : 1.0);
          const maxFitMol = packedPerMol > 1e-5 ? roomSolidMl / packedPerMol : moles;
          effectiveMoles = Math.max(0, Math.min(moles, maxFitMol));
          if (effectiveMoles <= 1e-7) return v;
        }
        const nextContents: Record<string, number> = {
          ...v.contents,
          [reagentId]: Math.max(0, (v.contents[reagentId] ?? 0) + effectiveMoles),
        };
        let rawDeltaMl: number;
        if (isDrySolidAddition) {
          // Dry solids in a dry empty beaker do NOT create a fake liquid water puddle!
          rawDeltaMl = 0;
        } else if (explicitDeltaMl !== undefined && Number.isFinite(explicitDeltaMl) && explicitDeltaMl >= 0) {
          rawDeltaMl = explicitDeltaMl;
        } else if (meta?.phase === 'liquid') {
          rawDeltaMl = (effectiveMoles * (meta.molarMass || 18.015)) / Math.max(0.5, meta.density || 1.0);
        } else if (meta?.phase === 'solid') {
          // True Archimedes solid volume displacement so adding many particles gradually raises container level!
          rawDeltaMl = Math.max(0.15, (effectiveMoles * (meta.molarMass || 60)) / Math.max(0.5, meta.density || 2.0));
        } else {
          rawDeltaMl = Math.max(0.25, Math.min(50, effectiveMoles * 1000));
        }
        const deltaMl = Math.max(0, Math.min(v.capacityMl - v.volumeMl, rawDeltaMl));
        const nextVolMl = Number((v.volumeMl + deltaMl).toFixed(2));
        const nextPh = isDrySolidAddition
          ? v.pH
          : solveExactPH(nextContents, Math.max(1, nextVolMl), v.temperatureK);
        const targetOptics = computeLiquidVisuals(nextContents, nextPh);
        // Store target optics so advancePlumes smoothly converges (NO instant bulk snap!)
        targetColorCache.set(vesselId, {
          hex: targetOptics.baseColorHex,
          opacity: targetOptics.baseOpacity,
          lastCheckTime: s.simulationTime,
        });

        let tempK = v.temperatureK;
        let nextColor = v.baseColorHex;
        let nextOpacity = v.baseOpacity;
        let nextEmissive = v.emissiveIntensity;
        let nextGlow = v.emissiveGlowHex;
        let nextSediment = v.sedimentHeight;
        let nextSedimentColor = v.sedimentColorHex;
        let nextCrystal = v.crystalProgress;
        let nextFoam = v.foamExpansion;
        let nextSmoke = v.smokeEmissions;
        let plumeKind: FluidPlumeKind = 'diffusion';
        const indicatorHex = getIndicatorColorForPH(reagentId, nextPh);
        let plumeColor = indicatorHex ?? SOLUBLE_SALTS_COLOR[reagentId] ?? meta?.colorHex ?? '#d8e4ec';
        let colorReactionTriggered = Boolean(indicatorHex && indicatorHex !== '#e6eff5');
        const origin: [number, number, number] =
          originLocal ?? [(Math.random() - 0.5) * 0.3, 0.78, (Math.random() - 0.5) * 0.3];

        // Keep pure clear liquids (e.g. H2O) crystal-clear when added into empty vessels
        if ((meta?.opacity ?? 0.5) <= 0.3 && v.volumeMl < 1 && reagentId === 'h2o') {
          nextColor = '#e6eff5';
          nextOpacity = 0.22;
        }

        // Authentic localized plume color & instant physical feedback (bulk color converges smoothly in advancePlumes)
        if (reagentId === 'naoh' || reagentId === 'koh' || reagentId === 'nh3') {
          if ((v.contents['hcl'] ?? 0) > 0.001 || (v.contents['h2so4'] ?? 0) > 0.001 || (v.contents['hno3'] ?? 0) > 0.001) {
            tempK += Math.min(18, moles * 350);
          }
          if ((v.contents['phenolphthalein'] ?? 0) > 0 && nextPh >= 8.2) {
            plumeColor = '#c41e68';
            colorReactionTriggered = true;
          } else if (reagentId === 'nh3' && ((v.contents['cuso4'] ?? 0) > 0 || (v.contents['cucl2'] ?? 0) > 0 || (v.contents['cu_no3_2'] ?? 0) > 0)) {
            plumeColor = '#103080';
            colorReactionTriggered = true;
          }
        } else if (
          (reagentId === 'ki' && (v.contents['pb_no3_2'] ?? 0) > 0) ||
          (reagentId === 'pb_no3_2' && (v.contents['ki'] ?? 0) > 0)
        ) {
          plumeKind = 'precipitate_cloud';
          plumeColor = '#d4a017';
          nextSedimentColor = '#d4a017';
          nextSediment = Math.min(0.32, nextSediment + 0.06);
          spawnedFlocs.push(...buildPrecipitateFlocs(vesselId, '#d4a017', 120, origin));
          colorReactionTriggered = true;
        } else if (
          (reagentId === 'kscn' && (v.contents['fecl3'] ?? 0) > 0) ||
          (reagentId === 'fecl3' && (v.contents['kscn'] ?? 0) > 0)
        ) {
          plumeColor = '#7c0d12';
          colorReactionTriggered = true;
        } else if (
          ((reagentId === 'k4fe_cn_6' || reagentId === 'k4fecn6') && (v.contents['fecl3'] ?? 0) > 0) ||
          (reagentId === 'fecl3' && ((v.contents['k4fe_cn_6'] ?? 0) > 0 || (v.contents['k4fecn6'] ?? 0) > 0))
        ) {
          plumeKind = 'precipitate_cloud';
          plumeColor = '#0d2458';
          nextSedimentColor = '#0d2458';
          nextSediment = Math.min(0.32, nextSediment + 0.06);
          spawnedFlocs.push(...buildPrecipitateFlocs(vesselId, '#0d2458', 100, origin));
          colorReactionTriggered = true;
        } else if (
          (reagentId === 'agno3' && ((v.contents['nacl'] ?? 0) > 0 || (v.contents['hcl'] ?? 0) > 0)) ||
          ((reagentId === 'nacl' || reagentId === 'hcl') && (v.contents['agno3'] ?? 0) > 0)
        ) {
          plumeKind = 'precipitate_cloud';
          plumeColor = '#eef2f6';
          nextSedimentColor = '#eef2f6';
          nextSediment = Math.min(0.32, nextSediment + 0.05);
          spawnedFlocs.push(...buildPrecipitateFlocs(vesselId, '#eef2f6', 96, origin));
          colorReactionTriggered = true;
        } else if (reagentId === 'ki' && (v.contents['h2o2'] ?? 0) > 0.01) {
          tempK += 12;
          nextFoam = Math.min(1.4, nextFoam + 0.55);
          plumeColor = '#e2d4ae';
          colorReactionTriggered = true;
        } else if (
          !isDrySolidAddition &&
          nextVolMl >= 1 &&
          REACTIVE_METALS.has(reagentId) &&
          (ACID_REAGENTS.some((a) => (v.contents[a] ?? 0) > 0.001) ||
            (ALKALI_METALS.has(reagentId) && (v.contents['h2o'] ?? 0) > 0.001))
        ) {
          const isAlkali = ALKALI_METALS.has(reagentId);
          tempK += isAlkali ? Math.min(28, moles * 480) : Math.min(18, moles * 260);
          plumeColor = '#e2e8f0';
          const existingH2 = nextSmoke.find((em) => em.gasId === 'h2');
          if (!existingH2) {
            nextSmoke = [
              ...nextSmoke.slice(-2),
              {
                gasId: 'h2',
                rateMolPerSec: isAlkali ? 0.14 : 0.06,
                molarMass: 2.016,
                temperatureK: tempK,
                colorHex: '#e2e8f0',
                opacity: isAlkali ? 0.48 : 0.3,
                buoyancyFactor: 0.94,
              },
            ];
          }
          colorReactionTriggered = true;
        } else if (
          (reagentId === 'h2o' || ACID_REAGENTS.includes(reagentId as (typeof ACID_REAGENTS)[number])) &&
          Object.keys(v.contents).some(
            (k) =>
              (reagentId === 'h2o' ? ALKALI_METALS.has(k) : REACTIVE_METALS.has(k)) &&
              (v.contents[k] ?? 0) > 0.0005
          )
        ) {
          const hasAlkali = Object.keys(v.contents).some(
            (k) => ALKALI_METALS.has(k) && (v.contents[k] ?? 0) > 0.0005
          );
          tempK += hasAlkali ? Math.min(22, moles * 380) : Math.min(12, moles * 200);
          plumeColor = '#e2e8f0';
          if (!nextSmoke.some((em) => em.gasId === 'h2')) {
            nextSmoke = [
              ...nextSmoke.slice(-2),
              {
                gasId: 'h2',
                rateMolPerSec: hasAlkali ? 0.12 : 0.05,
                molarMass: 2.016,
                temperatureK: tempK,
                colorHex: '#e2e8f0',
                opacity: hasAlkali ? 0.44 : 0.28,
                buoyancyFactor: 0.94,
              },
            ];
          }
          colorReactionTriggered = true;
        } else if (reagentId === 'zn' && (v.contents['cuso4'] ?? 0) > 0.005) {
          tempK += 11;
          nextSediment = Math.min(0.28, nextSediment + 0.05);
          nextSedimentColor = '#8f4716';
          plumeColor = '#8f4716';
          plumeKind = 'precipitate_cloud';
          spawnedFlocs.push(...buildPrecipitateFlocs(vesselId, '#8f4716', 90, origin));
          colorReactionTriggered = true;
        } else if (reagentId === 'luminol') {
          plumeKind = 'glow';
          plumeColor = '#1d63e6';
          nextGlow = '#1d63e6';
          nextEmissive = Math.max(nextEmissive, 0.45);
          colorReactionTriggered = true;
        } else if (reagentId === 'na_acetate') {
          nextCrystal = Math.min(1.0, nextCrystal + 0.35);
          tempK += 9;
          colorReactionTriggered = true;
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
          colorReactionTriggered = true;
        } else if (SOLUBLE_SALTS_COLOR[reagentId]) {
          plumeColor = SOLUBLE_SALTS_COLOR[reagentId]!;
          colorReactionTriggered = true;
        } else if (
          ACID_REAGENTS.includes(reagentId as (typeof ACID_REAGENTS)[number]) &&
          (v.contents['k2cro4'] ?? 0) > 0
        ) {
          plumeColor = '#cc520e';
          colorReactionTriggered = true;
        }

        const isColorless = !colorReactionTriggered && (meta?.opacity ?? 0.5) <= 0.3;

        const nextPlumes: FluidPlume[] = [
          ...v.plumes.slice(-7),
          {
            id: makeId('add'),
            originLocal: origin,
            colorHex: isColorless ? '#d8e4ec' : plumeColor,
            radius: 0.2,
            intensity: isColorless ? 0.12 : plumeKind === 'glow' ? 0.8 : 0.92,
            ageSec: 0,
            kind: plumeKind,
          },
        ];

        return {
          ...v,
          contents: nextContents,
          volumeMl: nextVolMl,
          pH: Number(nextPh.toFixed(2)),
          temperatureK: tempK,
          baseColorHex: nextColor,
          baseOpacity: nextOpacity,
          layers: targetOptics.layers,
          emissiveIntensity: nextEmissive,
          emissiveGlowHex: nextGlow,
          sedimentHeight: nextSediment,
          sedimentColorHex: nextSedimentColor,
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

      // Spawn visible 3D solid granules/crystals scaled proportionally to the REAL amount added!
      const targetAfter = nextVessels.find((v) => v.id === vesselId);
      const afterSolidState = targetAfter ? computeVesselSolidState(targetAfter) : null;
      const isSupersaturatedSalt = Boolean(
        afterSolidState &&
          (afterSolidState.speciesUndissolvedFrac[reagentId] ??
            afterSolidState.speciesUndissolvedFrac[reagentId.toLowerCase()] ??
            0) > 0.05
      );
      const isAlkaliAdd = ALKALI_METALS.has(reagentId);
      const isMetalAdd = METAL_SOLIDS.has(reagentId.toLowerCase());
      const existingAlkaliCount = isAlkaliAdd
        ? s.solidParticles.filter((p) => p.vesselId === vesselId && p.floating).length
        : 0;
      const realSpawnCount = isAlkaliAdd
        ? Math.min(8, Math.max(2, Math.round(moles * 120)))
        : isMetalAdd
          ? Math.min(180, Math.max(10, Math.round(moles * 220)))
          : Math.min(360, Math.max(12, Math.round(moles * 280)));
      const spawnSolids =
        meta && (meta.phase === 'solid' || isSupersaturatedSalt) && targetAfter
          ? buildSolidChunksForAddition(
              vesselId,
              reagentId,
              SOLUBLE_SALTS_COLOR[reagentId] ?? meta.colorHex ?? '#cbd5e1',
              realSpawnCount,
              targetAfter.contents
            ).slice(0, isAlkaliAdd ? Math.max(0, 16 - existingAlkaliCount) : 360)
          : [];
      if (spawnSolids.length > 0) {
        soundEngine.playSolidRattle(isMetalAdd);
        if (isAlkaliAdd && (targetAfter?.volumeMl ?? 0) > 1) {
          soundEngine.playReactionPop();
        }
      } else if (explicitDeltaMl !== undefined && explicitDeltaMl > 0 && explicitDeltaMl <= 1.2) {
        soundEngine.playDropPlink();
      }
      const existingSolidsUpdated =
        reagentId === 'h2o' || ACID_REAGENTS.includes(reagentId as (typeof ACID_REAGENTS)[number])
          ? s.solidParticles.map((sp) =>
              sp.vesselId === vesselId &&
              (reagentId === 'h2o' ? ALKALI_METALS.has(sp.reagentId) : REACTIVE_METALS.has(sp.reagentId))
                ? { ...sp, effervescent: true }
                : sp
            )
          : s.solidParticles;
      const allNewParticles = [...spawnSolids, ...spawnedFlocs];
      let nextSolids = existingSolidsUpdated;
      if (allNewParticles.length > 0) {
        const combined = [...existingSolidsUpdated, ...allNewParticles];
        if (combined.length <= MAX_SOLID_PARTICLES) {
          nextSolids = combined;
        } else {
          // Preferentially merge oldest, deepest-buried grains into the rising 3D solid bed
          // so top-layer & newly falling particles NEVER pop or disappear!
          let toDrop = combined.length - MAX_SOLID_PARTICLES;
          nextSolids = combined.filter((p, idx) => {
            if (toDrop <= 0 || idx >= existingSolidsUpdated.length) return true;
            if (!p.floating && p.localPos[1] < 0.45 && Math.abs(p.velY) < 0.05) {
              toDrop -= 1;
              return false;
            }
            return true;
          });
          if (nextSolids.length > MAX_SOLID_PARTICLES) {
            nextSolids = nextSolids.slice(-MAX_SOLID_PARTICLES);
          }
        }
      }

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
    if (!src || !dst || src.id === dst.id || src.shattered || dst.shattered || src.volumeMl <= 0) return;
    const poured = Math.max(
      0,
      Math.min(volumeMl, src.volumeMl, dst.capacityMl - dst.volumeMl)
    );
    if (!Number.isFinite(poured) || poured <= 0) return;

    const nextSrc = { ...src, contents: { ...src.contents }, smokeEmissions: [...src.smokeEmissions], plumes: [...src.plumes] };
    const nextDst = { ...dst, contents: { ...dst.contents }, smokeEmissions: [...dst.smokeEmissions], plumes: [...dst.plumes] };
    const workingSolids = state.solidParticles.map((sp) => ({ ...sp }));
    const actualPoured = transferLiquidStep(
      { solidParticles: workingSolids },
      nextSrc,
      nextDst,
      poured,
      true
    );
    if (actualPoured <= 0) return;

    set((s) => ({
      activePour: {
        sourceId,
        targetId,
        tiltAngle: 1.08,
        colorHex: src.baseColorHex,
        flowRate: 20,
        isStreaming: true,
        staged: false,
        targetVolumeMl: null,
        pouredSoFarMl: Number(actualPoured.toFixed(2)),
      },
      solidParticles: workingSolids,
      vessels: s.vessels.map((v) =>
        v.id === sourceId ? nextSrc : v.id === targetId ? nextDst : v
      ),
      lastEvents: [
        ...s.lastEvents.slice(-24),
        { t: s.simulationTime, vesselId: targetId, tag: `Poured ${actualPoured.toFixed(1)} mL from ${src.label} → ${dst.label}`, severity: 'info' },
      ],
    }));

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const cur = useLabStore.getState().activePour;
        if (cur && cur.sourceId === sourceId && !cur.staged) {
          useLabStore.setState({ activePour: null });
        }
      }, 1200);
    }
  },

  stagePour: (sourceId, targetId) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === sourceId && !v.shattered);
    if (!src || src.volumeMl <= 0.05) return;
    if (targetId !== '__burette__') {
      const dst = state.vessels.find((v) => v.id === targetId && !v.shattered);
      if (!dst || dst.id === src.id) return;
    }
    set({
      selectedVesselId: sourceId,
      activePour: {
        sourceId,
        targetId,
        tiltAngle: 0.22,
        colorHex: src.baseColorHex,
        flowRate: 10,
        isStreaming: false,
        staged: true,
        targetVolumeMl: null,
        pouredSoFarMl: 0,
      },
    });
  },

  setPourTarget: (targetId) =>
    set((s) => {
      if (!s.activePour) return s;
      if (targetId === s.activePour.sourceId) return s;
      if (targetId !== '__burette__' && !s.vessels.some((v) => v.id === targetId && !v.shattered)) {
        return s;
      }
      return {
        activePour: {
          ...s.activePour,
          targetId,
          isStreaming: false,
          tiltAngle: 0.22,
          targetVolumeMl: null,
        },
      };
    }),

  setPourFlow: (flowRateMlPerSec, isStreaming) =>
    set((s) => {
      if (!s.activePour) return s;
      const clampedFlow = Math.max(0.5, Math.min(35, Number.isFinite(flowRateMlPerSec) ? flowRateMlPerSec : 10));
      const streaming = isStreaming ?? s.activePour.isStreaming;
      const tiltAngle = streaming ? Number((0.28 + (clampedFlow / 35) * 0.87).toFixed(3)) : 0.22;
      return {
        activePour: {
          ...s.activePour,
          flowRate: Number(clampedFlow.toFixed(1)),
          isStreaming: streaming,
          tiltAngle,
        },
      };
    }),

  startContinuousPour: (sourceId, targetId, flowRateMlPerSec, targetVolumeMl) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === sourceId && !v.shattered);
    if (!src || src.volumeMl <= 0.01) return;
    if (targetId !== '__burette__') {
      const dst = state.vessels.find((v) => v.id === targetId && !v.shattered);
      if (!dst || dst.id === src.id) return;
    }
    const existing = state.activePour;
    const flow = Math.max(0.5, Math.min(35, flowRateMlPerSec ?? existing?.flowRate ?? 10));
    const tiltAngle = Number((0.28 + (flow / 35) * 0.87).toFixed(3));
    const isMeasuredNew = targetVolumeMl != null && targetVolumeMl > 0;
    const keepSessionTotal =
      !isMeasuredNew && existing && existing.sourceId === sourceId && existing.targetId === targetId && existing.staged;
    set({
      selectedVesselId: sourceId,
      activePour: {
        sourceId,
        targetId,
        tiltAngle,
        colorHex: src.baseColorHex,
        flowRate: Number(flow.toFixed(1)),
        isStreaming: true,
        staged: true,
        targetVolumeMl: isMeasuredNew ? Number(targetVolumeMl.toFixed(2)) : null,
        pouredSoFarMl: keepSessionTotal ? existing.pouredSoFarMl : 0,
      },
    });
  },

  stopPour: (keepStaged = true) =>
    set((s) => {
      if (!s.activePour) return s;
      if (!keepStaged) return { activePour: null };
      return {
        activePour: {
          ...s.activePour,
          isStreaming: false,
          tiltAngle: 0.22,
          targetVolumeMl: null,
        },
      };
    }),

  pourVesselIntoBurette: (sourceId, volumeMl) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === sourceId);
    if (!src || src.shattered || src.volumeMl <= 0) return;
    const room = Math.max(0, state.burette.capacityMl - state.burette.volumeMl);
    const poured = Math.max(0, Math.min(volumeMl, src.volumeMl, room));
    if (!Number.isFinite(poured) || poured <= 0) return;
    const ratio = poured / src.volumeMl;
    const primarySolute =
      Object.entries(src.contents)
        .filter(([k, m]) => k !== 'h2o' && m > 1e-5)
        .sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'h2o';
    const meta = getReagentById(primarySolute);
    set((s) => ({
      vessels: s.vessels.map((v) => {
        if (v.id !== sourceId) return v;
        const nextContents: Record<string, number> = {};
        for (const [k, mol] of Object.entries(v.contents)) {
          const rem = mol * (1 - ratio);
          if (rem > 1e-9) nextContents[k] = rem;
        }
        return {
          ...v,
          volumeMl: Number(Math.max(0, v.volumeMl - poured).toFixed(2)),
          contents: nextContents,
        };
      }),
      burette: {
        ...s.burette,
        visible: true,
        volumeMl: Number(Math.min(s.burette.capacityMl, s.burette.volumeMl + poured).toFixed(2)),
        reagentId: primarySolute,
        reagentName: meta ? `${meta.name}` : primarySolute,
        colorHex: src.baseColorHex,
      },
      lastEvents: [
        ...s.lastEvents.slice(-24),
        { t: s.simulationTime, vesselId: 'burette', tag: `Filled burette +${poured.toFixed(1)} mL from ${src.label}`, severity: 'info' },
      ],
    }));
  },

  setPipetteTarget: (itemId, vesselId) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item) return;
    if (!vesselId) {
      set((s) => ({
        benchItems: s.benchItems.map((it) =>
          it.id === itemId ? { ...it, pipetteTargetVesselId: null } : it
        ),
        activePipetteAction:
          s.activePipetteAction?.itemId === itemId ? null : s.activePipetteAction,
      }));
      return;
    }
    const target = state.vessels.find((v) => v.id === vesselId && !v.shattered);
    if (!target) return;
    set((s) => ({
      selectedBenchItemId: itemId,
      benchItems: s.benchItems.map((it) =>
        it.id === itemId ? { ...it, pipetteTargetVesselId: vesselId } : it
      ),
      activePipetteAction: {
        itemId,
        phase: 'poised',
        targetVesselId: vesselId,
        volumeMl: 0,
        colorHex: item.pipettePayload?.colorHex ?? target.baseColorHex,
        startedAtMs: Date.now(),
        durationMs: 0,
      },
    }));
  },

  clearPipetteAction: () => set({ activePipetteAction: null }),

  emptyPipette: (itemId) =>
    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              active: false,
              pipettePayload: undefined,
              sampledColorHex: undefined,
              statusText: 'Rinsed & emptied',
              lastUsedAt: Date.now(),
            }
          : it
      ),
      activePipetteAction:
        s.activePipetteAction?.itemId === itemId && s.activePipetteAction.phase !== 'poised'
          ? { ...s.activePipetteAction, phase: 'poised', volumeMl: 0, durationMs: 0 }
          : s.activePipetteAction,
    })),

  aspiratePipette: (itemId, vesselId, volumeMl) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item) return;
    const pSpec = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    const isGun = item.itemModel === 'pipette_pump';
    const capMl = pSpec.capacityMl ?? (isGun ? 10.0 : 3.0);
    const reqMl = volumeMl ?? pSpec.stepMl ?? (isGun ? 5.0 : 1.5);
    const decimals = capMl < 0.1 ? 4 : capMl < 1 ? 3 : 2;
    const nearVessel = state.vessels
      .filter((v) => !v.shattered && Math.hypot(v.position[0] - item.position[0], v.position[2] - item.position[2]) <= 0.35)
      .sort(
        (a, b) =>
          Math.hypot(a.position[0] - item.position[0], a.position[2] - item.position[2]) -
          Math.hypot(b.position[0] - item.position[0], b.position[2] - item.position[2])
      )[0];
    const tid =
      vesselId ??
      state.selectedVesselId ??
      state.lastVesselId ??
      nearVessel?.id ??
      item.pipetteTargetVesselId ??
      state.vessels[0]?.id;
    const src = tid ? state.vessels.find((v) => v.id === tid && !v.shattered) : undefined;
    if (!src || src.volumeMl <= 0.0005) return;

    const existing = item.pipettePayload ?? {
      volumeMl: 0,
      capacityMl: capMl,
      contents: {},
      colorHex: '#e6eff5',
      sourceLabel: src.label,
    };
    const roomMl = Math.max(0, capMl - existing.volumeMl);
    const drawnMl = Number(Math.min(reqMl, src.volumeMl, roomMl).toFixed(decimals));
    if (drawnMl <= 0) return;

    const ratio = drawnMl / src.volumeMl;
    const nextPayloadContents: Record<string, number> = { ...existing.contents };
    const nextSrcContents: Record<string, number> = {};
    for (const [k, mol] of Object.entries(src.contents)) {
      const moved = mol * ratio;
      if (moved > 1e-12) nextPayloadContents[k] = (nextPayloadContents[k] ?? 0) + moved;
      const rem = mol - moved;
      if (rem > 1e-12) nextSrcContents[k] = rem;
    }

    const nextPayload: PipettePayload = {
      volumeMl: Number((existing.volumeMl + drawnMl).toFixed(decimals)),
      capacityMl: capMl,
      contents: nextPayloadContents,
      colorHex: src.baseColorHex,
      sourceLabel: src.label,
    };
    targetColorCache.delete(src.id);
    const fmt = capMl < 0.1 ? 3 : capMl < 1 ? 2 : 1;
    const startedAtMs = Date.now();
    const durationMs = 1150;
    const loadLabel =
      capMl < 1
        ? `${(nextPayload.volumeMl * 1000).toFixed(0)}/${(capMl * 1000).toFixed(0)} µL`
        : `${nextPayload.volumeMl.toFixed(fmt)}/${capMl} mL`;
    soundEngine.playPipetteSuction();
    set((s) => ({
      activePipetteAction: {
        itemId,
        phase: 'aspirating',
        targetVesselId: src.id,
        volumeMl: drawnMl,
        colorHex: nextPayload.colorHex,
        startedAtMs,
        durationMs,
      },
      vessels: s.vessels.map((v) =>
        v.id === src.id
          ? {
              ...v,
              volumeMl: Number(Math.max(0, v.volumeMl - drawnMl).toFixed(decimals)),
              contents: nextSrcContents,
            }
          : v
      ),
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              active: true,
              pipetteTargetVesselId: src.id,
              sampledColorHex: nextPayload.colorHex,
              pipettePayload: nextPayload,
              statusText: `Loaded ${loadLabel} (${src.label})`,
              lastUsedAt: startedAtMs,
            }
          : it
      ),
    }));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const cur = useLabStore.getState();
        const act = cur.activePipetteAction;
        if (act && act.itemId === itemId && act.startedAtMs === startedAtMs) {
          useLabStore.setState({ activePipetteAction: null });
        }
      }, durationMs + 150);
    }
  },

  dispensePipette: (itemId, vesselId, volumeMl) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item || !item.pipettePayload || item.pipettePayload.volumeMl <= 0.0001) return;
    const pSpec = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    const isGun = item.itemModel === 'pipette_pump';
    const capMl = pSpec.capacityMl ?? item.pipettePayload.capacityMl ?? (isGun ? 10.0 : 3.0);
    const reqMl = volumeMl ?? pSpec.stepMl ?? (isGun ? 2.5 : 0.5);
    const decimals = capMl < 0.1 ? 4 : capMl < 1 ? 3 : 2;
    const nearVessel = state.vessels
      .filter((v) => !v.shattered && Math.hypot(v.position[0] - item.position[0], v.position[2] - item.position[2]) <= 0.35)
      .sort(
        (a, b) =>
          Math.hypot(a.position[0] - item.position[0], a.position[2] - item.position[2]) -
          Math.hypot(b.position[0] - item.position[0], b.position[2] - item.position[2])
      )[0];
    const tid =
      vesselId ??
      state.selectedVesselId ??
      state.lastVesselId ??
      nearVessel?.id ??
      item.pipetteTargetVesselId ??
      state.vessels[0]?.id;
    const dst = tid ? state.vessels.find((v) => v.id === tid && !v.shattered) : undefined;
    if (!dst) return;

    const payload = item.pipettePayload;
    const dispensedMl = Number(
      Math.min(reqMl, payload.volumeMl, Math.max(0, dst.capacityMl - dst.volumeMl)).toFixed(decimals)
    );
    if (dispensedMl <= 0) return;

    const ratio = dispensedMl / payload.volumeMl;
    const nextPayloadContents: Record<string, number> = {};
    const nextDstContents: Record<string, number> = { ...dst.contents };
    for (const [k, mol] of Object.entries(payload.contents)) {
      const moved = mol * ratio;
      if (moved > 1e-12) nextDstContents[k] = (nextDstContents[k] ?? 0) + moved;
      const rem = mol - moved;
      if (rem > 1e-12) nextPayloadContents[k] = rem;
    }

    const hasWater = (payload.contents['h2o'] ?? 0) > 1e-4;
    const hasAcid = ACID_REAGENTS.some((a) => (payload.contents[a] ?? 0) > 1e-4);
    const remVol = Number(Math.max(0, payload.volumeMl - dispensedMl).toFixed(decimals));
    const nextDstVol = Number((dst.volumeMl + dispensedMl).toFixed(decimals));
    const nextPh = Number(solveExactPH(nextDstContents, Math.max(1, nextDstVol), dst.temperatureK).toFixed(2));
    const nextOptics = computeLiquidVisuals(nextDstContents, nextPh);
    targetColorCache.set(dst.id, {
      hex: nextOptics.baseColorHex,
      opacity: nextOptics.baseOpacity,
      lastCheckTime: state.simulationTime,
    });

    // Trigger authentic localized precipitate flocs & indicator plumes when reactive aliquots are pipetted
    const pipFlocs: VesselSolidChunk[] = [];
    let pipPlumeKind: FluidPlumeKind = 'diffusion';
    let pipPlumeColor = payload.colorHex;
    let nextSedHeight = dst.sedimentHeight;
    let nextSedColor = dst.sedimentColorHex;
    const hasPipKey = (k: string) => (payload.contents[k] ?? 0) > 1e-6;
    if (
      (hasPipKey('ki') && (dst.contents['pb_no3_2'] ?? 0) > 1e-5) ||
      (hasPipKey('pb_no3_2') && (dst.contents['ki'] ?? 0) > 1e-5)
    ) {
      pipPlumeKind = 'precipitate_cloud';
      pipPlumeColor = '#d4a017';
      nextSedColor = '#d4a017';
      nextSedHeight = Math.min(0.32, nextSedHeight + 0.04);
      pipFlocs.push(...buildPrecipitateFlocs(dst.id, '#d4a017', 65, [0, 0.9, 0]));
    } else if (
      (hasPipKey('agno3') && ((dst.contents['nacl'] ?? 0) > 1e-5 || (dst.contents['hcl'] ?? 0) > 1e-5)) ||
      ((hasPipKey('nacl') || hasPipKey('hcl')) && (dst.contents['agno3'] ?? 0) > 1e-5)
    ) {
      pipPlumeKind = 'precipitate_cloud';
      pipPlumeColor = '#eef2f6';
      nextSedColor = '#eef2f6';
      nextSedHeight = Math.min(0.32, nextSedHeight + 0.035);
      pipFlocs.push(...buildPrecipitateFlocs(dst.id, '#eef2f6', 55, [0, 0.9, 0]));
    } else if (
      ((hasPipKey('k4fe_cn_6') || hasPipKey('k4fecn6')) && (dst.contents['fecl3'] ?? 0) > 1e-5) ||
      (hasPipKey('fecl3') && ((dst.contents['k4fe_cn_6'] ?? 0) > 1e-5 || (dst.contents['k4fecn6'] ?? 0) > 1e-5))
    ) {
      pipPlumeKind = 'precipitate_cloud';
      pipPlumeColor = '#0d2458';
      nextSedColor = '#0d2458';
      nextSedHeight = Math.min(0.32, nextSedHeight + 0.04);
      pipFlocs.push(...buildPrecipitateFlocs(dst.id, '#0d2458', 60, [0, 0.9, 0]));
    } else if ((nextDstContents['phenolphthalein'] ?? 0) > 1e-6 && nextPh >= 8.2) {
      pipPlumeColor = '#c41e68';
    } else if (
      (hasPipKey('kscn') && (dst.contents['fecl3'] ?? 0) > 1e-5) ||
      (hasPipKey('fecl3') && (dst.contents['kscn'] ?? 0) > 1e-5)
    ) {
      pipPlumeColor = '#7c0d12';
    }

    const startedAtMs = Date.now();
    const durationMs = 950;
    const fmt = capMl < 0.1 ? 3 : capMl < 1 ? 2 : 1;
    const dispLabel = capMl < 1 ? `${(dispensedMl * 1000).toFixed(0)} µL` : `${dispensedMl.toFixed(fmt)} mL`;
    const leftLabel = capMl < 1 ? `${(remVol * 1000).toFixed(0)} µL` : `${remVol.toFixed(fmt)} mL`;

    set((s) => {
      const updatedSolids =
        hasWater || hasAcid
          ? s.solidParticles.map((sp) => {
              if (sp.vesselId !== dst.id) return sp;
              const triggers = hasAcid
                ? REACTIVE_METALS.has(sp.reagentId)
                : ALKALI_METALS.has(sp.reagentId);
              return triggers ? { ...sp, effervescent: true } : sp;
            })
          : s.solidParticles;
      const mergedSolids =
        pipFlocs.length > 0
          ? [...updatedSolids.slice(-(MAX_SOLID_PARTICLES - pipFlocs.length)), ...pipFlocs]
          : updatedSolids;
      soundEngine.playDropPlink(0.15);
      return {
        activePipetteAction: {
          itemId,
          phase: 'dispensing',
          targetVesselId: dst.id,
          volumeMl: dispensedMl,
          colorHex: payload.colorHex,
          startedAtMs,
          durationMs,
        },
        solidParticles: mergedSolids,
        vessels: s.vessels.map((v) =>
          v.id === dst.id
            ? {
                ...v,
                volumeMl: nextDstVol,
                contents: nextDstContents,
                pH: nextPh,
                layers: nextOptics.layers,
                sedimentHeight: nextSedHeight,
                sedimentColorHex: nextSedColor,
                smokeEmissions:
                  (hasWater || hasAcid) &&
                  Object.keys(v.contents).some((k) => ALKALI_METALS.has(k) && (v.contents[k] ?? 0) > 1e-4) &&
                  !v.smokeEmissions.some((em) => em.gasId === 'h2')
                    ? [
                        ...v.smokeEmissions.slice(-2),
                        {
                          gasId: 'h2',
                          rateMolPerSec: 0.12,
                          molarMass: 2.016,
                          temperatureK: v.temperatureK + 8,
                          colorHex: '#e2e8f0',
                          opacity: 0.42,
                          buoyancyFactor: 0.94,
                        },
                      ]
                    : v.smokeEmissions,
                plumes: [
                  ...v.plumes.slice(-7),
                  {
                    id: makeId('pip'),
                    originLocal: [0, 0.9, 0],
                    colorHex: pipPlumeColor,
                    radius: 0.18,
                    intensity: 0.78,
                    ageSec: 0,
                    kind: pipPlumeKind,
                  },
                ],
              }
            : v
        ),
        benchItems: s.benchItems.map((it) =>
          it.id === itemId
            ? {
                ...it,
                active: remVol > 0.0001,
                pipetteTargetVesselId: dst.id,
                pipettePayload:
                  remVol > 0.0001
                    ? { ...payload, volumeMl: remVol, contents: nextPayloadContents }
                    : undefined,
                sampledColorHex: remVol > 0.0001 ? payload.colorHex : undefined,
                statusText:
                  remVol > 0.0001
                    ? `Dispensed ${dispLabel} (${leftLabel} left)`
                    : `Dispensed ${dispLabel} (empty)`,
                lastUsedAt: startedAtMs,
              }
            : it
        ),
      };
    });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const cur = useLabStore.getState();
        const act = cur.activePipetteAction;
        if (act && act.itemId === itemId && act.startedAtMs === startedAtMs) {
          useLabStore.setState({ activePipetteAction: null });
        }
      }, durationMs + 150);
    }
  },

  spawnVessel: (kind, label, capacityMl = 250, opts) => {
    const state = get();
    const focusToolbar = opts?.focusToolbar !== false;
    if (state.vessels.length >= MAX_VESSELS) {
      set((s) => ({
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'bench', tag: `Bench limit reached (${MAX_VESSELS} vessels)`, severity: 'warning' },
        ],
      }));
      return state.vessels[state.vessels.length - 1]?.id ?? '';
    }
    const id = makeId(`vessel-${kind}`);
    const count = state.vessels.length;
    const desiredX = Math.min(0.32, -0.58 + (count % 5) * 0.22);
    const desiredZ = 0.14 + Math.floor(count / 5) * 0.14;
    const obstacles: BenchObstacle[] = [
      ...collectBuiltInEquipmentObstacles(state),
      ...state.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
      ...state.benchItems.map((it) => ({
        x: it.position[0],
        z: it.position[2],
        r: estimateBenchItemRadius(it.itemModel),
      })),
      ...state.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.055 })),
    ];
    const safePos = resolveSafeBenchPos(desiredX, desiredZ, estimateVesselRadius(capacityMl), obstacles, true);
    const vessel: VesselState = {
      id,
      label,
      kind,
      capacityMl,
      volumeMl: 0,
      position: safePos,
      rotation: [0, 0, 0],
      sealed: kind === 'pressure_flask',
      inFumeHood: safePos[0] > 0.465 && safePos[2] < 0.22,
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
    set((s) => ({
      vessels: [...s.vessels, vessel],
      lastVesselId: id,
      ...(focusToolbar
        ? {
            selectedVesselId: id,
            selectedBenchItemId: null,
            selectedEquipment: null,
            ...(isBottleActivelyDispensing(s)
              ? {}
              : { activeStagedReagentId: null, stagedReagent: null }),
          }
        : {}),
    }));
    return id;
  },

  removeVessel: (vesselId) =>
    set((s) => {
      targetColorCache.delete(vesselId);
      const nextVessels = s.vessels.filter((v) => v.id !== vesselId);
      const nextSelected =
        s.selectedVesselId === vesselId
          ? (nextVessels[0]?.id ?? null)
          : s.selectedVesselId;
      const nextLastVessel =
        s.lastVesselId === vesselId
          ? (nextVessels[0]?.id ?? null)
          : s.lastVesselId;
      const nextSolids = s.solidParticles.filter((sp) => sp.vesselId !== vesselId);
      const nextStagedList =
        nextVessels.length === 0
          ? s.stagedReagents.filter((b) => Boolean(b.standalone))
          : s.stagedReagents.map((b) =>
              b.targetVesselId === vesselId
                ? { ...b, targetVesselId: nextVessels[0]?.id ?? null, isDispensing: false }
                : b
            );
      const nextActiveStagedId =
        nextStagedList.some((b) => b.id === s.activeStagedReagentId)
          ? s.activeStagedReagentId
          : (nextStagedList[0]?.id ?? null);
      const nextStaged =
        nextStagedList.find((b) => b.id === nextActiveStagedId) ?? null;
      return {
        vessels: nextVessels,
        selectedVesselId: nextSelected,
        lastVesselId: nextLastVessel,
        solidParticles: nextSolids,
        stagedReagents: nextStagedList,
        activeStagedReagentId: nextActiveStagedId,
        stagedReagent: nextStaged,
        standMountedVesselId:
          s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
        retortStand:
          s.retortStand.mountedVesselId === vesselId
            ? {
                ...s.retortStand,
                mountedVesselId: null,
                ...(s.retortStand.mountedBottleId && nextVessels.length === 0
                  ? { mountedBottleId: null }
                  : {}),
              }
            : nextVessels.length === 0 && s.retortStand.mountedBottleId
              ? { ...s.retortStand, mountedBottleId: null }
              : s.retortStand,
        probes:
          s.probes.thermometerVesselId === vesselId
            ? {
                ...s.probes,
                thermometerVesselId: null,
                thermometerPos: [-0.12, BENCH_TOP_Y, 0.34],
              }
            : s.probes,
        hotplate:
          s.hotplate.vesselId === vesselId
            ? { ...s.hotplate, vesselId: null }
            : s.hotplate,
        burner:
          s.burner.attachedVesselId === vesselId
            ? { ...s.burner, attachedVesselId: null }
            : s.burner,
        balance:
          s.balance.vesselId === vesselId
            ? { ...s.balance, vesselId: null }
            : s.balance,
        lighter:
          s.lighter.targetVesselId === vesselId
            ? { ...s.lighter, enabled: false, targetVesselId: null }
            : s.lighter,
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (!it.rackedVesselIds?.includes(vesselId)) return it;
          const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
          const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          return {
            ...it,
            rackedVesselIds: rem,
            statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
          };
        }),
        burette:
          s.burette.targetVesselId === vesselId
            ? { ...s.burette, targetVesselId: nextSelected, dropping: false }
            : s.burette,
      };
    }),

  drainSeparatoryLayer: (vesselId) => {
    const state = get();
    const funnel = state.vessels.find((v) => v.id === vesselId);
    if (!funnel || funnel.shattered || funnel.volumeMl <= 0.1) return;

    // Find closest receiving beaker or spawn one beside the funnel
    let rx = state.vessels.find(
      (v) => v.id !== vesselId && !v.shattered && v.volumeMl < v.capacityMl - 0.5
    );
    if (!rx) {
      const rxId = state.spawnVessel('beaker', '250 mL Beaker', 250);
      rx = get().vessels.find((v) => v.id === rxId);
    }
    if (!rx) return;

    const hasBiphasic = Boolean(funnel.layers && funnel.layers.length >= 2);
    if (hasBiphasic && funnel.layers) {
      const botFrac = Math.max(0.05, Math.min(0.95, funnel.layers[0]!.fraction));
      const drainMl = Number(Math.min(funnel.volumeMl * botFrac, rx.capacityMl - rx.volumeMl).toFixed(2));
      if (drainMl <= 0) return;

      const aqContents: Record<string, number> = {};
      const remContents: Record<string, number> = {};
      for (const [k, m] of Object.entries(funnel.contents)) {
        const meta = getReagentById(k);
        const isOrganic = meta?.miscibilityGroup === 'nonpolar' || k === 'hexane' || k === 'mineral_oil' || k === 'oil' || k === 'toluene' || k === 'dcm';
        if (isOrganic) remContents[k] = m;
        else aqContents[k] = m;
      }

      const rxId = rx.id;
      set((s) => ({
        vessels: s.vessels.map((v) => {
          if (v.id === vesselId) {
            targetColorCache.delete(vesselId);
            return {
              ...v,
              volumeMl: Number(Math.max(0, v.volumeMl - drainMl).toFixed(2)),
              contents: remContents,
              layers: undefined,
              baseColorHex: funnel.layers![1]?.colorHex ?? '#e8e4d8',
              baseOpacity: funnel.layers![1]?.opacity ?? 0.28,
            };
          }
          if (v.id === rxId) {
            const merged: Record<string, number> = { ...v.contents };
            for (const [k, m] of Object.entries(aqContents)) {
              merged[k] = (merged[k] ?? 0) + m;
            }
            targetColorCache.delete(rxId);
            return {
              ...v,
              volumeMl: Number((v.volumeMl + drainMl).toFixed(2)),
              contents: merged,
              pH: Number(solveExactPH(merged, Math.max(1, v.volumeMl + drainMl), v.temperatureK).toFixed(2)),
            };
          }
          return v;
        }),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId, tag: `Drained ${drainMl.toFixed(1)} mL aqueous layer → ${rx!.label}`, severity: 'info' },
        ],
      }));
    } else {
      const drainMl = Math.min(25, funnel.volumeMl);
      state.pourVessel(vesselId, rx.id, drainMl);
    }
  },

  dispenseFromBuretteVessel: (vesselId, volumeMl = 1.0) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === vesselId);
    if (!src || src.shattered || src.volumeMl <= 0.01) return;
    let dst = state.vessels.find(
      (v) => v.id !== vesselId && !v.shattered && v.volumeMl < v.capacityMl - 0.05
    );
    if (!dst) {
      const dstId = state.spawnVessel('erlenmeyer', '250 mL Erlenmeyer', 250);
      dst = get().vessels.find((v) => v.id === dstId);
    }
    if (!dst) return;
    state.pourVessel(vesselId, dst.id, Math.min(volumeMl, src.volumeMl));
  },

  spawnBenchItem: (tool) => {
    const rawModel = (tool.itemModel ?? '').toLowerCase();
    const rawId = (tool.id ?? '').toLowerCase();
    const spec = resolveToolBehavior(tool.id, tool.name, tool.itemModel);
    const state = get();
    const focusVesselId = state.selectedVesselId ?? state.lastVesselId;
    // Route built-in equipment rigs & workspace kits cleanly instead of duplicating meshes
    if (rawModel === 'burner' || spec.kind === 'burner' || rawId === 'tripod_gauze') {
      if (rawId === 'tripod_gauze' && state.retortStand.visible) {
        state.placeBurnerUnderStand();
      } else if (rawId === 'tripod_gauze' && focusVesselId) {
        state.placeVesselOverBurner(focusVesselId);
      } else if (spec.isTripod) {
        state.setBurner({ enabled: true });
      } else {
        const nextEnabled = !state.burner.enabled || rawId !== 'bunsen_burner';
        state.setBurner({
          enabled: nextEnabled,
          ...(spec.gasFlow !== undefined ? { gasFlow: spec.gasFlow } : {}),
          ...(spec.airCollarOpen !== undefined ? { airCollarOpen: spec.airCollarOpen } : {}),
        });
      }
      return 'builtin-burner';
    }
    if (rawModel === 'retort_stand' || rawId === 'retort_stand') {
      state.setRetortStandVisible(true);
      return 'builtin-retort-stand';
    }
    if (rawModel === 'burette_clamp' || rawId === 'burette_clamp') {
      state.setRetortStandVisible(true);
      state.setBurette({ visible: true, mountedOnStand: true });
      return 'builtin-burette-clamp';
    }
    if (rawModel === 'bosshead_clamp' || rawId === 'bosshead_clamp') {
      state.setRetortStandVisible(true);
      if (focusVesselId) state.mountVesselOnStand(focusVesselId);
      return 'builtin-bosshead-clamp';
    }
    if (rawModel === 'hotplate') {
      state.setHotplate({ enabled: !state.hotplate.enabled });
      return 'builtin-hotplate';
    }
    if (rawModel === 'smoke_gen') {
      state.setSmokeGenerator({ enabled: !state.smokeGenerator.enabled });
      return 'builtin-smoke-gen';
    }
    if (rawModel === 'laser' || spec.kind === 'laser') {
      const nextOn =
        spec.isUvLamp && state.laserPointer.wavelengthNm !== 365
          ? true
          : !state.laserPointer.enabled || (spec.wavelengthNm !== undefined && state.laserPointer.wavelengthNm !== spec.wavelengthNm);
      state.setLaserPointer({
        enabled: nextOn,
        ...(spec.wavelengthNm !== undefined ? { wavelengthNm: spec.wavelengthNm } : {}),
        ...(spec.beamColor ? { colorHex: spec.beamColor } : {}),
      });
      if (spec.isUvLamp && nextOn) {
        state.setLightingMode('uv_darkroom');
      }
      return 'builtin-laser';
    }
    if (rawModel === 'balance' || spec.kind === 'balance') {
      const obstacles: BenchObstacle[] = [
        ...collectBuiltInEquipmentObstacles(state, { equipment: 'balance' }),
        ...state.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
        ...state.benchItems.map((it) => ({
          x: it.position[0],
          z: it.position[2],
          r: estimateBenchItemRadius(it.itemModel),
        })),
        ...state.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.055 })),
      ];
      const safeBalPos = resolveSafeBenchPos(-0.78, 0.14, 0.115, obstacles, false);
      state.setBalance({
        enabled: true,
        position: safeBalPos,
        taredOffsetG: 0,
        vesselId: focusVesselId,
        precisionDecimals: spec.precisionDecimals ?? 4,
      });
      return 'builtin-balance';
    }
    if (rawModel === 'probe' || spec.kind === 'probe') {
      const pk = spec.probeKey;
      if (pk === 'thermometer') {
        state.setProbes({ thermometer: !state.probes.thermometer, vesselId: focusVesselId });
      } else if (pk === 'ph') {
        state.setProbes({ ph: !state.probes.ph, vesselId: focusVesselId });
      } else if (pk === 'pressure') {
        state.setProbes({ pressure: !state.probes.pressure, vesselId: focusVesselId });
      } else if (pk === 'conductivity') {
        state.setProbes({ conductivity: !state.probes.conductivity, vesselId: focusVesselId });
      } else {
        state.setProbes({
          thermometer: true,
          ph: true,
          pressure: true,
          conductivity: true,
          vesselId: focusVesselId,
        });
      }
      return 'builtin-probe';
    }
    if (rawId === 'galvanic_cell_kit') {
      state.selectWorkspace('electro');
      state.updateSandbox({ cellMode: 'galvanic' });
      return 'workspace-galvanic';
    }
    if (rawId === 'electrolytic_cell_kit') {
      state.selectWorkspace('electro');
      state.updateSandbox({ cellMode: 'electrolytic' });
      return 'workspace-electrolytic';
    }
    if (rawId === 'dc_power_supply') {
      state.selectWorkspace('circuits');
      state.updateSandbox({ powerMode: 'dc_supply' });
      return 'workspace-dc-supply';
    }
    if (rawId === 'breadboard_kit' || rawId === 'digital_multimeter') {
      state.selectWorkspace('circuits');
      return `workspace-${rawId}`;
    }
    if (rawId === 'gel_electrophoresis') {
      state.selectWorkspace('biolab');
      return 'workspace-biolab';
    }
    if (rawId === 'magnetic_stir_bar') {
      const vid = focusVesselId ?? state.vessels[0]?.id;
      if (vid) {
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === vid ? { ...v, hasStirBar: true, stirRpm: Math.max(360, v.stirRpm) } : v
          ),
          lastEvents: [
            ...s.lastEvents.slice(-24),
            { t: s.simulationTime, vesselId: vid, tag: 'Dropped PTFE stir bar into vessel (360 RPM)', severity: 'info' },
          ],
        }));
      }
      return 'action-stir-bar';
    }
    if (rawId === 'rubber_stopper') {
      const vid = focusVesselId ?? state.vessels[0]?.id;
      if (vid) {
        const cur = state.vessels.find((v) => v.id === vid);
        if (cur) {
          state.updateVesselParam(vid, { sealed: !cur.sealed });
          set((s) => ({
            lastEvents: [
              ...s.lastEvents.slice(-24),
              { t: s.simulationTime, vesselId: vid, tag: cur.sealed ? 'Removed rubber stopper' : 'Sealed vessel with rubber stopper', severity: 'info' },
            ],
          }));
        }
      }
      return 'action-rubber-stopper';
    }
    if (rawId === 'fume_hood_sash') {
      state.setCameraPreset('fume_hood');
      set((s) => ({
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'hood', tag: 'Fume hood extraction sash active', severity: 'info' },
        ],
      }));
      return 'action-fume-hood';
    }
    if (rawId === 'fire_extinguisher') {
      set((s) => ({
        burner: { ...s.burner, enabled: false },
        lighter: { ...s.lighter, enabled: false, targetVesselId: null },
        smokeGenerator: { ...s.smokeGenerator, enabled: false },
        retortStand: { ...s.retortStand, underStandHeat: 'none' },
        vessels: s.vessels.map((v) =>
          v.temperatureK > 350 ? { ...v, temperatureK: Math.max(AMBIENT_TEMP_K, v.temperatureK - 40) } : v
        ),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'safety', tag: 'CO₂ Extinguisher: All flames extinguished & hot vessels cooled', severity: 'warning' },
        ],
      }));
      return 'action-fire-extinguisher';
    }
    if (rawId === 'spill_tray') {
      set((s) => ({
        vessels: s.vessels.filter((v) => !v.shattered),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'safety', tag: 'Spill containment tray cleared broken glassware', severity: 'info' },
        ],
      }));
      return 'action-spill-tray';
    }
    if (rawId === 'safety_goggles') {
      set((s) => ({
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'safety', tag: 'Chemical splash safety goggles equipped', severity: 'info' },
        ],
      }));
      return 'action-safety-goggles';
    }

    const itemModel = inferBenchItemModel(tool);
    if (state.benchItems.length >= MAX_BENCH_ITEMS) {
      set((s) => ({
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'bench', tag: `Bench limit reached (${MAX_BENCH_ITEMS} items)`, severity: 'warning' },
        ],
      }));
      return state.benchItems[state.benchItems.length - 1]?.id ?? '';
    }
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
    const itemRadius = estimateBenchItemRadius(itemModel);
    const obstacles: BenchObstacle[] = [
      ...collectBuiltInEquipmentObstacles(state),
      ...state.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
      ...state.benchItems.map((it) => ({
        x: it.position[0],
        z: it.position[2],
        r: estimateBenchItemRadius(it.itemModel),
      })),
      ...state.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.055 })),
    ];
    // Pick the first curated slot clear of all vessels, items, and active built-in equipment
    let chosenSlot: [number, number] | null = null;
    for (let sIdx = 0; sIdx < SAFE_SLOTS.length; sIdx++) {
      const slot = SAFE_SLOTS[(idx + sIdx) % SAFE_SLOTS.length]!;
      const clear = obstacles.every(
        (o) => Math.hypot(slot[0] - o.x, slot[1] - o.z) >= itemRadius + o.r + 0.02
      );
      if (clear) {
        chosenSlot = slot;
        break;
      }
    }
    const baseSlot = chosenSlot ?? (SAFE_SLOTS[idx % SAFE_SLOTS.length] ?? [-0.88, 0.40]);
    const wrapRow = chosenSlot ? 0 : Math.floor(idx / SAFE_SLOTS.length);
    const desiredX = baseSlot[0] + wrapRow * 0.06;
    const desiredZ = baseSlot[1] + (baseSlot[1] > 0 ? wrapRow * 0.04 : -wrapRow * 0.04);
    const safePos = resolveSafeBenchPos(desiredX, desiredZ, itemRadius, obstacles, false);
    const item: SpawnedBenchItem = {
      id,
      toolId: tool.id,
      name: tool.name,
      category: tool.category,
      itemModel,
      position: safePos,
      rotation: [0, (idx % 3 - 1) * 0.08, 0],
      colorHex:
        spec.capColor ??
        spec.accentColor ??
        spec.liquidColor ??
        tool.colorHex ??
        (itemModel === 'wash_bottle' ? '#dce4ea' : '#cbd5e1'),
      active: false,
      statusText:
        spec.kind === 'test_tube_rack'
          ? `0/${spec.slotCount ?? 6} tubes seated`
          : spec.kind === 'dewar_ln2'
            ? 'LN₂ Dewar (-196 °C)'
            : spec.kind === 'desiccator'
              ? 'Silica-gel dry chamber'
              : spec.kind === 'water_bath'
                ? `Ready · target ${spec.targetTempC ?? 60} °C`
                : spec.kind === 'ice_bath'
                  ? `Ready · target ${spec.targetTempC ?? 0} °C`
                  : spec.kind === 'gas_syringe'
                    ? `0.0 / ${spec.capacityMl ?? 100} mL`
                    : tool.actionHint ?? 'Ready',
      sampledColorHex:
        spec.kind === 'litmus_red'
          ? '#b91c1c'
          : spec.kind === 'litmus_blue'
            ? '#1d4ed8'
            : itemModel === 'ph_strip_pack'
              ? '#d4c98c'
              : spec.liquidColor,
      numericValue:
        itemModel === 'uv_vis_spec' || spec.kind === 'gas_syringe'
          ? 0
          : spec.targetTempC,
      actionHint: tool.actionHint,
      rackedVesselIds: spec.kind === 'test_tube_rack' ? [] : undefined,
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

  rackVesselInSlot: (rackId, vesselId) => {
    const state = get();
    const rack = state.benchItems.find((it) => it.id === rackId);
    if (!rack) return null;
    const spec = resolveToolBehavior(rack.toolId, rack.name, rack.itemModel);
    const slotCount = spec.slotCount ?? 6;
    const existingIds = (rack.rackedVesselIds ?? []).filter((rid) =>
      state.vessels.some((v) => v.id === rid && !v.shattered)
    );
    if (vesselId && existingIds.includes(vesselId)) {
      return vesselId;
    }
    if (existingIds.length >= slotCount) return null;
    const slotIdx = existingIds.length;
    const [ox, oy, oz] = getRackSlotLocalOffset(slotCount, slotIdx);
    const slotPos: [number, number, number] = [
      Number((rack.position[0] + ox).toFixed(4)),
      Number((rack.position[1] + oy).toFixed(4)),
      Number((rack.position[2] + oz).toFixed(4)),
    ];

    let targetId = vesselId ?? null;
    if (targetId) {
      const v = state.vessels.find((x) => x.id === targetId && !x.shattered);
      if (!v) return null;
      const nextIds = [...existingIds, targetId];
      set((s) => ({
        vessels: s.vessels.map((x) =>
          x.id === targetId
            ? { ...x, position: slotPos, rotation: [0, 0, 0], inFumeHood: false }
            : x
        ),
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (it.id === rackId) {
            return {
              ...it,
              active: true,
              rackedVesselIds: nextIds,
              statusText: `${nextIds.length}/${slotCount} tubes seated`,
              lastUsedAt: Date.now(),
            };
          }
          if (it.rackedVesselIds?.includes(targetId!)) {
            const rem = it.rackedVesselIds.filter((rid) => rid !== targetId);
            const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
            return {
              ...it,
              rackedVesselIds: rem,
              statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
            };
          }
          return it;
        }),
      }));
      return targetId;
    }

    // No vesselId given -> spawn a real 20 mL test_tube into the next open slot!
    if (state.vessels.length >= MAX_VESSELS) return null;
    targetId = makeId('vessel-test_tube');
    const tube: VesselState = {
      id: targetId,
      label: `Test Tube #${existingIds.length + 1}`,
      kind: 'test_tube',
      capacityMl: 20,
      volumeMl: 0,
      position: slotPos,
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: false,
      temperatureK: AMBIENT_TEMP_K,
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
    const nextIds = [...existingIds, targetId];
    set((s) => ({
      vessels: [...s.vessels, tube],
      selectedVesselId: targetId,
      benchItems: s.benchItems.map((it) =>
        it.id === rackId
          ? {
              ...it,
              active: true,
              rackedVesselIds: nextIds,
              statusText: `${nextIds.length}/${slotCount} tubes seated`,
              lastUsedAt: Date.now(),
            }
          : it
      ),
    }));
    return targetId;
  },

  unrackVessel: (vesselId) =>
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vesselId
          ? { ...v, position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number] }
          : v
      ),
      benchItems: s.benchItems.map((it) => {
        if (!it.rackedVesselIds?.includes(vesselId)) return it;
        const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
        const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
        return {
          ...it,
          rackedVesselIds: rem,
          statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
        };
      }),
    })),

  moveBenchItem: (id, position) =>
    set((s) => {
      const moving = s.benchItems.find((it) => it.id === id);
      if (!moving) return s;
      const rackedSet = new Set(moving.rackedVesselIds ?? []);
      const isVesselSupportAppliance =
        moving.itemModel === 'water_bath' ||
        moving.itemModel === 'ice_bath' ||
        moving.itemModel === 'heating_mantle' ||
        moving.itemModel === 'vortex_mixer';
      const seatedOnAppliance = new Set<string>(
        isVesselSupportAppliance
          ? s.vessels
              .filter(
                (v) =>
                  !v.shattered &&
                  v.id !== s.retortStand.mountedVesselId &&
                  Math.hypot(v.position[0] - moving.position[0], v.position[2] - moving.position[2]) < 0.10 &&
                  v.position[1] > BENCH_TOP_Y + 0.01 &&
                  v.position[1] < BENCH_TOP_Y + 0.13
              )
              .map((v) => v.id)
          : []
      );
      const carriedVessels = new Set<string>([...rackedSet, ...seatedOnAppliance]);
      const obstacles: BenchObstacle[] = [
        ...collectBuiltInEquipmentObstacles(s),
        ...s.vessels
          .filter((v) => !carriedVessels.has(v.id))
          .map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
        ...s.benchItems
          .filter((it) => it.id !== id)
          .map((it) => ({
            x: it.position[0],
            z: it.position[2],
            r: estimateBenchItemRadius(it.itemModel),
          })),
        ...s.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.055 })),
      ];
      // Seat cleanly on active balance pan if placed directly onto it; NEVER float on disabled balance or empty air!
      const onActiveBalance =
        s.balance.enabled &&
        Math.hypot(position[0] - s.balance.position[0], position[2] - s.balance.position[2]) <= 0.095;
      const distStandTarget = Math.hypot(
        position[0] - s.retortStand.position[0],
        position[2] - s.retortStand.position[2]
      );
      const onVisibleStand =
        s.retortStand.visible &&
        s.retortStand.mountedBenchItemIds.includes(id) &&
        distStandTarget <= 0.15;

      const resolvedBench = resolveSafeBenchPos(
        position[0],
        position[2],
        estimateBenchItemRadius(moving.itemModel),
        obstacles,
        true
      );
      const safePos: [number, number, number] = onActiveBalance
        ? [s.balance.position[0], BENCH_TOP_Y + 0.056, s.balance.position[2]]
        : onVisibleStand
          ? [position[0], s.retortStand.position[1] + s.retortStand.ringHeight, position[2]]
          : resolvedBench;
      const dx = safePos[0] - moving.position[0];
      const dy = safePos[1] - moving.position[1];
      const dz = safePos[2] - moving.position[2];
      const distStand = Math.hypot(
        safePos[0] - s.retortStand.position[0],
        safePos[2] - s.retortStand.position[2]
      );
      const wasMounted = s.retortStand.mountedBenchItemIds.includes(id);
      return {
        retortStand:
          wasMounted && distStand > 0.15
            ? {
                ...s.retortStand,
                mountedBenchItemIds: s.retortStand.mountedBenchItemIds.filter((mid) => mid !== id),
              }
            : s.retortStand,
        benchItems: s.benchItems.map((it) =>
          it.id === id ? { ...it, position: safePos } : it
        ),
        vessels:
          carriedVessels.size > 0
            ? s.vessels.map((v) =>
                carriedVessels.has(v.id)
                  ? {
                      ...v,
                      position: [
                        Number((v.position[0] + dx).toFixed(4)),
                        Number((v.position[1] + dy).toFixed(4)),
                        Number((v.position[2] + dz).toFixed(4)),
                      ] as [number, number, number],
                    }
                  : v
              )
            : s.vessels,
      };
    }),

  removeBenchItem: (id) =>
    set((s) => {
      const removed = s.benchItems.find((it) => it.id === id);
      const released = new Set(removed?.rackedVesselIds ?? []);
      // ANTI-FLOATING: deleting a water_bath / ice_bath / heating_mantle / vortex_mixer drops any vessel seated on it back to the bench!
      if (
        removed &&
        (removed.itemModel === 'water_bath' ||
          removed.itemModel === 'ice_bath' ||
          removed.itemModel === 'heating_mantle' ||
          removed.itemModel === 'vortex_mixer')
      ) {
        for (const v of s.vessels) {
          if (
            !v.shattered &&
            v.id !== s.retortStand.mountedVesselId &&
            Math.hypot(v.position[0] - removed.position[0], v.position[2] - removed.position[2]) < 0.11 &&
            v.position[1] > BENCH_TOP_Y + 0.01 &&
            v.position[1] < BENCH_TOP_Y + 0.13
          ) {
            released.add(v.id);
          }
        }
      }
      const surfaceAt = (x: number, z: number) =>
        x > 0.465 && z < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
      return {
        benchItems: s.benchItems.filter((it) => it.id !== id),
        vessels:
          released.size > 0
            ? s.vessels.map((v) =>
                released.has(v.id)
                  ? { ...v, position: [v.position[0], surfaceAt(v.position[0], v.position[2]), v.position[2]] as [number, number, number] }
                  : v
              )
            : s.vessels,
        retortStand: s.retortStand.mountedBenchItemIds.includes(id)
          ? {
              ...s.retortStand,
              mountedBenchItemIds: s.retortStand.mountedBenchItemIds.filter((mid) => mid !== id),
            }
          : s.retortStand,
        selectedBenchItemId:
          s.selectedBenchItemId === id ? null : s.selectedBenchItemId,
        activePipetteAction:
          s.activePipetteAction?.itemId === id ? null : s.activePipetteAction,
      };
    }),

  clearBenchItems: () =>
    set((s) => {
      const released = new Set<string>();
      for (const it of s.benchItems) {
        if (it.rackedVesselIds) {
          for (const rid of it.rackedVesselIds) released.add(rid);
        }
        if (
          it.itemModel === 'water_bath' ||
          it.itemModel === 'ice_bath' ||
          it.itemModel === 'heating_mantle' ||
          it.itemModel === 'vortex_mixer'
        ) {
          for (const v of s.vessels) {
            if (
              !v.shattered &&
              v.id !== s.retortStand.mountedVesselId &&
              Math.hypot(v.position[0] - it.position[0], v.position[2] - it.position[2]) < 0.11 &&
              v.position[1] > BENCH_TOP_Y + 0.01 &&
              v.position[1] < BENCH_TOP_Y + 0.13
            ) {
              released.add(v.id);
            }
          }
        }
      }
      const surfaceAt = (x: number, z: number) =>
        x > 0.465 && z < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
      return {
        benchItems: [],
        activePipetteAction: null,
        vessels:
          released.size > 0
            ? s.vessels.map((v) =>
                released.has(v.id)
                  ? { ...v, position: [v.position[0], surfaceAt(v.position[0], v.position[2]), v.position[2]] as [number, number, number] }
                  : v
              )
            : s.vessels,
        retortStand: { ...s.retortStand, mountedBenchItemIds: [] },
        selectedBenchItemId: null,
      };
    }),

  deleteSelected: () => {
    const s = get();
    if (s.selectedBenchItemId) {
      s.removeBenchItem(s.selectedBenchItemId);
    } else if (s.selectedVesselId) {
      s.removeVessel(s.selectedVesselId);
    }
  },

  emptyVessel: (vesselId) =>
    set((s) => {
      targetColorCache.delete(vesselId);
      return {
        solidParticles: s.solidParticles.filter((sp) => sp.vesselId !== vesselId),
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        vessels: s.vessels.map((v) =>
          v.id === vesselId && !v.shattered
            ? {
                ...v,
                volumeMl: 0,
                contents: {},
                pH: 7.0,
                temperatureK: AMBIENT_TEMP_K,
                pressurePa: 101325,
                baseColorHex: '#e6eff5',
                baseOpacity: 0.22,
                layers: undefined,
                emissiveIntensity: 0,
                emissiveGlowHex: undefined,
                sedimentHeight: 0,
                crystalProgress: 0,
                foamExpansion: 0,
                plumes: [],
                smokeEmissions: [],
                activeReactionRates: {},
              }
            : v
        ),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId, tag: 'Rinsed & emptied vessel', severity: 'info' },
        ],
      };
    }),

  pourDrySolidsBetweenVessels: (sourceId, targetId, fraction = 1.0) => {
    const state = get();
    const src = state.vessels.find((v) => v.id === sourceId && !v.shattered);
    const dst = state.vessels.find((v) => v.id === targetId && !v.shattered);
    if (!src || !dst || src.id === dst.id) return 0;

    const safeFrac = Math.max(0.05, Math.min(1, Number.isFinite(fraction) ? fraction : 1));
    const dstSolidState = computeVesselSolidState(dst);
    let roomMl = Math.max(0, dst.capacityMl - dstSolidState.totalOccupiedMl);
    if (roomMl <= 0.1) return 0;

    const nextSrcContents: Record<string, number> = { ...src.contents };
    const movedSpecies: Array<{ rid: string; mol: number; intrinsicMl: number }> = [];
    for (const [rid, mol] of Object.entries(src.contents)) {
      if (!Number.isFinite(mol) || mol <= 1e-7) continue;
      const meta = getReagentById(rid);
      const wantMol = mol * safeFrac;
      const molarMass = meta?.molarMass || 60;
      const density = Math.max(0.5, meta?.density || 2.0);
      const packedPerMol = (molarMass / density) * 1.52;
      const fitMol = packedPerMol > 1e-5 ? Math.min(wantMol, roomMl / packedPerMol) : wantMol;
      if (fitMol <= 1e-7) continue;
      roomMl = Math.max(0, roomMl - fitMol * packedPerMol);
      const rem = mol - fitMol;
      if (rem <= 1e-8) delete nextSrcContents[rid];
      else nextSrcContents[rid] = rem;
      movedSpecies.push({ rid, mol: fitMol, intrinsicMl: (fitMol * molarMass) / density });
    }

    if (movedSpecies.length === 0) return 0;

    const totalSrcMol = Object.values(src.contents).reduce(
      (acc, m) => acc + (Number.isFinite(m) && m > 1e-7 ? m : 0),
      0
    );
    const totalMovedMol = movedSpecies.reduce((acc, x) => acc + x.mol, 0);
    const actualMovedRatio = totalSrcMol > 1e-8 ? Math.min(1, totalMovedMol / totalSrcMol) : safeFrac;
    const srcSolidColor = computeVesselSolidState(src).dominantColorHex;

    // Remove transferred fraction from src proportionally (preserving remaining chunks if dst filled partially!)
    set((s) => {
      const srcChunks = s.solidParticles.filter((sp) => sp.vesselId === sourceId);
      const removeCount =
        actualMovedRatio >= 0.96
          ? srcChunks.length
          : Math.max(1, Math.round(srcChunks.length * actualMovedRatio));
      const removedIds = new Set(srcChunks.slice(0, removeCount).map((c) => c.id));
      return {
        solidParticles: s.solidParticles.filter((sp) => !removedIds.has(sp.id)),
        vessels: s.vessels.map((v) =>
          v.id === sourceId
            ? {
                ...v,
                contents: nextSrcContents,
                sedimentHeight: Number((v.sedimentHeight * (1 - actualMovedRatio)).toFixed(4)),
              }
            : v
        ),
      };
    });

    // Add each solid species into dst via addReagent so full reactions, H2 gas, enthalpy & 3D falling chunks fire!
    const hasMetalMoved = movedSpecies.some((e) => METAL_SOLIDS.has(e.rid.toLowerCase()));
    soundEngine.playSolidRattle(hasMetalMoved);
    for (const entry of movedSpecies) {
      get().addReagent(targetId, entry.rid, entry.mol, [0, 0.95, 0]);
    }

    set((s) => ({
      activePour: {
        sourceId,
        targetId,
        tiltAngle: 1.05,
        colorHex: srcSolidColor,
        flowRate: 16,
        isStreaming: true,
        staged: false,
        targetVolumeMl: null,
        pouredSoFarMl: Number((totalMovedMol * 25).toFixed(1)),
        isDrySolidPour: true,
      },
      lastEvents: [
        ...s.lastEvents.slice(-24),
        {
          t: s.simulationTime,
          vesselId: targetId,
          tag: `Transferred ${totalMovedMol.toFixed(3)} mol solids from ${src.label} → ${dst.label}`,
          severity: 'info',
        },
      ],
    }));

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const cur = useLabStore.getState().activePour;
        if (cur && cur.sourceId === sourceId && cur.isDrySolidPour) {
          useLabStore.setState({ activePour: null });
        }
      }, 1150);
    }
    return totalMovedMol;
  },

  quickGetSolvent: (reagentId, amountMlOrMol, forceNewVessel = false) => {
    const state = get();
    const meta = getReagentById(reagentId);
    const phase: Phase = meta?.phase ?? 'liquid';
    const name = meta?.name ?? reagentId;
    const formula = meta?.formula ?? reagentId;

    let targetVessel = !forceNewVessel
      ? (state.vessels.find(
          (v) => v.id === (state.selectedVesselId ?? state.lastVesselId) && !v.shattered
        ) ?? state.vessels.find((v) => !v.shattered))
      : undefined;

    if (targetVessel) {
      const occ = computeVesselSolidState(targetVessel).totalOccupiedMl;
      if (targetVessel.capacityMl - occ < 5) {
        targetVessel = undefined;
      }
    }

    // Zero pre-existing container needed: materialize a clean vessel holding the pure solvent/reagent!
    const createdFresh = !targetVessel;
    const vid = targetVessel
      ? targetVessel.id
      : state.spawnVessel('beaker', `250 mL Beaker (${formula})`, 250);

    if (phase === 'solid') {
      const mol = amountMlOrMol && amountMlOrMol < 2 ? amountMlOrMol : 0.05;
      get().addReagent(vid, reagentId, mol);
    } else if (phase === 'liquid') {
      const ml =
        amountMlOrMol && amountMlOrMol >= 1
          ? amountMlOrMol
          : createdFresh
            ? 80
            : 25;
      const molarMass = meta?.molarMass || 18.015;
      const density = Math.max(0.5, meta?.density || 1.0);
      const mol = Number(((ml * density) / molarMass).toFixed(4));
      get().addReagent(vid, reagentId, mol, [0, 0.9, 0], ml);
    } else {
      // Aqueous stock solution (~1.0 M): identical volumetric dispensing as pure solvents (pre-adds water atomically!)
      const ml =
        amountMlOrMol && amountMlOrMol >= 1
          ? amountMlOrMol
          : createdFresh
            ? 80
            : 25;
      const mol =
        amountMlOrMol && amountMlOrMol < 1
          ? amountMlOrMol
          : Number((ml * 0.001).toFixed(4));
      if (reagentId !== 'h2o') {
        const waterMol = Number(((ml * 0.92) / 18.015).toFixed(4));
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === vid
              ? {
                  ...v,
                  contents: {
                    ...v.contents,
                    h2o: Number(((v.contents['h2o'] ?? 0) + waterMol).toFixed(4)),
                  },
                }
              : v
          ),
        }));
      }
      get().addReagent(vid, reagentId, mol, [0, 0.9, 0], ml);
    }

    set((s) => {
      const keepBottle = isBottleActivelyDispensing(s);
      return {
        selectedVesselId: vid,
        lastVesselId: vid,
        selectedBenchItemId: null,
        selectedEquipment: null,
        ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          {
            t: s.simulationTime,
            vesselId: vid,
            tag: `Dispensed ${name} (${formula})`,
            severity: 'info',
          },
        ],
      };
    });
    return vid;
  },

  stageStandaloneBottle: (reagentId, preferredMode) => {
    const state = get();
    const meta: Reagent | undefined = getReagentById(reagentId);
    const phase: Phase = meta?.phase ?? 'liquid';
    const category = meta?.category ?? 'solvent';
    const name = meta?.name ?? reagentId;
    const formula = meta?.formula ?? reagentId;
    const colorHex = meta?.colorHex ?? '#e6eff5';
    const opacity = meta?.opacity ?? 0.55;

    if (state.stagedReagents.length >= MAX_STAGED_BOTTLES) {
      const existing = state.stagedReagents.find((b) => b.reagentId === reagentId);
      if (existing) {
        set((s) => ({
          activeStagedReagentId: existing.id,
          stagedReagent: existing,
          selectedBenchItemId: null,
          selectedEquipment: null,
          ...(s.activePour ? {} : { selectedVesselId: null }),
          armedObject: { kind: 'staged_bottle', id: existing.id, label: existing.formula },
        }));
        return existing.id;
      }
      return state.stagedReagents[0]?.id ?? '';
    }

    const bIdx = state.stagedReagents.length;
    const desiredX = -0.32 + (bIdx % 5) * 0.16;
    const desiredZ = 0.22 + Math.floor(bIdx / 5) * 0.12;
    const obstacles: BenchObstacle[] = [
      ...collectBuiltInEquipmentObstacles(state),
      ...state.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
      ...state.benchItems.map((it) => ({
        x: it.position[0],
        z: it.position[2],
        r: estimateBenchItemRadius(it.itemModel),
      })),
      ...state.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.058 })),
    ];
    const safeBottlePos = resolveSafeBenchPos(desiredX, desiredZ, 0.055, obstacles, false);

    const allowedModes = getAllowedDispenseModes(reagentId, phase);
    const defaultMode: DispenseToolMode =
      phase === 'solid'
        ? 'spoon'
        : category === 'indicator' || category === 'fluorophore'
          ? 'pipette'
          : 'pour';
    const mode: DispenseToolMode =
      preferredMode && allowedModes.includes(preferredMode)
        ? preferredMode
        : allowedModes.includes(defaultMode)
          ? defaultMode
          : allowedModes[0]!;

    const newBottle: StagedReagentState = {
      id: makeId(`bottle-${reagentId}`),
      reagentId,
      name,
      formula,
      phase,
      category,
      colorHex,
      opacity,
      position: safeBottlePos,
      toolMode: mode,
      isDispensing: false,
      totalAddedMol: 0,
      totalAddedMl: 0,
      scoopCount: 0,
      targetVesselId: state.selectedVesselId ?? state.lastVesselId ?? state.vessels[0]?.id ?? null,
      flowRateMlPerSec: 10,
      targetVolumeMl: null,
      pouredSessionMl: 0,
      standalone: true,
    };

    set((s) => ({
      stagedReagents: [...s.stagedReagents, newBottle],
      activeStagedReagentId: newBottle.id,
      stagedReagent: newBottle,
      selectedBenchItemId: null,
      selectedEquipment: null,
      ...(s.activePour ? {} : { selectedVesselId: null }),
      armedObject: { kind: 'staged_bottle', id: newBottle.id, label: formula },
    }));
    return newBottle.id;
  },

  setPipetteMode: (itemId, mode) =>
    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === itemId ? { ...it, pipetteMode: mode } : it
      ),
    })),

  loadSolventIntoPipette: (itemId, reagentId, volumeMl) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item) return;
    const pSpec = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    const isGun = item.itemModel === 'pipette_pump';
    const capMl = pSpec.capacityMl ?? (isGun ? 10.0 : 3.0);
    const decimals = capMl < 0.1 ? 4 : capMl < 1 ? 3 : 2;
    const existingVol = item.pipettePayload?.volumeMl ?? 0;
    const roomMl = Math.max(0, capMl - existingVol);
    const addMl = Number(Math.min(volumeMl ?? capMl, roomMl > 0.0005 ? roomMl : capMl).toFixed(decimals));
    if (addMl <= 0) return;

    const meta = getReagentById(reagentId);
    const phase = meta?.phase ?? 'liquid';
    const baseContents: Record<string, number> =
      roomMl > 0.0005 && item.pipettePayload ? { ...item.pipettePayload.contents } : {};
    const totalVol = roomMl > 0.0005 ? Number((existingVol + addMl).toFixed(decimals)) : addMl;

    if (phase === 'liquid') {
      const molarMass = meta?.molarMass || 18.015;
      const density = Math.max(0.5, meta?.density || 1.0);
      const mol = (addMl * density) / molarMass;
      baseContents[reagentId] = (baseContents[reagentId] ?? 0) + mol;
    } else {
      const mol = addMl * 0.001;
      baseContents[reagentId] = (baseContents[reagentId] ?? 0) + mol;
      if (reagentId !== 'h2o') {
        baseContents['h2o'] = (baseContents['h2o'] ?? 0) + (addMl * 0.92) / 18.015;
      }
    }

    const pH = solveExactPH(baseContents, Math.max(1, totalVol), AMBIENT_TEMP_K);
    const visuals = computeLiquidVisuals(baseContents, pH);
    const colorHex =
      (meta?.opacity ?? 0.3) <= 0.3 && reagentId === 'h2o'
        ? '#cbe5f8'
        : visuals.baseColorHex;
    const fmt = capMl < 0.1 ? 3 : capMl < 1 ? 2 : 1;
    const loadLabel =
      capMl < 1
        ? `${(totalVol * 1000).toFixed(0)}/${(capMl * 1000).toFixed(0)} µL`
        : `${totalVol.toFixed(fmt)}/${capMl} mL`;

    set((s) => ({
      selectedBenchItemId: itemId,
      armedObject: { kind: 'bench_item', id: itemId, label: item.name },
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              active: true,
              sampledColorHex: colorHex,
              pipettePayload: {
                volumeMl: totalVol,
                capacityMl: capMl,
                contents: baseContents,
                colorHex,
                sourceLabel: meta?.formula ?? reagentId,
              },
              statusText: `Loaded ${loadLabel} ${meta?.formula ?? reagentId}`,
              lastUsedAt: Date.now(),
            }
          : it
      ),
    }));
  },

  aspiratePipetteFromBottle: (itemId, bottleId, volumeMl) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item) return;

    // Check staged reagent bottles first, then bench reagent_bottle / wash_bottle items
    const staged = state.stagedReagents.find((b) => b.id === bottleId || b.reagentId === bottleId);
    const benchBottle = state.benchItems.find((b) => b.id === bottleId);

    let reagentId = 'h2o';
    let targetWorldPos: [number, number, number] = item.position;
    let targetRimY = BENCH_TOP_Y + 0.16;

    if (staged) {
      if (staged.phase === 'solid') return;
      reagentId = staged.reagentId;
      targetWorldPos = staged.position;
      targetRimY = staged.position[1] + 0.155;
    } else if (benchBottle) {
      const bSpec = resolveToolBehavior(benchBottle.toolId, benchBottle.name, benchBottle.itemModel);
      reagentId = benchBottle.customReagentId ?? bSpec.dispenseReagentId ?? 'h2o';
      targetWorldPos = benchBottle.position;
      targetRimY = benchBottle.position[1] + 0.16;
    } else {
      return;
    }

    const pSpec = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    const isGun = item.itemModel === 'pipette_pump';
    const reqMl = volumeMl ?? item.customVolumeMl ?? pSpec.stepMl ?? (isGun ? 5.0 : 1.5);
    get().loadSolventIntoPipette(itemId, reagentId, reqMl);

    const updated = get().benchItems.find((it) => it.id === itemId);
    const startedAtMs = Date.now();
    const durationMs = 1100;
    soundEngine.playPipetteSuction();
    set({
      activePipetteAction: {
        itemId,
        phase: 'aspirating',
        targetVesselId: bottleId,
        targetWorldPos,
        targetRimY,
        volumeMl: reqMl,
        colorHex: updated?.pipettePayload?.colorHex ?? '#7dd3fc',
        startedAtMs,
        durationMs,
      },
    });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const cur = useLabStore.getState();
        if (cur.activePipetteAction?.itemId === itemId && cur.activePipetteAction.startedAtMs === startedAtMs) {
          useLabStore.setState({ activePipetteAction: null });
        }
      }, durationMs + 120);
    }
  },

  updateBenchItemConfig: (itemId, patch) =>
    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              ...patch,
              lastUsedAt: Date.now(),
            }
          : it
      ),
    })),

  injectGasSyringe: (itemId, vesselId) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === itemId);
    if (!item) return;
    const heldMl = item.numericValue ?? 0;
    if (heldMl <= 0.1) return;
    const target =
      (vesselId ? state.vessels.find((v) => v.id === vesselId && !v.shattered) : undefined) ??
      findTargetVesselForItem(item, state);
    if (!target) {
      set((s) => ({
        benchItems: s.benchItems.map((it) =>
          it.id === itemId ? { ...it, numericValue: 0, active: false, statusText: 'Vented gas to hood (0.0 mL)' } : it
        ),
      }));
      return;
    }
    const gasId = item.customReagentId ?? 'co2';
    if (gasId === 'co2') {
      state.addReagent(target.id, 'h2co3', Number(((heldMl / 1000) * 0.04).toFixed(5)), [0, 0.25, 0], 0.1);
    }
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === target.id
          ? {
              ...v,
              ...(v.sealed ? { pressurePa: clampPressurePa(v.pressurePa + heldMl * 650) } : {}),
              smokeEmissions: [
                ...v.smokeEmissions.slice(-2),
                {
                  gasId,
                  rateMolPerSec: 0.08,
                  molarMass: gasId === 'h2' ? 2.016 : 44.01,
                  temperatureK: v.temperatureK,
                  colorHex: '#cbd5e1',
                  opacity: 0.35,
                  buoyancyFactor: gasId === 'h2' ? 1.3 : -0.65,
                },
              ],
            }
          : v
      ),
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              numericValue: 0,
              active: true,
              statusText: `Injected ${heldMl.toFixed(1)} mL ${gasId.toUpperCase()} → ${target.label}`,
              lastUsedAt: Date.now(),
            }
          : it
      ),
    }));
  },

  collectDistillate: (itemId, vesselId) => {
    const state = get();
    const rig = state.benchItems.find((it) => it.id === itemId);
    if (!rig) return null;
    const pot =
      (vesselId ? state.vessels.find((v) => v.id === vesselId && !v.shattered) : undefined) ??
      findTargetVesselForItem(rig, state);
    if (!pot || pot.volumeMl <= 2) return null;

    // Distill most volatile solvent component first (acetone -> methanol -> ethanol -> h2o)
    const VOLATILES = ['acetone', 'methanol', 'ethanol', 'hexane', 'h2o'] as const;
    const chosen = VOLATILES.find((k) => (pot.contents[k] ?? 0) > 0.02) ?? 'h2o';
    const availMol = pot.contents[chosen] ?? 0;
    if (availMol <= 1e-4) return null;

    const meta = getReagentById(chosen);
    const molarMass = meta?.molarMass || 18.015;
    const density = Math.max(0.5, meta?.density || 1.0);
    const distillMl = Math.min(20, pot.volumeMl * 0.3, (availMol * molarMass) / density);
    if (distillMl <= 0.2) return null;
    const distillMol = (distillMl * density) / molarMass;

    let rx = state.vessels.find(
      (v) => v.id !== pot.id && !v.shattered && v.volumeMl < v.capacityMl - distillMl
    );
    if (!rx) {
      const rxId = state.spawnVessel('erlenmeyer', `125 mL Distillate (${meta?.formula ?? chosen})`, 125);
      rx = get().vessels.find((v) => v.id === rxId);
    }
    if (!rx) return null;

    set((s) => ({
      vessels: s.vessels.map((v) => {
        if (v.id !== pot.id) return v;
        const nextC = { ...v.contents };
        const rem = (nextC[chosen] ?? 0) - distillMol;
        if (rem <= 1e-6) delete nextC[chosen];
        else nextC[chosen] = rem;
        targetColorCache.delete(pot.id);
        return {
          ...v,
          volumeMl: Number(Math.max(0, v.volumeMl - distillMl).toFixed(2)),
          contents: nextC,
        };
      }),
    }));

    get().addReagent(rx.id, chosen, distillMol, [0, 0.9, 0], distillMl);
    set((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              active: true,
              statusText: `Condensed ${distillMl.toFixed(1)} mL pure ${meta?.formula ?? chosen} → ${rx!.label}`,
              lastUsedAt: Date.now(),
            }
          : it
      ),
    }));
    return rx.id;
  },

  handleObjectClick: (target, opts) => {
    const state = get();
    const applySelect = (obj: ActiveObjectRef, keepArmed = true) => {
      const cur = get();
      const keepBottle = isBottleActivelyDispensing(cur);
      const keepVessel = Boolean(cur.activePour);
      if (obj.kind === 'vessel') {
        set({
          selectedVesselId: obj.id,
          lastVesselId: obj.id,
          selectedBenchItemId: null,
          selectedEquipment: null,
          ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
          armedObject: keepArmed ? obj : null,
        });
      } else if (obj.kind === 'bench_item') {
        set({
          selectedBenchItemId: obj.id,
          selectedEquipment: null,
          ...(keepVessel ? {} : { selectedVesselId: null }),
          ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
          armedObject: keepArmed ? obj : null,
        });
      } else if (obj.kind === 'staged_bottle') {
        const found = cur.stagedReagents.find((b) => b.id === obj.id) ?? null;
        set({
          activeStagedReagentId: found?.id ?? null,
          stagedReagent: found,
          selectedBenchItemId: null,
          selectedEquipment: null,
          ...(keepVessel ? {} : { selectedVesselId: null }),
          armedObject: keepArmed && found ? obj : null,
        });
      } else {
        const normalizedObj: ActiveObjectRef = {
          ...obj,
          label: getEquipmentDisplayName(obj.kind),
        };
        set({
          selectedEquipment: obj.kind,
          selectedBenchItemId: null,
          ...(keepVessel ? {} : { selectedVesselId: null }),
          ...(keepBottle ? {} : { activeStagedReagentId: null, stagedReagent: null }),
          armedObject: keepArmed ? normalizedObj : null,
        });
      }
    };

    if (opts?.selectOnly || !state.armedObject) {
      applySelect(target, true);
      return;
    }

    const src = state.armedObject;
    if (src.kind === target.kind && src.id === target.id) {
      // Clicking the already-selected object toggles direct power/action on self-contained appliances
      if (target.kind === 'burner') {
        state.setBurner({ enabled: !state.burner.enabled });
      } else if (target.kind === 'hotplate') {
        state.setHotplate({ enabled: !state.hotplate.enabled });
      } else if (target.kind === 'lighter') {
        state.setLighter({ enabled: !state.lighter.enabled });
      } else if (target.kind === 'smoke_gen') {
        state.setSmokeGenerator({ enabled: !state.smokeGenerator.enabled });
      } else if (target.kind === 'laser') {
        state.setLaserPointer({ enabled: !state.laserPointer.enabled });
      } else if (target.kind === 'bench_item') {
        const bi = state.benchItems.find((b) => b.id === target.id);
        const sp = bi ? resolveToolBehavior(bi.toolId, bi.name, bi.itemModel) : undefined;
        const isPip =
          bi &&
          ((bi.itemModel === 'dropper_pipette' && sp?.kind !== 'melting_point') ||
            bi.itemModel === 'pipette_pump');
        if (bi && !isPip) {
          state.interactBenchItem(bi.id);
        }
      }
      return;
    }

    const acted = get().interactBetweenObjects(src, target);
    if (!acted) {
      applySelect(target, true);
    }
  },

  interactBetweenObjects: (source, target) => {
    const state = get();
    if (source.kind === target.kind && source.id === target.id) return false;

    const isPipetteItem = (it: SpawnedBenchItem | undefined): boolean => {
      if (!it) return false;
      const sp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
      return (
        (it.itemModel === 'dropper_pipette' && sp.kind !== 'melting_point') ||
        it.itemModel === 'pipette_pump'
      );
    };

    // --- 1. Pipette <-> Vessel / Bottle / Wash Bottle ---
    const srcBench = source.kind === 'bench_item' ? state.benchItems.find((b) => b.id === source.id) : undefined;
    const dstBench = target.kind === 'bench_item' ? state.benchItems.find((b) => b.id === target.id) : undefined;

    if (isPipetteItem(srcBench)) {
      const pip = srcBench!;
      const pSpec = resolveToolBehavior(pip.toolId, pip.name, pip.itemModel);
      const stepMl = pip.customVolumeMl ?? pSpec.stepMl ?? (pip.itemModel === 'pipette_pump' ? 2.5 : 0.5);
      const capMl = pSpec.capacityMl ?? (pip.itemModel === 'pipette_pump' ? 10 : 3);
      const loadedMl = pip.pipettePayload?.volumeMl ?? 0;
      const mode = pip.pipetteMode ?? 'auto';

      if (target.kind === 'staged_bottle') {
        state.aspiratePipetteFromBottle(pip.id, target.id, stepMl);
        set({
          selectedBenchItemId: pip.id,
          selectedVesselId: null,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: source,
        });
        return true;
      }
      if (
        dstBench &&
        (dstBench.itemModel === 'reagent_bottle' || dstBench.itemModel === 'wash_bottle')
      ) {
        state.aspiratePipetteFromBottle(pip.id, dstBench.id, stepMl);
        set({
          selectedBenchItemId: pip.id,
          selectedVesselId: null,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: source,
        });
        return true;
      }
      if (target.kind === 'vessel') {
        const v = state.vessels.find((x) => x.id === target.id && !x.shattered);
        if (!v) return false;
        const shouldDraw =
          mode === 'draw' ||
          (mode === 'auto' &&
            v.volumeMl > 0.05 &&
            (loadedMl <= 0.0005 ||
              (pip.pipetteTargetVesselId === v.id && loadedMl < capMl - 0.001)));
        if (shouldDraw && v.volumeMl > 0.005) {
          state.aspiratePipette(pip.id, v.id, stepMl);
        } else if (loadedMl > 0.0005) {
          state.dispensePipette(pip.id, v.id, stepMl);
        } else if (v.volumeMl > 0.005) {
          state.aspiratePipette(pip.id, v.id, stepMl);
        } else {
          return false;
        }
        set({
          selectedBenchItemId: pip.id,
          selectedVesselId: null,
          lastVesselId: v.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: source,
        });
        return true;
      }
    }

    // Reverse click order: Vessel / Bottle -> Pipette
    if (isPipetteItem(dstBench)) {
      return get().interactBetweenObjects(target, source);
    }

    // --- 2. Vessel A -> Vessel B (Seamless Continuous Liquid/Slurry Pour OR Dry Solid Pour!) ---
    if (source.kind === 'vessel' && target.kind === 'vessel') {
      const srcV = state.vessels.find((v) => v.id === source.id && !v.shattered);
      const dstV = state.vessels.find((v) => v.id === target.id && !v.shattered);
      if (!srcV || !dstV || srcV.id === dstV.id) return false;

      // If already streaming A -> B, pause cleanly
      if (
        state.activePour &&
        state.activePour.sourceId === srcV.id &&
        state.activePour.targetId === dstV.id &&
        state.activePour.isStreaming
      ) {
        state.stopPour(true);
        return true;
      }

      const hasLiquid = srcV.volumeMl > 0.1;
      const hasDrySolids =
        !hasLiquid &&
        Object.values(srcV.contents).some((mol) => Number.isFinite(mol) && mol > 1e-6);

      if (hasLiquid) {
        state.startContinuousPour(srcV.id, dstV.id, 10);
        set({
          selectedVesselId: srcV.id,
          lastVesselId: srcV.id,
          selectedBenchItemId: null,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }
      if (hasDrySolids) {
        const moved = state.pourDrySolidsBetweenVessels(srcV.id, dstV.id, 1.0);
        if (moved > 0) {
          set({
            selectedVesselId: dstV.id,
            lastVesselId: dstV.id,
            selectedBenchItemId: null,
            selectedEquipment: null,
            activeStagedReagentId: null,
            stagedReagent: null,
            armedObject: null,
          });
          return true;
        }
      }
      return false;
    }

    // --- 3. Staged Reagent Bottle <-> Vessel / Burette ---
    if (source.kind === 'staged_bottle' && target.kind === 'vessel') {
      const bottle = state.stagedReagents.find((b) => b.id === source.id);
      const dstV = state.vessels.find((v) => v.id === target.id && !v.shattered);
      if (!bottle || !dstV) return false;
      set((s) => {
        const nextList = s.stagedReagents.map((b) =>
          b.id === bottle.id
            ? {
                ...b,
                targetVesselId: dstV.id,
                isDispensing: b.toolMode === 'pour' ? !b.isDispensing || b.targetVesselId !== dstV.id : false,
              }
            : { ...b, isDispensing: false }
        );
        return {
          selectedVesselId: null,
          lastVesselId: dstV.id,
          selectedBenchItemId: null,
          selectedEquipment: null,
          activeStagedReagentId: bottle.id,
          stagedReagent: nextList.find((b) => b.id === bottle.id) ?? null,
          stagedReagents: nextList,
          armedObject: source,
        };
      });
      if (bottle.toolMode !== 'pour') {
        set((s) => {
          const nextList = s.stagedReagents.map((b) =>
            b.id === bottle.id ? { ...b, isDispensing: true } : b
          );
          return {
            stagedReagents: nextList,
            stagedReagent: nextList.find((b) => b.id === bottle.id) ?? null,
          };
        });
        get().dispenseFromStaged(bottle.toolMode === 'pipette' ? 0.002 : 0.02);
        if (typeof window !== 'undefined') {
          window.setTimeout(() => get().setStagedDispensing(false), 380);
        }
      }
      return true;
    }
    if (source.kind === 'vessel' && target.kind === 'staged_bottle') {
      return get().interactBetweenObjects(target, source);
    }
    if (source.kind === 'staged_bottle' && target.kind === 'burette') {
      const bottle = state.stagedReagents.find((b) => b.id === source.id);
      if (!bottle || bottle.phase === 'solid') return false;
      state.fillBurette(bottle.reagentId, 25, bottle.name, bottle.colorHex);
      set({
        armedObject: null,
        selectedEquipment: 'burette',
        selectedVesselId: null,
        selectedBenchItemId: null,
        activeStagedReagentId: null,
        stagedReagent: null,
      });
      return true;
    }

    // --- 4. Vessel <-> Built-in Lab Equipment ---
    const pairVesselEquipment = (vesselId: string, eq: BuiltinEquipmentId): boolean => {
      const v = state.vessels.find((x) => x.id === vesselId && !x.shattered);
      if (!v) return false;
      const focusEq = (nextEq: BuiltinEquipmentId) => ({
        selectedVesselId: null,
        lastVesselId: v.id,
        selectedBenchItemId: null,
        activeStagedReagentId: null,
        stagedReagent: null,
        selectedEquipment: nextEq,
        armedObject: null,
      });
      switch (eq) {
        case 'hotplate':
          state.placeVesselOnHotplate(v.id);
          set(focusEq('hotplate'));
          return true;
        case 'burner':
          state.placeVesselOverBurner(v.id);
          set(focusEq('burner'));
          return true;
        case 'stand':
          state.mountVesselOnStand(state.retortStand.mountedVesselId === v.id ? null : v.id);
          set(focusEq('stand'));
          return true;
        case 'balance': {
          const bp = state.balance.position;
          set((s) => ({
            balance: { ...s.balance, enabled: true, vesselId: v.id },
            vessels: s.vessels.map((it) =>
              it.id === v.id
                ? { ...it, position: [bp[0], BENCH_TOP_Y + 0.056, bp[2]] as [number, number, number] }
                : it
            ),
            ...focusEq('balance'),
          }));
          return true;
        }
        case 'burette':
          if (v.volumeMl > 0.5 && state.burette.volumeMl < state.burette.capacityMl - 0.5 && source.kind === 'vessel') {
            state.startContinuousPour(v.id, '__burette__', 12);
          } else {
            const bPos = state.burette.position;
            state.moveVessel(v.id, [bPos[0], BENCH_TOP_Y, bPos[2]]);
            state.setBurette({ visible: true, targetVesselId: v.id });
            state.dispenseBuretteDrop(1.0);
          }
          set(focusEq('burette'));
          return true;
        case 'thermometer':
          state.moveThermometer([v.position[0], v.position[1] + 0.08, v.position[2]], v.id);
          set(focusEq('thermometer'));
          return true;
        case 'lighter':
          state.setLighter({ enabled: true, targetVesselId: v.id });
          set(focusEq('lighter'));
          return true;
        case 'laser':
          state.setLaserPointer({
            enabled: true,
            target: [v.position[0], v.position[1] + 0.08, v.position[2]],
          });
          set(focusEq('laser'));
          return true;
        case 'smoke_gen':
          return false;
      }
    };

    if (source.kind === 'vessel' && target.kind !== 'vessel' && target.kind !== 'bench_item' && target.kind !== 'staged_bottle') {
      return pairVesselEquipment(source.id, target.kind);
    }
    if (target.kind === 'vessel' && source.kind !== 'vessel' && source.kind !== 'bench_item' && source.kind !== 'staged_bottle') {
      return pairVesselEquipment(target.id, source.kind);
    }

    // Lighter <-> Burner: ignites Bunsen Burner!
    if (
      (source.kind === 'lighter' && target.kind === 'burner') ||
      (source.kind === 'burner' && target.kind === 'lighter')
    ) {
      state.setBurner({ enabled: true });
      set((s) => ({
        selectedEquipment: 'burner',
        selectedBenchItemId: null,
        ...(s.activePour ? {} : { selectedVesselId: null }),
        ...(isBottleActivelyDispensing(s)
          ? {}
          : { activeStagedReagentId: null, stagedReagent: null }),
        armedObject: null,
      }));
      return true;
    }

    // Burner / Lighter <-> Stand: places heat under Retort Stand!
    if (
      (source.kind === 'burner' && target.kind === 'stand') ||
      (source.kind === 'stand' && target.kind === 'burner')
    ) {
      state.placeBurnerUnderStand();
      set((s) => ({
        selectedEquipment: 'stand',
        selectedBenchItemId: null,
        ...(s.activePour ? {} : { selectedVesselId: null }),
        ...(isBottleActivelyDispensing(s)
          ? {}
          : { activeStagedReagentId: null, stagedReagent: null }),
        armedObject: null,
      }));
      return true;
    }
    if (
      (source.kind === 'lighter' && target.kind === 'stand') ||
      (source.kind === 'stand' && target.kind === 'lighter')
    ) {
      state.placeLighterUnderStand();
      set((s) => ({
        selectedEquipment: 'stand',
        selectedBenchItemId: null,
        ...(s.activePour ? {} : { selectedVesselId: null }),
        ...(isBottleActivelyDispensing(s)
          ? {}
          : { activeStagedReagentId: null, stagedReagent: null }),
        armedObject: null,
      }));
      return true;
    }

    // --- 5. Bench Tool <-> Vessel (Bidirectional!) ---
    const pairBenchToolAndVessel = (item: SpawnedBenchItem, vessel: VesselState): boolean => {
      if (vessel.shattered) return false;
      const sp = resolveToolBehavior(item.toolId, item.name, item.itemModel);

      // Electrode console meters: automatically position vessel right under the probe arm!
      if (item.itemModel === 'ph_meter_console' || item.itemModel === 'conductivity_meter') {
        const probeSpot: [number, number, number] = [
          Math.max(-1.2, Math.min(1.16, item.position[0] + 0.168)),
          BENCH_TOP_Y,
          Math.max(-0.4, Math.min(0.4, item.position[2] + 0.014)),
        ];
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === vessel.id ? { ...v, position: probeSpot, inFumeHood: false } : v
          ),
        }));
        get().interactBenchItem(item.id, vessel.id);
        set({
          selectedBenchItemId: item.id,
          selectedVesselId: null,
          lastVesselId: vessel.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }

      // Baths, Heating Mantle, Vortex Mixer: seat vessel onto/into the appliance & activate!
      if (
        item.itemModel === 'water_bath' ||
        item.itemModel === 'ice_bath' ||
        item.itemModel === 'heating_mantle' ||
        item.itemModel === 'vortex_mixer'
      ) {
        const seatY =
          item.itemModel === 'heating_mantle'
            ? BENCH_TOP_Y + 0.045
            : item.itemModel === 'vortex_mixer'
              ? BENCH_TOP_Y + 0.095
              : BENCH_TOP_Y + 0.025;
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === vessel.id
              ? { ...v, position: [item.position[0], seatY, item.position[2]] as [number, number, number] }
              : v
          ),
          benchItems: s.benchItems.map((b) =>
            b.id === item.id ? { ...b, active: false } : b
          ),
        }));
        get().interactBenchItem(item.id, vessel.id);
        set({
          selectedBenchItemId: item.id,
          selectedVesselId: null,
          lastVesselId: vessel.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }

      // Test tube rack: seat test tube into open slot!
      if (sp.kind === 'test_tube_rack' && vessel.kind === 'test_tube') {
        state.rackVesselInSlot(item.id, vessel.id);
        set({
          selectedBenchItemId: item.id,
          selectedVesselId: null,
          lastVesselId: vessel.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }

      // Condenser / Distillation Rig: position alongside vessel and activate!
      if (item.itemModel === 'condenser' || item.itemModel === 'distillation_rig') {
        const sidePos: [number, number, number] = [
          Math.max(-1.18, Math.min(1.15, vessel.position[0] + 0.13)),
          BENCH_TOP_Y,
          vessel.position[2],
        ];
        set((s) => ({
          benchItems: s.benchItems.map((b) =>
            b.id === item.id ? { ...b, position: sidePos, active: false } : b
          ),
        }));
        get().interactBenchItem(item.id, vessel.id);
        set({
          selectedBenchItemId: item.id,
          selectedVesselId: null,
          lastVesselId: vessel.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }

      // Gas Syringe: if loaded with gas and user clicks vessel, inject; else collect gas from vessel!
      if (item.itemModel === 'gas_syringe' && (item.numericValue ?? 0) > 2 && vessel.smokeEmissions.length === 0) {
        get().injectGasSyringe(item.id, vessel.id);
        set({
          selectedBenchItemId: item.id,
          selectedVesselId: null,
          lastVesselId: vessel.id,
          selectedEquipment: null,
          activeStagedReagentId: null,
          stagedReagent: null,
          armedObject: null,
        });
        return true;
      }

      // All other tools (wash_bottle, reagent_bottle, stir_rod, spatula, ph_strip_pack, buchner_funnel, centrifuge, uv_vis_spec, calorimeter_cup, kipp_generator, mortar_pestle, etc.)
      get().interactBenchItem(item.id, vessel.id, { forceActive: true });
      const keepToolArmed =
        item.itemModel === 'wash_bottle' ||
        item.itemModel === 'reagent_bottle' ||
        item.itemModel === 'ph_strip_pack' ||
        item.itemModel === 'stir_rod' ||
        item.itemModel === 'spatula';
      set({
        selectedBenchItemId: item.id,
        selectedVesselId: null,
        lastVesselId: vessel.id,
        selectedEquipment: null,
        activeStagedReagentId: null,
        stagedReagent: null,
        armedObject: keepToolArmed ? { kind: 'bench_item', id: item.id, label: item.name } : null,
      });
      return true;
    };

    if (srcBench && target.kind === 'vessel') {
      const dstV = state.vessels.find((v) => v.id === target.id && !v.shattered);
      if (dstV) return pairBenchToolAndVessel(srcBench, dstV);
    }
    if (dstBench && source.kind === 'vessel') {
      const srcV = state.vessels.find((v) => v.id === source.id && !v.shattered);
      if (srcV) return pairBenchToolAndVessel(dstBench, srcV);
    }

    // --- 6. Bench Tool A <-> Bench Tool B / Equipment (Apparatus Coupling!) ---
    if (srcBench && dstBench) {
      // Vacuum Pump <-> Büchner Funnel
      if (
        (srcBench.itemModel === 'vacuum_pump' && dstBench.itemModel === 'buchner_funnel') ||
        (srcBench.itemModel === 'buchner_funnel' && dstBench.itemModel === 'vacuum_pump')
      ) {
        const pump = srcBench.itemModel === 'vacuum_pump' ? srcBench : dstBench;
        const funnel = srcBench.itemModel === 'buchner_funnel' ? srcBench : dstBench;
        set((s) => ({
          benchItems: s.benchItems.map((it) =>
            it.id === pump.id
              ? {
                  ...it,
                  active: true,
                  linkedItemId: funnel.id,
                  numericValue: -85,
                  statusText: `Coupled to ${funnel.name} (-85 kPa)`,
                }
              : it.id === funnel.id
                ? {
                    ...it,
                    active: true,
                    linkedItemId: pump.id,
                    statusText: `Vacuum line active (-85 kPa)`,
                  }
                : it
          ),
          selectedBenchItemId: funnel.id,
          selectedEquipment: null,
          ...(s.activePour ? {} : { selectedVesselId: null }),
          ...(isBottleActivelyDispensing(s)
            ? {}
            : { activeStagedReagentId: null, stagedReagent: null }),
          armedObject: null,
        }));
        return true;
      }
      // Gas Syringe <-> Kipp Generator
      if (
        (srcBench.itemModel === 'gas_syringe' && dstBench.itemModel === 'kipp_generator') ||
        (srcBench.itemModel === 'kipp_generator' && dstBench.itemModel === 'gas_syringe')
      ) {
        const syr = srcBench.itemModel === 'gas_syringe' ? srcBench : dstBench;
        const kipp = srcBench.itemModel === 'kipp_generator' ? srcBench : dstBench;
        const kSpec = resolveToolBehavior(kipp.toolId, kipp.name, kipp.itemModel);
        const sSpec = resolveToolBehavior(syr.toolId, syr.name, syr.itemModel);
        const cap = sSpec.capacityMl ?? 100;
        const nextMl = Math.min(cap, Number(((syr.numericValue ?? 0) + 25).toFixed(1)));
        set((s) => ({
          benchItems: s.benchItems.map((it) =>
            it.id === kipp.id
              ? {
                  ...it,
                  active: true,
                  statusText: `Feeding ${(kSpec.gasId ?? 'co2').toUpperCase()} → ${syr.name}`,
                }
              : it.id === syr.id
                ? {
                    ...it,
                    active: true,
                    customReagentId: kSpec.gasId ?? 'co2',
                    position: [
                      Math.max(-1.18, Math.min(1.15, kipp.position[0] + 0.16)),
                      BENCH_TOP_Y,
                      kipp.position[2],
                    ] as [number, number, number],
                    numericValue: nextMl,
                    statusText: `Collected ${nextMl.toFixed(1)} / ${cap} mL ${(kSpec.gasId ?? 'co2').toUpperCase()}`,
                  }
                : it
          ),
          selectedBenchItemId: syr.id,
          selectedEquipment: null,
          ...(s.activePour ? {} : { selectedVesselId: null }),
          ...(isBottleActivelyDispensing(s)
            ? {}
            : { activeStagedReagentId: null, stagedReagent: null }),
          armedObject: null,
        }));
        return true;
      }
    }

    // Bench Tool <-> Balance / Retort Stand
    if (
      (srcBench && target.kind === 'balance') ||
      (dstBench && source.kind === 'balance')
    ) {
      const item = (srcBench ?? dstBench)!;
      const bp = state.balance.position;
      set((s) => ({
        balance: { ...s.balance, enabled: true },
        benchItems: s.benchItems.map((it) =>
          it.id === item.id
            ? {
                ...it,
                position: [bp[0], BENCH_TOP_Y + 0.056, bp[2]] as [number, number, number],
                statusText: 'On balance weighing pan',
              }
            : it
        ),
        selectedBenchItemId: null,
        selectedVesselId: null,
        activeStagedReagentId: null,
        stagedReagent: null,
        selectedEquipment: 'balance',
        armedObject: null,
      }));
      return true;
    }

    if (
      (srcBench && target.kind === 'stand') ||
      (dstBench && source.kind === 'stand')
    ) {
      const item = (srcBench ?? dstBench)!;
      state.toggleBenchItemOnStand(item.id);
      set({
        selectedBenchItemId: null,
        selectedVesselId: null,
        activeStagedReagentId: null,
        stagedReagent: null,
        selectedEquipment: 'stand',
        armedObject: null,
      });
      return true;
    }

    return false;
  },

  interactBenchItem: (id, explicitTargetVesselId, opts) => {
    const state = get();
    const item = state.benchItems.find((it) => it.id === id);
    if (!item) return;
    const spec = resolveToolBehavior(item.toolId, item.name, item.itemModel);
    const explicitTarget = explicitTargetVesselId
      ? state.vessels.find((v) => v.id === explicitTargetVesselId && !v.shattered)
      : undefined;
    const target =
      explicitTarget ??
      (item.itemModel === 'ph_meter_console' || item.itemModel === 'conductivity_meter'
        ? findVesselNearProbeTip(item, state.vessels, 0.45)
        : findTargetVesselForItem(item, state));
    let statusText = `${item.name} ready`;
    let sampledColorHex = item.sampledColorHex;
    let numericValue = item.numericValue;
    let active = opts?.forceActive ? true : !item.active;
    const partnerUpdates = new Map<string, Partial<SpawnedBenchItem>>();

    const triggerAnim = (kind: ToolAnimKind, v: VesselState | undefined, colorHex: string, durationMs = 950) => {
      if (kind === 'grind') soundEngine.playToolAction('grind');
      else if (kind === 'squirt') soundEngine.playToolAction('hiss');
      else if (kind === 'stir') soundEngine.playToolAction('spin');
      else soundEngine.playToolAction('dip');
      const startedAtMs = Date.now();
      const targetWorldPos: [number, number, number] = v ? v.position : item.position;
      const targetRimY = v ? v.position[1] + 0.165 : item.position[1] + 0.12;
      set({
        activeToolAction: {
          itemId: id,
          kind,
          targetWorldPos,
          targetRimY,
          colorHex,
          startedAtMs,
          durationMs,
        },
      });
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          const cur = useLabStore.getState().activeToolAction;
          if (cur && cur.itemId === id && cur.startedAtMs === startedAtMs) {
            useLabStore.setState({ activeToolAction: null });
          }
        }, durationMs + 100);
      }
    };

    if (spec.kind === 'wash_bottle' || item.itemModel === 'wash_bottle') {
      const reagentId = item.customReagentId ?? spec.dispenseReagentId ?? 'h2o';
      const ml = item.customVolumeMl ?? spec.dispenseMl ?? 15;
      const molPerMl =
        reagentId === 'ethanol' ? 0.257 / 15 : reagentId === 'acetone' ? 0.204 / 15 : 0.833 / 15;
      const mol = Number((ml * molPerMl).toFixed(4));
      const lbl =
        reagentId === 'ethanol'
          ? 'C₂H₅OH'
          : reagentId === 'acetone'
            ? 'ACETONE'
            : (spec.labelTitle ?? 'DI H₂O');
      if (target) {
        state.addReagent(target.id, reagentId, mol, [0, 0.9, 0], ml);
        triggerAnim('squirt', target, '#bae6fd', 900);
        statusText = `Added ${ml} mL ${lbl} → ${target.label}`;
      } else {
        numericValue = (item.numericValue ?? 0) + ml;
        statusText = `Rinsed bench (${numericValue} mL ${lbl})`;
      }
      active = true;
    } else if (spec.kind === 'dewar_ln2') {
      if (target) {
        const nextT = clampTempK(Math.min(target.temperatureK, 77.15));
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  temperatureK: nextT,
                  smokeEmissions: [
                    ...v.smokeEmissions.filter((e) => e.gasId !== 'n2_cryo').slice(-2),
                    {
                      gasId: 'n2_cryo',
                      rateMolPerSec: 0.11,
                      molarMass: 28.01,
                      temperatureK: 110,
                      colorHex: '#dbeafe',
                      opacity: 0.46,
                      buoyancyFactor: -1.1,
                    },
                  ],
                }
              : v
          ),
        }));
        numericValue = -196;
        statusText = `LN₂ Dewar cooled → ${(nextT - 273.15).toFixed(0)} °C`;
      } else {
        numericValue = -196;
        statusText = 'LN₂ boiling (-196 °C cryo mist)';
      }
      active = true;
    } else if (spec.kind === 'desiccator') {
      if (target) {
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  smokeEmissions: v.smokeEmissions.filter((e) => e.gasId !== 'h2o_steam'),
                  crystalProgress: Math.min(1, v.crystalProgress + 0.08),
                }
              : v
          ),
        }));
        statusText = `Desiccating ${target.label} (dry silica-gel)`;
      } else {
        statusText = 'Desiccator sealed (RH < 5%)';
      }
      active = true;
    } else if (spec.kind === 'titration_tile') {
      const tileTarget =
        target ??
        state.vessels.find((v) => v.id === state.burette.targetVesselId) ??
        state.vessels[0];
      if (tileTarget) {
        set((s) => ({
          benchItems: s.benchItems.map((it) =>
            it.id === id
              ? {
                  ...it,
                  position: [tileTarget.position[0], BENCH_TOP_Y, tileTarget.position[2]] as [number, number, number],
                }
              : it
          ),
        }));
        statusText = `White tile placed under ${tileTarget.label}`;
      } else {
        statusText = 'White porcelain tile staged';
      }
      active = true;
    } else if (spec.kind === 'filter_paper') {
      if (target) {
        const beforeCount = state.solidParticles.filter(
          (sp) => sp.vesselId === target.id && sp.kind === 'floc'
        ).length;
        sampledColorHex = target.sedimentColorHex;
        set((s) => ({
          solidParticles: s.solidParticles.filter(
            (sp) => !(sp.vesselId === target.id && sp.kind === 'floc')
          ),
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? { ...v, sedimentHeight: Math.max(0, Number((v.sedimentHeight - 0.12).toFixed(3))) }
              : v
          ),
        }));
        numericValue = beforeCount;
        statusText =
          beforeCount > 0
            ? `Filtered ${beforeCount} flocs on Whatman paper`
            : 'Filter paper damp (no flocs)';
      } else {
        statusText = 'Whatman filter discs ready';
      }
      active = true;
    } else if (spec.kind === 'weighing_boat') {
      const tareG = spec.massG ?? 1.2;
      if (state.balance.enabled) {
        const bp = state.balance.position;
        set((s) => ({
          benchItems: s.benchItems.map((it) =>
            it.id === id
              ? { ...it, position: [bp[0], BENCH_TOP_Y + 0.056, bp[2]] as [number, number, number] }
              : it
          ),
        }));
        statusText = `On balance pan (tare ${tareG.toFixed(2)} g)`;
      } else if (target) {
        const solidG = Number((computeObjectMassG(target) - Math.max(10, target.capacityMl * 0.42)).toFixed(2));
        numericValue = solidG;
        statusText = `Dry sample mass: ${Math.max(0, solidG).toFixed(2)} g (boat ${tareG.toFixed(2)} g)`;
      } else {
        numericValue = tareG;
        statusText = `Weighing boat ready (tare ${tareG.toFixed(2)} g)`;
      }
      active = true;
    } else if (spec.kind === 'watch_glass') {
      if (target) {
        const nextSealed = !target.sealed;
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  sealed: nextSealed,
                  smokeEmissions: nextSealed
                    ? v.smokeEmissions.filter((e) => e.gasId !== 'h2o_steam')
                    : v.smokeEmissions,
                }
              : v
          ),
        }));
        statusText = nextSealed
          ? `Covered ${target.label} (steam trapped)`
          : `Uncovered ${target.label}`;
      } else {
        statusText = 'Watch glass clean & dry';
      }
      active = true;
    } else if (spec.kind === 'stir_retriever') {
      if (target) {
        const nextHasBar = !target.hasStirBar;
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? { ...v, hasStirBar: nextHasBar, stirRpm: nextHasBar ? Math.max(300, v.stirRpm) : 0 }
              : v
          ),
        }));
        triggerAnim('retrieve_bar', target, '#f8fafc', 900);
        statusText = nextHasBar
          ? `Dropped PTFE stir bar → ${target.label}`
          : `Retrieved stir bar from ${target.label}`;
      } else {
        statusText = 'Magnetic retriever wand ready';
      }
      active = true;
    } else if (spec.kind === 'litmus_red' || spec.kind === 'litmus_blue' || spec.kind === 'ph_universal' || item.itemModel === 'ph_strip_pack') {
      const pH = target ? target.pH : 7.0;
      if (spec.kind === 'litmus_red') {
        const turnsBlue = pH >= 7.0;
        sampledColorHex = turnsBlue ? '#1d4ed8' : '#b91c1c';
        statusText = target
          ? turnsBlue
            ? `Red litmus → BLUE (basic, pH ${pH.toFixed(2)})`
            : `Red litmus stays RED (acidic, pH ${pH.toFixed(2)})`
          : 'Red litmus booklet ready';
      } else if (spec.kind === 'litmus_blue') {
        const turnsRed = pH < 7.0;
        sampledColorHex = turnsRed ? '#b91c1c' : '#1d4ed8';
        statusText = target
          ? turnsRed
            ? `Blue litmus → RED (acidic, pH ${pH.toFixed(2)})`
            : `Blue litmus stays BLUE (basic, pH ${pH.toFixed(2)})`
          : 'Blue litmus booklet ready';
      } else if (target) {
        sampledColorHex = phToUniversalHex(pH);
        statusText = `Sampled pH ${pH.toFixed(2)}`;
      } else {
        sampledColorHex = phToUniversalHex(7.0);
        statusText = 'DI reference strip · pH 7.00';
      }
      if (target) {
        triggerAnim('dip_strip', target, sampledColorHex ?? '#eab308', 950);
      }
      numericValue = Number(pH.toFixed(2));
      active = true;
    } else if (spec.kind === 'melting_point') {
      if (target) {
        const found = Object.entries(target.contents)
          .filter(([k, m]) => k !== 'h2o' && m > 1e-6)
          .map(([k]) => getReagentById(k))
          .find((meta) => meta?.meltingPointK !== undefined);
        if (found && found.meltingPointK !== undefined) {
          const mpC = Number((found.meltingPointK - 273.15).toFixed(1));
          numericValue = mpC;
          statusText = `${found.formula} MP: ${mpC.toFixed(1)} °C`;
        } else {
          numericValue = 0;
          statusText = 'Capillary loaded (aqueous/no solid MP)';
        }
      } else {
        statusText = 'Melting-point capillaries ready';
      }
      active = true;
    } else if (spec.kind === 'drying_tube') {
      if (target) {
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? { ...v, smokeEmissions: v.smokeEmissions.filter((e) => e.gasId !== 'h2o_steam') }
              : v
          ),
        }));
        statusText = `CaCl₂ dried vapor from ${target.label}`;
      } else {
        statusText = 'CaCl₂ drying tube active (moisture trap)';
      }
      active = true;
    } else if (spec.kind === 'ice_bath' || item.itemModel === 'ice_bath') {
      const targetC = item.customTempC ?? spec.targetTempC ?? 0;
      const targetK = Math.max(77, targetC + 273.15);
      if (!active) {
        numericValue = 22.0;
        statusText = 'Ice bath standby (OFF)';
      } else if (target) {
        const nextT = Math.max(targetK, target.temperatureK - 18);
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  temperatureK: nextT,
                  ...(spec.emitsCryoMist || targetC <= -15
                    ? {
                        smokeEmissions: [
                          ...v.smokeEmissions.filter((e) => e.gasId !== 'co2').slice(-2),
                          {
                            gasId: 'co2',
                            rateMolPerSec: 0.08,
                            molarMass: 44.01,
                            temperatureK: 195,
                            colorHex: '#dbeafe',
                            opacity: 0.42,
                            buoyancyFactor: -0.95,
                          },
                        ],
                      }
                    : {}),
                }
              : v
          ),
        }));
        numericValue = Number((nextT - 273.15).toFixed(1));
        statusText = `Chilled to ${numericValue.toFixed(1)} °C`;
      } else {
        numericValue = targetC;
        statusText = spec.emitsCryoMist || targetC <= -15
          ? `Cryo bath ready (${targetC} °C dry-ice mist)`
          : `Bath ready (${targetC.toFixed(1)} °C)`;
      }
    } else if (item.itemModel === 'uv_vis_spec') {
      const wl = item.customWavelengthNm ?? 525;
      if (target) {
        const soluteMol = Object.entries(target.contents)
          .filter(([k]) => k !== 'h2o')
          .reduce((acc, [, v]) => acc + v, 0);
        const concM = soluteMol / Math.max(0.05, target.volumeMl / 1000);
        // Wavelength-sensitive Beer-Lambert absorbance profile
        const hex = (target.baseColorHex || '#e6eff5').replace('#', '');
        const rC = parseInt(hex.slice(0, 2), 16) || 230;
        const gC = parseInt(hex.slice(2, 4), 16) || 239;
        const bC = parseInt(hex.slice(4, 6), 16) || 245;
        const domWl = bC > rC + 25 ? 620 : rC > bC + 25 ? 490 : gC > rC + 15 ? 430 : 525;
        const wlFactor = 0.45 + 0.95 * Math.exp(-Math.pow((wl - domWl) / 95, 2));
        const absorbance = Number(Math.min(2.8, Math.max(0.005, concM * 1.45 * wlFactor)).toFixed(3));
        numericValue = absorbance;
        sampledColorHex = target.baseColorHex;
        statusText = `${wl} nm • A = ${absorbance.toFixed(3)} AU`;
      } else {
        numericValue = 0.0;
        sampledColorHex = '#e6eff5';
        statusText = `Blanked ${wl} nm · A = 0.000 AU`;
      }
      active = true;
    } else if (spec.kind === 'centrifuge' || item.itemModel === 'centrifuge') {
      const spinRpm = item.customRpm ?? spec.rpm ?? 3600;
      if (target && active) {
        const sedBoost = Math.min(0.14, 0.04 + (spinRpm / 10000) * 0.08);
        const nextSed = Math.min(0.32, target.sedimentHeight + sedBoost);
        state.updateVesselParam(target.id, { sedimentHeight: nextSed });
        set((s) => ({
          solidParticles: s.solidParticles.map((sp) =>
            sp.vesselId === target.id
              ? {
                  ...sp,
                  localPos: [sp.localPos[0] * 0.85, Math.min(sp.localPos[1], 0.08), sp.localPos[2] * 0.85],
                  vel: [0, 0, 0],
                  velY: 0,
                }
              : sp
          ),
        }));
      }
      numericValue = active ? spinRpm : 0;
      statusText = active
        ? target
          ? `Spinning ${spinRpm} RPM •Pelleted`
          : `Spinning ${spinRpm} RPM (empty rotor)`
        : 'Stopped (0 RPM)';
    } else if (item.itemModel === 'mortar_pestle') {
      triggerAnim('grind', target, '#cbd5e1', 1100);
      if (target) {
        const affected = state.solidParticles.filter((sp) => sp.vesselId === target.id).length;
        state.updateVesselParam(target.id, { stirRpm: Math.min(1200, target.stirRpm + 180) });
        if (affected > 0) {
          set((s) => ({
            solidParticles: s.solidParticles.map((sp) =>
              sp.vesselId === target.id
                ? { ...sp, size: Math.max(0.28, Number((sp.size * 0.72).toFixed(3))) }
                : sp
            ),
          }));
          numericValue = affected;
          statusText = `Ground ${affected} particles • +surface area`;
        } else {
          statusText = 'Ground solid • +dissolution rate';
        }
      } else {
        numericValue = (item.numericValue ?? 0) + 1;
        statusText = `Dry grind pass #${numericValue} (fine powder)`;
      }
      active = true;
    } else if (item.itemModel === 'dropper_pipette') {
      const stepMl = item.customVolumeMl ?? spec.stepMl ?? 0.5;
      const capMl = spec.capacityMl ?? 1.5;
      if (target) {
        const mode = item.pipetteMode ?? 'auto';
        if (mode === 'draw' || ((item.pipettePayload?.volumeMl ?? 0) <= 0.0001 && mode !== 'dispense')) {
          state.aspiratePipette(item.id, target.id, Math.min(capMl, item.customVolumeMl ?? capMl));
        } else if ((item.pipettePayload?.volumeMl ?? 0) > 0.0001) {
          state.dispensePipette(item.id, target.id, stepMl);
        }
        return;
      }
      statusText = `${capMl} mL pipette ready (click any vessel or bottle)`;
      active = false;
    } else if (item.itemModel === 'crucible') {
      const maxC = spec.maxTempC ?? 1050;
      if (active) {
        if (target) {
          const nextT = Math.min(maxC + 273.15, target.temperatureK + 65);
          state.updateVesselParam(target.id, { temperatureK: nextT });
          numericValue = Number((nextT - 273.15).toFixed(0));
        } else {
          numericValue = Math.min(maxC, (item.numericValue ?? 22) + 120);
        }
        statusText = `Calcining @ ${Math.round(numericValue)} °C (max ${maxC} °C)`;
      } else {
        statusText = 'Crucible cooling';
      }
    } else if (item.itemModel === 'evaporating_dish') {
      if (target) {
        const evapMl = Number((target.volumeMl * 0.2).toFixed(1));
        const nextVol = Number(Math.max(0, target.volumeMl - evapMl).toFixed(1));
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  volumeMl: nextVol,
                  crystalProgress: Math.min(1, v.crystalProgress + 0.18),
                  smokeEmissions: [
                    ...v.smokeEmissions.filter((e) => e.gasId !== 'h2o_steam').slice(-2),
                    {
                      gasId: 'h2o_steam',
                      rateMolPerSec: 0.06,
                      molarMass: 18.015,
                      temperatureK: Math.max(365, v.temperatureK),
                      colorHex: '#e2e8f0',
                      opacity: 0.36,
                      buoyancyFactor: 0.85,
                    },
                  ],
                }
              : v
          ),
        }));
        numericValue = nextVol;
        statusText = `Evaporated ${evapMl.toFixed(1)} mL → ${nextVol.toFixed(1)} mL`;
      } else {
        numericValue = 0;
        statusText = 'Porcelain dish clean & dry';
      }
      active = true;
    } else if (item.itemModel === 'petri_dish') {
      if (target) {
        sampledColorHex = target.baseColorHex;
        numericValue = Number(target.pH.toFixed(2));
        statusText = `Sampled drop • pH ${numericValue.toFixed(2)}`;
      } else {
        sampledColorHex = sampledColorHex ?? '#d4e8d4';
        statusText = 'Sterile agar plate ready';
      }
      active = true;
    } else if (item.itemModel === 'buchner_funnel') {
      const activePump = state.benchItems.find(
        (it) => it.itemModel === 'vacuum_pump' && it.active
      );
      if (target) {
        const beforeCount = state.solidParticles.filter(
          (sp) => sp.vesselId === target.id && sp.kind === 'floc'
        ).length;
        sampledColorHex = target.sedimentColorHex;
        const sedDrop = activePump ? 0.24 : 0.14;
        set((s) => ({
          solidParticles: s.solidParticles.filter(
            (sp) => !(sp.vesselId === target.id && sp.kind === 'floc')
          ),
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? { ...v, sedimentHeight: Math.max(0, Number((v.sedimentHeight - sedDrop).toFixed(3))) }
              : v
          ),
        }));
        numericValue = beforeCount;
        if (activePump) {
          statusText =
            beforeCount > 0
              ? `Vacuum filtered (-85 kPa) ${beforeCount} flocs → dry cake`
              : 'Vacuum filtration (-85 kPa) • Clear filtrate';
          partnerUpdates.set(activePump.id, {
            numericValue: beforeCount,
            statusText: `Assisting Büchner (-85 kPa) • ${beforeCount} flocs`,
          });
        } else {
          statusText =
            beforeCount > 0
              ? `Gravity filtered ${beforeCount} flocs → cake`
              : 'Filter paper ready (no flocs)';
        }
      } else {
        statusText = activePump
          ? 'Connected to Vacuum Pump (-85 kPa)'
          : 'Filter paper seated (ready)';
      }
      active = true;
    } else if (spec.kind === 'reagent_bottle' || item.itemModel === 'reagent_bottle') {
      const dispReagentId = item.customReagentId ?? spec.dispenseReagentId;
      const ml = item.customVolumeMl ?? spec.dispenseMl ?? 15;
      if (target) {
        if (dispReagentId) {
          const rMeta = getReagentById(dispReagentId);
          const mol =
            dispReagentId === 'h2o'
              ? Number((ml / 18.015).toFixed(4))
              : dispReagentId === 'ethanol'
                ? Number(((ml * 0.789) / 46.07).toFixed(4))
                : dispReagentId === 'acetone'
                  ? Number(((ml * 0.784) / 58.08).toFixed(4))
                  : dispReagentId === 'hexane'
                    ? Number((ml * (0.153 / 15)).toFixed(4))
                    : dispReagentId === 'hcl' || dispReagentId === 'naoh'
                      ? Number((ml * 0.002).toFixed(4))
                      : dispReagentId === 'universal_indicator' || dispReagentId === 'phenolphthalein'
                        ? 0.002
                        : Number((ml * (0.1 / 15)).toFixed(4));
          state.addReagent(target.id, dispReagentId, mol, [0, 0.9, 0], ml);
          sampledColorHex = rMeta?.colorHex ?? spec.liquidColor ?? sampledColorHex;
          numericValue = ml;
          triggerAnim('pour_bottle', target, sampledColorHex ?? '#93c5fd', 950);
          statusText = `Dispensed ${ml} mL ${rMeta?.formula ?? spec.labelTitle ?? dispReagentId} → ${target.label}`;
        } else if (!item.sampledColorHex || item.sampledColorHex === '#e6eff5') {
          sampledColorHex = target.baseColorHex;
          numericValue = ml;
          triggerAnim('pour_bottle', target, sampledColorHex, 850);
          statusText = `Stored ${target.label} sample`;
        } else {
          state.addReagent(target.id, 'h2o', Number(((ml * 0.83) / 15).toFixed(4)), [0, 0.9, 0], ml);
          state.spawnPlume(target.id, 'diffusion', item.sampledColorHex, [0, 0.85, 0]);
          triggerAnim('pour_bottle', target, item.sampledColorHex, 950);
          statusText = `Dispensed ${ml} mL stored aliquot`;
        }
      } else {
        statusText = dispReagentId
          ? `Stock bottle: ${getReagentById(dispReagentId)?.formula ?? spec.labelTitle ?? dispReagentId}`
          : item.sampledColorHex
            ? `Holding ${item.numericValue ?? 15} mL stock sample`
            : 'Empty borosilicate reagent bottle';
      }
      active = true;
    } else if (spec.kind === 'test_tube_rack' || item.itemModel === 'test_tube_rack') {
      const slotCount = spec.slotCount ?? 6;
      const spawnedId = state.rackVesselInSlot(item.id);
      const updatedRack = get().benchItems.find((b) => b.id === item.id);
      const used = updatedRack?.rackedVesselIds?.length ?? 0;
      numericValue = used;
      statusText = spawnedId
        ? `${used}/${slotCount} tubes seated`
        : `Rack full (${used}/${slotCount} slots)`;
      active = used > 0;
    } else if (item.itemModel === 'condenser') {
      const eff = spec.coolingEfficiency ?? 1.0;
      if (active) {
        if (target) {
          const coolDelta = Math.round(22 * eff);
          const cooledT = target.temperatureK > 335 ? Math.max(335, target.temperatureK - coolDelta) : target.temperatureK;
          set((s) => ({
            vessels: s.vessels.map((v) =>
              v.id === target.id
                ? {
                    ...v,
                    temperatureK: cooledT,
                    smokeEmissions: v.smokeEmissions.filter((e) => e.gasId !== 'h2o_steam'),
                  }
                : v
            ),
          }));
          numericValue = Number((cooledT - 273.15).toFixed(1));
          statusText = `Reflux cooling → ${numericValue.toFixed(1)} °C`;
        } else {
          numericValue = 18.0;
          statusText = 'Coolant circulating (18.0 °C)';
        }
      } else {
        statusText = 'Condenser water OFF';
      }
    } else if (item.itemModel === 'spatula') {
      if (target) {
        state.updateVesselParam(target.id, { stirRpm: Math.min(1200, target.stirRpm + 140) });
        set((s) => ({
          solidParticles: s.solidParticles.map((sp) =>
            sp.vesselId === target.id
              ? {
                  ...sp,
                  vel: [sp.vel[0] + (Math.random() - 0.5) * 0.25, 0.35 + Math.random() * 0.25, sp.vel[2] + (Math.random() - 0.5) * 0.25],
                  velY: 0.4,
                }
              : sp
          ),
        }));
        triggerAnim('stir', target, '#cbd5e1', 1000);
        statusText = 'Resuspended settled solids';
      } else {
        statusText = 'Micro-scoop spatula wiped clean';
      }
      active = true;
    } else if (item.itemModel === 'crucible_tongs') {
      if (target) {
        triggerAnim('grip', target, '#94a3b8', 850);
        if (state.retortStand.mountedVesselId === target.id) {
          state.moveVesselOffHeat(target.id);
          statusText = `Moved hot vessel (${(target.temperatureK - 273.15).toFixed(0)} °C) off stand`;
        } else {
          state.mountVesselOnStand(target.id);
          statusText = `Clamped vessel (${(target.temperatureK - 273.15).toFixed(0)} °C) on stand`;
        }
      } else {
        statusText = active ? 'Tongs jaws closed (ready)' : 'Tongs jaws open (ready)';
      }
      active = true;
    } else if (item.itemModel === 'stir_rod') {
      if (target) {
        state.updateVesselParam(target.id, { stirRpm: Math.min(1200, target.stirRpm + 220) });
        triggerAnim('stir', target, '#e0f2fe', 1100);
        statusText = 'Stirred mixture';
      } else {
        statusText = 'Glass stir rod clean & ready';
      }
      active = true;
    } else if (item.itemModel === 'calorimeter_cup') {
      if (target) {
        const deltaC = Number((target.temperatureK - 295.15).toFixed(1));
        const dHKj = Number((-(target.volumeMl * 4.184 * deltaC) / 1000).toFixed(2));
        numericValue = dHKj;
        statusText = `Insulated • q = ${dHKj.toFixed(2)} kJ`;
      } else {
        numericValue = 0;
        statusText = 'Calorimeter equilibrated (22.0 °C)';
      }
      active = true;
    } else if (spec.kind === 'gas_syringe' || item.itemModel === 'gas_syringe') {
      const capMl = spec.capacityMl ?? 100;
      if (target) {
        const gasRate = target.smokeEmissions.reduce((a, sm) => a + sm.rateMolPerSec, 0);
        const addedMl = Math.max(Math.min(capMl * 0.12, 4.5), Number((gasRate * 240).toFixed(1)));
        numericValue = Math.min(capMl, Number(((item.numericValue ?? 0) + addedMl).toFixed(1)));
        statusText = `Collected ${numericValue.toFixed(1)} / ${capMl} mL gas`;
      } else {
        numericValue = 0;
        statusText = `Plunger zeroed (0.0 / ${capMl} mL)`;
      }
      active = true;
    } else if (spec.kind === 'water_bath' || item.itemModel === 'water_bath') {
      const targetC = item.customTempC ?? spec.targetTempC ?? 60;
      const targetK = targetC + 273.15;
      const bathTitle =
        spec.bathLabel === 'OIL BATH'
          ? `Oil Bath ${targetC}°C`
          : `Water Bath ${targetC}°C`;
      if (!active) {
        if (target) {
          state.updateVesselParam(target.id, { heatPower: 0 });
        }
        numericValue = 25.0;
        statusText = `${bathTitle} standby (OFF)`;
      } else if (target) {
        const nextT = Math.max(target.temperatureK, targetK);
        state.updateVesselParam(target.id, {
          temperatureK: nextT,
          heatPower: Math.min(1, targetC / 160),
          ...(spec.shakingRpm || item.customRpm
            ? { stirRpm: Math.max(target.stirRpm, item.customRpm ?? spec.shakingRpm ?? 0) }
            : {}),
        });
        numericValue = Number((nextT - 273.15).toFixed(1));
        statusText = `${bathTitle} → ${numericValue.toFixed(1)} °C`;
      } else {
        numericValue = targetC;
        statusText = `${bathTitle} regulated at ${targetC.toFixed(1)} °C`;
      }
    } else if (spec.kind === 'distillation' || item.itemModel === 'distillation_rig') {
      const distC = item.customTempC ?? spec.targetTempC ?? 78;
      if (!active) {
        if (target) {
          state.updateVesselParam(target.id, { heatPower: 0 });
        }
        numericValue = 25;
        statusText = 'Distillation rig standby (OFF)';
      } else if (target) {
        state.updateVesselParam(target.id, {
          temperatureK: Math.max(target.temperatureK, distC + 273.15),
          heatPower: Math.min(1, Math.max(0.4, distC / 140)),
        });
        numericValue = distC;
        statusText = `Distilling @ ${distC} °C (reflux)`;
      } else {
        numericValue = distC;
        statusText = `Distillation column running (${distC} °C)`;
      }
    } else if (spec.kind === 'kipp_generator' || item.itemModel === 'kipp_generator') {
      const gasId = spec.gasId ?? 'co2';
      const gasMolarMass = spec.gasMolarMass ?? 44.01;
      const buoyancyFactor = spec.buoyancyFactor ?? -0.7;
      const gasColor = spec.gasColor ?? '#cbd5e1';
      const gasLabel = gasId.toUpperCase().replace('2', '₂');
      if (target) {
        if (gasId === 'co2') {
          state.addReagent(target.id, 'h2co3', 0.008, [0, 0.85, 0], 0.2);
        }
        const sulfideMetal =
          gasId === 'h2s' &&
          ['cuso4', 'pb_no3_2', 'agno3', 'fecl3'].some((m) => (target.contents[m] ?? 0) > 1e-5);
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === target.id
              ? {
                  ...v,
                  ...(gasId === 'co2'
                    ? { pH: Math.max(4.2, Number((v.pH - 0.18).toFixed(2))) }
                    : {}),
                  ...(sulfideMetal
                    ? {
                        sedimentHeight: Math.min(0.28, v.sedimentHeight + 0.08),
                        sedimentColorHex: '#1e1b18',
                        plumes: [
                          ...v.plumes.slice(-6),
                          {
                            id: makeId('sulfide'),
                            originLocal: [0, 0.65, 0] as [number, number, number],
                            colorHex: '#1e1b18',
                            radius: 0.28,
                            intensity: 0.92,
                            ageSec: 0,
                            kind: 'precipitate_cloud' as const,
                          },
                        ],
                      }
                    : {}),
                  smokeEmissions: [
                    ...v.smokeEmissions.filter((e) => e.gasId !== gasId).slice(-2),
                    {
                      gasId,
                      rateMolPerSec: 0.07,
                      molarMass: gasMolarMass,
                      temperatureK: v.temperatureK,
                      colorHex: gasColor,
                      opacity: 0.34,
                      buoyancyFactor,
                    },
                  ],
                }
              : v
          ),
        }));
        numericValue = (item.numericValue ?? 0) + 12;
        statusText = sulfideMetal
          ? `H₂S → dark sulfide ppt (${numericValue} mL)`
          : `Bubbled ${gasLabel} (${numericValue} mL)`;
      } else {
        numericValue = (item.numericValue ?? 0) + 12;
        statusText = `Generating ${gasLabel} (${numericValue} mL staged)`;
      }
      active = true;
    } else if (item.itemModel === 'pipette_pump') {
      const stepMl = item.customVolumeMl ?? spec.stepMl ?? 2.5;
      const capMl = spec.capacityMl ?? 10;
      if (target) {
        const mode = item.pipetteMode ?? 'auto';
        if (mode === 'draw' || ((item.pipettePayload?.volumeMl ?? 0) <= 0.0001 && mode !== 'dispense')) {
          state.aspiratePipette(item.id, target.id, Math.min(capMl, item.customVolumeMl ?? 5.0));
        } else if ((item.pipettePayload?.volumeMl ?? 0) > 0.0001) {
          state.dispensePipette(item.id, target.id, stepMl);
        }
        return;
      }
      statusText = `${capMl} mL pipette gun ready (click any vessel or bottle)`;
      active = false;
    } else if (item.itemModel === 'ph_meter_console') {
      if (target) {
        const mv = Number((59.16 * (7 - target.pH)).toFixed(1));
        numericValue = Number(target.pH.toFixed(2));
        sampledColorHex = phToUniversalHex(target.pH);
        statusText = `pH ${numericValue.toFixed(2)} • ${mv >= 0 ? '+' : ''}${mv.toFixed(1)} mV`;
        active = true;
      } else {
        numericValue = undefined;
        statusText = 'Standby — click vessel or Measure';
        active = false;
      }
    } else if (item.itemModel === 'vortex_mixer') {
      const spinRpm = item.customRpm ?? 2800;
      if (active) {
        if (target) {
          state.updateVesselParam(target.id, { stirRpm: Math.min(1200, Math.round(spinRpm * 0.45)) });
          set((s) => ({
            vessels: s.vessels.map((v) =>
              v.id === target.id
                ? {
                    ...v,
                    plumes: v.plumes.map((p) => ({
                      ...p,
                      radius: Math.min(2.3, p.radius + 0.35),
                    })),
                  }
                : v
            ),
          }));
        }
        numericValue = spinRpm;
        statusText = target ? `Vortexing ${spinRpm} RPM` : `Vortex pad spinning (${spinRpm} RPM)`;
      } else {
        if (target) {
          state.updateVesselParam(target.id, { stirRpm: 0 });
        }
        numericValue = 0;
        statusText = 'Standby (0 RPM)';
      }
    } else if (item.itemModel === 'conductivity_meter') {
      if (target) {
        const condMsCm = Number(
          computeSolutionConductivityMsCm(
            target.contents,
            target.volumeMl,
            target.temperatureK
          ).toFixed(2)
        );
        numericValue = condMsCm;
        const cls =
          condMsCm >= 10
            ? 'Strong'
            : condMsCm >= 0.5
              ? 'Weak'
              : 'Nonelectrolyte';
        statusText = `${condMsCm.toFixed(2)} mS/cm • ${cls}`;
        active = true;
      } else {
        numericValue = undefined;
        statusText = 'Standby — click vessel or Measure';
        active = false;
      }
    } else if (item.itemModel === 'heating_mantle') {
      const mantleTempC = item.customTempC ?? 220;
      numericValue = active ? mantleTempC : 22;
      if (active && target) {
        state.updateVesselParam(target.id, {
          temperatureK: Math.max(target.temperatureK, Math.min(mantleTempC + 273.15, target.temperatureK + 45)),
          heatPower: Math.min(1, mantleTempC / 260),
        });
      } else if (!active && target) {
        state.updateVesselParam(target.id, { heatPower: 0 });
      }
      statusText = active ? `Heating Mantle ${mantleTempC} °C (active)` : 'Standby (22 °C)';
    } else if (item.itemModel === 'vacuum_pump') {
      const buchner = state.benchItems.find((it) => it.itemModel === 'buchner_funnel');
      if (active) {
        if (target) {
          const beforeCount = state.solidParticles.filter(
            (sp) => sp.vesselId === target.id && sp.kind === 'floc'
          ).length;
          const sedDrop = buchner ? 0.24 : 0.14;
          set((s) => ({
            solidParticles: s.solidParticles.filter(
              (sp) => !(sp.vesselId === target.id && sp.kind === 'floc')
            ),
            vessels: s.vessels.map((v) =>
              v.id === target.id
                ? { ...v, sedimentHeight: Math.max(0, Number((v.sedimentHeight - sedDrop).toFixed(3))) }
                : v
            ),
          }));
          numericValue = beforeCount;
          if (buchner) {
            statusText =
              beforeCount > 0
                ? `Vacuum (-85 kPa) filtered ${beforeCount} flocs`
                : 'Vacuum (-85 kPa) • Clear filtrate';
            partnerUpdates.set(buchner.id, {
              active: true,
              numericValue: beforeCount,
              sampledColorHex: target.sedimentColorHex,
              statusText:
                beforeCount > 0
                  ? `Vacuum filtered (-85 kPa) ${beforeCount} flocs → cake`
                  : 'Vacuum ready (-85 kPa) • Clear filtrate',
            });
          } else {
            statusText =
              beforeCount > 0
                ? `Filtered ${beforeCount} flocs • Clear filtrate`
                : 'Vacuum running (-85 kPa)';
          }
        } else {
          numericValue = -85;
          statusText = buchner
            ? 'Vacuum running (-85 kPa) w/ Büchner Funnel'
            : 'Vacuum running (-85 kPa)';
          if (buchner) {
            partnerUpdates.set(buchner.id, {
              active: true,
              statusText: 'Vacuum line active (-85 kPa)',
            });
          }
        }
      } else {
        numericValue = 0;
        statusText = 'Pump stopped (101 kPa)';
      }
    }

    set((s) => ({
      benchItems: s.benchItems.map((it) => {
        if (it.id === id) {
          return {
            ...it,
            active,
            statusText,
            sampledColorHex,
            numericValue,
            lastUsedAt: Date.now(),
          };
        }
        const pPatch = partnerUpdates.get(it.id);
        return pPatch ? { ...it, ...pPatch, lastUsedAt: Date.now() } : it;
      }),
      lastEvents: [
        ...s.lastEvents.slice(-24),
        { t: s.simulationTime, vesselId: id, tag: `${item.name}: ${statusText}`, severity: 'info' },
      ],
    }));
  },

  setBurner: (patch) =>
    set((s) => {
      const wasEnabled = s.burner.enabled;
      const oldPos = s.burner.position;
      const nextBurner = { ...s.burner, ...patch };
      if (!wasEnabled && nextBurner.enabled) {
        soundEngine.playLighterIgnite();
      }
      // ANTI-FLOATING & ANTI-INTERSECTION: turning OFF the burner drops any tripod-supported
      // vessel (not clamped on retort stand) ONLY when `<BunsenBurner3D />` actually hides.
      // If the burner mesh stays rendered (e.g. 3D toolbar selected or under Retort Stand),
      // keep the vessel cleanly seated on the tripod gauze so it never clips into the barrel!
      if (patch.enabled === false) {
        const remainsVisible = isBurnerActiveWithoutAttachment({
          burner: nextBurner,
          equipment: s.equipment,
          selectedEquipment: s.selectedEquipment,
          retortStand: s.retortStand,
        });
        if (remainsVisible) {
          return { burner: nextBurner };
        }
        const nextVessels = s.vessels.map((v) => {
          if (v.shattered || v.id === s.retortStand.mountedVesselId) return v;
          const wasOnTripod =
            v.id === s.burner.attachedVesselId ||
            (Math.hypot(v.position[0] - oldPos[0], v.position[2] - oldPos[2]) < 0.145 &&
              v.position[1] > BENCH_TOP_Y + 0.1);
          if (!wasOnTripod) return v;
          const surfaceY = v.position[0] > 0.465 && v.position[2] < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
          return {
            ...v,
            position: [v.position[0], surfaceY, v.position[2]] as [number, number, number],
          };
        });
        return {
          burner: { ...nextBurner, attachedVesselId: null },
          vessels: nextVessels,
        };
      }
      if (!patch.position) {
        return { burner: nextBurner };
      }
      // Snap cleanly under the visible Retort Stand if dragged within 0.14 m of it!
      if (
        s.retortStand.visible &&
        Math.hypot(
          nextBurner.position[0] - s.retortStand.position[0],
          nextBurner.position[2] - s.retortStand.position[2]
        ) < 0.14
      ) {
        // Drop any vessel that was resting on the old tripod spot before snapping under stand
        const nextVessels = s.vessels.map((v) => {
          if (v.shattered || v.id === s.retortStand.mountedVesselId) return v;
          const leftBehind =
            Math.hypot(v.position[0] - oldPos[0], v.position[2] - oldPos[2]) < 0.145 &&
            Math.hypot(v.position[0] - s.retortStand.position[0], v.position[2] - s.retortStand.position[2]) >= 0.14 &&
            v.position[1] > BENCH_TOP_Y + 0.1;
          if (!leftBehind) return v;
          return { ...v, position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number] };
        });
        return {
          burner: {
            ...nextBurner,
            position: [...s.retortStand.position] as [number, number, number],
            attachedVesselId: s.retortStand.mountedVesselId,
          },
          retortStand: { ...s.retortStand, underStandHeat: 'burner' },
          lighter:
            s.retortStand.underStandHeat === 'lighter'
              ? { ...s.lighter, enabled: false, targetVesselId: null }
              : s.lighter,
          vessels: nextVessels,
        };
      }
      // If burner moves under any bench-level vessel (< 0.135 m), elevate that vessel cleanly onto the tripod gauze;
      // and drop any vessel left behind at the old burner position so it NEVER floats!
      let nextAttached: string | null = null;
      const nextVessels = s.vessels.map((v) => {
        if (v.shattered || v.id === s.retortStand.mountedVesselId) return v;
        const dist = Math.hypot(
          v.position[0] - nextBurner.position[0],
          v.position[2] - nextBurner.position[2]
        );
        if (dist < 0.135) {
          nextAttached = v.id;
          return {
            ...v,
            position: [
              nextBurner.position[0],
              BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
              nextBurner.position[2],
            ] as [number, number, number],
            inFumeHood: false,
          };
        }
        const leftOnOldTripod =
          (v.id === s.burner.attachedVesselId ||
            Math.hypot(v.position[0] - oldPos[0], v.position[2] - oldPos[2]) < 0.145) &&
          v.position[1] > BENCH_TOP_Y + 0.1;
        if (leftOnOldTripod) {
          const surfaceY = v.position[0] > 0.465 && v.position[2] < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
          return {
            ...v,
            position: [v.position[0], surfaceY, v.position[2]] as [number, number, number],
          };
        }
        return v;
      });
      const movedAwayFromStand =
        s.retortStand.underStandHeat === 'burner' &&
        Math.hypot(
          nextBurner.position[0] - s.retortStand.position[0],
          nextBurner.position[2] - s.retortStand.position[2]
        ) >= 0.14;
      return {
        burner: { ...nextBurner, attachedVesselId: nextAttached },
        retortStand: movedAwayFromStand
          ? { ...s.retortStand, underStandHeat: 'none' }
          : s.retortStand,
        vessels: nextVessels,
      };
    }),
  setHotplate: (patch) =>
    set((s) => {
      const nextHp = { ...s.hotplate, ...patch };
      const stillVisible = isHotplateVisible({
        hotplate: nextHp,
        equipment: s.equipment,
        selectedEquipment: s.selectedEquipment,
      });
      const disabling = patch.enabled === false;
      const nextVessels = s.vessels.map((v) => {
        if (
          v.shattered ||
          v.id === s.retortStand.mountedVesselId ||
          v.id === s.burner.attachedVesselId
        ) {
          return v;
        }
        const onPlate =
          Math.hypot(v.position[0] - nextHp.position[0], v.position[2] - nextHp.position[2]) <
          HOTPLATE_HEAT_RADIUS;
        if (!onPlate) return v;
        if (disabling) {
          // Only drop to BENCH_TOP_Y when the hotplate mesh actually hides; if it remains visible
          // (cooling ceramic plate > 302 K or selected toolbar open), keep the vessel seated ON TOP!
          if (!stillVisible && v.position[1] > BENCH_TOP_Y + 0.01 && v.position[1] < BENCH_TOP_Y + 0.09) {
            return {
              ...v,
              position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number],
              stirRpm: 0,
              heatPower: 0,
            };
          }
          return {
            ...v,
            position:
              stillVisible && Math.abs(v.position[1] - BENCH_TOP_Y) < 0.015
                ? ([v.position[0], BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT, v.position[2]] as [number, number, number])
                : v.position,
            stirRpm: 0,
            heatPower: 0,
          };
        }
        return {
          ...v,
          position:
            stillVisible && Math.abs(v.position[1] - BENCH_TOP_Y) < 0.015
              ? ([v.position[0], BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT, v.position[2]] as [number, number, number])
              : v.position,
          stirRpm: nextHp.enabled ? nextHp.stirRpm : 0,
        };
      });
      return {
        hotplate: stillVisible ? nextHp : { ...nextHp, vesselId: null },
        vessels: nextVessels,
      };
    }),
  setLighter: (patch) =>
    set((s) => {
      if (!s.lighter.enabled && patch.enabled) {
        soundEngine.playLighterIgnite();
      }
      return {
        lighter: { ...s.lighter, ...patch },
      };
    }),
  placeVesselOnHotplate: (vesselId) =>
    set((s) => {
      const target = s.vessels.find((v) => v.id === vesselId);
      if (!target || target.shattered) return s;
      const hpPos: [number, number, number] = [
        s.hotplate.position[0],
        BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
        s.hotplate.position[2],
      ];
      return {
        standMountedVesselId:
          s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
        retortStand:
          s.retortStand.mountedVesselId === vesselId
            ? { ...s.retortStand, mountedVesselId: null }
            : s.retortStand,
        hotplate: { ...s.hotplate, enabled: true, vesselId },
        burner:
          s.burner.attachedVesselId === vesselId
            ? { ...s.burner, attachedVesselId: null }
            : s.burner,
        balance:
          s.balance.vesselId === vesselId
            ? { ...s.balance, vesselId: null }
            : s.balance,
        lighter:
          s.lighter.targetVesselId === vesselId
            ? { ...s.lighter, enabled: false, targetVesselId: null }
            : s.lighter,
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (!it.rackedVesselIds?.includes(vesselId)) return it;
          const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
          const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          return {
            ...it,
            rackedVesselIds: rem,
            statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
          };
        }),
        vessels: s.vessels.map((v) =>
          v.id === vesselId
            ? { ...v, position: hpPos, stirRpm: s.hotplate.stirRpm, inFumeHood: false }
            : v
        ),
      };
    }),
  placeVesselOverBurner: (vesselId) =>
    set((s) => {
      const target = s.vessels.find((v) => v.id === vesselId);
      if (!target || target.shattered) return s;
      const burnerAbove: [number, number, number] = [
        s.burner.position[0],
        BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
        s.burner.position[2],
      ];
      return {
        standMountedVesselId:
          s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
        retortStand:
          s.retortStand.mountedVesselId === vesselId
            ? { ...s.retortStand, mountedVesselId: null }
            : s.retortStand,
        burner: { ...s.burner, enabled: true, attachedVesselId: vesselId },
        hotplate:
          s.hotplate.vesselId === vesselId
            ? { ...s.hotplate, vesselId: null }
            : s.hotplate,
        lighter:
          s.lighter.targetVesselId === vesselId
            ? { ...s.lighter, enabled: false, targetVesselId: null }
            : s.lighter,
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (!it.rackedVesselIds?.includes(vesselId)) return it;
          const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
          const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          return {
            ...it,
            rackedVesselIds: rem,
            statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
          };
        }),
        vessels: s.vessels.map((v) =>
          v.id === vesselId
            ? { ...v, position: burnerAbove, inFumeHood: false }
            : v
        ),
      };
    }),
  moveVesselOffHeat: (vesselId) =>
    set((s) => {
      const target = s.vessels.find((v) => v.id === vesselId);
      if (!target) return s;
      const obstacles = [
        { x: s.hotplate.position[0], z: s.hotplate.position[2], r: HOTPLATE_HEAT_RADIUS + 0.04 },
        { x: s.burner.position[0], z: s.burner.position[2], r: BURNER_HEAT_RADIUS + 0.04 },
        ...s.vessels
          .filter((v) => v.id !== vesselId)
          .map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) + 0.02 })),
        ...s.benchItems.map((it) => ({
          x: it.position[0],
          z: it.position[2],
          r: it.itemModel === 'ice_bath' ? ICE_BATH_RADIUS + 0.04 : 0.075,
        })),
      ];
      const safePos = resolveSafeBenchPos(-0.08, 0.16, estimateVesselRadius(target.capacityMl), obstacles, false);
      return {
        standMountedVesselId:
          s.standMountedVesselId === vesselId ? null : s.standMountedVesselId,
        retortStand:
          s.retortStand.mountedVesselId === vesselId
            ? { ...s.retortStand, mountedVesselId: null }
            : s.retortStand,
        hotplate:
          s.hotplate.vesselId === vesselId
            ? { ...s.hotplate, vesselId: null }
            : s.hotplate,
        burner:
          s.burner.attachedVesselId === vesselId
            ? { ...s.burner, attachedVesselId: null }
            : s.burner,
        balance:
          s.balance.vesselId === vesselId
            ? { ...s.balance, vesselId: null }
            : s.balance,
        lighter:
          s.lighter.targetVesselId === vesselId
            ? { ...s.lighter, enabled: false, targetVesselId: null }
            : s.lighter,
        activePour:
          s.activePour?.sourceId === vesselId || s.activePour?.targetId === vesselId
            ? null
            : s.activePour,
        activePipetteAction:
          s.activePipetteAction?.targetVesselId === vesselId
            ? null
            : s.activePipetteAction,
        benchItems: s.benchItems.map((it) => {
          if (!it.rackedVesselIds?.includes(vesselId)) return it;
          const rem = it.rackedVesselIds.filter((rid) => rid !== vesselId);
          const rsp = resolveToolBehavior(it.toolId, it.name, it.itemModel);
          return {
            ...it,
            rackedVesselIds: rem,
            statusText: `${rem.length}/${rsp.slotCount ?? 6} tubes seated`,
          };
        }),
        vessels: s.vessels.map((v) =>
          v.id === vesselId
            ? { ...v, position: safePos, heatPower: 0, stirRpm: 0, inFumeHood: false }
            : v
        ),
      };
    }),
  setBurette: (patch) => set((s) => ({ burette: { ...s.burette, ...patch } })),
  setSmokeGenerator: (patch) =>
    set((s) => ({ smokeGenerator: { ...s.smokeGenerator, ...patch } })),
  setLaserPointer: (patch) =>
    set((s) => {
      if (patch.enabled !== undefined && patch.enabled !== s.laserPointer.enabled) {
        soundEngine.playLaserToggle(patch.enabled);
      }
      return { laserPointer: { ...s.laserPointer, ...patch } };
    }),
  setBalance: (patch) =>
    set((s) => {
      const disabling = patch.enabled === false;
      const bp = s.balance.position;
      // ANTI-FLOATING: turning OFF the analytical balance drops any vessels/items on its pan onto BENCH_TOP_Y!
      const nextVessels = disabling
        ? s.vessels.map((v) =>
            !v.shattered &&
            v.id !== s.retortStand.mountedVesselId &&
            Math.hypot(v.position[0] - bp[0], v.position[2] - bp[2]) < 0.115 &&
            v.position[1] > BENCH_TOP_Y + 0.01 &&
            v.position[1] < BENCH_TOP_Y + 0.11
              ? { ...v, position: [v.position[0], BENCH_TOP_Y, v.position[2]] as [number, number, number] }
              : v
          )
        : s.vessels;
      const nextItems = disabling
        ? s.benchItems.map((it) =>
            Math.hypot(it.position[0] - bp[0], it.position[2] - bp[2]) < 0.115 &&
            it.position[1] > BENCH_TOP_Y + 0.01 &&
            it.position[1] < BENCH_TOP_Y + 0.11
              ? { ...it, position: [it.position[0], BENCH_TOP_Y, it.position[2]] as [number, number, number] }
              : it
          )
        : s.benchItems;
      const nextStaged = disabling
        ? s.stagedReagents.map((b) =>
            b.id !== s.retortStand.mountedBottleId &&
            Math.hypot(b.position[0] - bp[0], b.position[2] - bp[2]) < 0.115 &&
            b.position[1] > BENCH_TOP_Y + 0.01 &&
            b.position[1] < BENCH_TOP_Y + 0.11
              ? { ...b, position: [b.position[0], BENCH_TOP_Y, b.position[2]] as [number, number, number] }
              : b
          )
        : s.stagedReagents;
      return {
        balance: {
          ...s.balance,
          ...patch,
          ...(disabling && patch.taredOffsetG === undefined
            ? { taredOffsetG: 0, vesselId: null }
            : {}),
        },
        vessels: nextVessels,
        benchItems: nextItems,
        stagedReagents: nextStaged,
        stagedReagent: disabling
          ? (nextStaged.find((b) => b.id === s.activeStagedReagentId) ?? s.stagedReagent)
          : s.stagedReagent,
      };
    }),
  moveBalance: (pos) =>
    set((s) => {
      const oldPos = s.balance.position;
      const nx = Number.isFinite(pos[0]) ? Math.max(-1.16, Math.min(0.32, pos[0])) : oldPos[0];
      const nz = Number.isFinite(pos[2]) ? Math.max(-0.34, Math.min(0.38, pos[2])) : oldPos[2];
      const nextPos: [number, number, number] = [Number(nx.toFixed(4)), BENCH_TOP_Y, Number(nz.toFixed(4))];
      const dx = nextPos[0] - oldPos[0];
      const dz = nextPos[2] - oldPos[2];
      return {
        balance: { ...s.balance, enabled: true, position: nextPos },
        vessels: s.vessels.map((v) =>
          Math.hypot(v.position[0] - oldPos[0], v.position[2] - oldPos[2]) < 0.10 && v.position[1] < BENCH_TOP_Y + 0.10
            ? { ...v, position: [Number((v.position[0] + dx).toFixed(4)), BENCH_TOP_Y + 0.056, Number((v.position[2] + dz).toFixed(4))] as [number, number, number] }
            : v
        ),
        benchItems: s.benchItems.map((it) =>
          Math.hypot(it.position[0] - oldPos[0], it.position[2] - oldPos[2]) < 0.10 && it.position[1] < BENCH_TOP_Y + 0.10
            ? { ...it, position: [Number((it.position[0] + dx).toFixed(4)), BENCH_TOP_Y + 0.056, Number((it.position[2] + dz).toFixed(4))] as [number, number, number] }
            : it
        ),
      };
    }),
  tareBalance: () =>
    set((s) => {
      soundEngine.playBalanceBeep();
      return {
        balance: { ...s.balance, taredOffsetG: computeBalanceGrossMassG(s) },
      };
    }),
  moveHotplate: (pos) =>
    set((s) => {
      const oldPos = s.hotplate.position;
      const nx = Number.isFinite(pos[0]) ? Math.max(-1.14, Math.min(0.28, pos[0])) : oldPos[0];
      const nz = Number.isFinite(pos[2]) ? Math.max(-0.34, Math.min(0.38, pos[2])) : oldPos[2];
      const nextPos: [number, number, number] = [Number(nx.toFixed(4)), BENCH_TOP_Y, Number(nz.toFixed(4))];
      const dx = nextPos[0] - oldPos[0];
      const dz = nextPos[2] - oldPos[2];
      const plateTopY = BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT;

      const carriedIds = new Set<string>(
        s.vessels
          .filter(
            (v) =>
              !v.shattered &&
              v.id !== s.retortStand.mountedVesselId &&
              v.id !== s.burner.attachedVesselId &&
              v.id !== s.balance.vesselId &&
              Math.hypot(v.position[0] - oldPos[0], v.position[2] - oldPos[2]) < HOTPLATE_HEAT_RADIUS &&
              Math.abs(v.position[1] - plateTopY) < 0.025
          )
          .map((v) => v.id)
      );

      const nextVessels = s.vessels.map((v) => {
        if (carriedIds.has(v.id)) {
          return {
            ...v,
            position: [
              Number((v.position[0] + dx).toFixed(4)),
              plateTopY,
              Number((v.position[2] + dz).toFixed(4)),
            ] as [number, number, number],
            inFumeHood: false,
          };
        }
        // If we are carrying vessel(s) onto a spot where another bench-level vessel already sits,
        // nudge the stationary vessel cleanly outside the hotplate chassis instead of merging them!
        if (
          carriedIds.size > 0 &&
          !v.shattered &&
          v.id !== s.retortStand.mountedVesselId &&
          v.id !== s.burner.attachedVesselId &&
          Math.abs(v.position[1] - BENCH_TOP_Y) < 0.02 &&
          Math.hypot(v.position[0] - nextPos[0], v.position[2] - nextPos[2]) < HOTPLATE_HEAT_RADIUS + estimateVesselRadius(v.capacityMl)
        ) {
          const obstacles: BenchObstacle[] = [
            { x: nextPos[0], z: nextPos[2], r: 0.135 },
            ...collectBuiltInEquipmentObstacles(s, { equipment: 'hotplate' }),
            ...s.vessels
              .filter((other) => other.id !== v.id && !carriedIds.has(other.id))
              .map((other) => ({ x: other.position[0], z: other.position[2], r: estimateVesselRadius(other.capacityMl) })),
          ];
          const safePos = resolveSafeBenchPos(
            v.position[0],
            v.position[2],
            estimateVesselRadius(v.capacityMl),
            obstacles,
            true
          );
          return {
            ...v,
            position: safePos,
            inFumeHood: safePos[0] > 0.465 && safePos[2] < 0.22,
          };
        }
        return v;
      });

      return {
        hotplate: { ...s.hotplate, position: nextPos },
        vessels: nextVessels,
      };
    }),
  moveSmokeGenerator: (pos) =>
    set((s) => {
      const nx = Number.isFinite(pos[0]) ? Math.max(-1.12, Math.min(1.12, pos[0])) : s.smokeGenerator.position[0];
      const nz = Number.isFinite(pos[2]) ? Math.max(-0.34, Math.min(0.38, pos[2])) : s.smokeGenerator.position[2];
      const inHood = nx > 0.465 && nz < 0.22;
      return {
        smokeGenerator: {
          ...s.smokeGenerator,
          position: [Number(nx.toFixed(4)), inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y, Number(nz.toFixed(4))],
        },
      };
    }),
  moveLaserPointer: (origin) =>
    set((s) => {
      const nx = Number.isFinite(origin[0]) ? Math.max(-1.16, Math.min(0.32, origin[0])) : s.laserPointer.origin[0];
      const nz = Number.isFinite(origin[2]) ? Math.max(-0.32, Math.min(0.42, origin[2])) : s.laserPointer.origin[2];
      const ny = BENCH_TOP_Y + 0.11;
      const dx = nx - s.laserPointer.origin[0];
      const dz = nz - s.laserPointer.origin[2];
      return {
        laserPointer: {
          ...s.laserPointer,
          origin: [Number(nx.toFixed(4)), ny, Number(nz.toFixed(4))],
          target: [Number((s.laserPointer.target[0] + dx).toFixed(4)), ny, Number((s.laserPointer.target[2] + dz).toFixed(4))],
        },
      };
    }),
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
    set((s) => {
      const standPos = s.retortStand.position;
      return {
        retortStand: mounted ? { ...s.retortStand, visible: true } : s.retortStand,
        burette: {
          ...s.burette,
          visible: true,
          mountedOnStand: mounted,
          position: mounted
            ? ([standPos[0], standPos[1], standPos[2]] as [number, number, number])
            : (position ?? [standPos[0] + 0.28, BENCH_TOP_Y, standPos[2] + 0.2]),
        },
      };
    }),

  setRetortStandVisible: (visible) =>
    set((s) => {
      if (visible) {
        return { retortStand: { ...s.retortStand, visible: true } };
      }
      // ANTI-FLOATING: hiding the Retort Stand cleanly lowers ALL clamped vessels, bottles, bench items & burette onto the bench!
      const sp = s.retortStand.position;
      const mountedVid = s.retortStand.mountedVesselId ?? s.standMountedVesselId;
      const mountedBid = s.retortStand.mountedBottleId;
      const mountedItemSet = new Set(s.retortStand.mountedBenchItemIds);
      const surfaceAt = (x: number, z: number) =>
        x > 0.465 && z < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;

      const nextVessels = mountedVid
        ? s.vessels.map((v) =>
            v.id === mountedVid
              ? {
                  ...v,
                  position: [v.position[0], surfaceAt(v.position[0], v.position[2]), v.position[2]] as [number, number, number],
                }
              : v
          )
        : s.vessels;
      const nextStaged = mountedBid
        ? s.stagedReagents.map((b) =>
            b.id === mountedBid
              ? {
                  ...b,
                  position: [b.position[0], surfaceAt(b.position[0], b.position[2]), b.position[2]] as [number, number, number],
                }
              : b
          )
        : s.stagedReagents;
      const nextItems =
        mountedItemSet.size > 0
          ? s.benchItems.map((it) =>
              mountedItemSet.has(it.id)
                ? {
                    ...it,
                    position: [it.position[0], surfaceAt(it.position[0], it.position[2]), it.position[2]] as [number, number, number],
                  }
                : it
            )
          : s.benchItems;

      const keepBurnerActive = isBurnerActiveWithoutAttachment({
        burner: s.burner,
        equipment: s.equipment,
        selectedEquipment: s.selectedEquipment,
        retortStand: { underStandHeat: 'none' },
      });

      return {
        standMountedVesselId: null,
        retortStand: {
          ...s.retortStand,
          visible: false,
          mountedVesselId: null,
          mountedBottleId: null,
          mountedBenchItemIds: [],
          underStandHeat: 'none',
        },
        ...(s.retortStand.underStandHeat === 'burner' && !keepBurnerActive
          ? { burner: { ...s.burner, attachedVesselId: null } }
          : {}),
        burette: s.burette.mountedOnStand
          ? {
              ...s.burette,
              visible: false,
              mountedOnStand: false,
              dropping: false,
              stopcockOpen: 0,
              flowMode: 'closed',
              position: [sp[0] + 0.24, BENCH_TOP_Y, sp[2] + 0.16] as [number, number, number],
            }
          : s.burette,
        vessels: nextVessels,
        stagedReagents: nextStaged,
        stagedReagent:
          mountedBid && s.activeStagedReagentId === mountedBid
            ? (nextStaged.find((b) => b.id === mountedBid) ?? s.stagedReagent)
            : s.stagedReagent,
        benchItems: nextItems,
      };
    }),

  moveRetortStand: (position) =>
    set((s) => {
      const oldPos = s.retortStand.position;
      let nx = Number.isFinite(position[0]) ? Math.max(-1.18, Math.min(1.12, position[0])) : oldPos[0];
      const nz = Number.isFinite(position[2]) ? Math.max(-0.36, Math.min(0.40, position[2])) : oldPos[2];
      // Avoid fume-hood left divider wall [0.365, 0.465] when z < 0.24
      if (nz < 0.24 && nx > 0.365 && nx < 0.465) {
        nx = nx < 0.415 ? 0.35 : 0.48;
      }
      const inHood = nx > 0.465 && nz < 0.22;
      const ny = inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
      const nextStandPos: [number, number, number] = [
        Number(nx.toFixed(4)),
        ny,
        Number(nz.toFixed(4)),
      ];
      const dx = nextStandPos[0] - oldPos[0];
      const dy = nextStandPos[1] - oldPos[1];
      const dz = nextStandPos[2] - oldPos[2];
      const elevatedY = nextStandPos[1] + s.retortStand.ringHeight;

      const mountedVesselId = s.retortStand.mountedVesselId;
      const mountedBottleId = s.retortStand.mountedBottleId;
      const mountedItems = s.retortStand.mountedBenchItemIds;
      const burnerUnderOldStand =
        s.retortStand.underStandHeat === 'burner' ||
        Math.hypot(s.burner.position[0] - oldPos[0], s.burner.position[2] - oldPos[2]) < 0.14;

      const nextStaged = mountedBottleId
        ? s.stagedReagents.map((b) =>
            b.id === mountedBottleId
              ? { ...b, position: [nextStandPos[0], elevatedY, nextStandPos[2]] as [number, number, number] }
              : b
          )
        : s.stagedReagents;

      return {
        retortStand: {
          ...s.retortStand,
          visible: true,
          position: nextStandPos,
        },
        burette: s.burette.mountedOnStand
          ? { ...s.burette, position: [...nextStandPos] as [number, number, number] }
          : s.burette,
        vessels: mountedVesselId
          ? s.vessels.map((v) =>
              v.id === mountedVesselId
                ? {
                    ...v,
                    position: [nextStandPos[0], elevatedY, nextStandPos[2]] as [number, number, number],
                    inFumeHood: inHood,
                  }
                : v
            )
          : s.vessels,
        stagedReagents: nextStaged,
        stagedReagent:
          mountedBottleId && s.activeStagedReagentId === mountedBottleId
            ? (nextStaged.find((b) => b.id === mountedBottleId) ?? s.stagedReagent)
            : s.stagedReagent,
        benchItems:
          mountedItems.length > 0
            ? s.benchItems.map((it) =>
                mountedItems.includes(it.id)
                  ? {
                      ...it,
                      position: [
                        Number((it.position[0] + dx).toFixed(4)),
                        Number((it.position[1] + dy).toFixed(4)),
                        Number((it.position[2] + dz).toFixed(4)),
                      ] as [number, number, number],
                    }
                  : it
              )
            : s.benchItems,
        probes:
          s.probes.thermometer && mountedVesselId && s.probes.thermometerVesselId === mountedVesselId
            ? {
                ...s.probes,
                thermometerPos: [nextStandPos[0], elevatedY + 0.08, nextStandPos[2]] as [number, number, number],
              }
            : s.probes,
        burner: burnerUnderOldStand
          ? { ...s.burner, position: [...nextStandPos] as [number, number, number] }
          : s.burner,
      };
    }),

  setRetortStandHeight: (heightM) =>
    set((s) => {
      const clamped = Number(Math.max(0.145, Math.min(0.340, Number.isFinite(heightM) ? heightM : STAND_RING_HEIGHT_OFFSET)).toFixed(3));
      const oldY = s.retortStand.position[1] + s.retortStand.ringHeight;
      const newY = s.retortStand.position[1] + clamped;
      const dy = newY - oldY;
      const mountedVesselId = s.retortStand.mountedVesselId;
      const mountedBottleId = s.retortStand.mountedBottleId;
      const mountedItems = s.retortStand.mountedBenchItemIds;
      const nextStaged = mountedBottleId
        ? s.stagedReagents.map((b) =>
            b.id === mountedBottleId
              ? { ...b, position: [b.position[0], newY, b.position[2]] as [number, number, number] }
              : b
          )
        : s.stagedReagents;
      return {
        retortStand: { ...s.retortStand, ringHeight: clamped },
        vessels: mountedVesselId
          ? s.vessels.map((v) =>
              v.id === mountedVesselId
                ? { ...v, position: [v.position[0], newY, v.position[2]] as [number, number, number] }
                : v
            )
          : s.vessels,
        stagedReagents: nextStaged,
        stagedReagent:
          mountedBottleId && s.activeStagedReagentId === mountedBottleId
            ? (nextStaged.find((b) => b.id === mountedBottleId) ?? s.stagedReagent)
            : s.stagedReagent,
        benchItems:
          mountedItems.length > 0
            ? s.benchItems.map((it) =>
                mountedItems.includes(it.id) && Math.abs(it.position[1] - oldY) < 0.03
                  ? { ...it, position: [it.position[0], newY, it.position[2]] as [number, number, number] }
                  : it
              )
            : s.benchItems,
        probes:
          mountedVesselId && s.probes.thermometerVesselId === mountedVesselId
            ? {
                ...s.probes,
                thermometerPos: [
                  s.probes.thermometerPos[0],
                  Number((s.probes.thermometerPos[1] + dy).toFixed(4)),
                  s.probes.thermometerPos[2],
                ] as [number, number, number],
              }
            : s.probes,
      };
    }),

  mountVesselOnStand: (vesselId) =>
    set((s) => {
      const standPos = s.retortStand.position;
      if (vesselId) {
        const target = s.vessels.find((v) => v.id === vesselId);
        if (!target || target.shattered) return s;
        const prevBottleId = s.retortStand.mountedBottleId;
        const nextStaged = prevBottleId
          ? s.stagedReagents.map((b) =>
              b.id === prevBottleId
                ? { ...b, position: [standPos[0] + 0.2, BENCH_TOP_Y, standPos[2]] as [number, number, number] }
                : b
            )
          : s.stagedReagents;
        return {
          standMountedVesselId: vesselId,
          retortStand: {
            ...s.retortStand,
            visible: true,
            mountedVesselId: vesselId,
            mountedBottleId: null,
          },
          burner:
            s.retortStand.underStandHeat === 'burner'
              ? { ...s.burner, attachedVesselId: vesselId }
              : s.burner,
          lighter:
            s.retortStand.underStandHeat === 'lighter'
              ? { ...s.lighter, enabled: true, targetVesselId: vesselId }
              : s.lighter,
          stagedReagents: nextStaged,
          stagedReagent:
            prevBottleId && s.activeStagedReagentId === prevBottleId
              ? (nextStaged.find((b) => b.id === prevBottleId) ?? s.stagedReagent)
              : s.stagedReagent,
          vessels: s.vessels.map((v) =>
            v.id === vesselId
              ? {
                  ...v,
                  position: [
                    standPos[0],
                    standPos[1] + s.retortStand.ringHeight,
                    standPos[2],
                  ] as [number, number, number],
                }
              : v
          ),
        };
      }
      // Unmounting: gently lower vessel back onto the benchtop next to the stand
      const prevId = s.retortStand.mountedVesselId ?? s.standMountedVesselId;
      const prevVessel = prevId ? s.vessels.find((v) => v.id === prevId) : undefined;
      const safeDropPos = prevVessel
        ? resolveSafeBenchPos(
            standPos[0] + 0.18,
            standPos[2],
            estimateVesselRadius(prevVessel.capacityMl),
            [
              { x: standPos[0], z: standPos[2], r: 0.09 },
              ...s.vessels
                .filter((v) => v.id !== prevId)
                .map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
            ],
            true
          )
        : null;
      return {
        standMountedVesselId: null,
        retortStand: { ...s.retortStand, mountedVesselId: null },
        vessels:
          prevId && safeDropPos
            ? s.vessels.map((v) => (v.id === prevId ? { ...v, position: safeDropPos } : v))
            : s.vessels,
      };
    }),

  mountBottleOnStand: (bottleId) =>
    set((s) => {
      const standPos = s.retortStand.position;
      if (bottleId) {
        const bottle = s.stagedReagents.find((b) => b.id === bottleId);
        if (!bottle) return s;
        const elevatedPos: [number, number, number] = [
          standPos[0],
          standPos[1] + s.retortStand.ringHeight,
          standPos[2],
        ];
        const prevVesselId = s.retortStand.mountedVesselId;
        const nextStaged = s.stagedReagents.map((b) =>
          b.id === bottleId ? { ...b, position: elevatedPos } : b
        );
        return {
          standMountedVesselId: null,
          retortStand: {
            ...s.retortStand,
            visible: true,
            mountedVesselId: null,
            mountedBottleId: bottleId,
          },
          vessels: prevVesselId
            ? s.vessels.map((v) =>
                v.id === prevVesselId
                  ? { ...v, position: [standPos[0] + 0.2, BENCH_TOP_Y, standPos[2]] as [number, number, number] }
                  : v
              )
            : s.vessels,
          stagedReagents: nextStaged,
          stagedReagent:
            s.activeStagedReagentId === bottleId
              ? (nextStaged.find((b) => b.id === bottleId) ?? s.stagedReagent)
              : s.stagedReagent,
        };
      }
      const prevBottleId = s.retortStand.mountedBottleId;
      const benchPos: [number, number, number] = [standPos[0] + 0.18, BENCH_TOP_Y, standPos[2] + 0.04];
      const nextStaged = prevBottleId
        ? s.stagedReagents.map((b) => (b.id === prevBottleId ? { ...b, position: benchPos } : b))
        : s.stagedReagents;
      return {
        retortStand: { ...s.retortStand, mountedBottleId: null },
        stagedReagents: nextStaged,
        stagedReagent:
          prevBottleId && s.activeStagedReagentId === prevBottleId
            ? (nextStaged.find((b) => b.id === prevBottleId) ?? s.stagedReagent)
            : s.stagedReagent,
      };
    }),

  toggleBenchItemOnStand: (itemId) =>
    set((s) => {
      const item = s.benchItems.find((it) => it.id === itemId);
      if (!item) return s;
      const standPos = s.retortStand.position;
      const isAttached = s.retortStand.mountedBenchItemIds.includes(itemId);
      if (isAttached) {
        const nextIds = s.retortStand.mountedBenchItemIds.filter((id) => id !== itemId);
        const dropPos = resolveSafeBenchPos(
          standPos[0] + 0.2,
          standPos[2] + 0.08,
          0.065,
          [
            { x: standPos[0], z: standPos[2], r: 0.085 },
            ...s.benchItems.filter((it) => it.id !== itemId).map((it) => ({ x: it.position[0], z: it.position[2], r: 0.065 })),
          ],
          true
        );
        return {
          retortStand: { ...s.retortStand, mountedBenchItemIds: nextIds },
          benchItems: s.benchItems.map((it) =>
            it.id === itemId ? { ...it, position: dropPos } : it
          ),
        };
      }
      const mainRingFree = !s.retortStand.mountedVesselId && !s.retortStand.mountedBottleId && s.retortStand.mountedBenchItemIds.length === 0;
      const isMainRingTool =
        item.itemModel === 'crucible' ||
        item.itemModel === 'evaporating_dish' ||
        item.itemModel === 'distillation_rig' ||
        item.itemModel === 'buchner_funnel';
      const slotIdx = s.retortStand.mountedBenchItemIds.length;
      const mountPos: [number, number, number] =
        mainRingFree && isMainRingTool
          ? [standPos[0], standPos[1] + s.retortStand.ringHeight, standPos[2]]
          : [standPos[0] + 0.095, standPos[1] + 0.24 + slotIdx * 0.08, standPos[2]];
      return {
        retortStand: {
          ...s.retortStand,
          visible: true,
          mountedBenchItemIds: [...s.retortStand.mountedBenchItemIds, itemId],
        },
        benchItems: s.benchItems.map((it) =>
          it.id === itemId ? { ...it, position: mountPos } : it
        ),
      };
    }),

  placeBurnerUnderStand: () =>
    set((s) => {
      const standPos = s.retortStand.position;
      const obstacles: BenchObstacle[] = [
        { x: standPos[0], z: standPos[2], r: 0.11 },
        ...s.vessels
          .filter((v) => v.id !== s.retortStand.mountedVesselId)
          .map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
      ];
      const nextStaged = s.stagedReagents.map((b) => {
        if (b.id === s.retortStand.mountedBottleId) return b;
        const d = Math.hypot(b.position[0] - standPos[0], b.position[2] - standPos[2]);
        if (d < 0.14) {
          const safe = resolveSafeBenchPos(standPos[0] + 0.22, standPos[2] + 0.04, 0.06, obstacles, true);
          obstacles.push({ x: safe[0], z: safe[2], r: 0.06 });
          return { ...b, position: safe };
        }
        return b;
      });
      return {
        retortStand: { ...s.retortStand, visible: true, underStandHeat: 'burner' },
        stagedReagents: nextStaged,
        stagedReagent: s.activeStagedReagentId
          ? (nextStaged.find((b) => b.id === s.activeStagedReagentId) ?? s.stagedReagent)
          : s.stagedReagent,
        burner: {
          ...s.burner,
          enabled: true,
          position: [...standPos] as [number, number, number],
          attachedVesselId: s.retortStand.mountedVesselId,
        },
        lighter:
          s.retortStand.underStandHeat === 'lighter'
            ? { ...s.lighter, enabled: false, targetVesselId: null }
            : s.lighter,
      };
    }),

  placeLighterUnderStand: () =>
    set((s) => {
      const wasBurnerUnder = s.retortStand.underStandHeat === 'burner';
      return {
        retortStand: { ...s.retortStand, visible: true, underStandHeat: 'lighter' },
        lighter: {
          ...s.lighter,
          enabled: true,
          targetVesselId: s.retortStand.mountedVesselId,
        },
        burner: wasBurnerUnder
          ? { ...s.burner, enabled: false, position: [-0.98, BENCH_TOP_Y, 0.18], attachedVesselId: null }
          : s.burner,
      };
    }),

  removeHeatUnderStand: () =>
    set((s) => {
      const wasBurner = s.retortStand.underStandHeat === 'burner';
      const wasLighter = s.retortStand.underStandHeat === 'lighter';
      return {
        retortStand: { ...s.retortStand, underStandHeat: 'none' },
        burner: wasBurner
          ? { ...s.burner, enabled: false, position: [-0.98, BENCH_TOP_Y, 0.18], attachedVesselId: null }
          : s.burner,
        lighter: wasLighter
          ? { ...s.lighter, enabled: false, targetVesselId: null }
          : s.lighter,
      };
    }),

  moveThermometer: (pos, attachedVesselId) =>
    set((s) => ({
      probes: {
        ...s.probes,
        thermometer: true,
        thermometerPos: pos,
        thermometerVesselId: attachedVesselId,
        thermometerImmersed: attachedVesselId ? true : s.probes.thermometerImmersed,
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

  setThermometerImmersed: (immersed) =>
    set((s) => ({
      probes: {
        ...s.probes,
        thermometerImmersed: immersed,
      },
    })),

  syncThermometerReading: (tempK, medium) =>
    set((s) => ({
      probes: {
        ...s.probes,
        thermometerTempK: clampTempK(tempK),
        thermometerMedium: medium,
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
    let targetId = state.selectedVesselId ?? state.lastVesselId ?? state.vessels[0]?.id ?? null;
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

    const curState = get();
    if (curState.stagedReagents.length >= MAX_STAGED_BOTTLES) {
      // Select the existing matching bottle or oldest bottle and notify
      const existing = curState.stagedReagents.find((b) => b.reagentId === reagentId);
      set((s) => ({
        activeStagedReagentId: existing?.id ?? s.activeStagedReagentId,
        stagedReagent: existing ?? s.stagedReagent,
        selectedBenchItemId: null,
        selectedEquipment: null,
        ...(s.activePour ? {} : { selectedVesselId: null }),
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'bench', tag: `Bottle limit reached (${MAX_STAGED_BOTTLES} bottles)`, severity: 'warning' },
        ],
      }));
      return;
    }

    const target = curState.vessels.find((v) => v.id === targetId);
    const bIdx = curState.stagedReagents.length;
    const angleOffset = bIdx * 0.65;
    const desiredX = target ? target.position[0] + 0.18 + Math.cos(angleOffset) * 0.08 * (bIdx > 0 ? 1 : 0) : 0.12 + (bIdx % 4) * 0.14;
    const desiredZ = target ? target.position[2] + 0.04 + Math.sin(angleOffset) * 0.10 * (bIdx > 0 ? 1 : 0) : 0.18;
    const obstacles: BenchObstacle[] = [
      ...collectBuiltInEquipmentObstacles(curState),
      ...curState.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
      ...curState.benchItems.map((it) => ({
        x: it.position[0],
        z: it.position[2],
        r: estimateBenchItemRadius(it.itemModel),
      })),
      ...curState.stagedReagents.map((b) => ({ x: b.position[0], z: b.position[2], r: 0.058 })),
    ];
    const safeBottlePos = resolveSafeBenchPos(desiredX, desiredZ, 0.055, obstacles, false);

    const allowedModes = getAllowedDispenseModes(reagentId, phase);
    const defaultMode: DispenseToolMode =
      phase === 'solid'
        ? 'spoon'
        : category === 'indicator' || category === 'fluorophore'
          ? 'pipette'
          : 'pour';
    const mode: DispenseToolMode =
      preferredMode && allowedModes.includes(preferredMode)
        ? preferredMode
        : allowedModes.includes(defaultMode)
          ? defaultMode
          : allowedModes[0]!;

    const newBottle: StagedReagentState = {
      id: makeId(`bottle-${reagentId}`),
      reagentId,
      name,
      formula,
      phase,
      category,
      colorHex,
      opacity,
      position: safeBottlePos,
      toolMode: mode,
      isDispensing: false,
      totalAddedMol: 0,
      totalAddedMl: 0,
      scoopCount: 0,
      targetVesselId: targetId,
      flowRateMlPerSec: 10,
      targetVolumeMl: null,
      pouredSessionMl: 0,
    };

    set((s) => ({
      stagedReagents: [...s.stagedReagents, newBottle],
      activeStagedReagentId: newBottle.id,
      stagedReagent: newBottle,
      selectedBenchItemId: null,
      selectedEquipment: null,
      ...(s.activePour ? {} : { selectedVesselId: null }),
      ...(targetId ? { lastVesselId: targetId } : {}),
    }));
  },

  selectStagedBottle: (bottleId) =>
    set((s) => {
      if (!bottleId) {
        return {
          activeStagedReagentId: null,
          stagedReagent: null,
          ...(s.armedObject?.kind === 'staged_bottle' ? { armedObject: null } : {}),
        };
      }
      const found = s.stagedReagents.find((b) => b.id === bottleId) ?? null;
      return {
        activeStagedReagentId: found?.id ?? null,
        stagedReagent: found,
        selectedBenchItemId: null,
        selectedEquipment: null,
        ...(s.activePour ? {} : { selectedVesselId: null }),
        ...(found && s.armedObject && (s.armedObject.kind !== 'staged_bottle' || s.armedObject.id !== found.id)
          ? { armedObject: { kind: 'staged_bottle' as const, id: found.id, label: found.formula } }
          : {}),
      };
    }),

  moveStagedBottle: (bottleId, position, targetVesselId) =>
    set((s) => {
      const obstacles: BenchObstacle[] = [
        ...collectBuiltInEquipmentObstacles(s),
        ...s.vessels.map((v) => ({ x: v.position[0], z: v.position[2], r: estimateVesselRadius(v.capacityMl) })),
        ...s.benchItems
          .filter((it) => it.itemModel !== 'heating_mantle')
          .map((it) => ({
            x: it.position[0],
            z: it.position[2],
            r: estimateBenchItemRadius(it.itemModel),
          })),
        ...s.stagedReagents.filter((b) => b.id !== bottleId).map((b) => ({ x: b.position[0], z: b.position[2], r: 0.058 })),
      ];
      const safePos = resolveSafeBenchPos(position[0], position[2], 0.055, obstacles, true);
      const distStand = Math.hypot(
        safePos[0] - s.retortStand.position[0],
        safePos[2] - s.retortStand.position[2]
      );
      const detachBottle = s.retortStand.mountedBottleId === bottleId && distStand > 0.15;
      const nextList = s.stagedReagents.map((b) =>
        b.id === bottleId
          ? {
              ...b,
              position: safePos,
              ...(targetVesselId !== undefined ? { targetVesselId } : {}),
            }
          : b
      );
      const nextActive =
        nextList.find((b) => b.id === s.activeStagedReagentId) ?? null;
      return {
        retortStand: detachBottle
          ? { ...s.retortStand, mountedBottleId: null }
          : s.retortStand,
        stagedReagents: nextList,
        stagedReagent: nextActive,
      };
    }),

  setStagedToolMode: (toolMode) =>
    set((s) => {
      if (!s.activeStagedReagentId) return s;
      const active = s.stagedReagents.find((b) => b.id === s.activeStagedReagentId);
      if (!active) return s;
      const allowed = getAllowedDispenseModes(active.reagentId, active.phase);
      if (!allowed.includes(toolMode)) return s; // enforce physically valid tools
      const nextList = s.stagedReagents.map((b) =>
        b.id === s.activeStagedReagentId ? { ...b, toolMode, isDispensing: false } : b
      );
      return {
        stagedReagents: nextList,
        stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? null,
      };
    }),

  setStagedDispensing: (isDispensing) =>
    set((s) => {
      if (!s.activeStagedReagentId) return s;
      const nextList = s.stagedReagents.map((b) =>
        b.id === s.activeStagedReagentId
          ? {
              ...b,
              isDispensing,
              ...(isDispensing ? {} : { targetVolumeMl: null }),
            }
          : b
      );
      return {
        stagedReagents: nextList,
        stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? null,
      };
    }),

  setStagedPourFlow: (flowRateMlPerSec) =>
    set((s) => {
      if (!s.activeStagedReagentId) return s;
      const clamped = Number(
        Math.max(0.5, Math.min(35, Number.isFinite(flowRateMlPerSec) ? flowRateMlPerSec : 10)).toFixed(1)
      );
      const nextList = s.stagedReagents.map((b) =>
        b.id === s.activeStagedReagentId ? { ...b, flowRateMlPerSec: clamped } : b
      );
      return {
        stagedReagents: nextList,
        stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? null,
      };
    }),

  startStagedMeasuredPour: (volumeMl, flowRateMlPerSec) => {
    const state = get();
    const active = state.stagedReagent;
    if (!active || active.phase === 'solid') return;
    const safeVol = Math.max(0.5, Math.min(250, Number.isFinite(volumeMl) ? volumeMl : 10));
    const flow = Math.max(
      0.5,
      Math.min(35, flowRateMlPerSec ?? active.flowRateMlPerSec ?? 14)
    );
    // Ensure a receiving beaker exists when starting a measured pour from a standalone bottle
    let targetId =
      active.targetVesselId && state.vessels.some((v) => v.id === active.targetVesselId && !v.shattered)
        ? active.targetVesselId
        : (state.selectedVesselId ?? state.lastVesselId ?? state.vessels.find((v) => !v.shattered)?.id ?? null);
    if (!targetId) {
      targetId = state.spawnVessel('beaker', `250 mL Beaker (${active.formula})`, 250, {
        focusToolbar: false,
      });
    }
    set((s) => {
      const nextList = s.stagedReagents.map((b) =>
        b.id === active.id
          ? {
              ...b,
              toolMode: 'pour' as const,
              targetVesselId: targetId,
              isDispensing: true,
              flowRateMlPerSec: Number(flow.toFixed(1)),
              targetVolumeMl: safeVol,
              pouredSessionMl: 0,
            }
          : { ...b, isDispensing: false }
      );
      return {
        stagedReagents: nextList,
        stagedReagent: nextList.find((b) => b.id === active.id) ?? null,
      };
    });
  },

  dispenseFromStaged: (amountMol, explicitVolumeMl) => {
    const state = get();
    const staged = state.stagedReagent;
    if (!staged) return;
    // Gracefully retarget if original target vessel was deleted mid-pour
    const hasOriginal =
      staged.targetVesselId !== null &&
      state.vessels.some((v) => v.id === staged.targetVesselId);
    let targetId = hasOriginal
      ? staged.targetVesselId
      : (state.selectedVesselId ?? state.lastVesselId ?? state.vessels[0]?.id ?? null);
    if (!targetId) {
      if (staged.standalone) {
        // Standalone solvent/reagent bottle with 0 containers: materialize a clean receiving beaker
        // without stealing toolbar focus from the active bottle!
        targetId = state.spawnVessel('beaker', '250 mL Beaker', 250, { focusToolbar: false });
        set((s) => {
          const nextList = s.stagedReagents.map((b) =>
            b.id === staged.id ? { ...b, targetVesselId: targetId } : b
          );
          return {
            stagedReagents: nextList,
            stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? s.stagedReagent,
          };
        });
      } else {
        set({ stagedReagents: [], activeStagedReagentId: null, stagedReagent: null });
        return;
      }
    }
    const tgtVessel = get().vessels.find((v) => v.id === targetId);
    if (!tgtVessel || tgtVessel.shattered) return;

    const occupiedMl = computeVesselSolidState(tgtVessel).totalOccupiedMl;
    const remainingMl = Math.max(0, tgtVessel.capacityMl - occupiedMl);
    if (remainingMl <= 0.05) {
      set((s) => {
        const nextList = s.stagedReagents.map((b) =>
          b.id === s.activeStagedReagentId ? { ...b, isDispensing: false } : b
        );
        return {
          stagedReagents: nextList,
          stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? null,
          lastEvents: [
            ...s.lastEvents.slice(-24),
            {
              t: s.simulationTime,
              vesselId: targetId,
              tag: `Vessel full (${tgtVessel.capacityMl} mL)`,
              severity: 'warning',
            },
          ],
        };
      });
      return;
    }

    const meta = getReagentById(staged.reagentId);
    const mode = staged.toolMode;
    const isSolidDispense = staged.phase === 'solid' || mode === 'spoon';
    let actualMl: number;
    let actualMol: number;

    // Respect measured pour cap so solutions & solvents stop at exact target volume just like vessel-to-vessel pour!
    const sessionCapRemaining =
      !isSolidDispense && staged.targetVolumeMl != null && staged.targetVolumeMl > 0
        ? Math.max(0, staged.targetVolumeMl - (staged.pouredSessionMl ?? 0))
        : null;
    const maxPourMl =
      sessionCapRemaining !== null ? Math.min(remainingMl, sessionCapRemaining) : remainingMl;

    if (!isSolidDispense && maxPourMl <= 0.01) {
      set((s) => {
        const nextList = s.stagedReagents.map((b) =>
          b.id === s.activeStagedReagentId
            ? { ...b, isDispensing: false, targetVolumeMl: null }
            : b
        );
        return {
          stagedReagents: nextList,
          stagedReagent: nextList.find((b) => b.id === s.activeStagedReagentId) ?? null,
        };
      });
      return;
    }

    if (staged.phase === 'liquid' && mode !== 'spoon') {
      const desiredMl =
        explicitVolumeMl !== undefined && explicitVolumeMl > 0
          ? explicitVolumeMl
          : mode === 'pipette'
            ? 0.25
            : 4.0;
      actualMl = Number(Math.min(maxPourMl, desiredMl).toFixed(3));
      const molarMass = meta?.molarMass || 18.015;
      const density = Math.max(0.5, meta?.density || 1.0);
      actualMol = Number(((actualMl * density) / molarMass).toFixed(5));
    } else if (isSolidDispense) {
      const desiredMol = amountMol ?? (mode === 'spoon' ? 0.02 : 0.005);
      const molarMass = meta?.molarMass || 60;
      const density = Math.max(0.5, meta?.density || 2.0);
      const vesselHasLiquid = tgtVessel.volumeMl >= 1;
      if (!vesselHasLiquid) {
        // Keep dry solid addition at 0 mL so dry beakers NEVER show a fake water puddle,
        // and clamp moles cleanly to remaining packed granular capacity!
        const packedPerMol = (molarMass / density) * 1.52;
        const maxFitMol = packedPerMol > 1e-5 ? remainingMl / packedPerMol : desiredMol;
        actualMl = 0;
        actualMol = Number(Math.max(0, Math.min(desiredMol, maxFitMol)).toFixed(4));
      } else {
        const desiredMl = Math.max(0.2, (desiredMol * molarMass) / density);
        actualMl = Number(Math.min(remainingMl, desiredMl).toFixed(2));
        const frac = desiredMl > 0 ? actualMl / desiredMl : 1;
        actualMol = Number((desiredMol * frac).toFixed(4));
      }
    } else {
      // Aqueous solution (~1.0 M stock): pours at the EXACT SAME volumetric flow rate as pure solvents!
      const desiredMl =
        explicitVolumeMl !== undefined && explicitVolumeMl > 0
          ? explicitVolumeMl
          : mode === 'pipette'
            ? 0.25
            : 4.0;
      actualMl = Number(Math.min(maxPourMl, desiredMl).toFixed(3));
      actualMol =
        amountMol !== undefined
          ? Number((amountMol * (actualMl / Math.max(0.01, desiredMl))).toFixed(5))
          : Number((actualMl * 0.001).toFixed(5));
    }

    if (actualMol <= 0 || (!isSolidDispense && actualMl <= 0)) return;

    // Pre-add water solvent atomically BEFORE addReagent for aqueous stock solutions so pH, color & plumes evaluate accurately in 1 step!
    if (staged.phase === 'aqueous' && mode !== 'spoon' && staged.reagentId !== 'h2o') {
      const waterMol = Number(((actualMl * 0.92) / 18.015).toFixed(5));
      if (waterMol > 0) {
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === targetId
              ? {
                  ...v,
                  contents: {
                    ...v.contents,
                    h2o: Number(((v.contents['h2o'] ?? 0) + waterMol).toFixed(5)),
                  },
                }
              : v
          ),
        }));
      }
    }

    state.addReagent(
      targetId,
      staged.reagentId,
      actualMol,
      [(Math.random() - 0.5) * 0.22, 0.92, (Math.random() - 0.5) * 0.22],
      actualMl
    );

    // If user explicitly scooped with Spoon on a salt whose catalog entry is 'aqueous', still spawn visible 3D solid crystals
    if (mode === 'spoon' && staged.phase !== 'solid') {
      const targetAfter = get().vessels.find((v) => v.id === targetId);
      if (targetAfter) {
        const extra = buildSolidChunksForAddition(
          targetId,
          staged.reagentId,
          SOLUBLE_SALTS_COLOR[staged.reagentId] ?? staged.colorHex,
          Math.min(48, Math.max(12, Math.round(actualMol * 320))),
          targetAfter.contents
        );
        soundEngine.playSolidRattle(METAL_SOLIDS.has(staged.reagentId.toLowerCase()));
        set((s) => ({
          solidParticles: [
            ...s.solidParticles.slice(-(MAX_SOLID_PARTICLES - extra.length)),
            ...extra,
          ],
        }));
      }
    }

    set((s) => {
      const activeId = s.activeStagedReagentId;
      if (!activeId) return s;
      const nextList = s.stagedReagents.map((b) => {
        if (b.id !== activeId) return b;
        const nextSessionMl = Number(((b.pouredSessionMl ?? 0) + actualMl).toFixed(3));
        const reachedCap =
          b.targetVolumeMl != null && b.targetVolumeMl > 0 && nextSessionMl >= b.targetVolumeMl - 0.05;
        return {
          ...b,
          totalAddedMol: Number((b.totalAddedMol + actualMol).toFixed(4)),
          totalAddedMl: Number((b.totalAddedMl + actualMl).toFixed(2)),
          pouredSessionMl: nextSessionMl,
          isDispensing: reachedCap ? false : b.isDispensing,
          targetVolumeMl: reachedCap ? null : b.targetVolumeMl,
          scoopCount: mode === 'spoon' ? b.scoopCount + 1 : b.scoopCount,
        };
      });
      return {
        stagedReagents: nextList,
        stagedReagent: nextList.find((b) => b.id === activeId) ?? null,
      };
    });
  },

  dismissStagedBottle: (bottleId) =>
    set((s) => {
      const removeId = bottleId ?? s.activeStagedReagentId;
      if (!removeId) {
        return { stagedReagents: [], activeStagedReagentId: null, stagedReagent: null };
      }
      const nextList = s.stagedReagents.filter((b) => b.id !== removeId);
      const nextActiveId =
        s.activeStagedReagentId === removeId ? null : s.activeStagedReagentId;
      return {
        retortStand:
          s.retortStand.mountedBottleId === removeId
            ? { ...s.retortStand, mountedBottleId: null }
            : s.retortStand,
        stagedReagents: nextList,
        activeStagedReagentId: nextActiveId,
        stagedReagent: nextList.find((b) => b.id === nextActiveId) ?? null,
        ...(s.armedObject?.kind === 'staged_bottle' && s.armedObject.id === removeId
          ? { armedObject: null }
          : {}),
      };
    }),

  refillBurette: (reagentId, molarity) =>
    set((s) => {
      const nextReagent = reagentId ?? s.burette.reagentId;
      const nextM = molarity ?? s.burette.titrantMolarity;
      const labelBase = nextReagent === 'hcl' ? 'Hydrochloric Acid' : nextReagent === 'koh' ? 'Potassium Hydroxide' : 'Sodium Hydroxide';
      return {
        burette: {
          ...s.burette,
          visible: true,
          reagentId: nextReagent,
          reagentName: `${labelBase} (${nextM.toFixed(2)} M)`,
          titrantMolarity: nextM,
          volumeMl: s.burette.capacityMl,
          deliveredMl: 0,
          stopcockOpen: 0,
          flowMode: 'closed',
          dropping: false,
        },
        lastEvents: [
          ...s.lastEvents.slice(-24),
          { t: s.simulationTime, vesselId: 'burette', tag: `Refilled burette: 50.00 mL ${nextReagent.toUpperCase()} (${nextM.toFixed(2)} M)`, severity: 'info' },
        ],
      };
    }),

  setupTitrationBench: (preset) => {
    const state = get();
    state.resetBench();
    useTelemetryStore.getState().clearTelemetry();
    const isWeak = preset === 'weak_acid';
    const acidId = isWeak ? 'acetic_acid' : 'hcl';
    const initialPh = isWeak ? 2.88 : 1.0;
    const flask: VesselState = {
      id: 'vessel-erlenmeyer-1',
      label: isWeak ? '250 mL Erlenmeyer (CH₃COOH)' : '250 mL Erlenmeyer (HCl)',
      kind: 'erlenmeyer',
      capacityMl: 250,
      volumeMl: 25.0,
      position: [-0.36, BENCH_TOP_Y, 0.14],
      rotation: [0, 0, 0],
      sealed: false,
      inFumeHood: false,
      hasStirBar: true,
      temperatureK: AMBIENT_TEMP_K,
      pressurePa: 101325,
      stirRpm: 360,
      heatPower: 0,
      contents: {
        h2o: 1.388,
        [acidId]: 0.0025, // 25.0 mL of 0.10 M -> exact equivalence at 25.00 mL of 0.10 M NaOH! (No pre-loaded indicator — user adds manually!)
      },
      pH: initialPh,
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
    set((s) => ({
      vessels: [flask],
      selectedVesselId: flask.id,
      cameraPreset: 'bench_focus',
      cameraTransitionNonce: s.cameraTransitionNonce + 1,
      hotplate: {
        ...s.hotplate,
        enabled: true,
        targetTempK: AMBIENT_TEMP_K,
        currentTempK: AMBIENT_TEMP_K,
        stirRpm: 360,
        vesselId: flask.id,
      },
      retortStand: {
        visible: true,
        position: [-0.36, BENCH_TOP_Y, 0.14],
        ringHeight: STAND_RING_HEIGHT_OFFSET,
        mountedVesselId: null,
        mountedBottleId: null,
        mountedBenchItemIds: [],
        underStandHeat: 'none',
      },
      burette: {
        ...s.burette,
        visible: true,
        mountedOnStand: true,
        position: [-0.36, BENCH_TOP_Y, 0.14],
        targetVesselId: flask.id,
        reagentId: 'naoh',
        reagentName: 'Sodium Hydroxide (0.10 M)',
        titrantMolarity: 0.10,
        volumeMl: 50.0,
        deliveredMl: 0,
        capacityMl: 50,
        stopcockOpen: 0,
        flowMode: 'closed',
        dropping: false,
        colorHex: '#e6eff5',
      },
      probes: {
        ...s.probes,
        ph: true,
        vesselId: flask.id,
      },
      lastEvents: [
        {
          t: 0,
          vesselId: flask.id,
          tag: `Titration ready: 25.0 mL 0.10 M ${isWeak ? 'CH₃COOH' : 'HCl'} vs 0.10 M NaOH (add indicator from Reagents; eq @ 25.00 mL)`,
          severity: 'info',
        },
      ],
    }));
    // Record initial 0.00 mL point cleanly into telemetry S-curve
    useTelemetryStore.getState().recordSample(0, flask, undefined, undefined, 0);
  },

  dispenseBuretteDrop: (volumeMl = 0.05) => {
    const state = get();
    if (state.burette.volumeMl <= 0) return;

    // Auto-detect vessel sitting physically underneath the burette tip [-0.36, 0.14]
    const bx = state.burette.position[0];
    const bz = state.burette.position[2];
    const underTip = state.vessels.find(
      (v) => !v.shattered && Math.hypot(v.position[0] - bx, v.position[2] - bz) < 0.14
    );
    const targetId =
      underTip?.id ??
      state.burette.targetVesselId ??
      state.selectedVesselId ??
      state.vessels[0]?.id ??
      null;
    if (!targetId) return;
    const target = state.vessels.find((v) => v.id === targetId);
    if (!target || target.shattered) return;

    const remainingCap = Math.max(0, target.capacityMl - target.volumeMl);
    const actualMl = Number(
      Math.min(Math.max(0.01, volumeMl), state.burette.volumeMl, remainingCap).toFixed(3)
    );
    if (actualMl <= 0) return;

    const moles = (actualMl / 1000) * Math.max(0.01, state.burette.titrantMolarity);
    const nextDeliveredMl = Number((state.burette.deliveredMl + actualMl).toFixed(3));
    const nextBuretteVol = Math.max(0, Number((state.burette.volumeMl - actualMl).toFixed(3)));

    set((s) => ({
      burette: {
        ...s.burette,
        volumeMl: nextBuretteVol,
        deliveredMl: nextDeliveredMl,
        targetVesselId: targetId,
        dropping: true,
      },
    }));

    // Add exact stoichiometric moles + exact volumeMl
    soundEngine.playDropPlink(0.25);
    state.addReagent(targetId, state.burette.reagentId, moles, [0, 0.92, 0], actualMl);

    // Add aqueous water solvent for realistic dilution (no extra volume or plume)
    const waterMol = (actualMl * 0.95) / 18.015;
    set((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === targetId
          ? {
              ...v,
              contents: {
                ...v.contents,
                h2o: Number(((v.contents['h2o'] ?? 0) + waterMol).toFixed(5)),
              },
            }
          : v
      ),
    }));

    // Realistic near-equivalence indicator swirl ONLY if an indicator is actually present in the flask!
    const after = get().vessels.find((v) => v.id === targetId);
    if (after) {
      const isBaseTitrant = state.burette.reagentId === 'naoh' || state.burette.reagentId === 'koh';
      const hasPhth = (after.contents['phenolphthalein'] ?? 0) > 1e-6;
      const otherIndicatorId = Object.keys(after.contents).find(
        (id) => id !== 'phenolphthalein' && (after.contents[id] ?? 0) > 1e-6 && getIndicatorColorForPH(id, after.pH) !== null
      );
      if (isBaseTitrant && hasPhth && after.pH >= 3.5 && after.pH < 8.4) {
        const intensity = Math.min(0.95, 0.25 + ((after.pH - 3.5) / 4.7) * 0.7);
        set((s) => ({
          vessels: s.vessels.map((v) =>
            v.id === targetId
              ? {
                  ...v,
                  plumes: [
                    ...v.plumes.slice(-7),
                    {
                      id: makeId('titr'),
                      originLocal: [0, 0.88, 0],
                      colorHex: '#c41e68',
                      radius: 0.14 + intensity * 0.14,
                      intensity,
                      ageSec: 0,
                      kind: 'diffusion',
                    },
                  ],
                }
              : v
          ),
        }));
      } else if (otherIndicatorId) {
        const indHex = getIndicatorColorForPH(otherIndicatorId, after.pH);
        if (indHex && indHex !== '#e6eff5') {
          set((s) => ({
            vessels: s.vessels.map((v) =>
              v.id === targetId
                ? {
                    ...v,
                    plumes: [
                      ...v.plumes.slice(-7),
                      {
                        id: makeId('titr'),
                        originLocal: [0, 0.88, 0],
                        colorHex: indHex,
                        radius: 0.2,
                        intensity: 0.75,
                        ageSec: 0,
                        kind: 'diffusion',
                      },
                    ],
                  }
                : v
            ),
          }));
        }
      }

      // Immediately record exact (deliveredMl, pH) point for crisp sigmoidal S-curve!
      useTelemetryStore
        .getState()
        .recordSample(get().simulationTime + nextDeliveredMl * 0.01, after, undefined, undefined, nextDeliveredMl);
    }

    if (typeof window !== 'undefined' && state.burette.flowMode === 'closed') {
      window.setTimeout(() => {
        set((s) =>
          s.burette.flowMode === 'closed'
            ? { burette: { ...s.burette, dropping: false } }
            : s
        );
      }, 240);
    }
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
      const prevSwitch = s.sandbox.switchClosed;
      const prevBurned = s.sandbox.ledBurnedOut;
      const prevGel = s.sandbox.gelRunning;
      const merged: ElectroBioCircuitState = { ...s.sandbox, ...patch };
      // If user explicitly resets burnout via patch
      if (patch.ledBurnedOut === false) {
        merged.ledBurnedOut = false;
      }
      const elec = computeSimpleSandboxElectrical(merged);
      if (patch.switchClosed !== undefined && patch.switchClosed !== prevSwitch) {
        soundEngine.playSwitchClick(patch.switchClosed);
      }
      if (!prevBurned && elec.ledBurnedOut) {
        soundEngine.playLedBurnout();
      }
      if (!prevGel && merged.gelRunning) {
        soundEngine.playBioPing();
      }
      if (
        patch.potentiometerOhm !== undefined ||
        patch.resistorOhm !== undefined ||
        patch.supplyVoltageV !== undefined
      ) {
        soundEngine.playDialTick();
      }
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

  setActiveLeftPanel: (panel) =>
    set({
      activeLeftPanel: panel,
      inventoryOpen: panel === 'inventory',
      curriculumOpen: panel === 'curriculum',
    }),
  selectWorkspace: (tab) => {
    soundEngine.playUiClick();
    set((s) => {
      if (tab === 'chem') {
        return {
          activeWorkspace: 'chem',
          appMode: 'sandbox',
          showElectroSandbox: false,
          sandbox: { ...s.sandbox, activeTab: 'none' },
          activeLeftPanel: s.activeLeftPanel === 'curriculum' ? 'none' : s.activeLeftPanel,
          curriculumOpen: false,
        };
      }
      if (tab === 'courses') {
        return {
          activeWorkspace: 'courses',
          appMode: 'curriculum',
          showElectroSandbox: false,
          sandbox: { ...s.sandbox, activeTab: 'none' },
          activeLeftPanel: 'curriculum',
          curriculumOpen: true,
          inventoryOpen: false,
        };
      }
      return {
        activeWorkspace: tab,
        appMode: 'sandbox',
        showElectroSandbox: true,
        sandbox: { ...s.sandbox, activeTab: tab },
        activeLeftPanel: 'none',
        inventoryOpen: false,
        curriculumOpen: false,
      };
    });
  },
  // Mutually exclusive left drawers so Inventory and Curriculum never overlap
  setInventoryOpen: (inventoryOpen) =>
    set((s) => ({
      inventoryOpen,
      curriculumOpen: inventoryOpen ? false : s.curriculumOpen,
      activeLeftPanel: inventoryOpen
        ? 'inventory'
        : s.activeLeftPanel === 'inventory'
          ? 'none'
          : s.activeLeftPanel,
    })),
  setTelemetryOpen: (telemetryOpen) => set({ telemetryOpen }),
  setCurriculumOpen: (curriculumOpen) =>
    set((s) => ({
      curriculumOpen,
      inventoryOpen: curriculumOpen ? false : s.inventoryOpen,
      activeLeftPanel: curriculumOpen
        ? 'curriculum'
        : s.activeLeftPanel === 'curriculum'
          ? 'none'
          : s.activeLeftPanel,
    })),
  setMolecularModalOpen: (molecularModalOpen, smiles) =>
    set((s) => ({
      molecularModalOpen,
      molecularSmiles: smiles ?? s.molecularSmiles,
    })),
  setOfflineModalOpen: (offlineModalOpen) => set({ offlineModalOpen }),
  setMobileMode: (mobileMode) => set({ mobileMode }),
  setZenMinimized: (zenMinimized) => set({ zenMinimized }),
  setShowLandingPage: (showLandingPage) => {
    if (showLandingPage) {
      soundEngine.silenceAllLoops();
    } else {
      soundEngine.unlock();
      soundEngine.playUiClick();
    }
    set({ showLandingPage });
  },
  setSoundMuted: (soundMuted) => {
    soundEngine.setMuted(soundMuted);
    set({ soundMuted });
  },
  setSoundVolume: (soundVolume) => {
    soundEngine.setVolume(soundVolume);
    set({ soundVolume: soundEngine.getVolume() });
  },
  setMolecularSmiles: (molecularSmiles) => set({ molecularSmiles }),

  triggerPresetDemo: (presetId) => {
    if (presetId === 'elephant_toothpaste') soundEngine.playFoamWhoosh();
    else if (presetId === 'hot_ice') soundEngine.playCrystalChime();
    else if (presetId === 'over_pressure_shatter') soundEngine.playGlassShatter();
    else if (presetId === 'calcium_carbide_gas' || presetId === 'dry_ice_fog' || presetId === 'liquid_nitrogen_fog') soundEngine.playReactionPop();
    else soundEngine.playDropPlink(0.15);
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
        const pbi2Flocs = buildPrecipitateFlocs(
          'vessel-beaker-precip',
          '#d19b12',
          110,
          [0.0, 0.65, 0.0]
        );
        set((s) => ({
          selectedVesselId: 'vessel-beaker-precip',
          solidParticles: [
            ...s.solidParticles
              .filter((p) => p.vesselId !== 'vessel-beaker-precip')
              .slice(-(MAX_SOLID_PARTICLES - pbi2Flocs.length)),
            ...pbi2Flocs,
          ],
          vessels: s.vessels.map((v) =>
            v.id === 'vessel-beaker-precip'
              ? {
                  ...v,
                  stirRpm: 280,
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
  };
});
