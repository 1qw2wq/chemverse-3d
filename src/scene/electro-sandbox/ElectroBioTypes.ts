import type { LabLightingMode } from '@/engine/types';
import {
  createDefaultElectroCellConfig,
  evaluateElectroCell,
  type CellMode,
  type ElectroCellConfig,
  type ElectrodeId,
  type SaltBridgeId,
} from '@/engine/electrochem/electrochemSolver';
import {
  createDefaultGelConfig,
  simulateGelElectrophoresis,
  type ColorimetricAssayId,
  type EnzymeId,
  type GelElectrophoresisConfig,
} from '@/engine/biochem/biochemSolver';
import {
  createBreadboardNetlist,
  solveCircuitMNA,
  type CircuitSolveResult,
} from '@/engine/circuits/mnaSolver';

export type ElectroBioFocusModule = 'all' | 'electro' | 'circuits' | 'gel';

export type CircuitPowerMode = 'galvanic' | 'dc_supply';

export interface ElectroBioSandboxState {
  // Electrochemistry (Galvanic / Electrolytic)
  cellMode: CellMode;
  leftElectrode: ElectrodeId;
  rightElectrode: ElectrodeId;
  leftConcentrationM: number;
  rightConcentrationM: number;
  saltBridge: SaltBridgeId;
  temperatureK: number;
  seriesCellCount: number;
  platingAcceleration: number;

  // Breadboard & MNA Circuit
  powerMode: CircuitPowerMode;
  dcSupplyVoltageV: number;
  seriesResistorOhm: number;
  potentiometerOhm: number;
  switchClosed: boolean;
  ledForwardVoltageV: number;
  ledMaxCurrentMa: number;
  ledColorHex: string;
  burnedOutLedIds: string[];

  // Gel Electrophoresis
  gelConfig: GelElectrophoresisConfig;
  gelRunning: boolean;

  // Biochemistry Kinetics & Assay metadata (optional live readout)
  enzymeId: EnzymeId;
  substrateMm: number;
  competitiveInhibitorMm: number;
  nonCompetitiveInhibitorMm: number;
  assayId: ColorimetricAssayId;
  assayAnalyteLevel: number;
}

export interface ElectroBioLiveMetrics {
  cellVoltageV: number;
  openCircuitStackVoltageV: number;
  cellCurrentMa: number;
  electronDirection: 'left_to_right' | 'right_to_left' | 'none';
  cathodePlatingThicknessMm: number;
  cathodePlatedMassG: number;
  anodeCorrodedMassG: number;
  cathodeGasMoles: number;
  anodeGasMoles: number;
  ledBrightness: number;
  ledCurrentMa: number;
  ledBurnedOut: boolean;
  multimeterVoltageV: number;
  multimeterCurrentMa: number;
  gelCurrentMa: number;
  gelRunTimeMin: number;
  gelDyeFrontFraction: number;
  leftConcM?: number;
  rightConcM?: number;
}

export interface ElectroBioSandbox3DProps {
  /** World anchor position (y = bench top surface, default [0, 0.78, 0.08]) */
  position?: [number, number, number];
  /** World Y rotation (radians) */
  rotation?: [number, number, number];
  /** Optional uniform scale */
  scale?: number;
  /** Toggle visibility without unmounting geometries */
  visible?: boolean;
  /** Matches scene lightingMode ('uv_darkroom' makes gel bands & LEDs pop with HDR bloom) */
  lightingMode?: LabLightingMode;
  /** Show all 3 stations side-by-side or center a single module */
  focusModule?: ElectroBioFocusModule;
  /** Optional partial state overrides from parent store (@ui-curriculum) */
  stateOverrides?: Partial<ElectroBioSandboxState>;
  /** Fires when user toggles the 3D switch directly on the breadboard */
  onToggleSwitch?: (closed: boolean) => void;
  /** Fires when user rotates/clicks the 3D potentiometer knob */
  onPotentiometerChange?: (resistanceOhm: number) => void;
  /** Fires when an LED burns out due to over-current */
  onLedBurnout?: (ledId: string, peakCurrentMa: number) => void;
  /** Fires ~4Hz with live computed solver metrics for UI/Telemetry docks */
  onMetricsUpdate?: (metrics: ElectroBioLiveMetrics) => void;
  /** Increment to clear latched LED burnout & plating counters */
  resetNonce?: number;
}

