/**
 * Optical liquid color mixer using physically grounded subtractive Beer-Lambert transmittance,
 * realistic spectrophotometric pH/redox indicator transitions (14+ indicators including full
 * Red Cabbage anthocyanin rainbow), nonpolar solvent extraction tinting (I2, Br2, Sudan III),
 * and immiscible phase layering.
 * Pure TypeScript (zero React / Three.js imports).
 */
import { clamp } from '@/engine/chemistry/constants';
import { getReagentById } from '@/engine/chemistry/reagentCatalog';
import type { ImmiscibleLayer } from '@/engine/types';

const CLEAR_WATER_HEX = '#e6eff5';
const CLEAR_NONPOLAR_HEX = '#eceae2';

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [230 / 255, 239 / 255, 245 / 255];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function rgb01ToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    clamp(Math.round(n * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb01(hexA);
  const b = hexToRgb01(hexB);
  const f = clamp(t, 0, 1);
  return rgb01ToHex(
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f
  );
}

function sampleStops(stops: Array<[number, string]>, pH: number): string {
  const first = stops[0];
  if (!first) return CLEAR_WATER_HEX;
  if (pH <= first[0]) return first[1];
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1]!;
    const curr = stops[i]!;
    if (pH <= curr[0]) {
      const span = Math.max(0.01, curr[0] - prev[0]);
      return lerpHex(prev[1], curr[1], (pH - prev[0]) / span);
    }
  }
  return stops[stops.length - 1]![1];
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const v = clamp(c, 0, 1);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/**
 * Evaluates realistic spectrophotometric pH/redox indicator transitions (14+ indicators).
 */
export function getIndicatorColorForPH(indicatorId: string, pH: number): string | null {
  switch (indicatorId) {
    case 'phenolphthalein':
      return sampleStops(
        [
          [8.0, CLEAR_WATER_HEX],
          [9.8, '#c41e68'],
        ],
        pH
      );
    case 'bromothymol_blue':
      return sampleStops(
        [
          [6.0, '#c8a415'],
          [6.8, '#2f855a'],
          [7.6, '#1d4e89'],
        ],
        pH
      );
    case 'methyl_orange':
      return sampleStops(
        [
          [3.1, '#b92b27'],
          [4.4, '#d4a017'],
        ],
        pH
      );
    case 'methyl_red':
      return sampleStops(
        [
          [4.4, '#a62626'],
          [5.4, '#c77220'],
          [6.2, '#c9a620'],
        ],
        pH
      );
    case 'bromocresol_green':
      return sampleStops(
        [
          [3.8, '#c7a920'],
          [4.6, '#398061'],
          [5.4, '#21598c'],
        ],
        pH
      );
    case 'thymol_blue':
      return sampleStops(
        [
          [1.2, '#a32830'],
          [2.8, '#c9a21c'],
          [8.0, '#c9a21c'],
          [9.6, '#1d568a'],
        ],
        pH
      );
    case 'alizarin_yellow':
      return sampleStops(
        [
          [10.1, '#c9a422'],
          [12.0, '#a6441e'],
        ],
        pH
      );
    case 'congo_red':
      return sampleStops(
        [
          [3.0, '#2a3d7a'],
          [5.0, '#9e2b25'],
        ],
        pH
      );
    case 'litmus':
      return sampleStops(
        [
          [4.5, '#9e2b36'],
          [6.8, '#65447a'],
          [8.3, '#2d4d8f'],
        ],
        pH
      );
    case 'red_cabbage_anthocyanin':
      // Authentic anthocyanin spectrum from pH 1 (crimson-red) to pH 13 (muted yellow-olive)
      return sampleStops(
        [
          [1.0, '#9e1f3a'],
          [3.0, '#b02e5e'],
          [5.0, '#7c347a'],
          [7.0, '#4f3a80'],
          [8.5, '#2b5f8c'],
          [10.0, '#24736c'],
          [11.5, '#46824b'],
          [13.0, '#9e9c2c'],
        ],
        pH
      );
    case 'universal_indicator':
      return sampleStops(
        [
          [1.5, '#a82424'],
          [3.5, '#c45b1a'],
          [5.5, '#c8a415'],
          [7.0, '#2f855a'],
          [9.0, '#1e7f91'],
          [11.0, '#1d4e89'],
          [13.0, '#5c2d82'],
        ],
        pH
      );
    case 'indigo_carmine':
      // Classic traffic-light pH/redox indicator (muted green -> amber-red -> yellow)
      return sampleStops(
        [
          [11.4, '#1d5478'],
          [12.2, '#2d6e52'],
          [13.0, '#c29927'],
        ],
        pH
      );
    case 'methylene_blue':
      return '#1a458a';
    case 'ferroin':
      return '#9c2424';
    default:
      return null;
  }
}

