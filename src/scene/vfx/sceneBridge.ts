import * as THREE from 'three';
import type { CompactVesselSnapshot, VesselState } from '@/engine/types';
import {
  BENCH_TOP_Y,
  FUME_HOOD_FLOOR_Y,
  isBurnerVisible,
  isHotplateVisible,
  useLabStore,
} from '@/store/labStore';

export type SmokeMode =
  | 'white_fog'
  | 'dry_ice'
  | 'no2'
  | 'br2'
  | 'i2'
  | 'steam'
  | 'tyndall_mist';

export interface BurnerState {
  enabled: boolean;
  airCollarOpen: number; // 0 = closed yellow safety, 1 = open roaring blue
  gasFlow: number; // 0..1
  position: [number, number, number];
  attachedVesselId?: string | null;
  flameSaltId?: string | null; // 'na' | 'k' | 'cu' | 'sr' | 'ba' | 'mg' | 'li' | 'ca' | null
}

export interface HotplateState {
  enabled: boolean;
  targetTempK: number;
  stirRpm: number;
  position: [number, number, number];
  vesselId?: string | null;
}

export interface BuretteState {
  stopcockOpen: number; // 0..1
  volumeMl: number;
  capacityMl: number;
  reagentId: string;
  position: [number, number, number];
  targetVesselId?: string | null;
  dropping: boolean;
  colorHex?: string;
}

export interface SmokeGeneratorState {
  enabled: boolean;
  rate: number; // 0..1
  mode: SmokeMode;
  temperatureK: number;
  position: [number, number, number];
}

export interface LaserPointerState {
  enabled: boolean;
  colorHex: string;
  wavelengthNm: number;
  origin: [number, number, number];
  target: [number, number, number];
}

export interface AnalyticalBalanceState {
  enabled?: boolean;
  taredOffsetG: number;
  position: [number, number, number];
  vesselId?: string | null;
}

export interface AttachableProbesState {
  thermometer: boolean;
  ph: boolean;
  pressure: boolean;
  conductivity: boolean;
  vesselId?: string | null;
}

export interface ActivePourState {
  sourceId: string;
  targetId?: string | null;
  tiltAngle: number; // radians 0..1.35
  colorHex?: string;
  flowRate?: number; // mL/s (0.5..35)
  isStreaming?: boolean;
  staged?: boolean;
  targetVolumeMl?: number | null;
  pouredSoFarMl?: number;
  isDrySolidPour?: boolean;
}

export interface ExtendedEquipmentSlice {
  burnerOn?: boolean;
  burnerAirCollar?: number;
  hotplateOn?: boolean;
  hotplateTempC?: number;
  hotplateStirRpm?: number;
  buretteOpen?: boolean;
  buretteDropRateMlPerSec?: number;
  smokeGeneratorOn?: boolean;
  smokeGasId?: string;
  laserOn?: boolean;
  laserColorHex?: string;
  balanceTareG?: number;
  activeProbes?: {
    thermometer?: boolean;
    ph?: boolean;
    pressure?: boolean;
    conductivity?: boolean;
  };
}

export interface ExtendedSandboxSlice {
  activeTab?: 'none' | 'electro' | 'biolab' | 'circuits';
  anodeMetal?: string;
  cathodeMetal?: string;
  electrolyteConcM?: number;
  cellMode?: 'galvanic' | 'electrolytic';
  supplyVoltageV?: number;
  resistorOhm?: number;
  switchClosed?: boolean;
  ledColorHex?: string;
  ledBrightness?: number;
  ledBurnedOut?: boolean;
  cellVoltageV?: number;
  cellCurrentMa?: number;
  enzymeId?: string;
  substrateConcMm?: number;
  inhibitorType?: string;
  gelVoltageV?: number;
  gelRunning?: boolean;
  gelProgress?: number;
}

