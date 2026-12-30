/**
 * Typed reagent, reaction rule, and laboratory tools catalog loader.
 * Pure TypeScript (zero React / Three.js imports).
 */
import reagentsRaw from '@/engine/data/reagents.json';
import reactionRulesRaw from '@/engine/data/reactionRules.json';
import toolsRaw from '@/engine/data/tools.json';
import type { ReactionRule, Reagent, VesselKind } from '@/engine/types';

export type LabToolCategory =
  | 'glassware'
  | 'heating'
  | 'apparatus'
  | 'transfer'
  | 'instrument'
  | 'probe'
  | 'electrochem'
  | 'electronics'
  | 'biochem'
  | 'safety';

export type LabToolSpawnType = 'vessel' | 'bench_item';

export type LabToolItemModel =
  | 'crucible'
  | 'evaporating_dish'
  | 'petri_dish'
  | 'buchner_funnel'
  | 'mortar_pestle'
  | 'reagent_bottle'
  | 'dropper_pipette'
  | 'test_tube_rack'
  | 'condenser'
  | 'ice_bath'
  | 'centrifuge'
  | 'uv_vis_spec'
  | 'wash_bottle'
  | 'ph_strip_pack'
  | 'spatula'
  | 'stir_rod'
  | 'crucible_tongs'
  | 'burner'
  | 'hotplate'
  | 'smoke_gen'
  | 'laser'
  | 'balance'
  | 'probe'
  | 'calorimeter_cup'
  | 'gas_syringe'
  | 'water_bath'
  | 'distillation_rig'
  | 'kipp_generator'
  | 'pipette_pump'
  | 'ph_meter_console'
  | 'vortex_mixer'
  | 'conductivity_meter'
  | 'heating_mantle'
  | 'vacuum_pump';

export interface LabToolItem {
  id: string;
  name: string;
  category: LabToolCategory;
  spawnType: LabToolSpawnType;
  vesselKind?: VesselKind;
  capacityMl?: number;
  itemModel?: LabToolItemModel;
  colorHex?: string;
  actionHint?: string;
  description: string;
}

const REAGENTS: Reagent[] = reagentsRaw as unknown as Reagent[];
const REACTION_RULES: ReactionRule[] = reactionRulesRaw as unknown as ReactionRule[];
const TOOLS_CATALOG: LabToolItem[] = toolsRaw as unknown as LabToolItem[];

const REAGENT_MAP: Map<string, Reagent> = new Map(
  REAGENTS.map((r) => [r.id, r])
);

const REACTION_MAP: Map<string, ReactionRule> = new Map(
  REACTION_RULES.map((r) => [r.id, r])
);

const TOOL_MAP: Map<string, LabToolItem> = new Map(
  TOOLS_CATALOG.map((t) => [t.id, t])
);

export function getReagents(): Reagent[] {
  return REAGENTS;
}

export function getReagentById(id: string): Reagent | undefined {
  return REAGENT_MAP.get(id);
}

export function getReactionRules(): ReactionRule[] {
  return REACTION_RULES;
}

export function getReactionRuleById(id: string): ReactionRule | undefined {
  return REACTION_MAP.get(id);
}

export function getToolsCatalog(): LabToolItem[] {
  return TOOLS_CATALOG;
}

export function getToolById(id: string): LabToolItem | undefined {
  return TOOL_MAP.get(id);
}

export function getReagentMap(): ReadonlyMap<string, Reagent> {
  return REAGENT_MAP;
}

/**
 * Estimates total liquid/solid volume (mL) of a vessel's contents map.
 * Gases are excluded from liquid meniscus volume.
 */
export function computeContentsVolumeMl(contents: Record<string, number>): number {
  let volumeMl = 0;
  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 0) continue;
    const reagent = REAGENT_MAP.get(id);
    if (!reagent) {
      // Fallback approximate aqueous molar volume ~18 mL/mol
      volumeMl += moles * 18.0;
      continue;
    }
    if (reagent.phase === 'gas') {
      continue;
    }
    const massG = moles * reagent.molarMass;
    // Aqueous solutes dissolved in water contribute reduced partial molar volume
    if (reagent.phase === 'aqueous' && id !== 'h2o') {
      volumeMl += (massG / Math.max(0.5, reagent.density)) * 0.45;
    } else if (reagent.phase === 'solid') {
      volumeMl += (massG / Math.max(0.5, reagent.density)) * 0.85;
    } else {
      volumeMl += massG / Math.max(0.2, reagent.density);
    }
  }
  return Math.max(0, volumeMl);
}

/**
 * Estimates liquid volume in Liters (for molarity calculations).
 */
export function computeAqueousVolumeL(contents: Record<string, number>, fallbackMl = 100): number {
  let aqMl = 0;
  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 0) continue;
    const r = REAGENT_MAP.get(id);
    if (!r) continue;
    if (r.miscibilityGroup === 'aqueous' && r.phase === 'liquid') {
      aqMl += (moles * r.molarMass) / Math.max(0.3, r.density);
    }
  }
  if (aqMl <= 1e-3) {
    return Math.max(0.001, fallbackMl / 1000);
  }
  return aqMl / 1000;
}

/**
 * Computes total heat capacity C_total in J/K for vessel contents + borosilicate glass mass.
 */
export function computeTotalHeatCapacityJPerK(contents: Record<string, number>): number {
  // Base borosilicate glass vessel thermal mass (~40 J/K)
  let cTotal = 40.0;
  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 0) continue;
    const r = REAGENT_MAP.get(id);
    if (!r) continue;
    if (r.phase === 'gas') continue;
    cTotal += moles * r.heatCapacityCp;
  }
  return Math.max(40.0, cTotal);
}

/**
 * Computes bulk electrical conductivity estimate (mS/cm) from dissolved ions.
 */
export function computeConductivityMsPerCm(
  contents: Record<string, number>,
  volumeL: number
): number {
  const safeV = Math.max(0.001, volumeL);
  let ionicStrength = 0;
  for (const [id, moles] of Object.entries(contents)) {
    if (moles <= 0) continue;
    const r = REAGENT_MAP.get(id);
    if (!r?.ions) continue;
    const conc = moles / safeV;
    for (const ion of Object.values(r.ions)) {
      ionicStrength += conc * ion.stoichiometry * ion.charge * ion.charge;
    }
  }
  // Rough empirical conversion for teaching conductivity probes (mS/cm)
  return Number((ionicStrength * 65.0 + 0.055).toFixed(3));
}
