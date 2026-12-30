/**
 * Exact acid-base pH solver supporting:
 * - Strong acids (monoprotic & diprotic, e.g., HCl, HNO3, H2SO4)
 * - Strong bases (e.g., NaOH, KOH, Ca(OH)2)
 * - Weak monoprotic & polyprotic acids (e.g., CH3COOH, H3PO4, H2CO3, citric, oxalic)
 * - Weak bases (e.g., NH3, Na2CO3, NaHCO3, Tris)
 * - Conjugate acid/base buffer systems (Henderson-Hasselbalch behavior emerges naturally from charge balance!)
 * - Temperature-dependent water auto-ionization Kw(T)
 *
 * Uses bisection on the exact charge-balance equation f(pH) = 0:
 *   [H+] + Σ strong_cations - [OH-] - Σ strong_anions - Σ alpha_i * C_acid_i * avgCharge = 0
 * Guaranteed convergent, monotonic, and numerically stable across pH 0..14.
 */
import { clamp, KW_298, STANDARD_TEMP_K } from '@/engine/chemistry/constants';
import { computeAqueousVolumeL, getReagentById } from '@/engine/chemistry/reagentCatalog';

/**
 * Temperature-adjusted Kw(T) using van 't Hoff equation (ΔH°w ≈ +55.8 kJ/mol).
 */
export function computeKw(tempK: number): number {
  const safeT = clamp(tempK, 273.15, 400);
  const deltaH = 55800; // J/mol
  const R = 8.314462618;
  const lnRatio = (-deltaH / R) * (1 / safeT - 1 / STANDARD_TEMP_K);
  return KW_298 * Math.exp(lnRatio);
}

interface WeakAcidSpecies {
  conc: number;
  kas: number[];
}

interface WeakBaseSpecies {
  conc: number;
  kbs: number[];
}

/**
 * Computes the average number of protons dissociated (0..n) for an n-protic acid H_nA at [H+].
 */
function polyproticDissociationFraction(hPlus: number, kas: number[]): number {
  const n = kas.length;
  if (n === 0) return 0;

  // terms[j] = [H+]^(n-j) * Π_{m=1..j} Ka_m
  let denom = Math.pow(hPlus, n);
  let weightedNum = 0;
  let runningKaProd = 1;

  for (let j = 1; j <= n; j++) {
    runningKaProd *= kas[j - 1] ?? 1e-14;
    const term = Math.pow(hPlus, n - j) * runningKaProd;
    denom += term;
    weightedNum += j * term;
  }

  return Number.isFinite(denom) && denom > 0 ? weightedNum / denom : 0;
}

/**
 * Computes average protonation degree (0..n) for a polybasic weak base B at [OH-].
 */
function polybasicProtonationFraction(ohMinus: number, kbs: number[]): number {
  return polyproticDissociationFraction(ohMinus, kbs);
}

/**
 * Computes exact bulk pH of a vessel's contents map at temperatureK.
 */