export interface ExtendedLabStoreSlice {
  equipment?: ExtendedEquipmentSlice;
  sandbox?: ExtendedSandboxSlice;
  burner?: Partial<BurnerState>;
  hotplate?: Partial<HotplateState>;
  burette?: Partial<BuretteState>;
  smokeGenerator?: Partial<SmokeGeneratorState>;
  laserPointer?: Partial<LaserPointerState>;
  balance?: Partial<AnalyticalBalanceState>;
  probes?: Partial<AttachableProbesState>;
  activePour?: ActivePourState | null;
  pourState?: ActivePourState | null;
  showElectroSandbox?: boolean;
  electroSandboxVisible?: boolean;
  activeModule?: string | null;
  activePanel?: string | null;
  uvMode?: boolean;
  moveVessel?: (vesselId: string, position: [number, number, number], rotation?: [number, number, number]) => void;
  setVesselPosition?: (vesselId: string, position: [number, number, number]) => void;
  pourVessel?: (sourceId: string, targetId: string, volumeMl: number) => void;
  stagePour?: (sourceId: string, targetId: string) => void;
  setPourTarget?: (targetId: string) => void;
  setPourFlow?: (flowRateMlPerSec: number, isStreaming?: boolean) => void;
  startContinuousPour?: (
    sourceId: string,
    targetId: string,
    flowRateMlPerSec?: number,
    targetVolumeMl?: number | null
  ) => void;
  stopPour?: (keepStaged?: boolean) => void;
  setBurner?: (patch: Partial<BurnerState>) => void;
  setHotplate?: (patch: Partial<HotplateState>) => void;
  setBurette?: (patch: Partial<BuretteState>) => void;
  setSmokeGenerator?: (patch: Partial<SmokeGeneratorState>) => void;
  setLaserPointer?: (patch: Partial<LaserPointerState>) => void;
  setBalance?: (patch: Partial<AnalyticalBalanceState>) => void;
  setProbes?: (patch: Partial<AttachableProbesState>) => void;
  moveBalance?: (position: [number, number, number]) => void;
  tareBalance?: () => void;
  moveHotplate?: (position: [number, number, number]) => void;
  moveSmokeGenerator?: (position: [number, number, number]) => void;
  moveLaserPointer?: (origin: [number, number, number]) => void;
  setRetortStandHeight?: (heightM: number) => void;
  computeBalanceGrossMassG?: () => number;
  retortStand?: {
    visible?: boolean;
    position?: [number, number, number];
    ringHeight?: number;
    mountedVesselId?: string | null;
    mountedBottleId?: string | null;
    mountedBenchItemIds?: string[];
    underStandHeat?: 'none' | 'burner' | 'lighter';
  };
  dispenseBuretteDrop?: () => void;
  addReagent?: (vesselId: string, reagentId: string, moles: number, originLocal?: [number, number, number]) => void;
  isDraggingVessel?: boolean;
  setDraggingVessel?: (dragging: boolean) => void;
  simTimeSec?: number;
  isReplayScrubbing?: boolean;
}

export interface ReplaySnapshotOverride {
  isActive: boolean;
  isPlaying: boolean;
  isScrubbing: boolean;
  t: number;
  vessels: CompactVesselSnapshot[];
}

export interface EquipmentDefaults {
  burner: BurnerState;
  hotplate: HotplateState;
  burette: BuretteState;
  smokeGenerator: SmokeGeneratorState;
  laserPointer: LaserPointerState;
  balance: AnalyticalBalanceState;
  probes: AttachableProbesState;
}

export const EQUIPMENT_DEFAULTS: EquipmentDefaults = {
  burner: {
    enabled: false,
    airCollarOpen: 0.85,
    gasFlow: 0.65,
    position: [-0.98, BENCH_TOP_Y, 0.18],
    attachedVesselId: null,
    flameSaltId: null,
  },
  hotplate: {
    enabled: true,
    targetTempK: 338.15,
    stirRpm: 420,
    position: [-0.36, BENCH_TOP_Y, 0.14],
    vesselId: 'vessel-erlenmeyer-1',
  },
  burette: {
    stopcockOpen: 0.0,
    volumeMl: 48.5,
    capacityMl: 50,
    reagentId: 'naoh',
    position: [-0.36, BENCH_TOP_Y, 0.14],
    targetVesselId: 'vessel-erlenmeyer-1',
    dropping: false,
    colorHex: '#e0f2fe',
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
    taredOffsetG: 0,
    position: [-1.14, BENCH_TOP_Y, -0.08],
    vesselId: null,
  },
  probes: {
    thermometer: true,
    ph: true,
    pressure: false,
    conductivity: false,
    vesselId: 'vessel-erlenmeyer-1',
  },
};

