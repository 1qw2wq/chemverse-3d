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

/**
 * Kohlrausch limiting molar conductivities λ° (S·cm²/mol at 25 °C).
 */
const ION_MOLAR_CONDUCTIVITY: Record<string, number> = {
  'H+': 349.8,
  'OH-': 198.0,
  'K+': 73.5,
  'NH4+': 73.5,
  'Na+': 50.1,
  'Li+': 38.7,
  'Ag+': 61.9,
  'Cl-': 76.3,
  'Br-': 78.1,
  'I-': 76.8,
  'NO3-': 71.4,
  'CH3COO-': 40.9,
  'HCO3-': 44.5,
  'SO4^2-': 160.0,
  'CO3^2-': 138.6,
  'Ca^2+': 119.0,
  'Mg^2+': 106.0,
  'Ba^2+': 127.2,
  'Cu^2+': 107.2,
  'Zn^2+': 105.6,
  'Fe^2+': 108.0,
  'Pb^2+': 142.0,
  'Fe^3+': 204.0,
};

const WEAK_ELECTROLYTE_KA: Record<string, { ka: number; baseOrAcid: 'acid' | 'base'; conjIon: string }> = {
  acetic_acid: { ka: 1.74e-5, baseOrAcid: 'acid', conjIon: 'CH3COO-' },
  formic_acid: { ka: 1.78e-4, baseOrAcid: 'acid', conjIon: 'HCO3-' },
  citric_acid: { ka: 7.4e-4, baseOrAcid: 'acid', conjIon: 'CH3COO-' },
  oxalic_acid: { ka: 5.6e-2, baseOrAcid: 'acid', conjIon: 'HCO3-' },
  h3po4: { ka: 7.1e-3, baseOrAcid: 'acid', conjIon: 'HCO3-' },
  h2co3: { ka: 4.5e-7, baseOrAcid: 'acid', conjIon: 'HCO3-' },
  nh3: { ka: 1.78e-5, baseOrAcid: 'base', conjIon: 'NH4+' },
  nh4oh: { ka: 1.78e-5, baseOrAcid: 'base', conjIon: 'NH4+' },
};

/**
 * Computes realistic aqueous electrical conductivity (mS/cm) using Kohlrausch
 * limiting molar conductivities Λ_m°, partial dissociation for weak acids/bases,
 * mild ionic-atmosphere attenuation, and ~2%/°C temperature dependence.
 * Pure DI water returns ~0.000055 mS/cm (0.055 µS/cm); nonelectrolytes contribute 0.
 */
export function computeSolutionConductivityMsCm(
  contents: Record<string, number>,
  volumeMl = 100,
  temperatureK = 298.15
): number {
  const safeVolMl = Number.isFinite(volumeMl) && volumeMl > 0 ? volumeMl : 100;
  const safeT = Number.isFinite(temperatureK) ? clamp(temperatureK, 273.15, 390) : 298.15;
  const safeContents: Record<string, number> = {};
  for (const [id, mol] of Object.entries(contents)) {
    if (Number.isFinite(mol) && mol > 0) safeContents[id] = mol;
  }

  const volL = Math.max(0.001, computeAqueousVolumeL(safeContents, safeVolMl));
  const tempCoeff = 1 + 0.02 * (safeT - 298.15);

  let rawKappa = 0; // mS/cm (since mol/L * S·cm²/mol = mS/cm numerically!)
  let ionicStrength = 0;

  for (const [id, moles] of Object.entries(safeContents)) {
    if (id === 'h2o' || id === 'd2o') continue;
    const reagent = getReagentById(id);
    if (!reagent || reagent.miscibilityGroup === 'nonpolar' || reagent.miscibilityGroup === 'solid') {
      continue;
    }

    const concM = moles / volL;
    if (concM <= 1e-10) continue;

    // Weak acid/base partial dissociation via Ostwald dilution approximation α = sqrt(Ka / c)
    const weak = WEAK_ELECTROLYTE_KA[id];
    if (weak) {
      const disc = weak.ka * weak.ka + 4 * weak.ka * concM;
      const dissociatedM = 0.5 * (-weak.ka + Math.sqrt(Math.max(0, disc)));
      const lamHOrOH = ION_MOLAR_CONDUCTIVITY[weak.baseOrAcid === 'acid' ? 'H+' : 'OH-'] ?? 200;
      const lamConj = ION_MOLAR_CONDUCTIVITY[weak.conjIon] ?? 45;
      rawKappa += dissociatedM * (lamHOrOH + lamConj);
      ionicStrength += dissociatedM;
      continue;
    }

    // Strong electrolyte complete dissociation using ion catalog
    if (reagent.ions) {
      for (const [ionName, spec] of Object.entries(reagent.ions)) {
        const ionConc = concM * spec.stoichiometry;
        const lam = ION_MOLAR_CONDUCTIVITY[ionName] ?? 55.0;
        rawKappa += ionConc * lam;
        ionicStrength += 0.5 * ionConc * spec.charge * spec.charge;
      }
    }
  }

  // Kohlrausch ionic-atmosphere attenuation for concentrated solutions
  const attenuation = 1 / (1 + 0.22 * Math.sqrt(Math.max(0, ionicStrength)));
  const kappa = rawKappa * attenuation * tempCoeff + 0.000055 * tempCoeff;
  return Number(Math.max(0, kappa).toFixed(6));
}
