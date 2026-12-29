/**
 * ChemVerse 3D — Modified Nodal Analysis (MNA) Circuit Solver (Pure TypeScript)
 *
 * Uses mathjs linear algebra (`lusolve`) to solve real DC/transient MNA matrices
 *   [ G  B ] [ v ]   [ i ]
 *   [ C  D ] [ j ] = [ e ]
 *
 * Supports:
 * - dc_source (independent voltage source with optional internal resistance)
 * - galvanic_cell (voltage source with internal resistance)
 * - resistor
 * - potentiometer
 * - switch (closed low-R / open high-R)
 * - wire
 * - led (piecewise-linear forward voltage Vf, brightness 0..1, burnout when I > maxCurrentMa)
 * - electrolytic_cell (back-EMF voltage + solution resistance)
 * - gel_tank (buffer resistance)
 * - ammeter (low shunt resistance, reports exact branch current)
 * - voltmeter (high input resistance, reports exact node voltage difference)
 */

import { lusolve, matrix } from 'mathjs';
import type {
  CircuitComponent,
  CircuitNetlist,
  CompactCircuitSnapshot,
} from '@/engine/types';

export interface LedDynamicState {
  id: string;
  forwardVoltageV: number;
  voltageDropV: number;
  currentMa: number;
  conducting: boolean;
  brightness: number; // 0..1
  burnedOut: boolean;
  maxCurrentMa: number;
  colorHex: string;
}

export interface CircuitSolveResult {
  nodeVoltages: Record<string, number>;
  /** Branch current flowing from nodeA -> nodeB (in mA) */
  branchCurrentsMa: Record<string, number>;
  /** Branch voltage drop V(nodeA) - V(nodeB) (in V) */
  branchVoltagesV: Record<string, number>;
  /** Power dissipated/supplied in mW (positive = absorbed) */
  branchPowerMw: Record<string, number>;
  /** LED illumination & burnout status keyed by component id */
  leds: Record<string, LedDynamicState>;
  /** IDs of LEDs that have burned out */
  burnedOutLedIds: string[];
  /** Ammeter readings (mA) keyed by component id */
  ammeterReadingsMa: Record<string, number>;
  /** Voltmeter readings (V) keyed by component id */
  voltmeterReadingsV: Record<string, number>;
  /** Number of nonlinear piecewise-linear LED iterations executed */
  iterations: number;
  converged: boolean;
  /** Compact snapshot compatible with ReplayKeyframe */
  snapshot: CompactCircuitSnapshot;
}

export interface SolveCircuitOptions {
  /** Previously burned-out LED component IDs (latch open-circuit) */
  burnedOutLedIds?: Iterable<string>;
  /** Dynamic on-resistance of conducting LEDs (Ohm) */
  ledOnResistanceOhm?: number;
  /** Rated current corresponding to brightness = 1.0 (mA) */
  ledNominalCurrentMa?: number;
  /** Maximum nonlinear diode iterations */
  maxIterations?: number;
}

const DEFAULT_LED_VF_V = 2.0;
const DEFAULT_LED_MAX_MA = 35;
const DEFAULT_LED_NOMINAL_MA = 18;
const DEFAULT_LED_ON_R = 12;
const OPEN_CIRCUIT_R = 1e9;
const SWITCH_CLOSED_R = 1e-3;
const WIRE_R = 1e-4;
const AMMETER_R = 1e-2;
const VOLTMETER_R = 1e9;
const GMIN = 1e-11; // Diagonal stabilization to avoid singular matrices on floating nodes

interface InternalBranch {
  comp: CircuitComponent;
  /** Equivalent conductance (1/R) for linear stamping */
  resistanceOhm: number;
  /** Independent voltage source value (nodeA - nodeB) if V-stamped */
  voltageSourceV?: number;
  isLed?: boolean;
  ledConducting?: boolean;
  ledVfV?: number;
  ledBurnedOut?: boolean;
}

function getDefaultResistance(comp: CircuitComponent): number {
  switch (comp.kind) {
    case 'resistor':
      return Math.max(1e-3, comp.resistanceOhm ?? 100);
    case 'potentiometer':
      return Math.max(1e-2, comp.resistanceOhm ?? 250);
    case 'switch':
      return comp.closed ? SWITCH_CLOSED_R : OPEN_CIRCUIT_R;
    case 'wire':
      return WIRE_R;
    case 'ammeter':
      return AMMETER_R;
    case 'voltmeter':
      return VOLTMETER_R;
    case 'gel_tank':
      return Math.max(1, comp.resistanceOhm ?? 300);
    case 'electrolytic_cell':
      return Math.max(0.5, comp.resistanceOhm ?? 15);
    case 'dc_source':
      return Math.max(0, comp.resistanceOhm ?? 0);
    case 'galvanic_cell':
      return Math.max(0, comp.resistanceOhm ?? 5);
    case 'led':
      return OPEN_CIRCUIT_R;
  }
}