export interface SnapTarget {
  id: string;
  label: string;
  position: [number, number, number];
  radius: number;
  inFumeHood?: boolean;
}

export const EQUIPMENT_SNAP_TARGETS: SnapTarget[] = [
  {
    id: 'hotplate',
    label: 'Hotplate Pad',
    position: [-0.36, BENCH_TOP_Y, 0.14],
    radius: 0.13,
  },
  {
    id: 'burner',
    label: 'Burner Ring',
    position: [-0.98, BENCH_TOP_Y, 0.18],
    radius: 0.12,
  },
  {
    id: 'balance',
    label: 'Balance Pan',
    position: [-1.14, BENCH_TOP_Y + 0.056, -0.08],
    radius: 0.11,
  },
  {
    id: 'hood_center',
    label: 'Fume Hood',
    position: [0.85, FUME_HOOD_FLOOR_Y, -0.18],
    radius: 0.16,
    inFumeHood: true,
  },
];

export interface CameraKeyInputState {
  forward: boolean;
  backward: boolean;
  panLeft: boolean;
  panRight: boolean;
  orbitLeft: boolean;
  orbitRight: boolean;
  pitchUp: boolean;
  pitchDown: boolean;
  zoomIn: boolean;
  zoomOut: boolean;
}

export function createEmptyCameraKeyInput(): CameraKeyInputState {
  return {
    forward: false,
    backward: false,
    panLeft: false,
    panRight: false,
    orbitLeft: false,
    orbitRight: false,
    pitchUp: false,
    pitchDown: false,
    zoomIn: false,
    zoomOut: false,
  };
}

// Global mutable transient state for smooth zero-re-render dragging & replay override
export const transientSceneState: {
  draggingVesselId: string | null;
  activeSnapTarget: SnapTarget | null;
  dragWorldPos: THREE.Vector3;
  orbitLockedByDrag: boolean;
  localPourState: ActivePourState | null;
  replayOverride: ReplaySnapshotOverride | null;
  replayGetter: (() => ReplaySnapshotOverride | null) | null;
  cameraKeyInput: CameraKeyInputState;
  buretteDropPulse: number;
  pipetteHoverVesselId: string | null;
  pipetteHoverMode: 'draw' | 'dispense' | null;
  activeReactiveOrigins: Array<{
    vesselId: string;
    x: number;
    y: number;
    z: number;
    element: string;
    radius: number;
  }>;
  vesselLiveTransforms: Map<
    string,
    { x: number; y: number; z: number; tiltZ: number; rotX: number; rotZ: number }
  >;
  sparkBurstQueue: Array<{
    id: number;
    position: [number, number, number];
    colorHex: string;
    intensity: number;
    kind: 'sparks' | 'pop' | 'flame';
  }>;
  nextBurstId: number;
  disposedWarningCount: number;
} = {
  draggingVesselId: null,
  activeSnapTarget: null,
  dragWorldPos: new THREE.Vector3(),
  orbitLockedByDrag: false,
  localPourState: null,
  replayOverride: null,
  replayGetter: null,
  cameraKeyInput: createEmptyCameraKeyInput(),
  buretteDropPulse: 0,
  pipetteHoverVesselId: null,
  pipetteHoverMode: null,
  activeReactiveOrigins: [],
  vesselLiveTransforms: new Map(),
  sparkBurstQueue: [],
  nextBurstId: 1,
  disposedWarningCount: 0,
};

export function resetCameraKeyInput(): void {
  const inp = transientSceneState.cameraKeyInput;
  inp.forward = false;
  inp.backward = false;
  inp.panLeft = false;
  inp.panRight = false;
  inp.orbitLeft = false;
  inp.orbitRight = false;
  inp.pitchUp = false;
  inp.pitchDown = false;
  inp.zoomIn = false;
  inp.zoomOut = false;
}

export function registerReplaySnapshotGetter(
  getter: (() => ReplaySnapshotOverride | null) | null
): void {
  transientSceneState.replayGetter = getter;
}

