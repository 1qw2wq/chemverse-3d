/**
 * ChemVerse 3D — Electrochemistry Solver (Pure TypeScript)
 *
 * Implements:
 * - Standard electrode half-cells: Zn, Cu, Ag, Fe, Mg, Pt, C
 * - Nernst equation: E = E° - (R * T / (n * F)) * ln(Q)
 * - Salt bridge electrolytes (KCl, KNO3, NaCl, NH4NO3, agar_kcl, or none)
 * - Faraday's law: cathode plating mass, anode corrosion mass, electrolysis gas moles
 * - Galvanic (spontaneous) & Electrolytic (externally driven) dual half-cell stepping
 */

export const FARADAY_CONSTANT = 96485.33212; // C / mol e-
export const GAS_CONSTANT_R = 8.314462618; // J / (mol * K)
export const STANDARD_TEMP_K = 298.15; // 25 °C

export type ElectrodeId = 'Zn' | 'Cu' | 'Ag' | 'Fe' | 'Mg' | 'Pt' | 'C';

export type SaltBridgeId = 'KCl' | 'KNO3' | 'NaCl' | 'NH4NO3' | 'agar_kcl' | 'none';

export type CellMode = 'galvanic' | 'electrolytic';

export interface ElectrodeSpec {
  id: ElectrodeId;
  name: string;
  symbol: string;
  halfReactionReduction: string;
  /** Standard reduction potential E° (V vs SHE at 298.15 K, 1 M) */
  e0V: number;
  /** Electrons transferred per mole of metal/species in the half-reaction */
  electrons: number;
  /** Molar mass of the solid metal (g/mol); 0 for inert gas-evolving electrodes */
  molarMassGPerMol: number;
  /** Bulk density (g/cm³) for visual plating/corrosion thickness */
  densityGPerCm3: number;
  /** Primary ion formula in aqueous half-cell */
  ionFormula: string;
  /** Visual ion electrolyte color */
  electrolyteColorHex: string;
  /** Visual ion electrolyte opacity (0..1) */
  electrolyteOpacity: number;
  /** Electrode PBR appearance */
  metalColorHex: string;
  metalness: number;
  roughness: number;
  /** True for inert electrodes (Pt, C) where water/ions undergo gas evolution */
  inert: boolean;
  /** Gas evolved at cathode (reduction) when inert */
  cathodeGasFormula?: 'H2';
  /** Gas evolved at anode (oxidation) when inert */
  anodeGasFormula?: 'O2' | 'Cl2';
  /** Default aqueous ion concentration (mol/L) */
  defaultConcentrationM: number;
}