/**
 * Solves a single linear MNA system `A * x = z` using `mathjs.lusolve`.
 */
function solveLinearMna(
  nonGroundNodes: string[],
  groundNode: string,
  branches: InternalBranch[]
): {
  nodeVoltages: Record<string, number>;
  sourceCurrentsA: Map<string, number>;
} {
  const nodeIndex = new Map<string, number>();
  nonGroundNodes.forEach((name, idx) => nodeIndex.set(name, idx));

  const nNodes = nonGroundNodes.length;
  const voltageSources: InternalBranch[] = branches.filter(
    (b) => b.voltageSourceV !== undefined
  );
  const mSources = voltageSources.length;
  const size = nNodes + mSources;

  const nodeVoltages: Record<string, number> = { [groundNode]: 0 };
  const sourceCurrentsA = new Map<string, number>();

  if (size === 0) {
    return { nodeVoltages, sourceCurrentsA };
  }

  // Allocate dense MNA matrix A and RHS vector z
  const A: number[][] = Array.from({ length: size }, () => Array(size).fill(0));
  const z: number[] = Array(size).fill(0);

  // Conductance stabilization GMIN on every node diagonal
  for (let i = 0; i < nNodes; i++) {
    A[i]![i] = GMIN;
  }

  // Stamp passive resistive branches directly into G submatrix
  for (const b of branches) {
    if (b.voltageSourceV !== undefined) continue;
    const g = 1 / Math.max(1e-6, b.resistanceOhm);
    const iA = nodeIndex.get(b.comp.nodeA);
    const iB = nodeIndex.get(b.comp.nodeB);
    if (iA !== undefined) A[iA]![iA]! += g;
    if (iB !== undefined) A[iB]![iB]! += g;
    if (iA !== undefined && iB !== undefined) {
      A[iA]![iB]! -= g;
      A[iB]![iA]! -= g;
    }
  }

  // Stamp voltage sources (including Norton-Thevenin internal series R via augmented row)
  voltageSources.forEach((vs, k) => {
    const row = nNodes + k;
    const iA = nodeIndex.get(vs.comp.nodeA);
    const iB = nodeIndex.get(vs.comp.nodeB);
    // Constraint: V(nodeA) - V(nodeB) - R_int * I_k = V_source
    // Note: I_k is defined as current flowing INTO nodeA from the source
    if (iA !== undefined) {
      A[iA]![row]! += 1;
      A[row]![iA]! += 1;
    }
    if (iB !== undefined) {
      A[iB]![row]! -= 1;
      A[row]![iB]! -= 1;
    }
    const rInt = Math.max(0, vs.resistanceOhm);
    if (rInt > 0) {
      // With positive I_k leaving nodeA: V(A) - V(B) + R_int * I_k = V_s
      // Since standard MNA stamps +1 at (iA, row), I_k flows INTO nodeA.
      // Thus voltage drop across internal resistance is -R_int * I_k.
      A[row]![row]! -= rInt;
    }
    z[row] = vs.voltageSourceV ?? 0;
  });

  // Solve A * x = z with mathjs LU solver
  const solMatrix = lusolve(matrix(A), matrix(z.map((val) => [val])));
  const solArray = solMatrix.toArray() as number[][];

  for (let i = 0; i < nNodes; i++) {
    const val = solArray[i]?.[0] ?? 0;
    nodeVoltages[nonGroundNodes[i]!] = Number.isFinite(val) ? val : 0;
  }

  voltageSources.forEach((vs, k) => {
    const rawIk = solArray[nNodes + k]?.[0] ?? 0;
    // Branch current flowing from nodeA -> nodeB matches standard passive sign convention:
    // positive for loads/LEDs/electrolytic cells absorbing power, negative for sources delivering power.
    sourceCurrentsA.set(vs.comp.id, Number.isFinite(rawIk) ? rawIk : 0);
  });

  return { nodeVoltages, sourceCurrentsA };
}

/**
 * Solves a circuit netlist via Modified Nodal Analysis (MNA) with iterative
 * piecewise-linear LED diode modeling and over-current burnout protection.
 */