export function triggerTransientBurst(
  position: [number, number, number],
  colorHex: string,
  kind: 'sparks' | 'pop' | 'flame' = 'sparks',
  intensity = 1.0
): void {
  transientSceneState.sparkBurstQueue.push({
    id: transientSceneState.nextBurstId++,
    position,
    colorHex,
    intensity,
    kind,
  });
  if (transientSceneState.sparkBurstQueue.length > 24) {
    transientSceneState.sparkBurstQueue.shift();
  }
}

export function getExtendedStore(): ReturnType<typeof useLabStore.getState> &
  ExtendedLabStoreSlice {
  return useLabStore.getState() as ReturnType<typeof useLabStore.getState> &
    ExtendedLabStoreSlice;
}

function gasIdToSmokeMode(gasId?: string): SmokeMode {
  switch (gasId) {
    case 'co2_solid':
    case 'co2':
      return 'dry_ice';
    case 'no2':
      return 'no2';
    case 'br2':
      return 'br2';
    case 'i2':
      return 'i2';
    case 'h2o_gas':
    case 'steam':
      return 'steam';
    case 'tyndall_mist':
      return 'tyndall_mist';
    default:
      return 'white_fog';
  }
}

export function getEffectiveBurner(): BurnerState {
  const s = getExtendedStore();
  const eq = s.equipment;
  return {
    ...EQUIPMENT_DEFAULTS.burner,
    ...(eq?.burnerOn !== undefined ? { enabled: eq.burnerOn } : {}),
    ...(eq?.burnerAirCollar !== undefined ? { airCollarOpen: eq.burnerAirCollar } : {}),
    ...(s.burner ?? {}),
  };
}

export function getEffectiveHotplate(): HotplateState {
  const s = getExtendedStore();
  const eq = s.equipment;
  return {
    ...EQUIPMENT_DEFAULTS.hotplate,
    ...(eq?.hotplateOn !== undefined ? { enabled: eq.hotplateOn } : {}),
    ...(eq?.hotplateTempC !== undefined ? { targetTempK: eq.hotplateTempC + 273.15 } : {}),
    ...(eq?.hotplateStirRpm !== undefined ? { stirRpm: eq.hotplateStirRpm } : {}),
    ...(s.hotplate ?? {}),
  };
}

export function getEffectiveBurette(): BuretteState {
  const s = getExtendedStore();
  const eq = s.equipment;
  const open = eq?.buretteOpen ?? false;
  return {
    ...EQUIPMENT_DEFAULTS.burette,
    ...(eq?.buretteOpen !== undefined
      ? {
          dropping: open,
          stopcockOpen: open ? Math.min(1, (eq.buretteDropRateMlPerSec ?? 0.25) * 2.2) : 0,
        }
      : {}),
    ...(s.burette ?? {}),
  };
}

export function getEffectiveSmokeGenerator(): SmokeGeneratorState {
  const s = getExtendedStore();
  const eq = s.equipment;
  const mode = eq?.smokeGasId ? gasIdToSmokeMode(eq.smokeGasId) : EQUIPMENT_DEFAULTS.smokeGenerator.mode;
  return {
    ...EQUIPMENT_DEFAULTS.smokeGenerator,
    ...(eq?.smokeGeneratorOn !== undefined ? { enabled: eq.smokeGeneratorOn } : {}),
    ...(eq?.smokeGasId ? { mode, temperatureK: mode === 'dry_ice' ? 205 : mode === 'steam' ? 378 : 298 } : {}),
    ...(s.smokeGenerator ?? {}),
  };
}

export function getEffectiveLaserPointer(): LaserPointerState {
  const s = getExtendedStore();
  const eq = s.equipment;
  return {
    ...EQUIPMENT_DEFAULTS.laserPointer,
    ...(eq?.laserOn !== undefined ? { enabled: eq.laserOn } : {}),
    ...(eq?.laserColorHex ? { colorHex: eq.laserColorHex } : {}),
    ...(s.laserPointer ?? {}),
  };
}

export function getEffectiveBalance(): AnalyticalBalanceState {
  const s = getExtendedStore();
  const eq = s.equipment;
  return {
    ...EQUIPMENT_DEFAULTS.balance,
    ...(eq?.balanceTareG !== undefined ? { taredOffsetG: eq.balanceTareG } : {}),
    ...(s.balance ?? {}),
  };
}

