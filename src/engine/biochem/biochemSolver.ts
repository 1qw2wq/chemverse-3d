/**
 * ChemVerse 3D — Biochemistry Solver (Pure TypeScript)
 *
 * Implements:
 * - Michaelis-Menten enzyme kinetics: v = (Vmax * [S]) / (Km + [S])
 * - Temperature denaturation bell curve & optimal pH bell curve
 * - Competitive and non-competitive inhibition for catalase, amylase, lactase
 * - Classic colorimetric assays with gradual progress:
 *     Biuret (violet), Benedict's (blue -> green -> orange -> brick-red w/ heat),
 *     Lugol's iodine (starch blue-black), Sudan III (lipid top layer)
 * - Gel Electrophoresis DNA band migration proportional to -log10(bp)
 */

export type EnzymeId = 'catalase' | 'amylase' | 'lactase';

export interface EnzymeSpec {
  id: EnzymeId;
  name: string;
  substrateName: string;
  productName: string;
  ecNumber: string;
  /** Maximum velocity at optimal T, optimal pH, [I]=0 (mM/min) */
  baseVmaxMmPerMin: number;
  /** Michaelis constant Km (mM) */
  baseKmMm: number;
  /** Optimal temperature (°C) */
  optimalTempC: number;
  /** Standard deviation on the rising thermal side (°C) */
  tempRiseWidthC: number;
  /** Standard deviation on the sharp denaturation side (°C) */
  tempDenatureWidthC: number;
  /** Optimal pH */
  optimalPh: number;
  /** Bell curve pH half-width (pH units) */
  phWidth: number;
  /** Default competitive inhibitor dissociation constant Ki (mM) */
  kiCompetitiveMm: number;
  /** Default non-competitive inhibitor dissociation constant Ki (mM) */
  kiNonCompetitiveMm: number;
  inhibitorExampleCompetitive: string;
  inhibitorExampleNonCompetitive: string;
}

export const ENZYME_SPECS: Record<EnzymeId, EnzymeSpec> = {
  catalase: {
    id: 'catalase',
    name: 'Catalase',
    substrateName: 'Hydrogen Peroxide (H₂O₂)',
    productName: 'O₂ + H₂O',
    ecNumber: 'EC 1.11.1.6',
    baseVmaxMmPerMin: 120,
    baseKmMm: 25,
    optimalTempC: 37,
    tempRiseWidthC: 18,
    tempDenatureWidthC: 10,
    optimalPh: 7.0,
    phWidth: 2.0,
    kiCompetitiveMm: 8.0,
    kiNonCompetitiveMm: 10.0,
    inhibitorExampleCompetitive: 'Hydroxylamine (NH₂OH)',
    inhibitorExampleNonCompetitive: 'Sodium Azide / CN⁻',
  },
  amylase: {
    id: 'amylase',
    name: 'α-Amylase (Salivary)',
    substrateName: 'Starch',
    productName: 'Maltose',
    ecNumber: 'EC 3.2.1.1',
    baseVmaxMmPerMin: 68,
    baseKmMm: 12,
    optimalTempC: 37,
    tempRiseWidthC: 16,
    tempDenatureWidthC: 11,
    optimalPh: 6.8,
    phWidth: 1.5,
    kiCompetitiveMm: 5.0,
    kiNonCompetitiveMm: 7.5,
    inhibitorExampleCompetitive: 'Acarbose',
    inhibitorExampleNonCompetitive: 'Heavy Metals (Hg²⁺/Cu²⁺)',
  },
  lactase: {
    id: 'lactase',
    name: 'Lactase (β-Galactosidase)',
    substrateName: 'Lactose',
    productName: 'Glucose + Galactose',
    ecNumber: 'EC 3.2.1.108',
    baseVmaxMmPerMin: 45,
    baseKmMm: 18,
    optimalTempC: 38,
    tempRiseWidthC: 17,
    tempDenatureWidthC: 10.5,
    optimalPh: 6.0,
    phWidth: 1.7,
    kiCompetitiveMm: 6.0,
    kiNonCompetitiveMm: 9.0,
    inhibitorExampleCompetitive: 'Galactose (product)',
    inhibitorExampleNonCompetitive: 'D-Glucono-δ-lactone / EDTA',
  },
};

export interface EnzymeKineticsInput {
  enzymeId: EnzymeId;
  substrateMm: number;
  temperatureC: number;
  pH: number;
  competitiveInhibitorMm?: number;
  nonCompetitiveInhibitorMm?: number;
}

