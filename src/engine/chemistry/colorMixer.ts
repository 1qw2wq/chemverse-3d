/**
 * Optical liquid color mixer using physically grounded subtractive Beer-Lambert transmittance,
 * continuous Henderson–Hasselbalch acid–base indicator sigmoids (15+ indicators),
 * dynamic coordination-complex & equilibrium optical species (Fe(SCN)²⁺, [Cu(NH₃)₄]²⁺,
 * CrO₄²⁻ ↔ Cr₂O₇²⁻, Starch·I₃⁻, Prussian Blue, [CoCl₄]²⁻), nonpolar solvent extraction tinting
 * (I₂, Br₂, Sudan III), and immiscible phase layering.
 *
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

/**
 * Smoothly interpolates two hex colors in sRGB space.
 * Exported so stores/UI can smoothly converge bulk liquid color toward physical Beer–Lambert target.
 */
export function lerpHex(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb01(hexA);
  const b = hexToRgb01(hexB);
  const f = clamp(t, 0, 1);
  return rgb01ToHex(
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f
  );
}

/**
 * Henderson–Hasselbalch deprotonation fraction:
 *   α(A⁻) = [A⁻] / ([HA] + [A⁻]) = 1 / (1 + 10^(pKa - pH))
 */
function hendersonHasselbalchFraction(pH: number, pKa: number): number {
  const exponent = clamp(pKa - pH, -12, 12);
  return 1 / (1 + Math.pow(10, exponent));
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const v = clamp(c, 0, 1);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/**
 * Evaluates realistic spectrophotometric pH/redox indicator transitions using
 * continuous Henderson–Hasselbalch sigmoids (15+ indicators).
 */
export function getIndicatorColorForPH(indicatorId: string, pH: number): string | null {
  const safePH = clamp(pH, 0, 14);
  switch (indicatorId) {
    case 'phenolphthalein': {
      // Colorless HIn below ~8.2 → rich magenta-rose In⁻ above ~9.8 (pKa ≈ 9.0)
      const alpha = hendersonHasselbalchFraction(safePH, 9.0);
      return lerpHex(CLEAR_WATER_HEX, '#c41e68', alpha);
    }
    case 'bromothymol_blue': {
      // Yellow (pH < 6) → Emerald green (pH 6.8–7.1) → Deep blue (pH > 7.6), pKa = 7.1
      const alpha = hendersonHasselbalchFraction(safePH, 7.1);
      if (alpha < 0.5) {
        return lerpHex('#d4a715', '#2a8559', alpha * 2);
      }
      return lerpHex('#2a8559', '#1b4f8c', (alpha - 0.5) * 2);
    }
    case 'methyl_orange': {
      // Red-crimson (pH < 3.1) → Golden yellow (pH > 4.4), pKa = 3.7
      const alpha = hendersonHasselbalchFraction(safePH, 3.7);
      return lerpHex('#bf2c26', '#d8a316', alpha);
    }
    case 'methyl_red': {
      // Deep red (pH < 4.4) → Amber → Yellow (pH > 6.2), pKa = 5.1
      const alpha = hendersonHasselbalchFraction(safePH, 5.1);
      if (alpha < 0.5) {
        return lerpHex('#ad2428', '#cf781e', alpha * 2);
      }
      return lerpHex('#cf781e', '#d1aa1d', (alpha - 0.5) * 2);
    }
    case 'bromocresol_green': {
      // Yellow (pH < 3.8) → Teal-green → Blue (pH > 5.4), pKa = 4.7
      const alpha = hendersonHasselbalchFraction(safePH, 4.7);
      if (alpha < 0.5) {
        return lerpHex('#cca81f', '#2f8266', alpha * 2);
      }
      return lerpHex('#2f8266', '#1e5890', (alpha - 0.5) * 2);
    }
    case 'thymol_blue': {
      // Diprotic: Red (pKa1 = 1.7) → Yellow → Blue (pKa2 = 8.9)
      const a1 = hendersonHasselbalchFraction(safePH, 1.7);
      const a2 = hendersonHasselbalchFraction(safePH, 8.9);
      const acidToMid = lerpHex('#a82830', '#cfa81c', a1);
      return lerpHex(acidToMid, '#1d568a', a2);
    }
    case 'phenol_red': {
      // Yellow (< 6.8) → Coral-orange → Vivid rose-red (> 8.2), pKa = 7.6
      const alpha = hendersonHasselbalchFraction(safePH, 7.6);
      if (alpha < 0.5) {
        return lerpHex('#cfa81e', '#cf6730', alpha * 2);
      }
      return lerpHex('#cf6730', '#bf2352', (alpha - 0.5) * 2);
    }
    case 'alizarin_yellow': {
      // Yellow (< 10.1) → Burnt rust-orange (> 12.0), pKa = 11.0
      const alpha = hendersonHasselbalchFraction(safePH, 11.0);
      return lerpHex('#cfa81f', '#a8421a', alpha);
    }
    case 'congo_red': {
      // Deep blue-violet (< 3.0) → Brick red (> 5.0), pKa = 4.1
      const alpha = hendersonHasselbalchFraction(safePH, 4.1);
      return lerpHex('#293c7d', '#a62923', alpha);
    }
    case 'litmus': {
      // Rose-red (< 4.5) → Purple (pKa = 6.8) → Cobalt blue (> 8.3)
      const alpha = hendersonHasselbalchFraction(safePH, 6.8);
      if (alpha < 0.5) {
        return lerpHex('#a32a36', '#69407f', alpha * 2);
      }
      return lerpHex('#69407f', '#274c94', (alpha - 0.5) * 2);
    }
    case 'red_cabbage_anthocyanin': {
      // Multi-protic anthocyanin equilibria across pH 1–13
      const a1 = hendersonHasselbalchFraction(safePH, 3.8); // crimson → purple
      const a2 = hendersonHasselbalchFraction(safePH, 7.2); // purple → teal-blue
      const a3 = hendersonHasselbalchFraction(safePH, 9.8); // teal-blue → green
      const a4 = hendersonHasselbalchFraction(safePH, 11.8); // green → olive-yellow
      let color = lerpHex('#a81b3d', '#6e2e7c', a1);
      color = lerpHex(color, '#25608c', a2);
      color = lerpHex(color, '#287d5b', a3);
      color = lerpHex(color, '#a39e26', a4);
      return color;
    }
    case 'universal_indicator': {
      // Continuous multi-component Henderson–Hasselbalch blend across pH 1–14
      const a1 = hendersonHasselbalchFraction(safePH, 2.8); // red → orange
      const a2 = hendersonHasselbalchFraction(safePH, 4.8); // orange → yellow
      const a3 = hendersonHasselbalchFraction(safePH, 6.5); // yellow → green
      const a4 = hendersonHasselbalchFraction(safePH, 8.2); // green → teal-blue
      const a5 = hendersonHasselbalchFraction(safePH, 10.0); // teal → deep blue
      const a6 = hendersonHasselbalchFraction(safePH, 12.0); // blue → violet
      let color = lerpHex('#b32424', '#cc6219', a1);
      color = lerpHex(color, '#cfab18', a2);
      color = lerpHex(color, '#298755', a3);
      color = lerpHex(color, '#1c7e94', a4);
      color = lerpHex(color, '#1b4b8c', a5);
      color = lerpHex(color, '#5c2b85', a6);
      return color;
    }
    case 'indigo_carmine': {
      // Blue → Emerald green → Golden yellow (pKa = 12.2)
      const a1 = hendersonHasselbalchFraction(safePH, 11.4);
      const a2 = hendersonHasselbalchFraction(safePH, 12.6);
      let color = lerpHex('#1a527a', '#2b7352', a1);
      color = lerpHex(color, '#c49b21', a2);
      return color;
    }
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
  if (strength <= 1e-6) return;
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

/**
 * Insoluble solids & precipitates excluded from clear aqueous solute transmittance.
 * (Soluble colored salts like CuSO4, KMnO4, K2Cr2O7, K2CrO4, FeCl3, CoCl2, NiSO4, CrCl3,
 *  K3Fe(CN)6, K4Fe(CN)6 ARE intentionally NOT in this list so they genuinely color water!)
 */
const INSOLUBLE_SOLIDS = new Set([
  'pbi2',
  'agcl',
  'agbr',
  'agi',
  'baso4',
  'caco3',
  'caso4',
  'cuoh2',
  'cu_oh_2',
  'cus',
  'fe_oh_3',
  'fe_oh_2',
  'ni_oh_2',
  'pb_so4',
  'zn_oh_2',
  'mn_oh_2',
  'al_oh_3',
  'mg_oh_2',
  'mno2',
  'cds',
  'cu2o',
  'cuo',
  'cr2o3',
  'fe2o3',
  'mgo',
  'zno',
  'sand_sio2',
  'silica_gel',
  'activated_charcoal',
  'sulfur',
  's',
  'c',
  'c_graphite',
  'pt',
  'co2_solid',
  'dry_yeast',
]);

const ELEMENTAL_METALS = new Set([
  'na',
  'sodium_metal_piece',
  'k',
  'li',
  'ca',
  'mg',
  'al',
  'zn',
  'fe',
  'steel_wool',
  'cu',
  'copper_wire',
  'ag',
  'pb',
  'sn',
  'ni',
  'cr',
  'au',
  'pt',
]);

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
  'cu_acetate',
  'niso4',
  'ni_cl2',
  'cocl2',
  'co_no3_2',
  'crcl3',
  'fecl3',
  'fe_no3_3',
  'k3fe_cn_6',
  'k4fe_cn_6',
  'k4fecn6',
]);

/**
 * Aqueous hydrated-ion spectrophotometric colors where the dissolved ion differs
 * from the dark lustrous bulk solid crystal (e.g. solid KMnO₄ is bronze-black #3d144d,
 * while dilute MnO₄⁻(aq) transmits rich magenta-violet #6b1580).
 */
const AQUEOUS_ION_COLOR: Record<string, string> = {
  kmno4: '#6b1580',
  cuso4: '#1b78bd',
  k2cr2o7: '#c44b14',
  fecl3: '#a86419',
  cocl2: '#c25270',
};

/**
 * Computes physically grounded Beer-Lambert bulk aqueous color, optical opacity,
 * dynamic coordination-complex / equilibrium colors, and optional immiscible phase layers
 * (with nonpolar I2/Br2/Sudan III extraction tinting).
 */
export function computeLiquidVisuals(
  contents: Record<string, number>,
  pH: number
): {
  baseColorHex: string;
  baseOpacity: number;
  layers?: ImmiscibleLayer[];
} {
  const safePH = clamp(pH, 0, 14);
  const aqTau: [number, number, number] = [0, 0, 0];
  const npTau: [number, number, number] = [0, 0, 0];

  let aqVolMl = 0;
  let npVolMl = 0;

  // First pass: calculate aqueous & nonpolar liquid volumes for accurate molarity
  // Includes BOTH phase === 'liquid' AND phase === 'aqueous' non-nonpolar reagents!
  for (const [id, moles] of Object.entries(contents)) {
    if (!Number.isFinite(moles) || moles <= 1e-9) continue;
    const r = getReagentById(id);
    if (!r || r.phase === 'gas' || INSOLUBLE_SOLIDS.has(id) || ELEMENTAL_METALS.has(id)) {
      continue;
    }
    const vol = (moles * r.molarMass) / Math.max(0.3, r.density);
    if (r.miscibilityGroup === 'nonpolar') {
      npVolMl += vol;
    } else if (r.phase === 'liquid' || r.phase === 'aqueous') {
      aqVolMl += vol;
    }
  }

  const aqVolumeL = Math.max(0.015, aqVolMl / 1000);
  const npVolumeL = Math.max(0.005, npVolMl / 1000);
  const hasNonpolarPhase = npVolMl > 0.5;

  let hasIndicatorTint = false;
  let maxOpacity = 0.2;

  // Helper to read safe finite moles
  const mol = (id: string): number => {
    const v = contents[id] ?? 0;
    return Number.isFinite(v) && v > 0 ? v : 0;
  };

  // Nonpolar extraction partitioning (I2, Br2)
  if (hasNonpolarPhase) {
    const i2Moles = mol('i2');
    if (i2Moles > 1e-6) {
      const i2Conc = i2Moles / npVolumeL;
      // I2 in hexane/DCM/chloroform/CCl4 gives classic realistic violet-purple (#6b2178)
      accumulateAbsorbance(npTau, '#6b2178', clamp(i2Conc * 22.0, 0.28, 1.5));
    }
    const br2Moles = mol('br2');
    if (br2Moles > 1e-6) {
      const br2Conc = br2Moles / npVolumeL;
      accumulateAbsorbance(npTau, '#642212', clamp(br2Conc * 18.0, 0.25, 1.6));
    }
  }

  // === Dynamic Coordination-Complex & Equilibrium Optical Species ===
  const fe3Moles = mol('fecl3') + mol('fe_no3_3');
  const scnMoles = mol('kscn') + mol('nh4scn') + mol('k_thiocyanate_s');
  const feScnPairMol = Math.min(fe3Moles, scnMoles);
  if (feScnPairMol > 1e-6) {
    const c = feScnPairMol / aqVolumeL;
    const strength = clamp(c * 14, 0.35, 1.05);
    accumulateAbsorbance(aqTau, '#991218', strength);
    maxOpacity = Math.max(maxOpacity, clamp(0.45 + strength * 0.32, 0.45, 0.84));
  }

  const cu2Moles = mol('cuso4') + mol('cu_no3_2') + mol('cucl2') + mol('cu_acetate');
  const nh3Moles = mol('nh3') + mol('nh4oh');
  const cuNh3Mol = Math.min(cu2Moles, nh3Moles / 4);
  if (cuNh3Mol > 1e-6) {
    const c = cuNh3Mol / aqVolumeL;
    const strength = clamp(c * 12, 0.35, 1.05);
    accumulateAbsorbance(aqTau, '#123a9e', strength);
    maxOpacity = Math.max(maxOpacity, clamp(0.46 + strength * 0.3, 0.46, 0.86));
  }

  // Fe3+ + [Fe(CN)6]4- -> deep Prussian Blue pigment
  const ferrocyanideMol = mol('k4fe_cn_6') + mol('k4fecn6');
  const prussianMol = Math.min(fe3Moles / 4, ferrocyanideMol / 3);
  if (prussianMol > 1e-6) {
    const c = prussianMol / aqVolumeL;
    const strength = clamp(c * 24, 0.42, 1.15);
    accumulateAbsorbance(aqTau, '#113075', strength);
    maxOpacity = Math.max(maxOpacity, clamp(0.55 + strength * 0.25, 0.55, 0.9));
  }

  // I2 / Lugol's + Starch -> intense blue-black amylose–triiodide complex
  const iodineSrcMol = mol('i2') + mol('lugols_iodine');
  const starchMol = mol('starch');
  const starchI3Mol = Math.min(iodineSrcMol, starchMol);
  if (starchI3Mol > 1e-6) {
    const c = starchI3Mol / aqVolumeL;
    const strength = clamp(c * 140, 0.55, 2.2);
    accumulateAbsorbance(aqTau, '#0b0f26', strength);
    maxOpacity = Math.max(maxOpacity, 0.88);
  }

  // CrO4^2- <-> Cr2O7^2- continuous pH-driven equilibrium (yellow >= 7, orange <= 5)
  const chromateTotalMol = mol('k2cro4') + mol('na2cro4') + mol('k2cr2o7') * 2;
  if (chromateTotalMol > 1e-6) {
    const c = chromateTotalMol / aqVolumeL;
    const yellowFrac = hendersonHasselbalchFraction(safePH, 6.2);
    const crHex = lerpHex('#cc520e', '#d9ab14', yellowFrac);
    const strength = clamp(c * 11.5, 0.25, 1.55);
    accumulateAbsorbance(aqTau, crHex, strength);
    maxOpacity = Math.max(maxOpacity, clamp(0.32 + strength * 0.28, 0.32, 0.78));
  }

  // Co^2+ + Cl^- -> pink [Co(H2O)6]^2+ shifting toward blue [CoCl4]^2- at high [Cl-]
  const co2Mol = mol('cocl2') + mol('co_no3_2');
  if (co2Mol > 1e-6) {
    const clConc = (mol('hcl') + mol('nacl') + mol('cacl2') * 2 + mol('cocl2') * 2) / aqVolumeL;
    const blueShift = clamp((clConc - 1.2) / 3.8, 0, 1);
    const coHex = lerpHex('#c25270', '#1c4196', blueShift);
    const c = co2Mol / aqVolumeL;
    const strength = clamp(c * 11.0, 0.22, 1.55);
    accumulateAbsorbance(aqTau, coHex, strength);
    maxOpacity = Math.max(maxOpacity, clamp(0.3 + strength * 0.28, 0.3, 0.76));
  }

  // === Individual Reagent Beer–Lambert Accumulation ===
  for (const [id, moles] of Object.entries(contents)) {
    if (!Number.isFinite(moles) || moles <= 1e-9) continue;
    const r = getReagentById(id);
    if (!r || r.phase === 'gas') continue;

    // Only skip insoluble solids/precipitates and elemental metals!
    if (INSOLUBLE_SOLIDS.has(id) || ELEMENTAL_METALS.has(id)) continue;

    // Handled dynamically in equilibrium/complex block above (subtracting complexed moles)
    if (
      id === 'k2cro4' ||
      id === 'na2cro4' ||
      id === 'k2cr2o7' ||
      id === 'cocl2' ||
      id === 'co_no3_2'
    ) {
      continue;
    }

    let effectiveMoles = moles;
    if ((id === 'fecl3' || id === 'fe_no3_3') && (feScnPairMol > 0 || prussianMol > 0)) {
      effectiveMoles = Math.max(0, moles - feScnPairMol - prussianMol * 4);
    } else if (
      (id === 'cuso4' || id === 'cu_no3_2' || id === 'cucl2' || id === 'cu_acetate') &&
      cuNh3Mol > 0
    ) {
      effectiveMoles = Math.max(0, moles - cuNh3Mol);
    } else if ((id === 'k4fe_cn_6' || id === 'k4fecn6') && prussianMol > 0) {
      effectiveMoles = Math.max(0, moles - prussianMol * 3);
    }
    if (effectiveMoles <= 1e-9) continue;

    const indicatorHex = getIndicatorColorForPH(id, safePH);
    const hex = indicatorHex ?? AQUEOUS_ION_COLOR[id] ?? r.colorHex;
    const concM = effectiveMoles / (r.miscibilityGroup === 'nonpolar' ? npVolumeL : aqVolumeL);

    if (r.miscibilityGroup === 'nonpolar') {
      if (id === 'sudan_iii') {
        accumulateAbsorbance(npTau, '#a63226', clamp(concM * 20.0, 0.24, 1.45));
      } else if (id === 'br2' || id === 'i2') {
        continue;
      } else if (id === 'lipid' || id === 'olive_oil') {
        accumulateAbsorbance(npTau, hex, 0.65);
      } else if (id === 'mineral_oil') {
        accumulateAbsorbance(npTau, '#eceae2', 0.16);
      } else {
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
      if (id === 'phenolphthalein') {
        const phthAlpha = hendersonHasselbalchFraction(safePH, 9.0);
        if (phthAlpha > 0.02) {
          hasIndicatorTint = true;
          accumulateAbsorbance(aqTau, '#c41e68', phthAlpha * 0.95);
          maxOpacity = Math.max(maxOpacity, 0.36 + phthAlpha * 0.28);
        }
      } else {
        hasIndicatorTint = true;
        accumulateAbsorbance(aqTau, indicatorHex, 0.88);
        maxOpacity = Math.max(maxOpacity, 0.56);
      }
      continue;
    }

    if (id === 'starch_iodine') {
      const strength = clamp(concM * 220, 0.5, 2.2);
      accumulateAbsorbance(aqTau, '#0b0f26', strength);
      maxOpacity = Math.max(maxOpacity, 0.88);
    } else if (STRONG_ABSORBERS.has(id)) {
      const strength = clamp(concM * 95, 0.32, 1.85);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.38 + r.opacity * 0.5, 0.38, 0.88));
    } else if (MEDIUM_TRANSITION_IONS.has(id)) {
      const strength = clamp(concM * 8.2, 0.22, 1.48);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.3 + strength * 0.3, 0.3, 0.74));
    } else if (id === 'lugols_iodine' || id === 'benedicts_reagent' || id === 'biuret_reagent') {
      const strength = clamp(concM * 25, 0.24, 1.25);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.3 + strength * 0.28, 0.3, 0.68));
    } else if (r.opacity >= 0.45 && r.colorHex.toLowerCase() !== '#e6eff5' && r.colorHex.toLowerCase() !== '#f8fafc' && r.colorHex.toLowerCase() !== '#ffffff') {
      // Other noticeably tinted soluble solids/liquids (feso4, dish_soap, milk_colloid, fluorescein)
      const strength = clamp(concM * 12, 0.1, 0.92);
      accumulateAbsorbance(aqTau, hex, strength);
      maxOpacity = Math.max(maxOpacity, clamp(0.24 + r.opacity * 0.32, 0.24, 0.6));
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