export function getEffectiveRingHeight(): number {
  const rh = getExtendedStore().retortStand?.ringHeight;
  return typeof rh === 'number' && Number.isFinite(rh)
    ? THREE.MathUtils.clamp(rh, 0.145, 0.34)
    : 0.195;
}

export function getEffectiveProbes(): AttachableProbesState {
  const s = getExtendedStore();
  const eq = s.equipment;
  return {
    ...EQUIPMENT_DEFAULTS.probes,
    ...(eq?.activeProbes ?? {}),
    ...(s.probes ?? {}),
    vesselId: s.probes?.vesselId ?? s.selectedVesselId ?? EQUIPMENT_DEFAULTS.probes.vesselId,
  };
}

export function isElectroSandboxActive(): boolean {
  const s = getExtendedStore();
  if (s.showElectroSandbox || s.electroSandboxVisible) return true;
  if (s.sandbox?.activeTab && s.sandbox.activeTab !== 'none') return true;
  return false;
}

export function getEffectivePour(): ActivePourState | null {
  const s = getExtendedStore();
  return s.activePour ?? s.pourState ?? transientSceneState.localPourState;
}

export function getReplaySnapshotForVessel(
  vesselId: string
): CompactVesselSnapshot | null {
  const override =
    transientSceneState.replayOverride ??
    (transientSceneState.replayGetter ? transientSceneState.replayGetter() : null);
  if (!override || !override.isActive) return null;
  for (let i = 0; i < override.vessels.length; i++) {
    const snap = override.vessels[i];
    if (snap && snap.id === vesselId) return snap;
  }
  return null;
}

/**
 * Resolves a vessel state seamlessly blending live store data with any active
 * replay keyframe snapshot (zero allocations where possible).
 */
export function getVesselSnapshotOrLive(vesselId: string): VesselState | undefined {
  const store = useLabStore.getState();
  const live = store.vessels.find((v) => v.id === vesselId);
  if (!live) return undefined;
  const snap = getReplaySnapshotForVessel(vesselId);
  if (!snap) return live;
  return {
    ...live,
    position: snap.position,
    rotation: snap.rotation,
    volumeMl: snap.volumeMl,
    temperatureK: snap.temperatureK,
    pressurePa: snap.pressurePa,
    stirRpm: snap.stirRpm,
    pH: snap.pH,
    baseColorHex: snap.baseColorHex,
    baseOpacity: snap.baseOpacity,
    emissiveIntensity: snap.emissiveIntensity,
    emissiveGlowHex: snap.emissiveGlowHex ?? live.emissiveGlowHex,
    sedimentHeight: snap.sedimentHeight,
    crystalProgress: snap.crystalProgress,
    foamExpansion: snap.foamExpansion,
    plumes: snap.plumes,
    smokeEmissions: snap.smokeEmissions,
  };
}

/**
 * Moves a vessel through extended store action if provided, otherwise falls
 * back to immutable Zustand state update without requiring edits to labStore.
 */
export function commitVesselPosition(
  vesselId: string,
  position: [number, number, number],
  inFumeHood?: boolean
): void {
  const s = getExtendedStore();
  if (typeof s.moveVessel === 'function') {
    s.moveVessel(vesselId, position);
    return;
  }
  if (typeof s.setVesselPosition === 'function') {
    s.setVesselPosition(vesselId, position);
    return;
  }
  useLabStore.setState((prev) => ({
    vessels: prev.vessels.map((v) =>
      v.id === vesselId
        ? {
            ...v,
            position,
            inFumeHood: inFumeHood ?? v.inFumeHood,
          }
        : v
    ),
  }));
}

export const GRAB_DEADZONE_PX = 6;
export const GRAB_LIFT_Y = 0.032;

const VESSEL_BASE_RADIUS: Record<string, number> = {
  beaker: 0.072,
  erlenmeyer: 0.085,
  round_bottom: 0.092,
  pressure_flask: 0.096,
  graduated_cylinder: 0.052,
  volumetric_flask: 0.074,
  separatory_funnel: 0.068,
  test_tube: 0.022,
  burette: 0.02,
  smoke_chamber: 0.098,
};

