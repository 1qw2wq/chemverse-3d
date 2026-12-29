/**
 * ChemVerse 3D — Core Scientific & Simulation Schemas
 * Pure TypeScript definitions (zero React / Three.js imports).
 */

export type Phase = 'solid' | 'liquid' | 'gas' | 'aqueous';

export type GHSHazard =
  | 'flammable'
  | 'oxidizer'
  | 'corrosive'
  | 'toxic'
  | 'irritant'
  | 'health_hazard'
  | 'environmental'
  | 'compressed_gas'
  | 'explosive';

export type ReagentCategory =
  | 'solvent'
  | 'acid'
  | 'base'
  | 'salt'
  | 'indicator'
  | 'metal'
  | 'oxidizer'
  | 'reducer'
  | 'organic'
  | 'gas'
  | 'biochem'
  | 'enzyme'
  | 'catalyst'
  | 'smoke_former'
  | 'fluorophore';

export interface Reagent {
  id: string;
  formula: string;
  name: string;
  smiles?: string;
  pubchemCid?: number;
  category: ReagentCategory;
  molarMass: number; // g/mol
  density: number; // g/cm³ (g/mL for liquids; g/L at STP for gases)
  phase: Phase;
  colorHex: string; // Base visual color
  opacity: number; // 0..1 (clear water ~0.22, saturated dye ~0.95)
  /** Standard enthalpy of formation ΔHf° (kJ/mol) */
  deltaHf: number;
  /** Standard Gibbs free energy of formation ΔGf° (kJ/mol) */
  deltaGf: number;
  /** Standard molar entropy S° (J/(mol·K)) */
  entropyS: number;
  /** Molar heat capacity Cp (J/(mol·K)) */
  heatCapacityCp: number;
  /** Acid dissociation constants (polyprotic supported) */
  pKa?: number[];
  /** Base dissociation constants */
  pKb?: number[];
  /** Solubility product constant Ksp (for sparingly soluble ionic solids) */
  solubilityKsp?: number;
  /** Standard reduction potential E° (V vs SHE) */
  standardReductionPotentialE0?: number;
  /** Emission spectrum flame color */
  flameColorHex?: string;
  /** Vapor / smoke tint color */
  vaporColorHex?: string;
  /** Chemiluminescence / UV fluorescence emission color */
  emitsGlowHex?: string;
  /** Normal boiling point (K) */
  boilingPointK?: number;
  /** Normal melting point (K) */
  meltingPointK?: number;
  /** Immiscibility group ('aqueous' | 'nonpolar' | 'solid') */
  miscibilityGroup: 'aqueous' | 'nonpolar' | 'solid' | 'gas';
  /** Ions produced on complete aqueous dissociation */
  ions?: Record<string, { stoichiometry: number; charge: number }>;
  /** GHS hazard pictogram tags */
  ghsHazards: GHSHazard[];
  notes?: string;
}

export type FluidPlumeKind =
  | 'diffusion'
  | 'precipitate_cloud'
  | 'clock_wave'
  | 'glow';

export interface FluidPlume {
  id: string;
  /** Local coordinates inside the liquid cylinder normalized to vessel inner bounds (x, z in -1..1, y in 0..1) */
  originLocal: [number, number, number];
  colorHex: string;
  /** Normalized diffusion radius (0..2.5) */
  radius: number;
  /** Visual strength (0..1.5) */
  intensity: number;
  /** Elapsed age in seconds since creation */
  ageSec: number;
  kind: FluidPlumeKind;
}

export interface SmokeEmission {
  gasId: string;
  rateMolPerSec: number;
  /** Molar mass in g/mol (compared against air ~28.97 g/mol for buoyancy) */
  molarMass: number;
  temperatureK: number;
  colorHex: string;
  opacity: number;
  /** Positive rises buoyantly; negative sinks and cascades over vessel rims */
  buoyancyFactor: number;
}

export type VesselKind =
  | 'beaker'
  | 'erlenmeyer'
  | 'round_bottom'
  | 'graduated_cylinder'
  | 'volumetric_flask'
  | 'separatory_funnel'
  | 'test_tube'
  | 'burette'
  | 'pressure_flask'
  | 'smoke_chamber';

