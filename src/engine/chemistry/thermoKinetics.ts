/**
 * Thermochemistry, Arrhenius kinetics, redox spontaneity, and boiling/melting plateau engine.
 * Pure TypeScript (zero React / Three.js imports).
 */
import {
  AMBIENT_HEAT_TRANSFER_W_PER_K,
  clamp,
  GAS_CONSTANT_R_KJ,
  MAX_HEATER_POWER_W,
  WATER_BOILING_K,
  WATER_FREEZING_K,
} from '@/engine/chemistry/constants';
import { getReagentById } from '@/engine/chemistry/reagentCatalog';
import type { ReactionRule } from '@/engine/types';

/**
 * Computes Arrhenius rate constant: k = A * exp(-Ea / (R * T))
 * Enhanced by magnetic stirring RPM and presence of matching catalysts.
 */
export function computeArrheniusRateConstant(
  rule: ReactionRule,
  tempK: number,
  stirRpm: number,
  catalystPresent: boolean
): number {
  const safeT = Number.isFinite(tempK) ? Math.max(150, tempK) : 298.15;
  const safeStir = Number.isFinite(stirRpm) ? stirRpm : 0;
  // Catalyst lowers activation energy by ~42%
  const effectiveEaKj = catalystPresent
    ? rule.activationEnergyKjPerMol * 0.58
    : rule.activationEnergyKjPerMol;
  const effectiveA = catalystPresent ? rule.arrheniusA * 6.5 : rule.arrheniusA;

  const exponent = clamp(-effectiveEaKj / (GAS_CONSTANT_R_KJ * safeT), -60, 10);
  const kBase = effectiveA * Math.exp(exponent);

  // Stirring accelerates mass-transfer-limited reaction steps
  const stirFactor = 1.0 + clamp(safeStir / 600, 0, 2.5) * 1.1;
  return Number.isFinite(kBase * stirFactor) ? kBase * stirFactor : 0;
}

/**
 * Computes standard reaction enthalpy ΔH°rxn (kJ/mol) from reagent ΔHf° values if needed.
 */
export function computeReactionEnthalpyFromHf(rule: ReactionRule): number {
  let productsH = 0;
  let reactantsH = 0;
  let valid = true;

  for (const [id, coeff] of Object.entries(rule.products)) {
    const r = getReagentById(id);
    if (!r) {
      valid = false;
      break;
    }
    productsH += r.deltaHf * coeff;
  }

  for (const [id, coeff] of Object.entries(rule.reactants)) {
    const r = getReagentById(id);
    if (!r) {
      valid = false;
      break;
    }
    reactantsH += r.deltaHf * coeff;
  }

  return valid ? productsH - reactantsH : rule.deltaHrxnKjPerMol;
}

/**
 * Computes Gibbs free energy change ΔG = ΔH - TΔS (kJ/mol) and spontaneity check.
 */
export function computeGibbsSpontaneity(
  deltaHKjPerMol: number,
  deltaSJPerMolK: number,
  tempK: number
): { deltaGKjPerMol: number; spontaneous: boolean } {
  const deltaGKjPerMol = deltaHKjPerMol - tempK * (deltaSJPerMolK / 1000);
  return {
    deltaGKjPerMol,
    spontaneous: deltaGKjPerMol < 0,
  };
}

/**
 * Evaluates redox cell potential E°cell = E°cathode - E°anode and ΔG° = -nFE°cell (kJ/mol).
 */
export function computeRedoxPotential(
  cathodeId: string,
  anodeId: string,
  electronsN = 2
): { e0CellV: number; deltaG0KjPerMol: number; spontaneous: boolean } | null {
  const cathode = getReagentById(cathodeId);
  const anode = getReagentById(anodeId);
  if (
    cathode?.standardReductionPotentialE0 === undefined ||
    anode?.standardReductionPotentialE0 === undefined
  ) {
    return null;
  }
  const e0CellV =
    cathode.standardReductionPotentialE0 - anode.standardReductionPotentialE0;
  const deltaG0KjPerMol = (-electronsN * 96485.33212 * e0CellV) / 1000;
  return {
    e0CellV: Number(e0CellV.toFixed(4)),
    deltaG0KjPerMol: Number(deltaG0KjPerMol.toFixed(2)),
    spontaneous: e0CellV > 0,
  };
}