export function solveCircuitMNA(
  netlist: CircuitNetlist,
  options: SolveCircuitOptions = {}
): CircuitSolveResult {
  const ground = netlist.groundNode;
  const burnedSet = new Set<string>(options.burnedOutLedIds ?? []);
  const ledOnR = options.ledOnResistanceOhm ?? DEFAULT_LED_ON_R;
  const ledNominalMa = options.ledNominalCurrentMa ?? DEFAULT_LED_NOMINAL_MA;
  const maxIterations = options.maxIterations ?? 16;

  // Collect all unique non-ground nodes
  const nodeSet = new Set<string>();
  for (const c of netlist.components) {
    if (c.nodeA !== ground) nodeSet.add(c.nodeA);
    if (c.nodeB !== ground) nodeSet.add(c.nodeB);
  }
  const nonGroundNodes = Array.from(nodeSet).sort();

  // Track piecewise-linear diode conducting state across iterations
  const ledConductingState = new Map<string, boolean>();
  for (const c of netlist.components) {
    if (c.kind === 'led') {
      ledConductingState.set(c.id, false);
    }
  }

  let iterations = 0;
  let converged = false;
  let lastVoltages: Record<string, number> = { [ground]: 0 };
  let lastSourceCurrents = new Map<string, number>();

  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    const branches: InternalBranch[] = netlist.components.map((comp) => {
      if (comp.kind === 'dc_source' || comp.kind === 'galvanic_cell') {
        return {
          comp,
          resistanceOhm: getDefaultResistance(comp),
          voltageSourceV: comp.voltageV ?? 0,
        };
      }
      if (comp.kind === 'electrolytic_cell') {
        // Back-EMF opposing applied current (defaults to 1.23 V water decomposition)
        return {
          comp,
          resistanceOhm: getDefaultResistance(comp),
          voltageSourceV: comp.voltageV ?? 1.229,
        };
      }
      if (comp.kind === 'led') {
        const isBurned = burnedSet.has(comp.id);
        const conducting = !isBurned && (ledConductingState.get(comp.id) ?? false);
        const vf = comp.forwardVoltageV ?? DEFAULT_LED_VF_V;
        if (conducting) {
          return {
            comp,
            resistanceOhm: ledOnR,
            voltageSourceV: vf,
            isLed: true,
            ledConducting: true,
            ledVfV: vf,
            ledBurnedOut: false,
          };
        }
        return {
          comp,
          resistanceOhm: OPEN_CIRCUIT_R,
          isLed: true,
          ledConducting: false,
          ledVfV: vf,
          ledBurnedOut: isBurned,
        };
      }
      return {
        comp,
        resistanceOhm: getDefaultResistance(comp),
      };
    });

    const solved = solveLinearMna(nonGroundNodes, ground, branches);
    lastVoltages = solved.nodeVoltages;
    lastSourceCurrents = solved.sourceCurrentsA;

    // Check LED piecewise-linear state transitions & over-current burnout
    let anyChanged = false;
    for (const b of branches) {
      if (!b.isLed) continue;
      if (burnedSet.has(b.comp.id)) {
        if (ledConductingState.get(b.comp.id)) {
          ledConductingState.set(b.comp.id, false);
          anyChanged = true;
        }
        continue;
      }

      const vA = lastVoltages[b.comp.nodeA] ?? 0;
      const vB = lastVoltages[b.comp.nodeB] ?? 0;
      const vDrop = vA - vB;
      const vf = b.ledVfV ?? DEFAULT_LED_VF_V;
      const wasOn = ledConductingState.get(b.comp.id) ?? false;

      if (!wasOn && vDrop >= vf) {
        ledConductingState.set(b.comp.id, true);
        anyChanged = true;
      } else if (wasOn) {
        const iA = lastSourceCurrents.get(b.comp.id) ?? 0;
        const iMa = iA * 1000;
        if (iMa <= 0.01) {
          // Reverse-biased or no forward current -> turn diode off
          ledConductingState.set(b.comp.id, false);
          anyChanged = true;
        }
      }
    }

    if (!anyChanged) {
      // Check if any conducting LED exceeded its maxCurrentMa -> burn it out and re-solve!
      let newBurnout = false;
      for (const comp of netlist.components) {
        if (comp.kind !== 'led' || burnedSet.has(comp.id)) continue;
        if (!ledConductingState.get(comp.id)) continue;
        const iMa = (lastSourceCurrents.get(comp.id) ?? 0) * 1000;
        const maxMa = comp.maxCurrentMa ?? DEFAULT_LED_MAX_MA;
        if (iMa > maxMa) {
          burnedSet.add(comp.id);
          ledConductingState.set(comp.id, false);
          newBurnout = true;
        }
      }
      if (!newBurnout) {
        converged = true;
        break;
      }
    }
  }

  // Extract final branch results
  const branchCurrentsMa: Record<string, number> = {};
  const branchVoltagesV: Record<string, number> = {};
  const branchPowerMw: Record<string, number> = {};
  const leds: Record<string, LedDynamicState> = {};
  const ammeterReadingsMa: Record<string, number> = {};
  const voltmeterReadingsV: Record<string, number> = {};
  const ledBrightnessSnapshot: Record<string, number> = {};
  let cellVoltageV = 0;

  for (const comp of netlist.components) {
    const vA = lastVoltages[comp.nodeA] ?? 0;
    const vB = lastVoltages[comp.nodeB] ?? 0;
    const vDrop = vA - vB;
    branchVoltagesV[comp.id] = vDrop;

    let currentA = 0;
    if (
      comp.kind === 'dc_source' ||
      comp.kind === 'galvanic_cell' ||
      comp.kind === 'electrolytic_cell'
    ) {
      currentA = lastSourceCurrents.get(comp.id) ?? 0;
      if (comp.kind === 'galvanic_cell') {
        cellVoltageV = Math.max(cellVoltageV, Math.abs(comp.voltageV ?? vDrop));
      }
    } else if (comp.kind === 'led') {
      const burnedOut = burnedSet.has(comp.id);
      const conducting = !burnedOut && (ledConductingState.get(comp.id) ?? false);
      currentA = conducting ? (lastSourceCurrents.get(comp.id) ?? 0) : vDrop / OPEN_CIRCUIT_R;
      const currentMa = Math.max(0, currentA * 1000);
      const brightness = conducting
        ? Math.max(0, Math.min(1, currentMa / Math.max(1, ledNominalMa)))
        : 0;
      leds[comp.id] = {
        id: comp.id,
        forwardVoltageV: comp.forwardVoltageV ?? DEFAULT_LED_VF_V,
        voltageDropV: vDrop,
        currentMa,
        conducting,
        brightness,
        burnedOut,
        maxCurrentMa: comp.maxCurrentMa ?? DEFAULT_LED_MAX_MA,
        colorHex: comp.colorHex ?? '#ef4444',
      };
      ledBrightnessSnapshot[comp.id] = brightness;
    } else {
      currentA = vDrop / Math.max(1e-6, getDefaultResistance(comp));
    }

    const currentMa = currentA * 1000;
    branchCurrentsMa[comp.id] = currentMa;
    branchPowerMw[comp.id] = vDrop * currentMa;

    if (comp.kind === 'ammeter') {
      ammeterReadingsMa[comp.id] = currentMa;
    }
    if (comp.kind === 'voltmeter') {
      voltmeterReadingsV[comp.id] = vDrop;
    }
  }

  return {
    nodeVoltages: lastVoltages,
    branchCurrentsMa,
    branchVoltagesV,
    branchPowerMw,
    leds,
    burnedOutLedIds: Array.from(burnedSet),
    ammeterReadingsMa,
    voltmeterReadingsV,
    iterations,
    converged,
    snapshot: {
      nodeVoltages: { ...lastVoltages },
      branchCurrentsMa: { ...branchCurrentsMa },
      ledBrightness: ledBrightnessSnapshot,
      cellVoltageV,
    },
  };
}

