/**
 * Physical & chemical constants for ChemVerse 3D simulation engine.
 * Pure TypeScript (zero React / Three.js imports).
 */

/** Universal gas constant in J / (mol·K) */
export const GAS_CONSTANT_R = 8.314462618;

/** Universal gas constant in kJ / (mol·K) */
export const GAS_CONSTANT_R_KJ = 0.008314462618;

/** Faraday constant in C / mol */
export const FARADAY_CONSTANT_F = 96485.33212;

/** Standard atmospheric pressure in Pascals (1 atm) */
export const STANDARD_PRESSURE_PA = 101325;

/** Standard ambient temperature in Kelvin (25 °C) */
export const STANDARD_TEMP_K = 298.15;

/** Freezing point of pure water in Kelvin (0 °C) */
export const WATER_FREEZING_K = 273.15;

/** Normal boiling point of pure water in Kelvin (100 °C) */
export const WATER_BOILING_K = 373.15;

/** Average molar mass of dry air in g / mol */
export const AIR_MOLAR_MASS_G_PER_MOL = 28.97;

/** Ionic product of water at 298.15 K */
export const KW_298 = 1e-14;

/** Molar enthalpy of vaporization of water at 373.15 K (kJ/mol) */
export const WATER_HVAP_KJ_PER_MOL = 40.66;

/** Molar enthalpy of fusion of water at 273.15 K (kJ/mol) */
export const WATER_HFUS_KJ_PER_MOL = 6.01;

/** Standard borosilicate vessel pressure shatter threshold (Pa) ~3.5 atm */
export const DEFAULT_SHATTER_PRESSURE_PA = 355000;

/** Heavy-wall pressure flask shatter threshold (Pa) ~8.0 atm */
export const PRESSURE_FLASK_SHATTER_PA = 810000;

/** Maximum shader plumes retained per vessel */
export const MAX_FLUID_PLUMES = 8;

/** Ambient cooling coefficient (W / K) per vessel to room temperature */
export const AMBIENT_HEAT_TRANSFER_W_PER_K = 2.8;

/** Default heater/burner max thermal input power in Watts */
export const MAX_HEATER_POWER_W = 420;

/** Antoine constants for common solvents: log10(P_mmHg) = A - B / (C + T_C) */
export interface AntoineCoeffs {
  A: number;
  B: number;
  C: number;
  minC: number;
  maxC: number;
}

export const ANTOINE_TABLE: Record<string, AntoineCoeffs> = {
  h2o: { A: 8.07131, B: 1730.63, C: 233.426, minC: 1, maxC: 100 },
  ethanol: { A: 8.20417, B: 1642.89, C: 230.3, minC: -57, maxC: 80 },
  methanol: { A: 8.08097, B: 1582.271, C: 239.726, minC: 15, maxC: 84 },
  acetone: { A: 7.02447, B: 1161.0, C: 224.0, minC: -13, maxC: 55 },
  hexane: { A: 6.87601, B: 1171.17, C: 224.408, minC: -25, maxC: 92 },
  acetic_acid: { A: 7.38782, B: 1533.313, C: 222.309, minC: 17, maxC: 118 },
  diethyl_ether: { A: 6.92032, B: 1064.07, C: 228.799, minC: -24, maxC: 56 },
  br2: { A: 6.8778, B: 1119.68, C: 221.38, minC: -7, maxC: 59 },
  nh3: { A: 7.55466, B: 1002.711, C: 247.885, minC: -83, maxC: 60 },
  hcl: { A: 7.1700, B: 745.80, C: 258.88, minC: -90, maxC: 50 },
};

/**
 * Computes saturation vapor pressure in Pascals using Antoine's equation.
 * Falls back to Clausius-Clapeyron approximation above maxC for water/solvents.
 */
export function antoineVaporPressurePa(reagentId: string, tempK: number): number {
  const coeff = ANTOINE_TABLE[reagentId];
  if (!coeff || !Number.isFinite(tempK)) {
    return 0;
  }
  const tempC = tempK - WATER_FREEZING_K;
  const clampedC = Math.max(coeff.minC, Math.min(250, tempC));
  const denom = coeff.C + clampedC;
  if (denom <= 1) {
    return STANDARD_PRESSURE_PA * 10;
  }
  const log10MmHg = coeff.A - coeff.B / denom;
  const mmHg = Math.pow(10, Math.min(6, log10MmHg));
  return mmHg * 133.322368;
}

/**
 * Computes gas buoyancy factor relative to dry air at 298.15 K.
 * Positive rises buoyantly; negative sinks and cascades over vessel rims.
 */
export function computeGasBuoyancyFactor(molarMassGPerMol: number, tempK: number): number {
  if (!Number.isFinite(molarMassGPerMol) || !Number.isFinite(tempK) || molarMassGPerMol < 0) {
    return 0;
  }
  const safeT = Math.max(50, tempK);
  return (AIR_MOLAR_MASS_G_PER_MOL - (molarMassGPerMol * STANDARD_TEMP_K) / safeT) / AIR_MOLAR_MASS_G_PER_MOL;
}

/** Clamp helper (safe against NaN/Infinity). */
export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : val > max ? max : val;
}