export interface EnzymeKineticsResult {
  enzymeId: EnzymeId;
  /** Effective reaction velocity v (mM/min) */
  velocityMmPerMin: number;
  /** Apparent Vmax including T, pH, and non-competitive inhibition */
  apparentVmaxMmPerMin: number;
  /** Apparent Km including competitive inhibition */
  apparentKmMm: number;
  /** Normalized temperature activity factor (0..1) */
  tempFactor: number;
  /** Normalized pH activity factor (0..1) */
  phFactor: number;
  /** Fraction of enzyme denatured (0..1, rises steeply above optimal T) */
  denaturationFraction: number;
  /** Fraction of substrate-binding active sites occupied (v / Vmax_app) */
  saturationFraction: number;
  /** Michaelis-Menten factor from non-competitive inhibition */
  nonCompetitiveFactor: number;
  /** Michaelis-Menten alpha factor from competitive inhibition */
  competitiveAlpha: number;
}

/**
 * Asymmetric temperature denaturation bell curve:
 * - Peaks cleanly at 1.0 at `optimalTempC`
 * - Rises gradually with kinetic energy below optimal T
 * - Drops sharply above optimal T due to thermal denaturation
 */
export function calculateTemperatureActivityFactor(
  temperatureC: number,
  spec: EnzymeSpec
): { factor: number; denaturationFraction: number } {
  if (temperatureC <= spec.optimalTempC) {
    const dT = spec.optimalTempC - temperatureC;
    const factor = Math.exp(-(dT * dT) / (2 * spec.tempRiseWidthC * spec.tempRiseWidthC));
    return { factor: Math.max(0.01, factor), denaturationFraction: 0 };
  }
  const dT = temperatureC - spec.optimalTempC;
  const factor = Math.exp(-(dT * dT) / (2 * spec.tempDenatureWidthC * spec.tempDenatureWidthC));
  const clamped = temperatureC >= spec.optimalTempC + 34 ? 0 : factor;
  return {
    factor: clamped,
    denaturationFraction: Math.min(1, Math.max(0, 1 - clamped)),
  };
}

/**
 * Gaussian-like optimal pH activity curve peaking at 1.0 at `optimalPh`.
 */
export function calculatePhActivityFactor(pH: number, spec: EnzymeSpec): number {
  const dpH = pH - spec.optimalPh;
  return Math.exp(-(dpH * dpH) / (2 * spec.phWidth * spec.phWidth));
}

/**
 * Core Michaelis-Menten solver with T, pH, competitive, and non-competitive inhibition:
 *   alpha  = 1 + [I_c] / Ki_c
 *   alpha' = 1 + [I_nc] / Ki_nc
 *   Vmax_app = (Vmax * tempFactor * phFactor) / alpha'
 *   Km_app   = Km * alpha
 *   v = (Vmax_app * [S]) / (Km_app + [S])
 */
export function evaluateEnzymeKinetics(input: EnzymeKineticsInput): EnzymeKineticsResult {
  const spec = ENZYME_SPECS[input.enzymeId];
  const s = Math.max(0, input.substrateMm);
  const iComp = Math.max(0, input.competitiveInhibitorMm ?? 0);
  const iNonComp = Math.max(0, input.nonCompetitiveInhibitorMm ?? 0);

  const { factor: tempFactor, denaturationFraction } = calculateTemperatureActivityFactor(
    input.temperatureC,
    spec
  );
  const phFactor = calculatePhActivityFactor(input.pH, spec);

  const competitiveAlpha = 1 + iComp / spec.kiCompetitiveMm;
  const nonCompetitiveAlpha = 1 + iNonComp / spec.kiNonCompetitiveMm;
  const nonCompetitiveFactor = 1 / nonCompetitiveAlpha;

  const apparentVmaxMmPerMin = spec.baseVmaxMmPerMin * tempFactor * phFactor * nonCompetitiveFactor;
  const apparentKmMm = spec.baseKmMm * competitiveAlpha;

  const velocityMmPerMin =
    s <= 0 ? 0 : (apparentVmaxMmPerMin * s) / (apparentKmMm + s);
  const saturationFraction =
    apparentVmaxMmPerMin > 1e-9 ? velocityMmPerMin / apparentVmaxMmPerMin : 0;

  return {
    enzymeId: input.enzymeId,
    velocityMmPerMin,
    apparentVmaxMmPerMin,
    apparentKmMm,
    tempFactor,
    phFactor,
    denaturationFraction,
    saturationFraction,
    nonCompetitiveFactor,
    competitiveAlpha,
  };
}