// ============================================================================
// Circuit Preset Netlist Builders (for 3D Breadboard & Tests)
// ============================================================================

export interface BreadboardCircuitParams {
  /** 'galvanic' powers the breadboard from the galvanic cell; 'dc_supply' from benchtop PSU */
  powerMode: 'galvanic' | 'dc_supply';
  dcSupplyVoltageV: number;
  galvanicCellVoltageV: number;
  galvanicInternalResistanceOhm: number;
  seriesResistorOhm: number;
  potentiometerOhm: number;
  switchClosed: boolean;
  ledForwardVoltageV: number;
  ledMaxCurrentMa: number;
  ledColorHex: string;
}

export function createBreadboardNetlist(params: BreadboardCircuitParams): CircuitNetlist {
  const source: CircuitComponent =
    params.powerMode === 'galvanic'
      ? {
          id: 'galv_cell',
          kind: 'galvanic_cell',
          label: 'Galvanic Cell',
          nodeA: 'n_src',
          nodeB: 'gnd',
          voltageV: params.galvanicCellVoltageV,
          resistanceOhm: Math.max(0.5, params.galvanicInternalResistanceOhm),
        }
      : {
          id: 'dc_psu',
          kind: 'dc_source',
          label: 'DC Power Supply',
          nodeA: 'n_src',
          nodeB: 'gnd',
          voltageV: params.dcSupplyVoltageV,
          resistanceOhm: 0.2,
        };

  return {
    id: `breadboard-${params.powerMode}`,
    name:
      params.powerMode === 'galvanic'
        ? 'Galvanic Cell → Breadboard LED'
        : 'DC Supply → Breadboard LED',
    groundNode: 'gnd',
    components: [
      source,
      {
        id: 'sw_main',
        kind: 'switch',
        label: 'SPST Switch',
        nodeA: 'n_src',
        nodeB: 'n_sw',
        closed: params.switchClosed,
      },
      {
        id: 'ammeter_1',
        kind: 'ammeter',
        label: 'Multimeter (mA)',
        nodeA: 'n_sw',
        nodeB: 'n_amm',
      },
      {
        id: 'r_series',
        kind: 'resistor',
        label: 'Series Resistor',
        nodeA: 'n_amm',
        nodeB: 'n_res',
        resistanceOhm: Math.max(1, params.seriesResistorOhm),
      },
      {
        id: 'pot_1',
        kind: 'potentiometer',
        label: 'Potentiometer',
        nodeA: 'n_res',
        nodeB: 'n_led_a',
        resistanceOhm: Math.max(0.1, params.potentiometerOhm),
      },
      {
        id: 'led_1',
        kind: 'led',
        label: 'Indicator LED',
        nodeA: 'n_led_a',
        nodeB: 'gnd',
        forwardVoltageV: params.ledForwardVoltageV,
        maxCurrentMa: params.ledMaxCurrentMa,
        colorHex: params.ledColorHex,
      },
      {
        id: 'voltmeter_led',
        kind: 'voltmeter',
        label: 'Voltmeter (LED)',
        nodeA: 'n_led_a',
        nodeB: 'gnd',
      },
      {
        id: 'voltmeter_src',
        kind: 'voltmeter',
        label: 'Voltmeter (Src)',
        nodeA: 'n_src',
        nodeB: 'gnd',
      },
    ],
  };
}