export interface ImmiscibleLayer {
  phaseGroup: 'aqueous' | 'nonpolar';
  fraction: number; // 0..1 of total liquid volume
  colorHex: string;
  opacity: number;
}

export interface VesselState {
  id: string;
  label: string;
  kind: VesselKind;
  /** Maximum volume in mL */
  capacityMl: number;
  /** Current total liquid/solid fill volume in mL */
  volumeMl: number;
  /** World transform position (meters) */
  position: [number, number, number];
  /** World Euler rotation [x, y, z] (radians) */
  rotation: [number, number, number];
  /** Whether a stopper/cap seals headspace pressure */
  sealed: boolean;
  /** Whether the vessel sits inside the fume hood */
  inFumeHood: boolean;
  /** Whether a magnetic PTFE stir bar is placed inside */
  hasStirBar: boolean;
  /** Liquid/contents temperature in Kelvin */
  temperatureK: number;
  /** Internal headspace pressure in Pascals (101325 = 1 atm) */
  pressurePa: number;
  /** Stir bar speed in RPM (0..1200) */
  stirRpm: number;
  /** Normalized heater/burner power under this vessel (0..1) */
  heatPower: number;
  /** Chemical composition map: reagentId -> moles */
  contents: Record<string, number>;
  /** Calculated bulk pH (0..14) */
  pH: number;
  /** Homogenized base liquid color (hex) */
  baseColorHex: string;
  /** Liquid optical opacity (0.12..0.96) */
  baseOpacity: number;
  /** Optional glowing chemiluminescence / fluorescence color */
  emissiveGlowHex?: string;
  /** Intensity of HDR emissive liquid glow (0..3) */
  emissiveIntensity: number;
  /** Optional immiscible top/bottom phase layers */
  layers?: ImmiscibleLayer[];
  /** Active localized shader plumes (capped at 8 in GLSL uniforms) */
  plumes: FluidPlume[];
  /** Active gas/vapor/smoke emissions */
  smokeEmissions: SmokeEmission[];
  /** Normalized settled precipitate floor height (0..0.35 of liquid height) */
  sedimentHeight: number;
  /** Precipitate sediment color */
  sedimentColorHex: string;
  /** Normalized crystal growth progress (0..1) */
  crystalProgress: number;
  /** Normalized expanding foam eruption (0..1.5) */
  foamExpansion: number;
  /** Active reaction rates map: reactionRuleId -> mol/(L*s) */
  activeReactionRates: Record<string, number>;
  /** Vessel structural integrity flag (over-pressure shatter) */
  shattered?: boolean;
}

export interface CompactVesselSnapshot {
  id: string;
  position: [number, number, number];
  rotation: [number, number, number];
  volumeMl: number;
  temperatureK: number;
  pressurePa: number;
  stirRpm: number;
  pH: number;
  baseColorHex: string;
  baseOpacity: number;
  emissiveIntensity: number;
  emissiveGlowHex?: string;
  sedimentHeight: number;
  crystalProgress: number;
  foamExpansion: number;
  plumes: FluidPlume[];
  smokeEmissions: SmokeEmission[];
}

export interface CompactCircuitSnapshot {
  nodeVoltages: Record<string, number>;
  branchCurrentsMa: Record<string, number>;
  ledBrightness: Record<string, number>;
  cellVoltageV: number;
}

export interface ReplayKeyframe {
  t: number; // Simulation time in seconds
  vessels: CompactVesselSnapshot[];
  telemetry: Record<string, number>;
  circuit?: CompactCircuitSnapshot;
  eventTag?: string;
  prngSeed: number;
}

export type ReactionCategory =
  | 'acid_base'
  | 'precipitation'
  | 'redox'
  | 'gas_phase'
  | 'combustion'
  | 'decomposition'
  | 'catalytic_foam'
  | 'clock'
  | 'chemiluminescence'
  | 'crystallization'
  | 'biochem_assay'
  | 'organic';