/**
 * Generates an array of `[S], v, 1/[S], 1/v` points for plotting Michaelis-Menten
 * and Lineweaver-Burk graphs.
 */
export function simulateMichaelisMentenCurve(
  baseInput: Omit<EnzymeKineticsInput, 'substrateMm'>,
  maxSubstrateMm = 120,
  steps = 40
): Array<{ substrateMm: number; velocityMmPerMin: number; invS: number; invV: number }> {
  const out: Array<{ substrateMm: number; velocityMmPerMin: number; invS: number; invV: number }> =
    [];
  for (let i = 0; i <= steps; i++) {
    const s = (maxSubstrateMm * i) / steps;
    const res = evaluateEnzymeKinetics({ ...baseInput, substrateMm: s });
    out.push({
      substrateMm: s,
      velocityMmPerMin: res.velocityMmPerMin,
      invS: s > 1e-6 ? 1 / s : Number.NaN,
      invV: res.velocityMmPerMin > 1e-6 ? 1 / res.velocityMmPerMin : Number.NaN,
    });
  }
  return out;
}

// ============================================================================
// Classic Colorimetric Biochemistry Assays
// ============================================================================

export type ColorimetricAssayId = 'biuret' | 'benedicts' | 'lugols' | 'sudan_iii';

export interface ColorimetricAssayInput {
  assayId: ColorimetricAssayId;
  /** Analyte presence/concentration normalized (0 = absent, 1 = high/saturated) */
  analyteLevel: number;
  /** Reaction temperature (°C). Critical for Benedict's reducing-sugar test. */
  temperatureC: number;
  /** Elapsed reaction/incubation time (seconds) */
  elapsedSec: number;
}

export interface ColorimetricAssayResult {
  assayId: ColorimetricAssayId;
  label: string;
  targetAnalyte: string;
  positive: boolean;
  /** Gradual color transition progress (0..1) */
  progress: number;
  /** Blended bulk liquid color */
  colorHex: string;
  opacity: number;
  /** Optional top immiscible phase (used by Sudan III lipid layer) */
  topLayerColorHex?: string;
  topLayerFraction?: number;
  /** Visual interpretation string */
  interpretation: string;
  requiresHeat: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
  );
}

function lerpColorHex(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

function sampleColorRamp(stops: string[], t: number): string {
  if (stops.length === 0) return '#94a3b8';
  if (stops.length === 1) return stops[0]!;
  const k = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(k));
  const frac = k - idx;
  return lerpColorHex(stops[idx]!, stops[idx + 1]!, frac);
}

/**
 * Evaluates gradual colorimetric reagent transitions:
 * - Biuret (proteins): Pale blue -> Deep violet
 * - Benedict's (reducing sugars + heat): Blue -> Green -> Yellow -> Orange -> Brick-red
 * - Lugol's iodine (starch): Amber/brown -> Deep blue-black
 * - Sudan III (lipids): Clear/peach lower aqueous + vivid crimson-red-orange lipid top layer
 */
