/**
 * Real-time vessel analytical metrics helper for telemetry & custom plotting.
 * Pure TypeScript (zero React / Three.js imports).
 */
import { clamp, GAS_CONSTANT_R, STANDARD_PRESSURE_PA } from '@/engine/chemistry/constants';
import { computeLiquidVisuals } from '@/engine/chemistry/colorMixer';
import {
  computeAqueousVolumeL,
  computeConductivityMsPerCm,
  getReagentById,
} from '@/engine/chemistry/reagentCatalog';
import type { VesselState } from '@/engine/types';

export interface VesselMetrics {
  absorbanceAu: number;
  gasEvolvedMl: number;
  conductivityMsCm: number;
  speciesConcM: Record<string, number>;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return 0.92;
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes live spectrophotometric absorbance (AU), gas volume evolved (mL),
 * electrical conductivity (mS/cm), and top species molarities (mol/L).
 */
export function computeVesselMetrics(vessel: VesselState): VesselMetrics {
  const safeVolMl = Number.isFinite(vessel.volumeMl) && vessel.volumeMl > 0 ? vessel.volumeMl : 0;
  const safePH = Number.isFinite(vessel.pH) ? clamp(vessel.pH, 0, 14) : 7.0;
  const safeContents: Record<string, number> = {};
  for (const [id, moles] of Object.entries(vessel.contents)) {
    if (Number.isFinite(moles) && moles > 0) {
      safeContents[id] = moles;
    }
  }

  const volumeL = computeAqueousVolumeL(safeContents, Math.max(1, safeVolMl));
  const conductivityMsCm = computeConductivityMsPerCm(safeContents, volumeL);

  // Beer-Lambert absorbance estimated from computed optical transmittance & path opacity
  const visuals = computeLiquidVisuals(safeContents, safePH);
  const luma = hexLuminance(visuals.baseColorHex);
  const clearBaseline = 0.88;
  const relTransmittance = clamp(
    (luma / clearBaseline) * (1 - clamp(visuals.baseOpacity - 0.18, 0, 0.78)),
    0.004,
    1.0
  );
  const absorbanceAu =
    Object.keys(safeContents).length === 0
      ? 0
      : Number(clamp(-Math.log10(relTransmittance), 0, 2.5).toFixed(4));

  // Ideal gas volume (mL) for active emissions (per second rate) + trapped gas species
  const pressurePa =
    Number.isFinite(vessel.pressurePa) && vessel.pressurePa > 0
      ? Math.max(STANDARD_PRESSURE_PA * 0.5, vessel.pressurePa)
      : STANDARD_PRESSURE_PA;
  const tempK =
    Number.isFinite(vessel.temperatureK) && vessel.temperatureK > 0
      ? Math.max(77, vessel.temperatureK)
      : 298.15;
  let gasMolesTotal = 0;

  for (let i = 0; i < vessel.smokeEmissions.length; i++) {
    const em = vessel.smokeEmissions[i];
    if (!em || !Number.isFinite(em.rateMolPerSec)) continue;
    gasMolesTotal += Math.max(0, em.rateMolPerSec);
  }

  const speciesEntries: Array<[string, number]> = [];
  for (const [id, moles] of Object.entries(safeContents)) {
    if (moles <= 1e-8) continue;
    const reagent = getReagentById(id);
    if (reagent?.phase === 'gas') {
      gasMolesTotal += moles;
    }
    if (id === 'h2o' || id === 'd2o') continue;
    const concM = moles / Math.max(0.005, volumeL);
    speciesEntries.push([id, Number(concM.toFixed(5))]);
  }

  speciesEntries.sort((a, b) => b[1] - a[1]);
  const speciesConcM: Record<string, number> = {};
  for (let i = 0; i < Math.min(12, speciesEntries.length); i++) {
    const pair = speciesEntries[i];
    if (pair) {
      speciesConcM[pair[0]] = pair[1];
    }
  }

  const gasEvolvedMl = Number(
    clamp(((gasMolesTotal * GAS_CONSTANT_R * tempK) / pressurePa) * 1e6, 0, 2500).toFixed(3)
  );

  return {
    absorbanceAu,
    gasEvolvedMl,
    conductivityMsCm,
    speciesConcM,
  };
}
