/**
 * Ksp solubility product precipitation equilibrium solver.
 * Detects supersaturated ionic products Q > Ksp and precipitates solids cleanly.
 * Pure TypeScript (zero React / Three.js imports).
 */
import { computeAqueousVolumeL, getReagentById } from '@/engine/chemistry/reagentCatalog';

export interface PrecipitationPair {
  id: string;
  solidId: string;
  cationSourceId: string;
  cationStoich: number;
  anionSourceId: string;
  anionStoich: number;
  ksp: number;
  colorHex: string;
  qPowerCation: number;
  qPowerAnion: number;
}

export const PRECIPITATION_SYSTEMS: PrecipitationPair[] = [
  {
    id: 'pbi2_ksp',
    solidId: 'pbi2',
    cationSourceId: 'pb_no3_2',
    cationStoich: 1,
    anionSourceId: 'ki',
    anionStoich: 2,
    ksp: 9.8e-9,
    colorHex: '#d19b12',
    qPowerCation: 1,
    qPowerAnion: 2,
  },
  {
    id: 'agcl_ksp',
    solidId: 'agcl',
    cationSourceId: 'agno3',
    cationStoich: 1,
    anionSourceId: 'nacl',
    anionStoich: 1,
    ksp: 1.77e-10,
    colorHex: '#e6eaee',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'baso4_ksp',
    solidId: 'baso4',
    cationSourceId: 'bacl2',
    cationStoich: 1,
    anionSourceId: 'na2so4',
    anionStoich: 1,
    ksp: 1.07e-10,
    colorHex: '#e8ecef',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'cuoh2_ksp',
    solidId: 'cuoh2',
    cationSourceId: 'cuso4',
    cationStoich: 1,
    anionSourceId: 'naoh',
    anionStoich: 2,
    ksp: 2.2e-20,
    colorHex: '#2a82a6',
    qPowerCation: 1,
    qPowerAnion: 2,
  },
  {
    id: 'cus_ksp',
    solidId: 'cus',
    cationSourceId: 'cuso4',
    cationStoich: 1,
    anionSourceId: 'na2s',
    anionStoich: 1,
    ksp: 6.3e-36,
    colorHex: '#181c24',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'fe_oh_3_ksp',
    solidId: 'fe_oh_3',
    cationSourceId: 'fecl3',
    cationStoich: 1,
    anionSourceId: 'naoh',
    anionStoich: 3,
    ksp: 2.79e-39,
    colorHex: '#7d3616',
    qPowerCation: 1,
    qPowerAnion: 3,
  },
  {
    id: 'prussian_blue_ksp',
    solidId: 'prussian_blue',
    cationSourceId: 'fecl3',
    cationStoich: 4,
    anionSourceId: 'k4fe_cn_6',
    anionStoich: 3,
    ksp: 3.3e-41,
    colorHex: '#143066',
    qPowerCation: 4,
    qPowerAnion: 3,
  },
  {
    id: 'cds_ksp',
    solidId: 'cds',
    cationSourceId: 'cd_no3_2',
    cationStoich: 1,
    anionSourceId: 'na2s',
    anionStoich: 1,
    ksp: 8.0e-27,
    colorHex: '#cca018',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'agbr_ksp',
    solidId: 'agbr',
    cationSourceId: 'agno3',
    cationStoich: 1,
    anionSourceId: 'kbr',
    anionStoich: 1,
    ksp: 5.35e-13,
    colorHex: '#dfd8be',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'agi_ksp',
    solidId: 'agi',
    cationSourceId: 'agno3',
    cationStoich: 1,
    anionSourceId: 'ki',
    anionStoich: 1,
    ksp: 8.52e-17,
    colorHex: '#d4c97a',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'ni_oh_2_ksp',
    solidId: 'ni_oh_2',
    cationSourceId: 'niso4',
    cationStoich: 1,
    anionSourceId: 'naoh',
    anionStoich: 2,
    ksp: 5.48e-16,
    colorHex: '#5ca37d',
    qPowerCation: 1,
    qPowerAnion: 2,
  },
  {
    id: 'pb_so4_ksp',
    solidId: 'pb_so4',
    cationSourceId: 'pb_no3_2',
    cationStoich: 1,
    anionSourceId: 'na2so4',
    anionStoich: 1,
    ksp: 2.53e-8,
    colorHex: '#e6eaee',
    qPowerCation: 1,
    qPowerAnion: 1,
  },
  {
    id: 'fe_oh_2_ksp',
    solidId: 'fe_oh_2',
    cationSourceId: 'feso4',
    cationStoich: 1,
    anionSourceId: 'naoh',
    anionStoich: 2,
    ksp: 4.87e-17,
    colorHex: '#4f7a61',
    qPowerCation: 1,
    qPowerAnion: 2,
  },
];

export interface KspCheckResult {
  solidId: string;
  ionProductQ: number;
  ksp: number;
  precipitates: boolean;
  maxMolesSolid: number;
  colorHex: string;
}

/**
 * Computes ionic product Q vs Ksp for a given vessel contents map.
 */
export function evaluateSolubilityEquilibria(
  contents: Record<string, number>,
  volumeMlFallback = 100
): KspCheckResult[] {
  const volumeL = computeAqueousVolumeL(contents, volumeMlFallback);
  const results: KspCheckResult[] = [];

  for (const sys of PRECIPITATION_SYSTEMS) {
    const nCat = contents[sys.cationSourceId] ?? 0;
    const nAn = contents[sys.anionSourceId] ?? 0;
    if (nCat <= 1e-10 || nAn <= 1e-10) continue;

    const cCat = nCat / volumeL;
    const cAn = nAn / volumeL;
    const ionProductQ =
      Math.pow(cCat, sys.qPowerCation) * Math.pow(cAn, sys.qPowerAnion);
    const solidReagent = getReagentById(sys.solidId);
    const ksp = solidReagent?.solubilityKsp ?? sys.ksp;

    if (ionProductQ > ksp) {
      const limitingExtent = Math.min(nCat / sys.cationStoich, nAn / sys.anionStoich);
      results.push({
        solidId: sys.solidId,
        ionProductQ,
        ksp,
        precipitates: true,
        maxMolesSolid: limitingExtent,
        colorHex: sys.colorHex,
      });
    }
  }

  return results;
}