export function evaluateColorimetricAssay(
  input: ColorimetricAssayInput
): ColorimetricAssayResult {
  const analyte = Math.max(0, Math.min(1, input.analyteLevel));
  const tSec = Math.max(0, input.elapsedSec);

  switch (input.assayId) {
    case 'biuret': {
      // Peptide bond complexation develops over ~12 seconds at room temperature
      const kineticProgress = analyte > 0.02 ? 1 - Math.exp(-tSec / 5.5) : 0;
      const progress = analyte * kineticProgress;
      const colorHex = sampleColorRamp(['#3b82f6', '#6366f1', '#7c3aed', '#6d28d9'], progress);
      return {
        assayId: 'biuret',
        label: 'Biuret Test',
        targetAnalyte: 'Proteins / Peptide Bonds',
        positive: progress > 0.18,
        progress,
        colorHex,
        opacity: 0.55 + progress * 0.25,
        interpretation:
          progress < 0.15
            ? 'Negative — light blue Cu²⁺ complex'
            : progress < 0.55
              ? 'Weak Positive — lavender/pale violet'
              : 'Strong Positive — deep violet peptide complex',
        requiresHeat: false,
      };
    }

    case 'benedicts': {
      // Benedict's REQUIRES heat (boiling water bath ~80-100°C).
      // Negligible reaction below 45°C.
      const heatFactor =
        input.temperatureC < 40
          ? 0.02
          : Math.min(1.0, (input.temperatureC - 40) / 48);
      const kineticProgress = analyte > 0.02 ? 1 - Math.exp(-(tSec * heatFactor) / 6.0) : 0;
      const progress = Math.min(1, analyte * kineticProgress);
      const colorHex = sampleColorRamp(
        ['#0284c7', '#16a34a', '#eab308', '#ea580c', '#b91c1c'],
        progress
      );
      let interpretation = 'Negative — clear blue Cu²⁺ reagent';
      if (analyte > 0.05 && input.temperatureC < 45) {
        interpretation = 'Heat required (~80°C water bath) to reduce Cu²⁺';
      } else if (progress >= 0.78) {
        interpretation = 'Very High Reducing Sugar — brick-red Cu₂O precipitate';
      } else if (progress >= 0.52) {
        interpretation = 'High Reducing Sugar — orange suspension';
      } else if (progress >= 0.28) {
        interpretation = 'Moderate Reducing Sugar — yellow-green';
      } else if (progress >= 0.12) {
        interpretation = 'Trace Reducing Sugar — green tint';
      }
      return {
        assayId: 'benedicts',
        label: "Benedict's Test",
        targetAnalyte: 'Reducing Sugars (Glucose)',
        positive: progress > 0.14,
        progress,
        colorHex,
        opacity: 0.48 + progress * 0.44,
        interpretation,
        requiresHeat: true,
      };
    }

    case 'lugols': {
      // Starch-triiodide helical complex forms rapidly (~3-4 s)
      const kineticProgress = analyte > 0.02 ? 1 - Math.exp(-tSec / 1.8) : 0;
      const progress = analyte * kineticProgress;
      const colorHex = sampleColorRamp(['#b45309', '#4338ca', '#1e1b4b', '#0b1024'], progress);
      return {
        assayId: 'lugols',
        label: "Lugol's Iodine Test",
        targetAnalyte: 'Starch (Amylose)',
        positive: progress > 0.2,
        progress,
        colorHex,
        opacity: 0.5 + progress * 0.46,
        interpretation:
          progress < 0.15
            ? 'Negative — amber/yellow-brown iodine'
            : progress < 0.5
              ? 'Moderate Starch — indigo-blue complex'
              : 'Strong Positive — intense blue-black starch-I₃⁻ complex',
        requiresHeat: false,
      };
    }

    case 'sudan_iii': {
      // Lipid staining partitions upward as an immiscible crimson-red top layer
      const kineticProgress = analyte > 0.02 ? 1 - Math.exp(-tSec / 3.0) : 0;
      const progress = analyte * kineticProgress;
      const topLayerFraction = analyte > 0.02 ? 0.16 + analyte * 0.22 : 0;
      const topLayerColorHex = lerpColorHex('#fbbf24', '#dc2626', Math.max(0.2, progress));
      return {
        assayId: 'sudan_iii',
        label: 'Sudan III Test',
        targetAnalyte: 'Lipids / Fats',
        positive: progress > 0.2,
        progress,
        colorHex: '#f1f5f9',
        opacity: 0.26,
        topLayerColorHex: topLayerFraction > 0 ? topLayerColorHex : undefined,
        topLayerFraction,
        interpretation:
          analyte < 0.05
            ? 'Negative — no hydrophobic lipid layer'
            : 'Positive — red-orange stained lipid layer floating on top',
        requiresHeat: false,
      };
    }
  }
}

// ============================================================================
// Gel Electrophoresis DNA Band Migration (proportional to -log10(bp))
// ============================================================================

export interface GelLaneInput {
  laneId: string;
  label: string;
  /** DNA fragment sizes in base pairs (bp) */
  fragmentsBp: number[];
  /** Relative DNA mass/brightness per fragment (0.3..1.5) */
  intensities?: number[];
  /** Fluorescent dye color under UV darkroom */
  dyeColorHex?: string;
}

export interface GelBandPosition {
  laneId: string;
  label: string;
  bp: number;
  log10Bp: number;
  /** Migration distance from the well in millimeters */
  distanceMm: number;
  /** Normalized migration fraction (0 = at well, 1 = end of gel) */
  normalizedDistance: number;
  intensity: number;
  dyeColorHex: string;
}

export interface GelElectrophoresisConfig {
  voltageV: number;
  runTimeMin: number;
  /** Agarose gel percentage (0.7% to 2.5%; higher = tighter pores, slower migration) */
  agarosePct: number;
  /** Effective gel lane length from well to bottom edge (mm) */
  gelLengthMm: number;
  lanes: GelLaneInput[];
}