export function createDefaultElectroBioSandboxState(): ElectroBioSandboxState {
  return {
    cellMode: 'galvanic',
    leftElectrode: 'Zn',
    rightElectrode: 'Cu',
    leftConcentrationM: 1.0,
    rightConcentrationM: 1.0,
    saltBridge: 'KCl',
    temperatureK: 298.15,
    seriesCellCount: 2,
    platingAcceleration: 180, // Makes plating/corrosion visibly grow during lab demos

    powerMode: 'galvanic',
    dcSupplyVoltageV: 4.5,
    seriesResistorOhm: 68,
    potentiometerOhm: 0,
    switchClosed: true,
    ledForwardVoltageV: 1.85,
    ledMaxCurrentMa: 35,
    ledColorHex: '#22c55e',
    burnedOutLedIds: [],

    gelConfig: createDefaultGelConfig(),
    gelRunning: true,

    enzymeId: 'catalase',
    substrateMm: 25,
    competitiveInhibitorMm: 0,
    nonCompetitiveInhibitorMm: 0,
    assayId: 'benedicts',
    assayAnalyteLevel: 0.85,
  };
}

/** Builds an ElectroCellConfig from sandbox state. */
export function buildElectroCellConfig(
  state: ElectroBioSandboxState,
  externalLoadOhm = 100
): ElectroCellConfig {
  return createDefaultElectroCellConfig({
    mode: state.cellMode,
    leftElectrode: state.leftElectrode,
    rightElectrode: state.rightElectrode,
    leftConcentrationM: state.leftConcentrationM,
    rightConcentrationM: state.rightConcentrationM,
    temperatureK: state.temperatureK,
    saltBridge: state.saltBridge,
    appliedVoltageV: state.dcSupplyVoltageV,
    seriesCellCount: state.seriesCellCount,
    externalLoadOhm,
  });
}

/** Pure helper that solves the current breadboard circuit coupled to the galvanic cell. */
export function solveSandboxCircuit(state: ElectroBioSandboxState): {
  electroTelemetry: ReturnType<typeof evaluateElectroCell>;
  circuitResult: CircuitSolveResult;
  gelResult: ReturnType<typeof simulateGelElectrophoresis>;
} {
  const electroConfig = buildElectroCellConfig(
    state,
    Math.max(1, state.seriesResistorOhm + state.potentiometerOhm)
  );
  const electroTelemetry = evaluateElectroCell(electroConfig);

  const netlist = createBreadboardNetlist({
    powerMode: state.powerMode,
    dcSupplyVoltageV: state.dcSupplyVoltageV,
    galvanicCellVoltageV: electroTelemetry.openCircuitStackVoltageV,
    galvanicInternalResistanceOhm: electroTelemetry.internalResistanceOhm,
    seriesResistorOhm: state.seriesResistorOhm,
    potentiometerOhm: state.potentiometerOhm,
    switchClosed: state.switchClosed,
    ledForwardVoltageV: state.ledForwardVoltageV,
    ledMaxCurrentMa: state.ledMaxCurrentMa,
    ledColorHex: state.ledColorHex,
  });

  const circuitResult = solveCircuitMNA(netlist, {
    burnedOutLedIds: state.burnedOutLedIds,
  });

  const gelResult = simulateGelElectrophoresis(state.gelConfig);
  return { electroTelemetry, circuitResult, gelResult };
}

// ============================================================================
// Standard 4-Band Resistor Color Code Calculator (for 3D axial resistor)
// ============================================================================

const DIGIT_COLORS = [
  '#111827', // 0 Black
  '#78350f', // 1 Brown
  '#dc2626', // 2 Red
  '#ea580c', // 3 Orange
  '#eab308', // 4 Yellow
  '#16a34a', // 5 Green
  '#2563eb', // 6 Blue
  '#7c3aed', // 7 Violet
  '#6b7280', // 8 Grey
  '#f8fafc', // 9 White
];

const MULTIPLIER_COLORS: Record<number, string> = {
  [-2]: '#cbd5e1', // Silver 0.01
  [-1]: '#d4a017', // Gold 0.1
  0: '#111827',
  1: '#78350f',
  2: '#dc2626',
  3: '#ea580c',
  4: '#eab308',
  5: '#16a34a',
  6: '#2563eb',
};

export function getResistorColorBands(resistanceOhm: number): [string, string, string, string] {
  const safe = Math.max(1, Math.min(99_000_000, resistanceOhm));
  const exp = Math.floor(Math.log10(safe)) - 1;
  const scaled = Math.round(safe / Math.pow(10, exp));
  let d1 = Math.floor(scaled / 10);
  let d2 = scaled % 10;
  let mult = exp;
  if (d1 >= 10) {
    d1 = 1;
    d2 = 0;
    mult += 1;
  }
  return [
    DIGIT_COLORS[Math.max(0, Math.min(9, d1))] ?? '#78350f',
    DIGIT_COLORS[Math.max(0, Math.min(9, d2))] ?? '#111827',
    MULTIPLIER_COLORS[Math.max(-2, Math.min(6, mult))] ?? '#78350f',
    '#d4a017', // ±5% gold tolerance band
  ];
}