export const ELECTRODE_SPECS: Record<ElectrodeId, ElectrodeSpec> = {
  Mg: {
    id: 'Mg',
    name: 'Magnesium',
    symbol: 'Mg',
    halfReactionReduction: 'Mg²⁺(aq) + 2e⁻ → Mg(s)',
    e0V: -2.372,
    electrons: 2,
    molarMassGPerMol: 24.305,
    densityGPerCm3: 1.738,
    ionFormula: 'Mg²⁺',
    electrolyteColorHex: '#e0f2fe',
    electrolyteOpacity: 0.24,
    metalColorHex: '#d4d8dc',
    metalness: 0.88,
    roughness: 0.28,
    inert: false,
    defaultConcentrationM: 1.0,
  },
  Zn: {
    id: 'Zn',
    name: 'Zinc',
    symbol: 'Zn',
    halfReactionReduction: 'Zn²⁺(aq) + 2e⁻ → Zn(s)',
    e0V: -0.7618,
    electrons: 2,
    molarMassGPerMol: 65.38,
    densityGPerCm3: 7.14,
    ionFormula: 'Zn²⁺',
    electrolyteColorHex: '#dbeafe',
    electrolyteOpacity: 0.24,
    metalColorHex: '#9aa4b2',
    metalness: 0.85,
    roughness: 0.34,
    inert: false,
    defaultConcentrationM: 1.0,
  },
  Fe: {
    id: 'Fe',
    name: 'Iron',
    symbol: 'Fe',
    halfReactionReduction: 'Fe²⁺(aq) + 2e⁻ → Fe(s)',
    e0V: -0.447,
    electrons: 2,
    molarMassGPerMol: 55.845,
    densityGPerCm3: 7.874,
    ionFormula: 'Fe²⁺',
    electrolyteColorHex: '#a7f3d0',
    electrolyteOpacity: 0.38,
    metalColorHex: '#6b7280',
    metalness: 0.82,
    roughness: 0.42,
    inert: false,
    defaultConcentrationM: 1.0,
  },
  Cu: {
    id: 'Cu',
    name: 'Copper',
    symbol: 'Cu',
    halfReactionReduction: 'Cu²⁺(aq) + 2e⁻ → Cu(s)',
    e0V: 0.3419,
    electrons: 2,
    molarMassGPerMol: 63.546,
    densityGPerCm3: 8.96,
    ionFormula: 'Cu²⁺',
    electrolyteColorHex: '#0284c7',
    electrolyteOpacity: 0.62,
    metalColorHex: '#c87533',
    metalness: 0.92,
    roughness: 0.24,
    inert: false,
    defaultConcentrationM: 1.0,
  },
  Ag: {
    id: 'Ag',
    name: 'Silver',
    symbol: 'Ag',
    halfReactionReduction: 'Ag⁺(aq) + e⁻ → Ag(s)',
    e0V: 0.7996,
    electrons: 1,
    molarMassGPerMol: 107.8682,
    densityGPerCm3: 10.49,
    ionFormula: 'Ag⁺',
    electrolyteColorHex: '#e2e8f0',
    electrolyteOpacity: 0.22,
    metalColorHex: '#e5e7eb',
    metalness: 0.96,
    roughness: 0.14,
    inert: false,
    defaultConcentrationM: 1.0,
  },
  Pt: {
    id: 'Pt',
    name: 'Platinum (Inert)',
    symbol: 'Pt',
    halfReactionReduction: '2H⁺(aq) + 2e⁻ → H₂(g)',
    e0V: 0.0,
    electrons: 2,
    molarMassGPerMol: 0,
    densityGPerCm3: 21.45,
    ionFormula: 'H⁺',
    electrolyteColorHex: '#cffafe',
    electrolyteOpacity: 0.25,
    metalColorHex: '#cbd5e1',
    metalness: 0.95,
    roughness: 0.18,
    inert: true,
    cathodeGasFormula: 'H2',
    anodeGasFormula: 'O2',
    defaultConcentrationM: 1.0,
  },
  C: {
    id: 'C',
    name: 'Graphite (Inert)',
    symbol: 'C',
    halfReactionReduction: '2H⁺(aq) + 2e⁻ → H₂(g)',
    e0V: 0.0,
    electrons: 2,
    molarMassGPerMol: 0,
    densityGPerCm3: 2.26,
    ionFormula: 'H⁺',
    electrolyteColorHex: '#bae6fd',
    electrolyteOpacity: 0.26,
    metalColorHex: '#27272a',
    metalness: 0.22,
    roughness: 0.72,
    inert: true,
    cathodeGasFormula: 'H2',
    anodeGasFormula: 'O2',
    defaultConcentrationM: 1.0,
  },
};

export interface SaltBridgeSpec {
  id: SaltBridgeId;
  label: string;
  formula: string;
  resistanceOhm: number;
  cationFormula: string;
  anionFormula: string;
  connected: boolean;
  gelColorHex: string;
}