export function solveExactPH(
  contents: Record<string, number>,
  volumeMlFallback = 100,
  tempK = STANDARD_TEMP_K
): number {
  const volumeL = computeAqueousVolumeL(contents, volumeMlFallback);
  const kw = computeKw(tempK);

  let strongAcidH = 0; // mol/L of strong H+ equivalents
  let strongBaseOH = 0; // mol/L of strong OH- equivalents
  const weakAcids: WeakAcidSpecies[] = [];
  const weakBases: WeakBaseSpecies[] = [];

  // Track simple conjugate pair support (e.g., acetic_acid + na_acetate)
  const rawAcetate = contents['na_acetate'] ?? 0;
  const rawNh4 = contents['nh4cl'] ?? 0;
  const acetateMoles = Number.isFinite(rawAcetate) && rawAcetate > 0 ? rawAcetate : 0;
  const nh4Moles = Number.isFinite(rawNh4) && rawNh4 > 0 ? rawNh4 : 0;

  for (const [id, moles] of Object.entries(contents)) {
    if (!Number.isFinite(moles) || moles <= 1e-12) continue;
    const reagent = getReagentById(id);
    if (!reagent || reagent.miscibilityGroup === 'nonpolar' || reagent.miscibilityGroup === 'solid') {
      continue;
    }
    // Skip pure water and indicators (trace concentration)
    if (id === 'h2o' || id === 'd2o' || reagent.category === 'indicator' || reagent.category === 'fluorophore') {
      continue;
    }
    // Handle calibration buffer solutions accurately
    if (id === 'ph4_buffer') {
      const conc = moles / volumeL;
      weakAcids.push({ conc, kas: [Math.pow(10, -4.0)] });
      weakBases.push({ conc, kbs: [Math.pow(10, -10.0)] });
      continue;
    }
    if (id === 'ph7_buffer') {
      const conc = moles / volumeL;
      weakAcids.push({ conc, kas: [Math.pow(10, -7.0)] });
      weakBases.push({ conc, kbs: [Math.pow(10, -7.0)] });
      continue;
    }
    if (id === 'ph10_buffer') {
      const conc = moles / volumeL;
      weakAcids.push({ conc, kas: [Math.pow(10, -10.0)] });
      weakBases.push({ conc, kbs: [Math.pow(10, -4.0)] });
      continue;
    }
    // Skip sodium acetate here since handled via conjugate base pair below
    if (id === 'na_acetate' || id === 'nh4cl') continue;

    const conc = moles / volumeL;

    if (reagent.pKa && reagent.pKa.length > 0 && reagent.category === 'acid') {
      // Handle diprotic H2SO4: first pKa strong, second pKa weak (1.99)
      if (id === 'h2so4') {
        strongAcidH += conc;
        const ka2 = Math.pow(10, -(reagent.pKa[1] ?? 1.99));
        weakAcids.push({ conc, kas: [ka2] });
      } else if ((reagent.pKa[0] ?? 5) < -0.5) {
        // Strong monoprotic acid (HCl, HNO3)
        strongAcidH += conc;
      } else {
        weakAcids.push({
          conc,
          kas: reagent.pKa.map((pka) => Math.pow(10, -pka)),
        });
      }
    } else if (reagent.pKb && reagent.pKb.length > 0 && (reagent.category === 'base' || reagent.category === 'smoke_former')) {
      if (id === 'caoh2') {
        strongBaseOH += conc * 2;
      } else if (id === 'baoh2') {
        strongBaseOH += conc * 2;
      } else if ((reagent.pKb[0] ?? 5) < 0) {
        // Strong base (NaOH, KOH)
        strongBaseOH += conc;
      } else if (id === 'na2co3') {
        weakBases.push({
          conc,
          kbs: [Math.pow(10, -3.67), Math.pow(10, -7.65)],
        });
      } else if (id === 'nahco3') {
        // Amphiprotic bicarbonate (pKa1=6.35, pKa2=10.33)
        weakBases.push({
          conc,
          kbs: [Math.pow(10, -7.65)],
        });
      } else {
        weakBases.push({
          conc,
          kbs: reagent.pKb.map((pkb) => Math.pow(10, -pkb)),
        });
      }
    }
  }

  // Conjugate base: acetate ion CH3COO- (pKb = 14 - 4.76 = 9.24)
  if (acetateMoles > 1e-12) {
    weakBases.push({
      conc: acetateMoles / volumeL,
      kbs: [Math.pow(10, -(14.0 - 4.76))],
    });
  }

  // Conjugate acid: ammonium ion NH4+ (pKa = 9.25)
  if (nh4Moles > 1e-12) {
    weakAcids.push({
      conc: nh4Moles / volumeL,
      kas: [Math.pow(10, -9.25)],
    });
  }

  // Fast neutral shortcut
  if (
    strongAcidH === 0 &&
    strongBaseOH === 0 &&
    weakAcids.length === 0 &&
    weakBases.length === 0
  ) {
    return clamp(-Math.log10(Math.sqrt(kw)), 0, 14);
  }

  // Exact charge-balance residual:
  // Positive charges - Negative charges = 0
  // [H+] + strongBaseOH + Σ C_b * n_protonated - [OH-] - strongAcidH - Σ C_a * n_dissociated = 0
  const residual = (pH: number): number => {
    const h = Math.pow(10, -pH);
    const oh = kw / h;

    let weakNeg = 0;
    for (let i = 0; i < weakAcids.length; i++) {
      const wa = weakAcids[i];
      if (!wa) continue;
      weakNeg += wa.conc * polyproticDissociationFraction(h, wa.kas);
    }

    let weakPos = 0;
    for (let i = 0; i < weakBases.length; i++) {
      const wb = weakBases[i];
      if (!wb) continue;
      weakPos += wb.conc * polybasicProtonationFraction(oh, wb.kbs);
    }

    return h + strongBaseOH + weakPos - (oh + strongAcidH + weakNeg);
  };

  // Bisection from pH = -1 to pH = 15 (strictly decreasing function of pH)
  let lo = -1.0;
  let hi = 15.0;
  for (let iter = 0; iter < 64; iter++) {
    const mid = 0.5 * (lo + hi);
    const fMid = residual(mid);
    if (Math.abs(fMid) < 1e-14) {
      return clamp(mid, 0, 14);
    }
    if (fMid > 0) {
      // Too acidic, raise pH
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return clamp(0.5 * (lo + hi), 0, 14);
}