const BENCH_ITEM_RADIUS: Record<string, number> = {
  crucible: 0.042,
  evaporating_dish: 0.058,
  petri_dish: 0.056,
  buchner_funnel: 0.062,
  mortar_pestle: 0.064,
  reagent_bottle: 0.046,
  dropper_pipette: 0.068,
  test_tube_rack: 0.112,
  condenser: 0.078,
  ice_bath: 0.102,
  centrifuge: 0.098,
  uv_vis_spec: 0.112,
  wash_bottle: 0.046,
  ph_strip_pack: 0.042,
  spatula: 0.085,
  stir_rod: 0.088,
  crucible_tongs: 0.088,
  calorimeter_cup: 0.062,
  gas_syringe: 0.108,
  water_bath: 0.116,
  distillation_rig: 0.132,
  kipp_generator: 0.068,
  pipette_pump: 0.042,
  ph_meter_console: 0.095,
  vortex_mixer: 0.068,
  conductivity_meter: 0.092,
  heating_mantle: 0.088,
  vacuum_pump: 0.104,
};

export function getBenchItemRadius(model: string): number {
  return BENCH_ITEM_RADIUS[model] ?? 0.075;
}

export function getVesselOuterRadius(kind: string, capacityMl: number): number {
  const base = VESSEL_BASE_RADIUS[kind] ?? 0.072;
  const safe = Math.max(10, capacityMl || 250);
  const scale =
    safe <= 250
      ? THREE.MathUtils.clamp(Math.pow(safe / 250, 0.23), 0.6, 1.0)
      : THREE.MathUtils.clamp(Math.pow(safe / 250, 0.215), 1.0, 1.38);
  return base * scale;
}

export function safeFocusCameraOnPoint(
  targetPos: [number, number, number],
  label: string,
  distance = 0.52
): void {
  const s = useLabStore.getState() as unknown as {
    focusCameraOnPoint?: (pos: [number, number, number], lbl: string, dist?: number) => void;
  };
  if (typeof s.focusCameraOnPoint === 'function') {
    s.focusCameraOnPoint(targetPos, label, distance);
  }
}