export interface GelElectrophoresisResult {
  bands: GelBandPosition[];
  /** True when power supply is driving migration */
  running: boolean;
  /** Current estimated buffer current (mA) */
  estimatedCurrentMa: number;
  /** Recommended dye front position (fraction 0..1) */
  dyeFrontFraction: number;
  /** Buffer electrical resistance estimate (Ohm) */
  gelResistanceOhm: number;
}

export const DEFAULT_DNA_LADDER_BP = [100, 250, 500, 1000, 1500, 3000, 5000, 10000];

export function createDefaultGelConfig(): GelElectrophoresisConfig {
  return {
    voltageV: 110,
    runTimeMin: 22,
    agarosePct: 1.2,
    gelLengthMm: 90,
    lanes: [
      {
        laneId: 'lane-ladder',
        label: 'Ladder',
        fragmentsBp: DEFAULT_DNA_LADDER_BP,
        dyeColorHex: '#38bdf8',
      },
      {
        laneId: 'lane-ctrl',
        label: 'Control',
        fragmentsBp: [500, 1500, 3000],
        dyeColorHex: '#4ade80',
      },
      {
        laneId: 'lane-sample-a',
        label: 'PCR A',
        fragmentsBp: [420, 1150],
        dyeColorHex: '#facc15',
      },
      {
        laneId: 'lane-sample-b',
        label: 'Digest B',
        fragmentsBp: [280, 760, 2200, 4800],
        dyeColorHex: '#fb7185',
      },
      {
        laneId: 'lane-crime',
        label: 'Evidence',
        fragmentsBp: [420, 1150],
        dyeColorHex: '#a78bfa',
      },
    ],
  };
}

/**
 * Calculates single DNA fragment migration distance using the semi-log relationship:
 *   d ∝ (a - b * log10(bp))
 * where smaller bp fragments travel linearly farther on a log10 scale.
 */
export function calculateDnaMigrationFraction(
  bp: number,
  voltageV: number,
  runTimeMin: number,
  agarosePct = 1.2
): number {
  const safeBp = Math.max(50, Math.min(50000, bp));
  const logBp = Math.log10(safeBp);

  // Reference mobility: 100 bp -> log10 = 2.0 (fast), 10,000 bp -> log10 = 4.0 (slow)
  const logMin = 1.8; // ~63 bp reaches full front
  const logMax = 4.35; // ~22,400 bp barely leaves well
  const sizeMobility = Math.max(0.03, Math.min(1.0, (logMax - logBp) / (logMax - logMin)));

  // Higher agarose concentration impedes migration
  const agaroseFactor = 1.2 / Math.max(0.5, agarosePct);

  // Total volt-minutes normalized so 100 V for 35 min brings smallest bands near 0.90
  const driveFactor = (Math.max(0, voltageV) * Math.max(0, runTimeMin)) / 3600;

  return Math.max(0, Math.min(0.97, sizeMobility * driveFactor * agaroseFactor));
}

export function simulateGelElectrophoresis(
  config: GelElectrophoresisConfig
): GelElectrophoresisResult {
  const safeAgarose = Math.max(0.5, config.agarosePct);
  const gelResistanceOhm = 220 + safeAgarose * 65; // Realistic TAE mini-gel chamber
  const estimatedCurrentMa = (Math.max(0, config.voltageV) / gelResistanceOhm) * 1000;
  const bands: GelBandPosition[] = [];

  for (const lane of config.lanes) {
    for (let i = 0; i < lane.fragmentsBp.length; i++) {
      const bp = lane.fragmentsBp[i]!;
      const norm = calculateDnaMigrationFraction(
        bp,
        config.voltageV,
        config.runTimeMin,
        safeAgarose
      );
      bands.push({
        laneId: lane.laneId,
        label: lane.label,
        bp,
        log10Bp: Math.log10(Math.max(1, bp)),
        distanceMm: norm * config.gelLengthMm,
        normalizedDistance: norm,
        intensity: lane.intensities?.[i] ?? (lane.laneId === 'lane-ladder' ? 0.95 : 1.0),
        dyeColorHex: lane.dyeColorHex ?? '#4ade80',
      });
    }
  }

  const dyeFrontFraction = calculateDnaMigrationFraction(
    80,
    config.voltageV,
    config.runTimeMin,
    safeAgarose
  );

  return {
    bands,
    running: config.voltageV > 1 && config.runTimeMin >= 0,
    estimatedCurrentMa,
    dyeFrontFraction,
    gelResistanceOhm,
  };
}