export interface ReactionRule {
  id: string;
  name: string;
  category: ReactionCategory;
  equation: string;
  /** Stoichiometric reactant coefficients: reagentId -> positive coeff */
  reactants: Record<string, number>;
  /** Stoichiometric product coefficients: reagentId -> positive coeff */
  products: Record<string, number>;
  /** Optional catalyst reagent IDs that lower Ea */
  catalysts?: string[];
  /** Standard enthalpy change ΔH°rxn (kJ/mol reaction; negative = exothermic) */
  deltaHrxnKjPerMol: number;
  /** Activation energy Ea (kJ/mol) */
  activationEnergyKjPerMol: number;
  /** Arrhenius pre-exponential factor A */
  arrheniusA: number;
  /** Optional minimum temperature (K) required to initiate */
  minTempK?: number;
  /** Optional plume visual behavior spawned on reaction progress */
  plumeKind?: FluidPlumeKind;
  plumeColorHex?: string;
  /** Optional precipitate sediment tint */
  precipitateColorHex?: string;
  /** Optional chemiluminescent glow */
  glowColorHex?: string;
  /** Optional smoke gas emitted */
  smokeGasId?: string;
  /** Optional foam trigger (e.g., elephant toothpaste) */
  producesFoam?: boolean;
  /** Optional induction delay in seconds (for clock reactions) */
  inductionSec?: number;
  /** Optional UV light requirement for fluorescence */
  requiresUv?: boolean;
  /** Description for educational tooltip */
  description?: string;
}

export type CircuitComponentKind =
  | 'dc_source'
  | 'resistor'
  | 'potentiometer'
  | 'led'
  | 'switch'
  | 'wire'
  | 'galvanic_cell'
  | 'electrolytic_cell'
  | 'gel_tank'
  | 'ammeter'
  | 'voltmeter';

export interface CircuitComponent {
  id: string;
  kind: CircuitComponentKind;
  label: string;
  nodeA: string;
  nodeB: string;
  /** Resistance in Ohms (resistor/potentiometer/cell internal) */
  resistanceOhm?: number;
  /** Voltage in Volts (dc_source / galvanic_cell) */
  voltageV?: number;
  /** Forward voltage for LEDs */
  forwardVoltageV?: number;
  /** Maximum rated current in mA before burnout */
  maxCurrentMa?: number;
  /** LED emission color */
  colorHex?: string;
  /** Switch closed state */
  closed?: boolean;
}

export interface CircuitNetlist {
  id: string;
  name: string;
  groundNode: string;
  components: CircuitComponent[];
}

export type CurriculumBoard = 'AP' | 'IB_SL' | 'IB_HL' | 'A_LEVEL';

export interface CurriculumStep {
  id: string;
  instruction: string;
  hint?: string;
  /** Declarative check evaluated against live simulation state */
  check: {
    type:
      | 'vessel_has_reagent'
      | 'vessel_temp_above'
      | 'vessel_temp_below'
      | 'vessel_ph_range'
      | 'vessel_stirring'
      | 'reaction_active'
      | 'circuit_led_lit'
      | 'replay_captured';
    vesselId?: string;
    reagentId?: string;
    minMoles?: number;
    target?: number;
    min?: number;
    max?: number;
    reactionId?: string;
  };
}

export interface CurriculumLab {
  id: string;
  board: CurriculumBoard;
  code: string;
  title: string;
  summary: string;
  difficulty: 'Foundational' | 'Intermediate' | 'Advanced';
  estimatedMinutes: number;
  objectives: string[];
  theoreticalValue?: {
    label: string;
    value: number;
    unit: string;
    tolerancePct: number;
  };
  steps: CurriculumStep[];
  initialVesselIds: string[];
}

export type LabLightingMode = 'daylight' | 'dim' | 'uv_darkroom';

export type CameraPresetId =
  | 'overview'
  | 'bench_focus'
  | 'fume_hood'
  | 'flask_closeup'
  | 'overhead';

export type AppMode = 'sandbox' | 'curriculum';

/**
 * Plugin interface enabling drop-in replacement of the local TypeScript/WASM
 * solver with an optional Python FastAPI + Cantera + ChemPy microservice.
 */
export interface ISimulationBackend {
  readonly id: string;
  readonly isRemote: boolean;
  step(
    vessels: VesselState[],
    dt: number,
    ambientTempK: number
  ): Promise<{
    vessels: VesselState[];
    events: Array<{
      vesselId: string;
      tag: string;
      severity: 'info' | 'warning' | 'critical';
    }>;
  }>;
  addReagent(
    vessel: VesselState,
    reagentId: string,
    moles: number,
    originLocal?: [number, number, number]
  ): Promise<VesselState>;
  reset(): Promise<void>;
}