export interface ThermalStepResult {
  nextTempK: number;
  isBoiling: boolean;
  isFreezing: boolean;
  evaporatedWaterMol: number;
}

/**
 * Advances vessel temperature by dt seconds considering:
 * - Reaction enthalpy release/absorption (deltaQ_rxn in Joules; exothermic = positive heat into liquid)
 * - Heater/burner input power
 * - Newton's law of cooling toward ambientTempK
 * - Boiling & freezing phase-change temperature plateaus (latent heat absorption/release)
 */
export function stepThermalEnergy(
  currentTempK: number,
  heatCapacityJPerK: number,
  reactionHeatInJoules: number,
  heatPowerNormalized: number,
  ambientTempK: number,
  waterMoles: number,
  dt: number,
  sealed: boolean,
  pressurePa: number
): ThermalStepResult {
  const safeCurrT = Number.isFinite(currentTempK) ? currentTempK : 298.15;
  const safeAmbT = Number.isFinite(ambientTempK) ? ambientTempK : 298.15;
  const safeCp = Number.isFinite(heatCapacityJPerK) ? Math.max(40, heatCapacityJPerK) : 40;
  const safeRxnJ = Number.isFinite(reactionHeatInJoules) ? reactionHeatInJoules : 0;
  const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  const safeWater = Number.isFinite(waterMoles) ? Math.max(0, waterMoles) : 0;
  const safePressure = Number.isFinite(pressurePa) ? pressurePa : 101325;

  const heaterJ = clamp(heatPowerNormalized, 0, 1.5) * MAX_HEATER_POWER_W * safeDt;
  const coolingJ = -AMBIENT_HEAT_TRANSFER_W_PER_K * (safeCurrT - safeAmbT) * safeDt;
  const netQ = safeRxnJ + heaterJ + coolingJ;

  // Approximate pressure-elevated boiling point (Clausius-Clapeyron shift when sealed)
  const boilingPointK = sealed
    ? WATER_BOILING_K + Math.max(0, (safePressure - 101325) / 101325) * 20.0
    : WATER_BOILING_K;

  let nextTempK = safeCurrT + netQ / safeCp;
  let isBoiling = false;
  let isFreezing = false;
  let evaporatedWaterMol = 0;

  // Boiling plateau clamp for aqueous vessels
  if (safeWater > 0.05 && nextTempK >= boilingPointK) {
    const excessJ = (nextTempK - boilingPointK) * safeCp;
    // Latent heat of vaporization of water = 40660 J/mol
    evaporatedWaterMol = Math.min(safeWater * 0.02, Math.max(0, excessJ / 40660));
    nextTempK = boilingPointK;
    isBoiling = true;
  }

  // Freezing plateau clamp (pure water arrests briefly at 0 °C unless strongly supercooled by endothermic salts)
  if (
    safeWater > 0.05 &&
    safeCurrT > WATER_FREEZING_K &&
    nextTempK < WATER_FREEZING_K &&
    safeRxnJ >= -500
  ) {
    nextTempK = WATER_FREEZING_K;
    isFreezing = true;
  } else if (safeWater > 0.05 && nextTempK <= WATER_FREEZING_K) {
    isFreezing = true;
  }

  // Physical bounds (-30 °C to 650 °C)
  nextTempK = clamp(nextTempK, 243.15, 923.15);

  return {
    nextTempK,
    isBoiling,
    isFreezing,
    evaporatedWaterMol,
  };
}