/**
 * Accumulates spectral optical depth τ_rgb = -ln(T_linear) * effectivePathFactor
 * for physically grounded subtractive Beer-Lambert transmittance mixing.
 */
function accumulateAbsorbance(
  tau: [number, number, number],
  hex: string,
  strength: number
): void {
  const [sr, sg, sb] = hexToRgb01(hex);
  const lr = Math.max(0.015, srgbToLinear(sr));
  const lg = Math.max(0.015, srgbToLinear(sg));
  const lb = Math.max(0.015, srgbToLinear(sb));
  tau[0] += -Math.log(lr) * strength;
  tau[1] += -Math.log(lg) * strength;
  tau[2] += -Math.log(lb) * strength;
}

function transmittanceToHex(tau: [number, number, number], fallbackHex: string): string {
  const totalTau = tau[0] + tau[1] + tau[2];
  if (totalTau < 1e-4) {
    return fallbackHex;
  }
  const r = linearToSrgb(Math.exp(-tau[0]));
  const g = linearToSrgb(Math.exp(-tau[1]));
  const b = linearToSrgb(Math.exp(-tau[2]));
  return rgb01ToHex(r, g, b);
}

const STRONG_ABSORBERS = new Set([
  'kmno4',
  'fe_scn_2plus',
  'methylene_blue',
  'prussian_blue',
  'cu_nh3_4',
  'co_cl4_2minus',
  'indigo_carmine',
  'ferroin',
  'k2mno4',
]);

const MEDIUM_TRANSITION_IONS = new Set([
  'cuso4',
  'cu_no3_2',
  'cucl2',
  'niso4',
  'cocl2',
  'crcl3',
  'k2cro4',
  'k2cr2o7',
  'fecl3',
  'k3fe_cn_6',
  'k4fe_cn_6',
]);

/**
 * Computes physically grounded Beer-Lambert bulk aqueous color, optical opacity,
 * and optional immiscible phase layers (with nonpolar I2/Br2/Sudan III extraction tinting).
 */
