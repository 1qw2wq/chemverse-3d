/**
 * Ideal gas law, Antoine vapor pressure, gas-phase buoyancy, and over-pressure shatter solver.
 * Pure TypeScript (zero React / Three.js imports).
 */
import {
  antoineVaporPressurePa,
  clamp,
  computeGasBuoyancyFactor,
  DEFAULT_SHATTER_PRESSURE_PA,
  GAS_CONSTANT_R,
  PRESSURE_FLASK_SHATTER_PA,
  STANDARD_PRESSURE_PA,
} from '@/engine/chemistry/constants';
import { getReagentById } from '@/engine/chemistry/reagentCatalog';
import type { SmokeEmission, VesselState } from '@/engine/types';

export interface PressureStepResult {
  pressurePa: number;
  shattered: boolean;
  overPressureEvent: boolean;
  headspaceVolumeM3: number;
}

/**
 * Computes internal headspace pressure in Pascals using ideal gas law + Antoine vapor pressures.
 * Open vessels vent continuously back to atmospheric pressure (101325 Pa).
 */
export function computeVesselPressure(
  vessel: VesselState,
  producedGasMoles: number
): PressureStepResult {
  const headspaceMl = Math.max(10, vessel.capacityMl - vessel.volumeMl);
  const headspaceVolumeM3 = headspaceMl * 1e-6;

  if (!vessel.sealed || vessel.shattered) {
    return {
      pressurePa: STANDARD_PRESSURE_PA,
      shattered: Boolean(vessel.shattered),
      overPressureEvent: false,
      headspaceVolumeM3,
    };
  }

  // Baseline trapped air moles at STP scaled by headspace volume
  const airMoles = (STANDARD_PRESSURE_PA * headspaceVolumeM3) / (GAS_CONSTANT_R * 298.15);

  // Sum gas-phase species currently inside vessel contents
  let gasMoles = airMoles + producedGasMoles;
  let vaporPressurePa = 0;
  let totalLiquidMoles = 0;

  for (const [id, moles] of Object.entries(vessel.contents)) {
    if (moles <= 0) continue;
    const r = getReagentById(id);
    if (!r) continue;
    if (r.phase === 'gas') {
      gasMoles += moles;
    } else if (r.phase === 'liquid' || r.phase === 'aqueous') {
      totalLiquidMoles += moles;
    }
  }

  // Raoult's law weighted Antoine vapor pressures for volatile solvents
  if (totalLiquidMoles > 0) {
    for (const [id, moles] of Object.entries(vessel.contents)) {
      if (moles <= 0) continue;
      const pv = antoineVaporPressurePa(id, vessel.temperatureK);
      if (pv > 0) {
        const moleFraction = moles / totalLiquidMoles;
        vaporPressurePa += moleFraction * pv;
      }
    }
  }

  // P_total = (n_gas * R * T) / V_headspace + P_vapor
  const idealGasPa = (gasMoles * GAS_CONSTANT_R * vessel.temperatureK) / headspaceVolumeM3;
  const totalPa = Math.max(STANDARD_PRESSURE_PA * 0.5, idealGasPa + vaporPressurePa);

  const shatterLimit =
    vessel.kind === 'pressure_flask'
      ? PRESSURE_FLASK_SHATTER_PA
      : DEFAULT_SHATTER_PRESSURE_PA;

  const shattered = totalPa >= shatterLimit;
  const overPressureEvent = totalPa >= shatterLimit * 0.85;

  return {
    pressurePa: Number(totalPa.toFixed(1)),
    shattered,
    overPressureEvent,
    headspaceVolumeM3,
  };
}

/**
 * Builds a physical SmokeEmission entry using exact molar-mass buoyancy formula:
 * buoyancyFactor = (28.97 - M * 298.15 / T) / 28.97
 */
export function createSmokeEmission(
  gasId: string,
  rateMolPerSec: number,
  temperatureK: number,
  overrideColorHex?: string
): SmokeEmission {
  const reagent = getReagentById(gasId);
  const molarMass = reagent?.molarMass ?? 44.01;
  // Cold CO2 dry ice fog stays chillingly dense (~210K near vessel rim)
  const effectiveTempK =
    gasId === 'co2' && temperatureK < 275 ? Math.min(temperatureK, 220) : temperatureK;

  const buoyancyFactor = computeGasBuoyancyFactor(molarMass, effectiveTempK);
  const colorHex = overrideColorHex ?? reagent?.vaporColorHex ?? reagent?.colorHex ?? '#cbd5e1';
  const baseOpacity =
    gasId === 'nh4cl'
      ? 0.9
      : gasId === 'br2' || gasId === 'no2' || gasId === 'i2' || gasId === 'cl2'
        ? 0.72
        : 0.58;

  return {
    gasId,
    rateMolPerSec: clamp(rateMolPerSec, 0, 10),
    molarMass,
    temperatureK: effectiveTempK,
    colorHex,
    opacity: clamp(baseOpacity * Math.min(1, 0.35 + rateMolPerSec * 12), 0.12, 0.95),
    buoyancyFactor: Number(buoyancyFactor.toFixed(4)),
  };
}

/**
 * Computes passive sublimation / fuming emissions from volatile smoke-formers sitting in a vessel.
 */
export function computePassiveSmokeEmissions(vessel: VesselState): SmokeEmission[] {
  const emissions: SmokeEmission[] = [];
  if (vessel.sealed && !vessel.shattered) return emissions;

  for (const [id, moles] of Object.entries(vessel.contents)) {
    if (moles <= 1e-5) continue;
    const r = getReagentById(id);
    if (!r) continue;

    if (id === 'co2_solid') {
      emissions.push(createSmokeEmission('co2', Math.min(0.18, moles * 0.6), 210, '#cbd5e1'));
    } else if (id === 'ln2') {
      emissions.push(createSmokeEmission('n2', Math.min(0.26, moles * 0.85), 77.36, '#d6dee6'));
    } else if (id === 'br2') {
      const rate = Math.min(0.1, moles * 0.35 * (vessel.temperatureK / 298.15));
      emissions.push(createSmokeEmission('br2', rate, vessel.temperatureK, '#642212'));
    } else if (id === 'no2') {
      emissions.push(createSmokeEmission('no2', Math.min(0.12, moles * 0.5), vessel.temperatureK, '#78381b'));
    } else if (id === 'cl2') {
      emissions.push(createSmokeEmission('cl2', Math.min(0.1, moles * 0.45), vessel.temperatureK, '#96a368'));
    } else if (id === 'i2' && vessel.temperatureK > 325) {
      const rate = Math.min(0.14, moles * 0.4 * ((vessel.temperatureK - 320) / 80));
      emissions.push(createSmokeEmission('i2', rate, vessel.temperatureK, '#592669'));
    } else if (id === 'nh3' && (vessel.contents['hcl'] ?? 0) > 1e-4) {
      emissions.push(createSmokeEmission('nh4cl', 0.14, vessel.temperatureK + 18, '#d4d8dd'));
    } else if (id === 'sf6') {
      emissions.push(createSmokeEmission('sf6', Math.min(0.08, moles * 0.25), vessel.temperatureK, '#cbd5e1'));
    }
  }

  return emissions;
}