export function createElectrolysisNetlist(
  appliedVoltageV: number,
  decompositionVoltageV = 1.229,
  solutionResistanceOhm = 12,
  switchClosed = true
): CircuitNetlist {
  return {
    id: 'electrolysis-loop',
    name: 'Electrolysis Cell Loop',
    groundNode: 'gnd',
    components: [
      {
        id: 'dc_psu',
        kind: 'dc_source',
        label: 'DC Power Supply',
        nodeA: 'n_pos',
        nodeB: 'gnd',
        voltageV: appliedVoltageV,
        resistanceOhm: 0.2,
      },
      {
        id: 'sw_main',
        kind: 'switch',
        label: 'Power Switch',
        nodeA: 'n_pos',
        nodeB: 'n_sw',
        closed: switchClosed,
      },
      {
        id: 'ammeter_1',
        kind: 'ammeter',
        label: 'Ammeter',
        nodeA: 'n_sw',
        nodeB: 'n_cell',
      },
      {
        id: 'ecell_1',
        kind: 'electrolytic_cell',
        label: 'Electrolytic Cell',
        nodeA: 'n_cell',
        nodeB: 'gnd',
        voltageV: decompositionVoltageV,
        resistanceOhm: solutionResistanceOhm,
      },
    ],
  };
}

export function createGelTankNetlist(
  voltageV: number,
  gelResistanceOhm = 300,
  switchClosed = true
): CircuitNetlist {
  return {
    id: 'gel-tank-loop',
    name: 'Gel Electrophoresis Tank',
    groundNode: 'gnd',
    components: [
      {
        id: 'dc_gel',
        kind: 'dc_source',
        label: 'Gel Power Pack',
        nodeA: 'n_pos',
        nodeB: 'gnd',
        voltageV,
        resistanceOhm: 0.5,
      },
      {
        id: 'sw_gel',
        kind: 'switch',
        label: 'Gel Switch',
        nodeA: 'n_pos',
        nodeB: 'n_sw',
        closed: switchClosed,
      },
      {
        id: 'gel_1',
        kind: 'gel_tank',
        label: 'Agarose Gel Tank',
        nodeA: 'n_sw',
        nodeB: 'gnd',
        resistanceOhm: gelResistanceOhm,
      },
    ],
  };
}