export const SALT_BRIDGE_SPECS: Record<SaltBridgeId, SaltBridgeSpec> = {
  KCl: {
    id: 'KCl',
    label: 'KCl (aq) Salt Bridge',
    formula: 'KCl',
    resistanceOhm: 3.5,
    cationFormula: 'K⁺',
    anionFormula: 'Cl⁻',
    connected: true,
    gelColorHex: '#e0f2fe',
  },
  KNO3: {
    id: 'KNO3',
    label: 'KNO₃ (aq) Salt Bridge',
    formula: 'KNO₃',
    resistanceOhm: 4.0,
    cationFormula: 'K⁺',
    anionFormula: 'NO₃⁻',
    connected: true,
    gelColorHex: '#f0f9ff',
  },
  NaCl: {
    id: 'NaCl',
    label: 'NaCl (aq) Salt Bridge',
    formula: 'NaCl',
    resistanceOhm: 5.5,
    cationFormula: 'Na⁺',
    anionFormula: 'Cl⁻',
    connected: true,
    gelColorHex: '#dbeafe',
  },
  NH4NO3: {
    id: 'NH4NO3',
    label: 'NH₄NO₃ (aq) Salt Bridge',
    formula: 'NH₄NO₃',
    resistanceOhm: 4.5,
    cationFormula: 'NH₄⁺',
    anionFormula: 'NO₃⁻',
    connected: true,
    gelColorHex: '#ecfeff',
  },
  agar_kcl: {
    id: 'agar_kcl',
    label: 'Agar-KCl Gel Bridge',
    formula: 'Agar·KCl',
    resistanceOhm: 6.5,
    cationFormula: 'K⁺',
    anionFormula: 'Cl⁻',
    connected: true,
    gelColorHex: '#cffafe',
  },
  none: {
    id: 'none',
    label: 'Removed (Open Circuit)',
    formula: '—',
    resistanceOhm: 1e9,
    cationFormula: '',
    anionFormula: '',
    connected: false,
    gelColorHex: 'transparent',
  },
};

export interface ElectroCellConfig {
  mode: CellMode;
  leftElectrode: ElectrodeId;
  rightElectrode: ElectrodeId;
  leftConcentrationM: number;
  rightConcentrationM: number;
  temperatureK: number;
  saltBridge: SaltBridgeId;
  /** External applied voltage in Volts (used in electrolytic mode) */
  appliedVoltageV: number;
  /** Electrolyte solution volume per half-cell (mL) */
  halfCellVolumeMl: number;
  /** Load resistance connected externally across galvanic terminals (Ohm) */
  externalLoadOhm: number;
  /** Number of identical galvanic cells wired in series (default 1) */
  seriesCellCount: number;
  /** Active electrode immersed surface area (cm²) for plating thickness */
  electrodeAreaCm2: number;
  /** Overpotential penalty (V) for electrolytic gas evolution */
  overpotentialV: number;
}

export interface ElectroCellTelemetry {
  anodeId: ElectrodeId;
  cathodeId: ElectrodeId;
  anodeSide: 'left' | 'right';
  cathodeSide: 'left' | 'right';
  e0CellV: number;
  nernstVoltageV: number;
  /** Total open-circuit voltage across series stack (V) */
  openCircuitStackVoltageV: number;
  reactionQuotientQ: number;
  electronsTransferredN: number;
  internalResistanceOhm: number;
  currentA: number;
  currentMa: number;
  spontaneous: boolean;
  /** Cathode plating rate (g/s) */
  cathodePlatingRateGPerSec: number;
  /** Anode corrosion rate (g/s) */
  anodeCorrosionRateGPerSec: number;
  /** Cathode gas evolution rate (mol/s) for H2 */
  cathodeGasRateMolPerSec: number;
  /** Anode gas evolution rate (mol/s) for O2/Cl2 */
  anodeGasRateMolPerSec: number;
  cellNotation: string;
  balancedEquation: string;
  /** Decomposition voltage required if electrolytic (V) */
  decompositionVoltageV: number;
  /** Direction of electrons in external wire */
  electronDirection: 'left_to_right' | 'right_to_left' | 'none';
}