export function resolveLiveDragPosition(
  dragId: string,
  rawX: number,
  rawZ: number,
  itemRadius: number,
  snapToGrid: boolean,
  allowPourTarget = false
): {
  position: [number, number, number];
  collided: boolean;
  snapTarget: SnapTarget | null;
  pourTargetVesselId: string | null;
  inFumeHood: boolean;
} {
  let x = THREE.MathUtils.clamp(Number.isFinite(rawX) ? rawX : 0, -1.24, 1.2);
  let z = THREE.MathUtils.clamp(Number.isFinite(rawZ) ? rawZ : 0.1, -0.44, 0.44);
  let collided = false;
  let pourTargetVesselId: string | null = null;
  let snapTarget: SnapTarget | null = null;

  const store = useLabStore.getState() as unknown as {
    vessels: VesselState[];
    benchItems?: Array<{ id: string; itemModel: string; position: [number, number, number] }>;
    stagedReagents?: Array<{ id: string; position: [number, number, number]; phase?: string }>;
  };

  // Detect magnetic drag-to-pour target when dragging a vessel with liquid or dry solids near another intact vessel
  if (allowPourTarget) {
    const draggedVessel = store.vessels.find((item) => item.id === dragId);
    const hasContentsToPour = Boolean(
      draggedVessel &&
        (draggedVessel.volumeMl > 0.1 ||
          Object.values(draggedVessel.contents).some((m) => Number.isFinite(m) && m > 1e-6))
    );
    let bestDist = Infinity;
    for (let i = 0; i < store.vessels.length; i++) {
      const v = store.vessels[i]!;
      if (v.id === dragId || v.shattered) continue;
      const otherR = getVesselOuterRadius(v.kind, v.capacityMl);
      const dist = Math.hypot(x - v.position[0], z - v.position[2]);
      const hoverRadius = hasContentsToPour
        ? itemRadius + otherR + 0.07
        : (itemRadius + otherR) * 0.68;
      if (dist < hoverRadius && dist < bestDist) {
        bestDist = dist;
        pourTargetVesselId = v.id;
      }
    }
  }

  // Check LIVE, ENABLED equipment pad snap targets if not currently hovering to pour
  // (NEVER snap onto hidden/off equipment — prevents phantom mid-air floating!)
  const extStore = getExtendedStore();
  const liveHp = getEffectiveHotplate();
  const liveBurner = getEffectiveBurner();
  const liveBal = getEffectiveBalance();
  const hpVisible = isHotplateVisible(extStore);
  const burnerVisible = isBurnerVisible(extStore);

  if (!pourTargetVesselId) {
    const dynamicTargets: SnapTarget[] = [];
    if (allowPourTarget && hpVisible) {
      dynamicTargets.push({
        id: 'hotplate',
        label: 'Hotplate Pad',
        position: [liveHp.position[0], BENCH_TOP_Y, liveHp.position[2]],
        radius: 0.13,
      });
    }
    if (allowPourTarget && burnerVisible) {
      dynamicTargets.push({
        id: 'burner',
        label: 'Burner Ring',
        position: [liveBurner.position[0], BENCH_TOP_Y, liveBurner.position[2]],
        radius: 0.12,
      });
    }
    if (liveBal.enabled) {
      dynamicTargets.push({
        id: 'balance',
        label: 'Balance Pan',
        position: [liveBal.position[0], BENCH_TOP_Y + 0.056, liveBal.position[2]],
        radius: 0.10,
      });
    }
    dynamicTargets.push({
      id: 'hood_center',
      label: 'Fume Hood',
      position: [0.85, FUME_HOOD_FLOOR_Y, -0.18],
      radius: 0.16,
      inFumeHood: true,
    });

    for (let i = 0; i < dynamicTargets.length; i++) {
      const target = dynamicTargets[i]!;
      const dx = x - target.position[0];
      const dz = z - target.position[2];
      if (Math.hypot(dx, dz) <= target.radius) {
        x = target.position[0];
        z = target.position[2];
        snapTarget = target;
        break;
      }
    }
  }

  // Collect obstacle circles from live vessels & bench items (excluding self & active pour target)
  const obstacles: Array<{ x: number; z: number; r: number }> = [];
  for (let i = 0; i < store.vessels.length; i++) {
    const v = store.vessels[i]!;
    if (v.id === dragId || v.id === pourTargetVesselId || v.shattered) continue;
    obstacles.push({
      x: v.position[0],
      z: v.position[2],
      r: getVesselOuterRadius(v.kind, v.capacityMl),
    });
  }
  if (store.benchItems) {
    for (let i = 0; i < store.benchItems.length; i++) {
      const it = store.benchItems[i]!;
      if (it.id === dragId) continue;
      obstacles.push({
        x: it.position[0],
        z: it.position[2],
        r: getBenchItemRadius(it.itemModel),
      });
    }
  }
  if (store.stagedReagents) {
    for (let i = 0; i < store.stagedReagents.length; i++) {
      const b = store.stagedReagents[i]!;
      if (b.id === dragId) continue;
      obstacles.push({
        x: b.position[0],
        z: b.position[2],
        r: b.phase === 'solid' ? 0.052 : 0.046,
      });
    }
  }
  // Treat visible built-in hotplate chassis & Bunsen burner barrel as solid obstacles
  // whenever the dragged object is NOT snapping directly onto them (prevents side-clipping!)
  if (dragId !== 'builtin-hotplate' && hpVisible && snapTarget?.id !== 'hotplate') {
    obstacles.push({
      x: liveHp.position[0],
      z: liveHp.position[2],
      r: 0.125,
    });
  }
  if (dragId !== 'builtin-burner' && burnerVisible && snapTarget?.id !== 'burner') {
    obstacles.push({
      x: liveBurner.position[0],
      z: liveBurner.position[2],
      r: 0.068,
    });
  }

  // 6-pass circle separation + fume hood left wall exclusion + bench clamp
  if (!pourTargetVesselId) {
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i]!;
        const dx = x - ob.x;
        const dz = z - ob.z;
        const dist = Math.hypot(dx, dz);
        const minDist = itemRadius + ob.r + 0.012;
        if (dist < minDist) {
          collided = true;
          const nx = dist > 0.001 ? dx / dist : 1;
          const nz = dist > 0.001 ? dz / dist : 0;
          const push = minDist - dist;
          x += nx * push;
          z += nz * push;
        }
      }
      // Forbid clipping the fume-hood left wall (x in [0.365, 0.465] when z < 0.24)
      if (z < 0.24 && x > 0.365 - itemRadius && x < 0.465 + itemRadius) {
        if (x >= 0.365 && x <= 0.465) {
          collided = true;
          x = x < 0.415 ? 0.365 - itemRadius : 0.465 + itemRadius;
        }
      }
      x = THREE.MathUtils.clamp(x, -1.24, 1.2);
      z = THREE.MathUtils.clamp(z, -0.44, 0.44);
    }
  }

  const inHood = x > 0.42 && z < 0.22;
  const surfaceY = inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;

  if (snapToGrid && !snapTarget && !collided && !pourTargetVesselId) {
    const step = 0.06;
    x = Math.round(x / step) * step;
    z = Math.round(z / step) * step;
  }

  return {
    position: [x, surfaceY, z],
    collided,
    snapTarget,
    pourTargetVesselId,
    inFumeHood: inHood,
  };
}