export function computeLiquidVisuals(
  contents: Record<string, number>,
  pH: number
): {
  baseColorHex: string;
  baseOpacity: number;
  layers?: ImmiscibleLayer[];
} {
  const aqTau: [number, number, number] = [0, 0, 0];
  const npTau: [number, number, number] = [0, 0, 0];

  let aqVolMl = 0;
  let npVolMl = 0;

  // First pass: calculate liquid volumes for concentration-scaled Beer-Lambert absorption
  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 1e-9) continue;
    const r = getReagentById(id);
    if (!r || r.phase === 'gas' || r.miscibilityGroup === 'solid') continue;
    const vol = (moles * r.molarMass) / Math.max(0.3, r.density);
    if (r.miscibilityGroup === 'nonpolar') {
      npVolMl += vol;
    } else if (r.phase === 'liquid') {
      aqVolMl += vol;
    }
  }

  const aqVolumeL = Math.max(0.015, aqVolMl / 1000);
  const npVolumeL = Math.max(0.005, npVolMl / 1000);
  const hasNonpolarPhase = npVolMl > 0.5;

  let hasIndicatorTint = false;
  let maxOpacity = 0.2;

  // Partitioning species tint the nonpolar extraction phase directly
  if (hasNonpolarPhase) {
    const i2Moles = contents['i2'] ?? 0;
    if (i2Moles > 1e-6) {
      const i2Conc = i2Moles / npVolumeL;
      // I2 in hexane/DCM/chloroform/CCl4 gives classic realistic violet-purple (#6b2178)
      accumulateAbsorbance(npTau, '#6b2178', clamp(i2Conc * 22.0, 0.28, 1.5));
    }
    const br2Moles = contents['br2'] ?? 0;
    if (br2Moles > 1e-6) {
      const br2Conc = br2Moles / npVolumeL;
      accumulateAbsorbance(npTau, '#642212', clamp(br2Conc * 18.0, 0.25, 1.6));
    }
  }

  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 1e-9) continue;
    const r = getReagentById(id);
    if (!r || r.phase === 'gas') continue;

    // Nonpolar solids like I2 are handled above when a nonpolar phase exists
    if (r.miscibilityGroup === 'solid') continue;

    const indicatorHex = getIndicatorColorForPH(id, pH);
    const hex = indicatorHex ?? r.colorHex;
    const concM = moles / (r.miscibilityGroup === 'nonpolar' ? npVolumeL : aqVolumeL);

    if (r.miscibilityGroup === 'nonpolar') {
      if (id === 'sudan_iii') {
        accumulateAbsorbance(npTau, '#a63226', clamp(concM * 20.0, 0.24, 1.45));
      } else if (id === 'br2') {
        // Already partitioned above if liquid Br2 is present
        continue;
      } else if (id === 'i2') {
        continue;
      } else if (id === 'lipid' || id === 'olive_oil') {
        accumulateAbsorbance(npTau, hex, 0.65);
      } else if (id === 'mineral_oil') {
        accumulateAbsorbance(npTau, '#eceae2', 0.16);
      } else {
        // Pure colorless hydrocarbon/halocarbon solvents
        accumulateAbsorbance(npTau, hex, 0.14);
      }
      continue;
    }

    // Pure water & D2O add minimal cool optical depth
    if (id === 'h2o' || id === 'd2o') {
      accumulateAbsorbance(aqTau, CLEAR_WATER_HEX, 0.12);
      continue;
    }

    if (indicatorHex) {
      const isColorlessPhth = id === 'phenolphthalein' && pH < 8.0;
      if (!isColorlessPhth) {
        hasIndicatorTint = true;
        const phthFactor =
          id === 'phenolphthalein' ? clamp((pH - 8.0) / 1.8, 0.12, 0.95) : 0.88;
        accumulateAbsorbance(aqTau, indicatorHex, phthFactor);
        maxOpacity = Math.max(maxOpacity, 0.42 + phthFactor * 0.24);
      }
      continue;
    }

    if (id === 'starch_iodine') {
      const strength = clamp(concM * 220, 0.45, 2.2);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, 0.86);
    } else if (STRONG_ABSORBERS.has(id)) {
      const strength = clamp(concM * 95, 0.24, 1.85);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.36 + r.opacity * 0.52, 0.36, 0.88));
    } else if (MEDIUM_TRANSITION_IONS.has(id)) {
      const strength = clamp(concM * 7.8, 0.18, 1.45);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.28 + strength * 0.32, 0.28, 0.72));
    } else if (id === 'lugols_iodine' || id === 'benedicts_reagent' || id === 'biuret_reagent') {
      const strength = clamp(concM * 25, 0.22, 1.25);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.3 + strength * 0.28, 0.3, 0.68));
    } else if (r.opacity >= 0.45) {
      const strength = clamp(concM * 12, 0.1, 0.92);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.24 + r.opacity * 0.34, 0.24, 0.6));
    } else {
      accumulateAbsorbance(aqTau, hex, clamp(concM * 0.15, 0.0, 0.08));
      maxOpacity = Math.max(maxOpacity, Math.min(0.24, r.opacity));
    }
  }

  const baseColorHex = transmittanceToHex(aqTau, CLEAR_WATER_HEX);
  const aqMeanTau = (aqTau[0] + aqTau[1] + aqTau[2]) / 3;
  const computedOpacity = clamp(
    0.18 + (1 - Math.exp(-aqMeanTau * 0.65)) * 0.68 + (hasIndicatorTint ? 0.08 : 0),
    0.18,
    0.92
  );
  const baseOpacity = Number(Math.max(maxOpacity, computedOpacity).toFixed(3));

  const totalLiquidVol = aqVolMl + npVolMl;
  if (hasNonpolarPhase && aqVolMl > 0.5 && totalLiquidVol > 0) {
    const aqFrac = clamp(aqVolMl / totalLiquidVol, 0.12, 0.88);
    const npHex = transmittanceToHex(npTau, CLEAR_NONPOLAR_HEX);
    const npMeanTau = (npTau[0] + npTau[1] + npTau[2]) / 3;
    const npOpacity = Number(
      clamp(0.24 + (1 - Math.exp(-npMeanTau * 0.6)) * 0.48, 0.24, 0.72).toFixed(3)
    );
    return {
      baseColorHex,
      baseOpacity,
      layers: [
        {
          phaseGroup: 'aqueous',
          fraction: Number(aqFrac.toFixed(3)),
          colorHex: baseColorHex,
          opacity: clamp(baseOpacity + 0.04, 0.22, 0.88),
        },
        {
          phaseGroup: 'nonpolar',
          fraction: Number((1 - aqFrac).toFixed(3)),
          colorHex: npHex,
          opacity: npOpacity,
        },
      ],
    };
  }

  return { baseColorHex, baseOpacity };
}