export interface ElectroCellState {
  config: ElectroCellConfig;
  elapsedSec: number;
  leftConcM: number;
  rightConcM: number;
  /** Positive = mass plated onto cathode; negative = mass corroded off anode */
  leftMassDeltaG: number;
  rightMassDeltaG: number;
  /** Cumulative plated mass on the active cathode (g) */
  cathodePlatedMassG: number;
  /** Cumulative corroded mass lost from the active anode (g) */
  anodeCorrodedMassG: number;
  /** Visual thickness estimate on cathode (mm) */
  cathodePlatingThicknessMm: number;
  /** Visual corrosion thinning on anode (mm) */
  anodeCorrosionDepthMm: number;
  /** Cumulative gas moles produced at cathode (H2) */
  cathodeGasMoles: number;
  /** Cumulative gas moles produced at anode (O2 or Cl2) */
  anodeGasMoles: number;
  /** Charge passed Q = ∫ I dt (Coulombs) */
  totalChargeC: number;
  telemetry: ElectroCellTelemetry;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function lcm(a: number, b: number): number {
  return Math.abs(a * b) / gcd(a, b);
}

/** Clamp molarity away from zero to avoid ln(0) singularities */
function safeConc(c: number): number {
  return Math.max(1e-7, Math.min(20, c));
}

/** Clamp evolving half-cell molarity safely within realistic physical limits [0.005 M, 5.0 M] */
function clampEvolvingConc(c: number): number {
  return Math.max(0.005, Math.min(5.0, c));
}

/**
 * Faraday's First Law of Electrolysis:
 * mass (g) = (I * t * M) / (n * F)
 */
export function calculateFaradayMassG(
  currentA: number,
  timeSec: number,
  molarMassGPerMol: number,
  electronsPerMol: number
): number {
  if (electronsPerMol <= 0 || currentA === 0 || timeSec <= 0 || molarMassGPerMol <= 0) {
    return 0;
  }
  return (Math.abs(currentA) * timeSec * molarMassGPerMol) / (electronsPerMol * FARADAY_CONSTANT);
}

/**
 * Faraday's law for gas evolution moles:
 * n_gas = (I * t) / (electronsPerMolGas * F)
 * For water electrolysis: H2 uses 2 e-/mol, O2 uses 4 e-/mol.
 */
export function calculateElectrolysisGasMoles(
  currentA: number,
  timeSec: number,
  electronsPerMolGas: number
): number {
  if (electronsPerMolGas <= 0 || currentA === 0 || timeSec <= 0) return 0;
  return (Math.abs(currentA) * timeSec) / (electronsPerMolGas * FARADAY_CONSTANT);
}

/**
 * Calculates the Nernst cell potential:
 *   E = E° - (R * T / (n * F)) * ln(Q)
 */
export function calculateNernstVoltage(
  e0CellV: number,
  electronsN: number,
  reactionQuotientQ: number,
  temperatureK: number = STANDARD_TEMP_K
): number {
  const safeQ = Math.max(1e-24, Math.min(1e24, reactionQuotientQ));
  const safeN = Math.max(1, electronsN);
  const safeT = Math.max(200, temperatureK);
  return e0CellV - ((GAS_CONSTANT_R * safeT) / (safeN * FARADAY_CONSTANT)) * Math.log(safeQ);
}

/**
 * Evaluates instantaneous electrochemistry telemetry for any pair of electrodes,
 * concentrations, temperature, salt bridge, and cell mode.
 */
export function evaluateElectroCell(
  config: ElectroCellConfig,
  leftConcOverride?: number,
  rightConcOverride?: number
): ElectroCellTelemetry {
  const leftSpec = ELECTRODE_SPECS[config.leftElectrode];
  const rightSpec = ELECTRODE_SPECS[config.rightElectrode];
  const bridge = SALT_BRIDGE_SPECS[config.saltBridge];
  const leftConc = safeConc(leftConcOverride ?? config.leftConcentrationM);
  const rightConc = safeConc(rightConcOverride ?? config.rightConcentrationM);

  // Special case: inert water electrolysis (e.g. Pt|Pt or C|C or Pt|C)
  const bothInert = leftSpec.inert && rightSpec.inert;
  let anodeSide: 'left' | 'right';
  let cathodeSide: 'left' | 'right';

  if (config.mode === 'galvanic') {
    // Higher E° is reduced at the cathode; lower E° is oxidized at the anode
    if (rightSpec.e0V >= leftSpec.e0V) {
      anodeSide = 'left';
      cathodeSide = 'right';
    } else {
      anodeSide = 'right';
      cathodeSide = 'left';
    }
  } else {
    // Electrolytic: external power supply forces left = anode (+), right = cathode (-)
    anodeSide = 'left';
    cathodeSide = 'right';
  }

  const anodeSpec = anodeSide === 'left' ? leftSpec : rightSpec;
  const cathodeSpec = cathodeSide === 'left' ? leftSpec : rightSpec;
  const anodeConc = anodeSide === 'left' ? leftConc : rightConc;
  const cathodeConc = cathodeSide === 'left' ? leftConc : rightConc;

  // Water electrolysis decomposition E° = 1.229 V (O2/H2O +1.229 V vs 2H+/H2 0.00 V)
  const e0CellV = bothInert
    ? config.mode === 'galvanic'
      ? 0
      : -1.229
    : cathodeSpec.e0V - anodeSpec.e0V;

  // Balanced electron count n = LCM(n_anode, n_cathode)
  const n = bothInert ? 4 : lcm(anodeSpec.electrons, cathodeSpec.electrons);
  const anodeCoeff = bothInert ? 2 : n / anodeSpec.electrons;
  const cathodeCoeff = bothInert ? 2 : n / cathodeSpec.electrons;

  // Reaction Quotient Q = [AnodeIon]^anodeCoeff / [CathodeIon]^cathodeCoeff
  // Inert electrodes (aqueous water electrolysis) have unit activity for H2O liquid
  const qNum = anodeSpec.inert ? 1 : Math.pow(anodeConc, anodeCoeff);
  const qDen = cathodeSpec.inert ? 1 : Math.pow(cathodeConc, cathodeCoeff);
  const reactionQuotientQ = bothInert ? 1 : qNum / Math.max(1e-18, qDen);

  const nernstVoltageV = bothInert
    ? e0CellV
    : calculateNernstVoltage(e0CellV, n, reactionQuotientQ, config.temperatureK);

  const seriesCount = Math.max(1, Math.round(config.seriesCellCount || 1));
  const openCircuitStackVoltageV =
    config.mode === 'galvanic' ? Math.max(0, nernstVoltageV) * seriesCount : nernstVoltageV;

  const baseSolutionR = 4.0 / Math.max(0.2, 0.5 * (leftConc + rightConc));
  const internalResistanceOhm = bridge.connected
    ? (bridge.resistanceOhm + baseSolutionR) * (config.mode === 'galvanic' ? seriesCount : 1)
    : 1e9;

  const decompositionVoltageV = bothInert
    ? 1.229 + Math.max(0, config.overpotentialV)
    : Math.max(0, -nernstVoltageV) + Math.max(0, config.overpotentialV);

  let currentA = 0;
  let spontaneous = false;

  if (bridge.connected) {
    if (config.mode === 'galvanic') {
      spontaneous = nernstVoltageV > 1e-4;
      if (spontaneous) {
        const totalR = internalResistanceOhm + Math.max(0.1, config.externalLoadOhm);
        currentA = openCircuitStackVoltageV / totalR;
      }
    } else {
      // Electrolytic mode driven by external power supply
      const netDriveV = config.appliedVoltageV - decompositionVoltageV;
      spontaneous = e0CellV > 0;
      if (netDriveV > 0) {
        currentA = netDriveV / (internalResistanceOhm + Math.max(0.1, config.externalLoadOhm));
      }
    }
  }

  // Faraday rates
  const cathodePlatingRateGPerSec = cathodeSpec.inert
    ? 0
    : calculateFaradayMassG(currentA, 1, cathodeSpec.molarMassGPerMol, cathodeSpec.electrons);
  const anodeCorrosionRateGPerSec = anodeSpec.inert
    ? 0
    : calculateFaradayMassG(currentA, 1, anodeSpec.molarMassGPerMol, anodeSpec.electrons);

  const cathodeGasRateMolPerSec =
    bothInert || cathodeSpec.inert
      ? calculateElectrolysisGasMoles(currentA, 1, 2) // 2H+ + 2e- -> H2
      : 0;
  const anodeGasRateMolPerSec =
    bothInert || anodeSpec.inert
      ? calculateElectrolysisGasMoles(currentA, 1, 4) // 2H2O -> O2 + 4H+ + 4e-
      : 0;

  const cellNotation = bothInert
    ? `${leftSpec.symbol}(s) | H₂O(l), ${leftSpec.ionFormula}(${leftConc.toFixed(2)} M) || H₂O(l), ${rightSpec.ionFormula}(${rightConc.toFixed(2)} M) | ${rightSpec.symbol}(s)`
    : `${anodeSpec.symbol}(s) | ${anodeSpec.ionFormula}(${anodeConc.toFixed(2)} M) || ${cathodeSpec.ionFormula}(${cathodeConc.toFixed(2)} M) | ${cathodeSpec.symbol}(s)`;

  const balancedEquation = bothInert
    ? '2 H₂O(l) → 2 H₂(g) + O₂(g)'
    : `${anodeCoeff === 1 ? '' : anodeCoeff}${anodeSpec.symbol}(s) + ${cathodeCoeff === 1 ? '' : cathodeCoeff}${cathodeSpec.ionFormula}(aq) → ${anodeCoeff === 1 ? '' : anodeCoeff}${anodeSpec.ionFormula}(aq) + ${cathodeCoeff === 1 ? '' : cathodeCoeff}${cathodeSpec.symbol}(s)`;

  let electronDirection: 'left_to_right' | 'right_to_left' | 'none' = 'none';
  if (currentA > 1e-6) {
    electronDirection = anodeSide === 'left' ? 'left_to_right' : 'right_to_left';
  }

  return {
    anodeId: anodeSpec.id,
    cathodeId: cathodeSpec.id,
    anodeSide,
    cathodeSide,
    e0CellV,
    nernstVoltageV,
    openCircuitStackVoltageV,
    reactionQuotientQ,
    electronsTransferredN: n,
    internalResistanceOhm,
    currentA,
    currentMa: currentA * 1000,
    spontaneous,
    cathodePlatingRateGPerSec,
    anodeCorrosionRateGPerSec,
    cathodeGasRateMolPerSec,
    anodeGasRateMolPerSec,
    cellNotation,
    balancedEquation,
    decompositionVoltageV,
    electronDirection,
  };
}

export function createDefaultElectroCellConfig(
  overrides: Partial<ElectroCellConfig> = {}
): ElectroCellConfig {
  const leftElectrode = overrides.leftElectrode ?? 'Mg';
  const rightElectrode = overrides.rightElectrode ?? 'Cu';
  return {
    mode: 'galvanic',
    leftElectrode,
    rightElectrode,
    leftConcentrationM: ELECTRODE_SPECS[leftElectrode].defaultConcentrationM,
    rightConcentrationM: ELECTRODE_SPECS[rightElectrode].defaultConcentrationM,
    temperatureK: STANDARD_TEMP_K,
    saltBridge: 'KCl',
    appliedVoltageV: 4.5,
    halfCellVolumeMl: 250,
    externalLoadOhm: 100,
    seriesCellCount: 1,
    electrodeAreaCm2: 12,
    overpotentialV: 0.2,
    ...overrides,
  };
}

export function createElectroCellState(
  configOverrides: Partial<ElectroCellConfig> = {}
): ElectroCellState {
  const config = createDefaultElectroCellConfig(configOverrides);
  const telemetry = evaluateElectroCell(config, config.leftConcentrationM, config.rightConcentrationM);
  return {
    config,
    elapsedSec: 0,
    leftConcM: config.leftConcentrationM,
    rightConcM: config.rightConcentrationM,
    leftMassDeltaG: 0,
    rightMassDeltaG: 0,
    cathodePlatedMassG: 0,
    anodeCorrodedMassG: 0,
    cathodePlatingThicknessMm: 0,
    anodeCorrosionDepthMm: 0,
    cathodeGasMoles: 0,
    anodeGasMoles: 0,
    totalChargeC: 0,
    telemetry,
  };
}

/**
 * Advances the dual half-cell electrochemistry state forward by `dt` seconds
 * using Faraday's law and recomputes Nernst potential with updated concentrations.
 *
 * `accelerationFactor` allows interactive demos to visualize electroplating
 * thickness and corrosion within seconds rather than hours (default 1.0 = real-time).
 */
export function stepElectroCell(
  state: ElectroCellState,
  dt: number,
  configPatch?: Partial<ElectroCellConfig>,
  accelerationFactor = 1.0
): ElectroCellState {
  const nextConfig = configPatch ? { ...state.config, ...configPatch } : state.config;
  const leftElectrodeChanged =
    configPatch?.leftElectrode !== undefined &&
    configPatch.leftElectrode !== state.config.leftElectrode;
  const rightElectrodeChanged =
    configPatch?.rightElectrode !== undefined &&
    configPatch.rightElectrode !== state.config.rightElectrode;
  const leftConcPatched =
    configPatch?.leftConcentrationM !== undefined &&
    Math.abs(configPatch.leftConcentrationM - state.config.leftConcentrationM) > 1e-9;
  const rightConcPatched =
    configPatch?.rightConcentrationM !== undefined &&
    Math.abs(configPatch.rightConcentrationM - state.config.rightConcentrationM) > 1e-9;

  let leftConcM = leftElectrodeChanged
    ? (configPatch?.leftConcentrationM ?? ELECTRODE_SPECS[nextConfig.leftElectrode].defaultConcentrationM)
    : leftConcPatched
      ? configPatch!.leftConcentrationM!
      : state.leftConcM;
  let rightConcM = rightElectrodeChanged
    ? (configPatch?.rightConcentrationM ?? ELECTRODE_SPECS[nextConfig.rightElectrode].defaultConcentrationM)
    : rightConcPatched
      ? configPatch!.rightConcentrationM!
      : state.rightConcM;

  const telemetryBefore = evaluateElectroCell(nextConfig, leftConcM, rightConcM);
  const effDt = Math.max(0, dt) * Math.max(1, accelerationFactor);

  const dChargeC = telemetryBefore.currentA * effDt;
  const volL = Math.max(0.01, nextConfig.halfCellVolumeMl / 1000);
  const areaCm2 = Math.max(1, nextConfig.electrodeAreaCm2);

  const anodeSpec = ELECTRODE_SPECS[telemetryBefore.anodeId];
  const cathodeSpec = ELECTRODE_SPECS[telemetryBefore.cathodeId];

  const dAnodeMassG = telemetryBefore.anodeCorrosionRateGPerSec * effDt;
  const dCathodeMassG = telemetryBefore.cathodePlatingRateGPerSec * effDt;
  const dCathodeGasMol = telemetryBefore.cathodeGasRateMolPerSec * effDt;
  const dAnodeGasMol = telemetryBefore.anodeGasRateMolPerSec * effDt;

  if (!anodeSpec.inert && anodeSpec.molarMassGPerMol > 0) {
    const molOxidized = dAnodeMassG / anodeSpec.molarMassGPerMol;
    if (telemetryBefore.anodeSide === 'left') {
      leftConcM = clampEvolvingConc(leftConcM + molOxidized / volL);
    } else {
      rightConcM = clampEvolvingConc(rightConcM + molOxidized / volL);
    }
  }
  if (!cathodeSpec.inert && cathodeSpec.molarMassGPerMol > 0) {
    const molReduced = dCathodeMassG / cathodeSpec.molarMassGPerMol;
    if (telemetryBefore.cathodeSide === 'left') {
      leftConcM = clampEvolvingConc(leftConcM - molReduced / volL);
    } else {
      rightConcM = clampEvolvingConc(rightConcM - molReduced / volL);
    }
  }

  const leftMassDeltaG =
    state.leftMassDeltaG +
    (telemetryBefore.cathodeSide === 'left' ? dCathodeMassG : -dAnodeMassG);
  const rightMassDeltaG =
    state.rightMassDeltaG +
    (telemetryBefore.cathodeSide === 'right' ? dCathodeMassG : -dAnodeMassG);

  const cathodePlatedMassG = state.cathodePlatedMassG + dCathodeMassG;
  const anodeCorrodedMassG = state.anodeCorrodedMassG + dAnodeMassG;

  // Volume (cm³) = mass / density; thickness (cm) = volume / areaCm2; thickness (mm) = * 10
  const cathodePlatingThicknessMm =
    cathodeSpec.densityGPerCm3 > 0
      ? (cathodePlatedMassG / cathodeSpec.densityGPerCm3 / areaCm2) * 10
      : 0;
  const anodeCorrosionDepthMm =
    anodeSpec.densityGPerCm3 > 0
      ? (anodeCorrodedMassG / anodeSpec.densityGPerCm3 / areaCm2) * 10
      : 0;

  const telemetryAfter = evaluateElectroCell(nextConfig, leftConcM, rightConcM);

  return {
    config: nextConfig,
    elapsedSec: state.elapsedSec + Math.max(0, dt),
    leftConcM,
    rightConcM,
    leftMassDeltaG,
    rightMassDeltaG,
    cathodePlatedMassG,
    anodeCorrodedMassG,
    cathodePlatingThicknessMm,
    anodeCorrosionDepthMm,
    cathodeGasMoles: state.cathodeGasMoles + dCathodeGasMol,
    anodeGasMoles: state.anodeGasMoles + dAnodeGasMol,
    totalChargeC: state.totalChargeC + dChargeC,
    telemetry: telemetryAfter,
  };
}