/**
 * Finds the best snap position for a dragged vessel (equipment pad first, then
 * 0.06 m bench grid when grid overlay is enabled).
 */
export function computeSnappedPosition(
  rawX: number,
  rawZ: number,
  snapToGrid: boolean
): {
  position: [number, number, number];
  snapTarget: SnapTarget | null;
  inFumeHood: boolean;
} {
  // Clamp to lab benchtop / fume hood bounds
  const x = THREE.MathUtils.clamp(rawX, -1.28, 1.24);
  const z = THREE.MathUtils.clamp(rawZ, -0.44, 0.44);

  // Check equipment pad snap targets
  for (let i = 0; i < EQUIPMENT_SNAP_TARGETS.length; i++) {
    const target = EQUIPMENT_SNAP_TARGETS[i]!;
    const dx = x - target.position[0];
    const dz = z - target.position[2];
    if (Math.hypot(dx, dz) <= target.radius) {
      return {
        position: [target.position[0], target.position[1], target.position[2]],
        snapTarget: target,
        inFumeHood: Boolean(target.inFumeHood),
      };
    }
  }

  // Fume hood interior region check
  const inHood = x > 0.42 && z < 0.22;
  const surfaceY = inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;

  if (snapToGrid) {
    const step = 0.06;
    return {
      position: [Math.round(x / step) * step, surfaceY, Math.round(z / step) * step],
      snapTarget: null,
      inFumeHood: inHood,
    };
  }

  return {
    position: [x, surfaceY, z],
    snapTarget: null,
    inFumeHood: inHood,
  };
}

/**
 * Creates a soft procedural puff CanvasTexture for volumetric smoke/fog sprites.
 */
export function createSmokePuffTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const half = size * 0.5;
    // Layer 5 slightly offset radial puffs for organic billowing silhouette
    const lobes = [
      { ox: 0, oy: 0, r: 0.48, a: 0.55 },
      { ox: -0.14, oy: -0.09, r: 0.34, a: 0.32 },
      { ox: 0.16, oy: -0.05, r: 0.32, a: 0.3 },
      { ox: -0.07, oy: 0.14, r: 0.33, a: 0.28 },
      { ox: 0.11, oy: 0.12, r: 0.28, a: 0.25 },
    ];
    for (const l of lobes) {
      const cx = half + l.ox * size;
      const cy = half + l.oy * size;
      const rad = l.r * size;
      const grad = ctx.createRadialGradient(cx, cy, rad * 0.05, cx, cy, rad);
      grad.addColorStop(0.0, `rgba(255,255,255,${l.a})`);
      grad.addColorStop(0.45, `rgba(255,255,255,${l.a * 0.58})`);
      grad.addColorStop(0.78, `rgba(255,255,255,${l.a * 0.16})`);
      grad.addColorStop(1.0, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp radial spark/glow sprite texture for sparks & flame emission.
 */
export function createGlowSpriteTexture(size = 64): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.22, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
