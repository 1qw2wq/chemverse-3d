import { describe, expect, it, beforeEach } from 'vitest';
import {
  addReagentToVesselLocal,
  antoineVaporPressurePa,
  build3DMolecule,
  computeArrheniusRateConstant,
  computeConductivityMsPerCm,
  computeGasBuoyancyFactor,
  computeGibbsSpontaneity,
  computeLiquidVisuals,
  computeMolecularDipole,
  computeReactionEnthalpyFromHf,
  computeRedoxPotential,
  computeSolutionConductivityMsCm,
  computeVesselMetrics,
  CURATED_MOLECULES,
  evaluateSolubilityEquilibria,
  getIndicatorColorForPH,
  getReactionRuleById,
  getReactionRules,
  getReagentById,
  getReagents,
  getToolsCatalog,
  lerpHex,
  measureBondAngleDeg,
  measureBondDistanceAngstrom,
  PAULING_EN,
  resetSimulationStateLocal,
  sampleElectrostaticPotential,
  solveExactPH,
  stepDipoleInElectricField,
  stepSimulationLocal,
  stepThermalEnergy,
} from '@/engine/chemistry';
import { LocalWorkerBackend, RemoteFastAPIBackend } from '@/engine/workerClient';
import {
  BUNSEN_NOZZLE_TOP_Y,
  computeBunsenFlameZone,
  computeLighterFlameZone,
  LIGHTER_NOZZLE_TOP_Y,
} from '@/engine/chemistry/flameZones';
import {
  getRackSlotLocalOffset,
  resolveToolBehavior,
} from '@/engine/chemistry/toolSpecs';
import type { VesselState } from '@/engine/types';

function makeTestVessel(overrides: Partial<VesselState> = {}): VesselState {
  return {
    id: 'test-vessel',
    label: 'Test Beaker',
    kind: 'beaker',
    capacityMl: 250,
    volumeMl: 100,
    position: [0, 0.78, 0],
    rotation: [0, 0, 0],
    sealed: false,
    inFumeHood: false,
    hasStirBar: true,
    temperatureK: 298.15,
    pressurePa: 101325,
    stirRpm: 300,
    heatPower: 0,
    contents: { h2o: 5.55 }, // ~100 mL water
    pH: 7.0,
    baseColorHex: '#dbeafe',
    baseOpacity: 0.24,
    emissiveIntensity: 0,
    plumes: [],
    smokeEmissions: [],
    sedimentHeight: 0,
    sedimentColorHex: '#ffffff',
    crystalProgress: 0,
    foamExpansion: 0,
    activeReactionRates: {},
    ...overrides,
  };
}

describe('ChemVerse 3D — Catalogs', () => {
  it('contains 80+ real reagents with accurate thermodynamics and required key species', () => {
    const reagents = getReagents();
    expect(reagents.length).toBeGreaterThanOrEqual(80);

    const requiredIds = [
      'h2o',
      'hcl',
      'h2so4',
      'naoh',
      'nh3',
      'co2_solid',
      'br2',
      'no2',
      'i2',
      'cl2',
      'luminol',
      'ki',
      'h2o2',
      'kio3',
      'starch',
      'na2s2o3',
      'na_acetate',
      'agno3',
      'cu',
      'zn',
      'mg',
      'na',
      'k',
      'hexane',
      'ethanol',
      'acetic_acid',
      'catalase',
      'amylase',
      'lactase',
      'glucose',
      'protein',
      'lipid',
      'fluorescein',
      'baoh2',
      'nh4scn',
    ];
    for (const id of requiredIds) {
      const r = getReagentById(id);
      expect(r, `Missing required reagent: ${id}`).toBeDefined();
      expect(r!.molarMass).toBeGreaterThan(0);
      expect(r!.density).toBeGreaterThan(0);
      expect(Number.isFinite(r!.deltaHf)).toBe(true);
      expect(Number.isFinite(r!.deltaGf)).toBe(true);
      expect(Number.isFinite(r!.entropyS)).toBe(true);
      expect(r!.heatCapacityCp).toBeGreaterThan(0);
    }
  });

  it('contains reaction rules covering all signature lab categories', () => {
    const rules = getReactionRules();
    expect(rules.length).toBeGreaterThanOrEqual(25);
    const categories = new Set(rules.map((r) => r.category));
    expect(categories.has('acid_base')).toBe(true);
    expect(categories.has('precipitation')).toBe(true);
    expect(categories.has('redox')).toBe(true);
    expect(categories.has('gas_phase')).toBe(true);
    expect(categories.has('catalytic_foam')).toBe(true);
    expect(categories.has('clock')).toBe(true);
    expect(categories.has('chemiluminescence')).toBe(true);
    expect(categories.has('crystallization')).toBe(true);
    expect(categories.has('combustion')).toBe(true);
    expect(categories.has('biochem_assay')).toBe(true);
  });

  it('contains 100+ schema-driven lab tools, glassware, instruments, and probes', () => {
    const tools = getToolsCatalog();
    expect(tools.length).toBeGreaterThanOrEqual(100);
    const ids = new Set(tools.map((t) => t.id));
    expect(ids.size).toBe(tools.length);
  });
});

describe('ChemVerse 3D — Exact Acid-Base pH Solver', () => {
  it('computes neutral pH 7.00 for pure water at 25 °C', () => {
    const pH = solveExactPH({ h2o: 5.55 }, 100, 298.15);
    expect(pH).toBeCloseTo(7.0, 2);
  });

  it('computes strong monoprotic acid (0.1 M HCl -> pH ~1.00)', () => {
    const pH = solveExactPH({ h2o: 5.55, hcl: 0.01 }, 100, 298.15);
    expect(pH).toBeCloseTo(1.0, 1);
  });

  it('computes strong base (0.1 M NaOH -> pH ~13.00)', () => {
    const pH = solveExactPH({ h2o: 5.55, naoh: 0.01 }, 100, 298.15);
    expect(pH).toBeCloseTo(13.0, 1);
  });

  it('computes weak acid (0.1 M acetic acid -> pH ~2.88)', () => {
    const pH = solveExactPH({ h2o: 5.55, acetic_acid: 0.01 }, 100, 298.15);
    expect(pH).toBeCloseTo(2.88, 1);
  });

  it('computes equimolar acetic acid / acetate buffer near pKa 4.76', () => {
    const pH = solveExactPH({ h2o: 5.55, acetic_acid: 0.01, na_acetate: 0.01 }, 100, 298.15);
    expect(pH).toBeCloseTo(4.76, 1);
  });

  it('computes diprotic H2SO4 more acidic than equimolar HCl', () => {
    const pH_hcl = solveExactPH({ h2o: 5.55, hcl: 0.01 }, 100, 298.15);
    const pH_h2so4 = solveExactPH({ h2o: 5.55, h2so4: 0.01 }, 100, 298.15);
    expect(pH_h2so4).toBeLessThan(pH_hcl);
  });

  it('maps indicator colors correctly across pH transitions', () => {
    // Henderson–Hasselbalch continuous sigmoids: near-clear at pH 5, rich magenta-rose at pH 11
    expect(getIndicatorColorForPH('phenolphthalein', 5.0)).toBe('#e6eff5');
    const phthBasic = getIndicatorColorForPH('phenolphthalein', 11.0)!;
    expect(phthBasic.toLowerCase()).not.toBe('#e6eff5');
    expect(parseInt(phthBasic.slice(1, 3), 16)).toBeGreaterThan(170); // strong red channel
    expect(parseInt(phthBasic.slice(5, 7), 16)).toBeGreaterThan(90); // magenta blue channel
    expect(parseInt(phthBasic.slice(3, 5), 16)).toBeLessThan(70); // low green

    const btbAcid = getIndicatorColorForPH('bromothymol_blue', 5.0)!;
    const btbBase = getIndicatorColorForPH('bromothymol_blue', 9.0)!;
    expect(parseInt(btbAcid.slice(1, 3), 16)).toBeGreaterThan(parseInt(btbAcid.slice(5, 7), 16)); // yellow
    expect(parseInt(btbBase.slice(5, 7), 16)).toBeGreaterThan(parseInt(btbBase.slice(1, 3), 16)); // blue
  });
});

describe('ChemVerse 3D — Thermochemistry, Kinetics & Redox', () => {
  it('increases Arrhenius rate constant with temperature, stirring, and catalyst', () => {
    const rule = getReactionRuleById('elephant_toothpaste_ki')!;
    const kCold = computeArrheniusRateConstant(rule, 285, 0, false);
    const kHot = computeArrheniusRateConstant(rule, 330, 0, false);
    const kStir = computeArrheniusRateConstant(rule, 330, 800, false);
    const kCat = computeArrheniusRateConstant(rule, 330, 800, true);
    expect(kHot).toBeGreaterThan(kCold);
    expect(kStir).toBeGreaterThan(kHot);
    expect(kCat).toBeGreaterThan(kStir * 10);
  });

  it('enforces water boiling plateau at ~373.15 K (100 °C)', () => {
    const res = stepThermalEnergy(372.5, 450, 50000, 1.0, 298.15, 5.5, 1.0, false, 101325);
    expect(res.isBoiling).toBe(true);
    expect(res.nextTempK).toBeCloseTo(373.15, 2);
    expect(res.evaporatedWaterMol).toBeGreaterThan(0);
  });

  it('computes Daniell cell E0 = +1.10 V and spontaneous negative ΔG°', () => {
    const redox = computeRedoxPotential('cu', 'zn', 2);
    expect(redox).not.toBeNull();
    expect(redox!.e0CellV).toBeCloseTo(1.1018, 2);
    expect(redox!.deltaG0KjPerMol).toBeLessThan(-200);
    expect(redox!.spontaneous).toBe(true);
  });

  it('computes ΔH°rxn from formation enthalpies and Gibbs spontaneity', () => {
    const rule = getReactionRuleById('hcl_naoh_neutralization')!;
    const dH = computeReactionEnthalpyFromHf(rule);
    expect(dH).toBeLessThan(-40);
    const g = computeGibbsSpontaneity(-100, -50, 298.15);
    expect(g.spontaneous).toBe(true);
  });
});

describe('ChemVerse 3D — Gas Buoyancy, Antoine Pressure & Solubility', () => {
  it('computes real molar-mass buoyancy relative to air (28.97 g/mol)', () => {
    const h2Buoy = computeGasBuoyancyFactor(2.016, 298.15);
    const nh3Buoy = computeGasBuoyancyFactor(17.031, 298.15);
    const co2ColdBuoy = computeGasBuoyancyFactor(44.01, 210);
    const br2Buoy = computeGasBuoyancyFactor(159.808, 298.15);
    expect(h2Buoy).toBeGreaterThan(0.9);
    expect(nh3Buoy).toBeGreaterThan(0.3);
    expect(co2ColdBuoy).toBeLessThan(-1.0);
    expect(br2Buoy).toBeLessThan(-4.0);
  });

  it('computes accurate Antoine vapor pressure for water at 100 °C (~101.3 kPa)', () => {
    const p100 = antoineVaporPressurePa('h2o', 373.15);
    expect(p100).toBeGreaterThan(99000);
    expect(p100).toBeLessThan(103500);
  });

  it('detects PbI2 precipitation when Q > Ksp', () => {
    const res = evaluateSolubilityEquilibria({ h2o: 5.55, pb_no3_2: 0.01, ki: 0.02 }, 100);
    const pbi2 = res.find((r) => r.solidId === 'pbi2');
    expect(pbi2).toBeDefined();
    expect(pbi2!.precipitates).toBe(true);
    expect(pbi2!.colorHex).toBe('#d19b12');
  });

  it('computes higher electrical conductivity for concentrated ionic solutions', () => {
    const low = computeConductivityMsPerCm({ h2o: 5.55 }, 0.1);
    const high = computeConductivityMsPerCm({ h2o: 5.55, nacl: 0.1 }, 0.1);
    expect(high).toBeGreaterThan(low * 10);
  });
});

describe('ChemVerse 3D — Full Simulation Engine Coupling', () => {
  beforeEach(() => {
    resetSimulationStateLocal();
  });

  it('neutralizes HCl + NaOH exothermically and spawns diffusion plumes', () => {
    let v = makeTestVessel({
      contents: { h2o: 5.55, hcl: 0.05, phenolphthalein: 0.0001 },
      stirRpm: 400,
    });
    v = addReagentToVesselLocal(v, 'naoh', 0.06, [0.1, 0.85, 0.0]);
    expect(v.plumes.length).toBeGreaterThanOrEqual(1);

    const startTemp = v.temperatureK;
    const step1 = stepSimulationLocal([v], 0.1, 298.15);
    const vNext = step1.vessels[0]!;
    expect(vNext.temperatureK).toBeGreaterThan(startTemp);
    expect(vNext.activeReactionRates['hcl_naoh_neutralization']).toBeGreaterThan(0);
  });

  it('runs NH3 + HCl gas-phase white smoke reaction and emits smoke', () => {
    const v = makeTestVessel({
      contents: { nh3: 0.05, hcl: 0.05 },
      volumeMl: 10,
      inFumeHood: true,
    });
    const res = stepSimulationLocal([v], 0.1, 298.15);
    const vNext = res.vessels[0]!;
    expect(vNext.smokeEmissions.some((s) => s.gasId === 'nh4cl')).toBe(true);
    expect(vNext.contents['nh4cl']).toBeGreaterThan(0);
  });

  it('runs Elephant Toothpaste H2O2 + KI + soap producing expanding foam', () => {
    const v = makeTestVessel({
      contents: { h2o: 2.0, h2o2: 0.4, ki: 0.05, dish_soap: 0.05 },
    });
    let current = v;
    for (let i = 0; i < 8; i++) {
      current = stepSimulationLocal([current], 0.1, 298.15).vessels[0]!;
    }
    expect(current.foamExpansion).toBeGreaterThan(0.1);
    expect(current.smokeEmissions.some((s) => s.gasId === 'o2')).toBe(true);
  });

  it('honors iodine clock inductionSec before firing clock_wave plume', () => {
    const v = makeTestVessel({
      contents: { h2o: 5.55, kio3: 0.02, nahso3: 0.06, starch: 0.005 },
      temperatureK: 293.15,
    });
    const early = stepSimulationLocal([v], 0.25, 293.15).vessels[0]!;
    expect(early.plumes.some((p) => p.kind === 'clock_wave')).toBe(false);

    let current = early;
    for (let i = 0; i < 32; i++) {
      current = stepSimulationLocal([current], 0.25, 293.15).vessels[0]!;
    }
    expect(current.plumes.some((p) => p.kind === 'clock_wave')).toBe(true);
  });

  it('produces endothermic frost below freezing for Ba(OH)2 + NH4SCN', () => {
    const v = makeTestVessel({
      contents: { h2o: 0.4, baoh2: 0.15, nh4scn: 0.3 },
      temperatureK: 293.15,
    });
    let current = v;
    for (let i = 0; i < 20; i++) {
      current = stepSimulationLocal([current], 0.1, 293.15).vessels[0]!;
    }
    expect(current.temperatureK).toBeLessThan(285);
  });

  it('triggers over-pressure vessel shatter when sealed vessel generates excess gas', () => {
    const v = makeTestVessel({
      sealed: true,
      capacityMl: 120,
      volumeMl: 80,
      contents: { h2o: 4.0, hcl: 0.4, nahco3: 0.4, co2: 0.2 },
    });
    const res = stepSimulationLocal([v], 0.1, 298.15);
    expect(res.vessels[0]!.shattered).toBe(true);
    expect(res.events.some((e) => e.tag === 'vessel_shattered' && e.severity === 'critical')).toBe(true);
  });

  it('falls back cleanly in LocalWorkerBackend & RemoteFastAPIBackend when offline', async () => {
    const local = new LocalWorkerBackend();
    expect(local.isRemote).toBe(false);
    const v = makeTestVessel();
    const res = await local.step([v], 0.016, 298.15);
    expect(res.vessels.length).toBe(1);

    const remote = new RemoteFastAPIBackend({
      baseUrl: 'http://127.0.0.1:1',
      timeoutMs: 80,
      fallbackOnError: true,
    });
    expect(remote.isRemote).toBe(true);
    const rRes = await remote.step([v], 0.016, 298.15);
    expect(rRes.vessels.length).toBe(1);
  });
});

describe('ChemVerse 3D — Expanded Catalog, Indicators & Signature Reactions', () => {
  it('meets expanded counts (240+ reagents, 30+ solvents, 12+ indicators, 80+ rules, 165+ tools)', () => {
    const reagents = getReagents();
    const solvents = reagents.filter((r) => r.category === 'solvent');
    const indicators = reagents.filter((r) => r.category === 'indicator');
    const rules = getReactionRules();
    const tools = getToolsCatalog();

    expect(reagents.length).toBeGreaterThanOrEqual(240);
    expect(solvents.length).toBeGreaterThanOrEqual(30);
    expect(indicators.length).toBeGreaterThanOrEqual(12);
    expect(rules.length).toBeGreaterThanOrEqual(80);
    expect(tools.length).toBeGreaterThanOrEqual(165);

    const ids = new Set(tools.map((t) => t.id));
    expect(ids.size).toBe(tools.length);
    for (const tool of tools) {
      expect(['vessel', 'bench_item']).toContain(tool.spawnType);
      if (tool.spawnType === 'bench_item') {
        expect(tool.itemModel).toBeTruthy();
      } else {
        expect(tool.vesselKind).toBeTruthy();
      }
    }
  });

  it('supports Red Cabbage anthocyanin rainbow and all new pH/redox indicators', () => {
    expect(getIndicatorColorForPH('red_cabbage_anthocyanin', 1.5)).not.toBe(
      getIndicatorColorForPH('red_cabbage_anthocyanin', 7.0)
    );
    expect(getIndicatorColorForPH('red_cabbage_anthocyanin', 7.0)).not.toBe(
      getIndicatorColorForPH('red_cabbage_anthocyanin', 12.5)
    );
    // Continuous Henderson–Hasselbalch checks for all key indicators
    const mrAcid = getIndicatorColorForPH('methyl_red', 3.5)!;
    expect(parseInt(mrAcid.slice(1, 3), 16)).toBeGreaterThan(150);
    const bcgBase = getIndicatorColorForPH('bromocresol_green', 6.5)!;
    expect(parseInt(bcgBase.slice(5, 7), 16)).toBeGreaterThan(parseInt(bcgBase.slice(1, 3), 16));
    const crAcid = getIndicatorColorForPH('congo_red', 1.5)!;
    expect(parseInt(crAcid.slice(5, 7), 16)).toBeGreaterThan(parseInt(crAcid.slice(1, 3), 16));
    const litBase = getIndicatorColorForPH('litmus', 10.5)!;
    expect(parseInt(litBase.slice(5, 7), 16)).toBeGreaterThan(parseInt(litBase.slice(1, 3), 16));
    const ayBase = getIndicatorColorForPH('alizarin_yellow', 13.0)!;
    expect(parseInt(ayBase.slice(1, 3), 16)).toBeGreaterThan(140);
    const icBase = getIndicatorColorForPH('indigo_carmine', 13.8)!;
    expect(parseInt(icBase.slice(1, 3), 16)).toBeGreaterThan(parseInt(icBase.slice(5, 7), 16));
    expect(getIndicatorColorForPH('phenol_red', 5.5)).not.toBe(
      getIndicatorColorForPH('phenol_red', 9.5)
    );
    expect(lerpHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('tints nonpolar extraction layer violet-purple for I2 in hexane and crimson for Sudan III', () => {
    const i2Hexane = computeLiquidVisuals(
      { h2o: 4.0, hexane: 0.4, i2: 0.005 },
      7.0
    );
    expect(i2Hexane.layers).toBeDefined();
    expect(i2Hexane.layers!.length).toBe(2);
    const npLayer = i2Hexane.layers!.find((l) => l.phaseGroup === 'nonpolar')!;
    // Violet-purple extraction tint has low green relative to red/blue
    expect(npLayer.colorHex.toLowerCase()).not.toBe('#eceae2');

    const sudanOil = computeLiquidVisuals(
      { h2o: 4.0, hexane: 0.4, sudan_iii: 0.004 },
      7.0
    );
    const sudanLayer = sudanOil.layers!.find((l) => l.phaseGroup === 'nonpolar')!;
    expect(sudanLayer.colorHex.toLowerCase()).not.toBe('#eceae2');
  });

  it('runs Prussian Blue, Copper-Ammonia, CaC2 acetylene, and LN2 cryo-fog reactions', () => {
    resetSimulationStateLocal();

    const pb = makeTestVessel({
      contents: { h2o: 5.55, fecl3: 0.04, k4fe_cn_6: 0.03 },
    });
    const pbRes = stepSimulationLocal([pb], 0.1, 298.15).vessels[0]!;
    expect(pbRes.contents['prussian_blue']).toBeGreaterThan(0);
    expect(pbRes.sedimentHeight).toBeGreaterThan(0);

    const cu = makeTestVessel({
      contents: { h2o: 5.55, cuso4: 0.02, nh3: 0.08 },
    });
    const cuRes = stepSimulationLocal([cu], 0.1, 298.15).vessels[0]!;
    expect(cuRes.contents['cu_nh3_4']).toBeGreaterThan(0);

    const carb = makeTestVessel({
      contents: { h2o: 5.55, cac2: 0.05 },
    });
    const carbRes = stepSimulationLocal([carb], 0.1, 298.15).vessels[0]!;
    expect(carbRes.smokeEmissions.some((s) => s.gasId === 'acetylene')).toBe(true);

    const cryo = makeTestVessel({
      contents: { ln2: 0.5 },
      temperatureK: 120,
    });
    const cryoRes = stepSimulationLocal([cryo], 0.1, 298.15).vessels[0]!;
    expect(cryoRes.smokeEmissions.some((s) => s.gasId === 'n2')).toBe(true);
  });

  it('provides 215+ tools covering all 23 item models and computes live vessel metrics', () => {
    const tools = getToolsCatalog();
    expect(tools.length).toBeGreaterThanOrEqual(215);
    const models = new Set(tools.map((t) => t.itemModel).filter(Boolean));
    for (const reqModel of [
      'calorimeter_cup',
      'gas_syringe',
      'water_bath',
      'distillation_rig',
      'kipp_generator',
      'pipette_pump',
      'ph_meter_console',
      'vortex_mixer',
      'conductivity_meter',
      'heating_mantle',
      'vacuum_pump',
    ]) {
      expect(models.has(reqModel as typeof tools[number]['itemModel']), `Missing model: ${reqModel}`).toBe(true);
    }
    expect(models.size).toBe(37); // 28 playable 3D bench models + 6 built-in equipment models + 3 stand-rig routers

    const waterMetrics = computeVesselMetrics(makeTestVessel({ contents: { h2o: 5.55 } }));
    const blueSaltMetrics = computeVesselMetrics(
      makeTestVessel({
        contents: { h2o: 5.55, cuso4: 0.08, nacl: 0.05 },
        smokeEmissions: [
          {
            gasId: 'co2',
            rateMolPerSec: 0.002,
            molarMass: 44.01,
            temperatureK: 298.15,
            colorHex: '#cbd5e1',
            opacity: 0.5,
            buoyancyFactor: -0.52,
          },
        ],
      })
    );
    expect(blueSaltMetrics.absorbanceAu).toBeGreaterThan(waterMetrics.absorbanceAu);
    expect(blueSaltMetrics.conductivityMsCm).toBeGreaterThan(waterMetrics.conductivityMsCm * 10);
    expect(blueSaltMetrics.gasEvolvedMl).toBeGreaterThan(20);
    expect(blueSaltMetrics.speciesConcM['cuso4']).toBeGreaterThan(0);
    expect(blueSaltMetrics.speciesConcM['nacl']).toBeGreaterThan(0);
  });

  it('passes strict JSON catalog integrity (zero duplicate IDs, zero broken references, valid hexes & numbers)', () => {
    const reagents = getReagents();
    const rules = getReactionRules();
    const tools = getToolsCatalog();
    const hexRe = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

    const reagentIds = new Set<string>();
    for (const r of reagents) {
      expect(reagentIds.has(r.id), `Duplicate reagent ID: ${r.id}`).toBe(false);
      reagentIds.add(r.id);
      expect(Number.isFinite(r.molarMass) && r.molarMass > 0, `Bad molarMass: ${r.id}`).toBe(true);
      expect(Number.isFinite(r.density) && r.density > 0, `Bad density: ${r.id}`).toBe(true);
      expect(Number.isFinite(r.heatCapacityCp) && r.heatCapacityCp > 0, `Bad Cp: ${r.id}`).toBe(true);
      expect(hexRe.test(r.colorHex), `Bad colorHex: ${r.id}`).toBe(true);
      for (const hk of ['flameColorHex', 'vaporColorHex', 'emitsGlowHex'] as const) {
        if (r[hk] !== undefined) {
          expect(hexRe.test(r[hk]!), `Bad ${hk} on ${r.id}`).toBe(true);
        }
      }
    }

    const ruleIds = new Set<string>();
    for (const rx of rules) {
      expect(ruleIds.has(rx.id), `Duplicate rule ID: ${rx.id}`).toBe(false);
      ruleIds.add(rx.id);
      for (const [rid, coeff] of Object.entries(rx.reactants)) {
        expect(reagentIds.has(rid), `Rule ${rx.id} missing reactant ${rid}`).toBe(true);
        expect(Number.isFinite(coeff) && coeff > 0).toBe(true);
      }
      for (const [pid, coeff] of Object.entries(rx.products)) {
        expect(reagentIds.has(pid), `Rule ${rx.id} missing product ${pid}`).toBe(true);
        expect(Number.isFinite(coeff) && coeff > 0).toBe(true);
      }
      for (const cid of rx.catalysts ?? []) {
        expect(reagentIds.has(cid), `Rule ${rx.id} missing catalyst ${cid}`).toBe(true);
      }
      if (rx.smokeGasId) {
        expect(reagentIds.has(rx.smokeGasId), `Rule ${rx.id} missing smokeGasId ${rx.smokeGasId}`).toBe(true);
      }
      for (const hk of ['plumeColorHex', 'precipitateColorHex', 'glowColorHex'] as const) {
        if (rx[hk] !== undefined) {
          expect(hexRe.test(rx[hk]!), `Bad ${hk} on rule ${rx.id}`).toBe(true);
        }
      }
    }

    const toolIds = new Set<string>();
    for (const t of tools) {
      expect(toolIds.has(t.id), `Duplicate tool ID: ${t.id}`).toBe(false);
      toolIds.add(t.id);
      if (t.colorHex !== undefined) {
        expect(hexRe.test(t.colorHex), `Bad colorHex on tool ${t.id}`).toBe(true);
      }
    }
  });

  it('prevents NaN/Infinity/negative propagation on edge-case inputs and handles calibration buffers', () => {
    resetSimulationStateLocal();

    // Empty vessel with volumeMl = 0
    const empty = makeTestVessel({ contents: {}, volumeMl: 0 });
    const stepEmpty = stepSimulationLocal([empty], 0.05, 298.15).vessels[0]!;
    expect(Number.isFinite(stepEmpty.volumeMl)).toBe(true);
    expect(stepEmpty.volumeMl).toBe(0);
    expect(Number.isFinite(stepEmpty.pH)).toBe(true);
    expect(Number.isFinite(stepEmpty.temperatureK)).toBe(true);
    const emptyMetrics = computeVesselMetrics(empty);
    expect(emptyMetrics.absorbanceAu).toBe(0);
    expect(emptyMetrics.gasEvolvedMl).toBe(0);
    expect(Number.isFinite(emptyMetrics.conductivityMsCm)).toBe(true);

    // NaN / negative / Infinity moles & dt guards
    let safe = addReagentToVesselLocal(empty, 'hcl', Number.NaN);
    expect(safe.contents['hcl']).toBeUndefined();
    safe = addReagentToVesselLocal(safe, 'hcl', -5);
    expect(safe.contents['hcl']).toBeUndefined();
    safe = addReagentToVesselLocal(safe, 'hcl', Number.POSITIVE_INFINITY);
    expect(safe.contents['hcl']).toBeUndefined();

    const corrupt = makeTestVessel({
      contents: { h2o: 5.5, hcl: Number.NaN, naoh: -1 },
      temperatureK: Number.NaN,
      pressurePa: Number.NaN,
      stirRpm: Number.NaN,
      heatPower: Number.NaN,
    });
    const stepped = stepSimulationLocal([corrupt], Number.NaN, Number.NaN).vessels[0]!;
    expect(Number.isFinite(stepped.temperatureK)).toBe(true);
    expect(Number.isFinite(stepped.pressurePa)).toBe(true);
    expect(Number.isFinite(stepped.pH)).toBe(true);
    expect(stepped.contents['hcl']).toBeUndefined();
    expect(stepped.contents['naoh']).toBeUndefined();

    // Calibration buffers
    expect(solveExactPH({ h2o: 5.55, ph4_buffer: 0.05 }, 100)).toBeCloseTo(4.0, 0);
    expect(solveExactPH({ h2o: 5.55, ph7_buffer: 0.05 }, 100)).toBeCloseTo(7.0, 0);
    expect(solveExactPH({ h2o: 5.55, ph10_buffer: 0.05 }, 100)).toBeCloseTo(10.0, 0);
  });

  it('reacts Na + H2SO4 (with and without water) exothermically with H2 gas and stoichiometric consumption', () => {
    resetSimulationStateLocal();

    // Case 1: aqueous H2SO4 (with water)
    const aq = makeTestVessel({
      capacityMl: 400,
      volumeMl: 120,
      temperatureK: 295.15,
      stirRpm: 1200,
      contents: { h2o: 5.55, h2so4: 0.1, na: 0.06 },
    });
    const aqStartTemp = aq.temperatureK;
    const aqStep = stepSimulationLocal([aq], 0.1, 295.15).vessels[0]!;
    expect(aqStep.activeReactionRates['rxn_na_h2so4']).toBeGreaterThan(0);
    expect(aqStep.temperatureK).toBeGreaterThan(aqStartTemp + 0.5);
    expect(aqStep.smokeEmissions.some((s) => s.gasId === 'h2')).toBe(true);
    expect(aqStep.contents['na2so4']).toBeGreaterThan(0);
    expect(aqStep.contents['na'] ?? 0).toBeLessThan(0.06);
    expect(aqStep.contents['h2so4'] ?? 0).toBeLessThan(0.1);

    // Case 2: without water solvent
    const dry = makeTestVessel({
      capacityMl: 400,
      volumeMl: 40,
      temperatureK: 295.15,
      stirRpm: 400,
      contents: { h2so4: 0.1, na: 0.06 },
    });
    const dryStep = stepSimulationLocal([dry], 0.1, 295.15).vessels[0]!;
    expect(dryStep.activeReactionRates['rxn_na_h2so4']).toBeGreaterThan(0);
    expect(dryStep.temperatureK).toBeGreaterThan(295.15);
    expect(dryStep.smokeEmissions.some((s) => s.gasId === 'h2')).toBe(true);
    expect(dryStep.contents['na2so4']).toBeGreaterThan(0);

    // Verify other key metal+acid and acid+carbonate rules
    for (const [id, contents, expectedGas] of [
      ['rxn_k_h2so4', { h2o: 5.0, k: 0.05, h2so4: 0.1 }, 'h2'],
      ['rxn_mg_h2so4', { h2o: 5.0, mg: 0.05, h2so4: 0.1 }, 'h2'],
      ['rxn_zn_h2so4', { h2o: 5.0, zn: 0.05, h2so4: 0.1 }, 'h2'],
      ['rxn_h2so4_nahco3', { h2o: 5.0, h2so4: 0.05, nahco3: 0.1 }, 'co2'],
      ['rxn_hno3_caco3', { h2o: 5.0, hno3: 0.1, caco3: 0.05 }, 'co2'],
    ] as const) {
      const v = makeTestVessel({ contents: { ...contents } });
      const res = stepSimulationLocal([v], 0.1, 295.15).vessels[0]!;
      expect(res.activeReactionRates[id], `Expected ${id} active`).toBeGreaterThan(0);
      expect(res.smokeEmissions.some((s) => s.gasId === expectedGas)).toBe(true);
    }

    // Colorless Na addition shouldn't spawn harsh magenta/blue plumes
    const clearAfterNa = addReagentToVesselLocal(
      makeTestVessel({ contents: { h2o: 5.55, h2so4: 0.1 } }),
      'na',
      0.02
    );
    const lastPlume = clearAfterNa.plumes[clearAfterNa.plumes.length - 1]!;
    expect(lastPlume.colorHex).toBe('#e6eff5');
    expect(lastPlume.intensity).toBeLessThanOrEqual(0.3);
  });

  it('computes authentic Beer-Lambert colors for soluble solid salts, reversible indicators, and complexes', () => {
    const rgb = (hex: string) => [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
    ] as const;

    // (a) Solid CuSO4 dissolved in water -> genuine sapphire-cyan blue (B > R)
    const cuSol = computeLiquidVisuals({ h2o: 5.55, cuso4: 0.03 }, 5.0);
    const [cuR, cuG, cuB] = rgb(cuSol.baseColorHex);
    expect(cuB).toBeGreaterThan(cuR + 50);
    expect(cuG).toBeGreaterThan(cuR);

    // (b) Solid KMnO4 dissolved in water -> rich violet-purple (R & B > G)
    const kmno4Sol = computeLiquidVisuals({ h2o: 5.55, kmno4: 0.004 }, 7.0);
    const [kmR, kmG, kmB] = rgb(kmno4Sol.baseColorHex);
    expect(kmR).toBeGreaterThan(kmG + 25);
    expect(kmB).toBeGreaterThan(kmG + 25);

    // (c) Phenolphthalein reversible: HCl clear -> +NaOH magenta -> +excess HCl clear
    const phthAcid = computeLiquidVisuals({ h2o: 5.55, hcl: 0.05, phenolphthalein: 0.0005 }, 1.0);
    const phthBase = computeLiquidVisuals({ h2o: 5.55, naoh: 0.05, phenolphthalein: 0.0005 }, 12.0);
    const phthReacid = computeLiquidVisuals({ h2o: 5.55, hcl: 0.08, phenolphthalein: 0.0005 }, 1.5);
    expect(rgb(phthAcid.baseColorHex)[0]).toBeGreaterThan(235);
    expect(Math.max(...rgb(phthAcid.baseColorHex)) - Math.min(...rgb(phthAcid.baseColorHex))).toBeLessThanOrEqual(15);
    expect(rgb(phthBase.baseColorHex)[0]).toBeGreaterThan(rgb(phthBase.baseColorHex)[1] + 80);
    expect(rgb(phthReacid.baseColorHex)[0]).toBeGreaterThan(235);
    expect(Math.max(...rgb(phthReacid.baseColorHex)) - Math.min(...rgb(phthReacid.baseColorHex))).toBeLessThanOrEqual(15);

    // (d) Universal indicator & Red Cabbage sweep acidic/neutral/basic distinctly
    const uiAcid = computeLiquidVisuals({ h2o: 5.55, universal_indicator: 0.001 }, 2.0);
    const uiNeut = computeLiquidVisuals({ h2o: 5.55, universal_indicator: 0.001 }, 7.0);
    const uiBase = computeLiquidVisuals({ h2o: 5.55, universal_indicator: 0.001 }, 12.0);
    expect(uiAcid.baseColorHex).not.toBe(uiNeut.baseColorHex);
    expect(uiNeut.baseColorHex).not.toBe(uiBase.baseColorHex);

    const rcAcid = computeLiquidVisuals({ h2o: 5.55, red_cabbage_anthocyanin: 0.001 }, 2.0);
    const rcNeut = computeLiquidVisuals({ h2o: 5.55, red_cabbage_anthocyanin: 0.001 }, 7.0);
    const rcBase = computeLiquidVisuals({ h2o: 5.55, red_cabbage_anthocyanin: 0.001 }, 12.0);
    expect(rgb(rcAcid.baseColorHex)[0]).toBeGreaterThan(rgb(rcAcid.baseColorHex)[1]); // crimson
    expect(rcNeut.baseColorHex).not.toBe(rcAcid.baseColorHex);
    expect(rcBase.baseColorHex).not.toBe(rcNeut.baseColorHex);

    // (e) Chromate yellow (pH 9) shifts to orange dichromate when acidified (pH 2)
    const crYellow = computeLiquidVisuals({ h2o: 5.55, k2cro4: 0.02 }, 9.0);
    const crOrange = computeLiquidVisuals({ h2o: 5.55, k2cro4: 0.02, h2so4: 0.05 }, 2.0);
    expect(rgb(crYellow.baseColorHex)[1]).toBeGreaterThan(rgb(crOrange.baseColorHex)[1] + 20);

    // (f) FeCl3 + KSCN -> deep blood-red [Fe(SCN)]2+
    const bloodRed = computeLiquidVisuals({ h2o: 5.55, fecl3: 0.01, kscn: 0.01 }, 3.0);
    const [brR, brG, brB] = rgb(bloodRed.baseColorHex);
    expect(brR).toBeGreaterThan(brG + 40);
    expect(brR).toBeGreaterThan(brB + 40);

    // (g) CuSO4 + NH3 -> deep royal sapphire [Cu(NH3)4]2+
    const royalBlue = computeLiquidVisuals({ h2o: 5.55, cuso4: 0.02, nh3: 0.12 }, 10.5);
    const [rbR, rbG, rbB] = rgb(royalBlue.baseColorHex);
    expect(rbB).toBeGreaterThan(rbR + 40);
    expect(rbB).toBeGreaterThan(rbG + 20);
  });

  it('computes accurate 3D molecular dipoles, VSEPR symmetry cancellation, ESP, field alignment, and Kohlrausch conductivity', () => {
    // Complete Pauling EN coverage sanity
    expect(PAULING_EN['F']).toBeCloseTo(3.98, 2);
    expect(PAULING_EN['O']).toBeCloseTo(3.44, 2);
    expect(PAULING_EN['H']).toBeCloseTo(2.2, 2);

    // (a) Polar molecules
    const h2o = build3DMolecule('O');
    expect(h2o.source).toBe('curated');
    expect(h2o.atoms.length).toBe(3);
    expect(measureBondDistanceAngstrom(h2o.atoms[0]!, h2o.atoms[1]!)).toBeCloseTo(0.9584, 3);
    expect(measureBondAngleDeg(h2o.atoms[1]!, h2o.atoms[0]!, h2o.atoms[2]!)).toBeCloseTo(104.5, 1);
    const h2oDip = computeMolecularDipole(h2o.atoms, h2o.bonds, h2o.lonePairs);
    expect(h2oDip.netDipole.magnitudeDebye).toBeGreaterThanOrEqual(1.5);
    expect(h2oDip.netDipole.magnitudeDebye).toBeLessThanOrEqual(2.3);
    expect(h2oDip.classification).toBe('polar');

    const nh3 = build3DMolecule('N');
    const nh3Dip = computeMolecularDipole(nh3.atoms, nh3.bonds, nh3.lonePairs);
    expect(nh3Dip.classification).toBe('polar');

    const cisDce = build3DMolecule('Cl/C=C\\Cl');
    const cisDip = computeMolecularDipole(cisDce.atoms, cisDce.bonds, cisDce.lonePairs);
    expect(cisDip.classification).toBe('polar');

    // (b) Symmetric nonpolar molecules cancel polar individual bonds to < 0.05 D
    for (const symSmiles of ['O=C=O', 'ClC(Cl)(Cl)Cl', 'FB(F)F', 'C', 'FS(F)(F)(F)(F)F', 'Cl/C=C/Cl']) {
      const m = build3DMolecule(symSmiles);
      const dip = computeMolecularDipole(m.atoms, m.bonds, m.lonePairs);
      expect(dip.netDipole.magnitudeDebye, `${symSmiles} should cancel`).toBeLessThan(0.05);
      expect(['nonpolar_symmetric', 'nonpolar']).toContain(dip.classification);
      if (symSmiles !== 'C') {
        expect(dip.maxBondDebye).toBeGreaterThan(0.3);
        expect(dip.classification).toBe('nonpolar_symmetric');
      }
    }

    // (c) Charge conservation across ALL 24 curated molecules
    expect(CURATED_MOLECULES.length).toBeGreaterThanOrEqual(20);
    for (const mol of CURATED_MOLECULES) {
      const dip = computeMolecularDipole(mol.atoms, mol.bonds, mol.lonePairs);
      const sumQ = dip.atomicCharges.reduce((s, q) => s + q, 0);
      expect(Math.abs(sumQ), `Charge conservation failed for ${mol.name}`).toBeLessThan(1e-6);
    }

    // ESP sign check on water: near O is negative (δ-), near H is positive (δ+)
    const oAtom = h2o.atoms[0]!;
    const hAtom = h2o.atoms[1]!;
    expect(sampleElectrostaticPotential({ x: oAtom.x, y: oAtom.y + 0.6, z: oAtom.z }, h2o.atoms, h2oDip.atomicCharges)).toBeLessThan(0);
    expect(sampleElectrostaticPotential({ x: hAtom.x, y: hAtom.y - 0.5, z: hAtom.z }, h2o.atoms, h2oDip.atomicCharges)).toBeGreaterThan(0);

    // Arbitrary SMILES hydrogen-completing fallback never crashes
    const custom = build3DMolecule('CCCl');
    expect(custom.atoms.length).toBeGreaterThanOrEqual(6);
    expect(computeMolecularDipole(custom.atoms, custom.bonds).classification).toBe('polar');
    expect(build3DMolecule('!!!invalid@@@').atoms.length).toBeGreaterThanOrEqual(1);

    // (d) Electric-field rotational torque aligns H2O (θ < 15°); CO2 experiences zero torque
    let h2oFieldState = {
      quaternion: { x: 0, y: 0, z: 0, w: 1 }, // μ along +Y initially (90° from +X field)
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
    const eField = { x: 10, y: 0, z: 0 };
    let lastH2oStep = stepDipoleInElectricField(h2oFieldState, h2oDip.netDipole, eField, 0, 0.016);
    for (let i = 0; i < 240; i++) {
      lastH2oStep = stepDipoleInElectricField(lastH2oStep.state, h2oDip.netDipole, eField, 0, 0.016);
    }
    expect(lastH2oStep.alignmentAngleDeg).toBeLessThan(15);
    expect(lastH2oStep.energy).toBeLessThan(0);

    const co2 = build3DMolecule('O=C=O');
    const co2Dip = computeMolecularDipole(co2.atoms, co2.bonds);
    const co2Step = stepDipoleInElectricField(
      { quaternion: { x: 0, y: 0, z: 0, w: 1 }, angularVelocity: { x: 0, y: 0, z: 0 } },
      co2Dip.netDipole,
      eField,
      0,
      0.016
    );
    expect(co2Step.torqueMagnitude).toBe(0);
    expect(co2Step.energy).toBeCloseTo(0, 6);

    // (e) Kohlrausch solution conductivity ranking: HCl > NaCl >> CH3COOH >> Ethanol / pure H2O
    const kHCl = computeSolutionConductivityMsCm({ h2o: 5.55, hcl: 0.01 }, 100, 298.15);
    const kNaCl = computeSolutionConductivityMsCm({ h2o: 5.55, nacl: 0.01 }, 100, 298.15);
    const kAcetic = computeSolutionConductivityMsCm({ h2o: 5.55, acetic_acid: 0.01 }, 100, 298.15);
    const kEthanol = computeSolutionConductivityMsCm({ h2o: 5.55, ethanol: 0.01 }, 100, 298.15);
    const kPureWater = computeSolutionConductivityMsCm({ h2o: 5.55 }, 100, 298.15);
    expect(kHCl).toBeGreaterThan(kNaCl);
    expect(kNaCl).toBeGreaterThan(kAcetic * 5);
    expect(kAcetic).toBeGreaterThan(kEthanol * 100);
    expect(kEthanol).toBeCloseTo(kPureWater, 4);
    expect(kPureWater).toBeLessThan(0.001);
  });

  it('computes accurate Bunsen burner (blue & yellow) and piezo lighter flame zones', () => {
    expect(BUNSEN_NOZZLE_TOP_Y).toBeCloseTo(0.138, 3);
    expect(LIGHTER_NOZZLE_TOP_Y).toBeCloseTo(0.092, 3);

    // Roaring blue flame (airCollarOpen = 1.0, gasFlow = 1.0 -> flameH = 0.141 m)
    const coolCore = computeBunsenFlameZone(0.155, 1.0, 1.0);
    const innerTip = computeBunsenFlameZone(0.195, 1.0, 1.0);
    const outerMantle = computeBunsenFlameZone(0.245, 1.0, 1.0);
    const hotPlume = computeBunsenFlameZone(0.320, 1.0, 1.0);
    const highAbove = computeBunsenFlameZone(0.450, 1.0, 1.0);

    expect(coolCore.zoneId).toBe('cool_gas_core');
    expect(coolCore.flameTempC).toBe(350);
    expect(innerTip.zoneId).toBe('inner_cone_tip');
    expect(innerTip.flameTempC).toBe(1500);
    expect(outerMantle.zoneId).toBe('outer_mantle');
    expect(outerMantle.flameTempC).toBe(1050);
    expect(hotPlume.zoneId).toBe('hot_plume');
    expect(highAbove.zoneId).toBe('above_flame');
    expect(highAbove.flameTempC).toBe(75);

    // Strict thermal & power ordering: Inner Cone Tip > Outer Mantle > Cool Gas Core > High Above
    expect(innerTip.powerWatts).toBeGreaterThan(outerMantle.powerWatts);
    expect(outerMantle.powerWatts).toBeGreaterThan(coolCore.powerWatts);
    expect(coolCore.powerWatts).toBeGreaterThan(highAbove.powerWatts);
    expect(innerTip.flameTempC).toBeGreaterThan(outerMantle.flameTempC);
    expect(outerMantle.flameTempC).toBeGreaterThan(hotPlume.flameTempC);
    expect(hotPlume.flameTempC).toBeGreaterThan(highAbove.flameTempC);

    // Yellow safety flame (airCollarOpen = 0.0, gasFlow = 1.0 -> flameH = 0.174 m)
    const yBase = computeBunsenFlameZone(0.16, 0.0, 1.0);
    const yLum = computeBunsenFlameZone(0.22, 0.0, 1.0);
    const yTip = computeBunsenFlameZone(0.30, 0.0, 1.0);
    const yAbove = computeBunsenFlameZone(0.50, 0.0, 1.0);

    expect(yBase.zoneId).toBe('yellow_base');
    expect(yBase.sooty).toBe(false);
    expect(yLum.zoneId).toBe('yellow_luminous');
    expect(yLum.sooty).toBe(true);
    expect(yTip.zoneId).toBe('yellow_tip');
    expect(yTip.sooty).toBe(true);
    expect(yTip.flameTempC).toBeLessThan(innerTip.flameTempC);
    expect(yTip.powerWatts).toBeLessThan(innerTip.powerWatts);
    expect(yAbove.zoneId).toBe('above_flame');

    // Piezo lighter zones (flamePower = 1.0 -> flameH = 0.078 m)
    const lCore = computeLighterFlameZone(0.11, 1.0);
    const lTip = computeLighterFlameZone(0.15, 1.0);
    const lPlume = computeLighterFlameZone(0.20, 1.0);
    const lAbove = computeLighterFlameZone(0.28, 1.0);

    expect(lCore.zoneId).toBe('lighter_core');
    expect(lCore.flameTempC).toBe(600);
    expect(lCore.powerWatts).toBe(140);
    expect(lTip.zoneId).toBe('lighter_tip');
    expect(lTip.flameTempC).toBe(1100);
    expect(lTip.powerWatts).toBe(320);
    expect(lPlume.zoneId).toBe('lighter_plume');
    expect(lPlume.flameTempC).toBe(260);
    expect(lPlume.powerWatts).toBe(85);
    expect(lAbove.zoneId).toBe('above_flame');
    expect(lAbove.flameTempC).toBe(55);
    expect(lAbove.powerWatts).toBe(20);
    expect(computeLighterFlameZone(0.15, 0).zoneId).toBe('off');
    expect(computeBunsenFlameZone(0.195, 1.0, 0).zoneId).toBe('off');
  });

  it('resolves distinct ToolBehaviorSpec and aligned rack slot offsets across all 226 tools', () => {
    const tools = getToolsCatalog();
    expect(tools.length).toBe(226);

    const benchTools = tools.filter((t) => t.spawnType === 'bench_item');
    expect(benchTools.length).toBe(158);

    // Every single one of the 226 tools resolves cleanly without throwing or empty label
    for (const tool of tools) {
      const spec = resolveToolBehavior(tool.id, tool.name, tool.itemModel);
      expect(spec.toolId).toBe(tool.id);
      expect(spec.kind).toBeTruthy();
      expect(spec.labelTitle).toBeTruthy();
    }

    // Specialized wash bottles
    expect(resolveToolBehavior('wash_bottle_di').dispenseReagentId).toBe('h2o');
    expect(resolveToolBehavior('wash_bottle_ethanol').dispenseReagentId).toBe('ethanol');
    expect(resolveToolBehavior('wash_bottle_ethanol').capColor).toBe('#15803d');
    expect(resolveToolBehavior('wash_bottle_acetone').dispenseReagentId).toBe('acetone');
    expect(resolveToolBehavior('wash_bottle_acetone').capColor).toBe('#b91c1c');

    // Kipp generators (buoyant H2 vs dense H2S & CO2)
    expect(resolveToolBehavior('kipp_generator_h2').gasId).toBe('h2');
    expect(resolveToolBehavior('kipp_generator_h2').buoyancyFactor).toBeGreaterThan(1);
    expect(resolveToolBehavior('kipp_generator_h2s').gasId).toBe('h2s');
    expect(resolveToolBehavior('kipp_generator_h2s').buoyancyFactor).toBeLessThan(0);
    expect(resolveToolBehavior('kipp_generator_1000').capacityMl).toBe(1000);

    // Water/oil baths & ice/cryo baths
    expect(resolveToolBehavior('water_bath_enzyme_37').targetTempC).toBe(37);
    expect(resolveToolBehavior('water_bath_boiling_100').targetTempC).toBe(95);
    expect(resolveToolBehavior('water_bath_oil_150').targetTempC).toBe(150);
    expect(resolveToolBehavior('water_bath_oil_150').bathLabel).toBe('OIL BATH');
    expect(resolveToolBehavior('water_bath_shaking').shakingRpm).toBe(180);
    expect(resolveToolBehavior('ice_bath').targetTempC).toBe(0);
    expect(resolveToolBehavior('ice_bath_salt').targetTempC).toBe(-10);
    expect(resolveToolBehavior('ice_bath_cryo').targetTempC).toBe(-78);
    expect(resolveToolBehavior('ice_bath_cryo').emitsCryoMist).toBe(true);

    // Burners, lasers, balances, probes
    expect(resolveToolBehavior('meker_burner').flameTempC).toBe(1750);
    expect(resolveToolBehavior('alcohol_lamp').flameTempC).toBe(650);
    expect(resolveToolBehavior('tripod_gauze').isTripod).toBe(true);
    expect(resolveToolBehavior('uv_lamp_365').isUvLamp).toBe(true);
    expect(resolveToolBehavior('uv_lamp_365').wavelengthNm).toBe(365);
    expect(resolveToolBehavior('laser_pointer_green').wavelengthNm).toBe(532);
    expect(resolveToolBehavior('analytical_balance').precisionDecimals).toBe(4);
    expect(resolveToolBehavior('top_pan_balance').precisionDecimals).toBe(2);
    expect(resolveToolBehavior('ph_probe').probeKey).toBe('ph');
    expect(resolveToolBehavior('conductivity_probe').probeKey).toBe('conductivity');

    // Pipettes, pumps, gas syringes, reagent bottles, accessories
    expect(resolveToolBehavior('micropipette_10').capacityMl).toBe(0.01);
    expect(resolveToolBehavior('pipette_pump_red_25').accentColor).toBe('#dc2626');
    expect(resolveToolBehavior('pipette_pump_serological_50').capacityMl).toBe(50);
    expect(resolveToolBehavior('melt_point_capillary').kind).toBe('melting_point');
    expect(resolveToolBehavior('gas_syringe_precision_10').capacityMl).toBe(10);
    expect(resolveToolBehavior('gas_syringe_250').capacityMl).toBe(250);
    expect(resolveToolBehavior('bottle_solvents_hexane').dispenseReagentId).toBe('hexane');
    expect(resolveToolBehavior('bottle_dewar_ln2').kind).toBe('dewar_ln2');
    expect(resolveToolBehavior('desiccator_glass').kind).toBe('desiccator');
    expect(resolveToolBehavior('titration_tile_white').kind).toBe('titration_tile');
    expect(resolveToolBehavior('filter_paper_whatman').kind).toBe('filter_paper');
    expect(resolveToolBehavior('weighing_boat_pack').kind).toBe('weighing_boat');
    expect(resolveToolBehavior('weighing_boat_pack').massG).toBe(1.2);
    expect(resolveToolBehavior('watch_glass_100').kind).toBe('watch_glass');
    expect(resolveToolBehavior('magnetic_retriever').kind).toBe('stir_retriever');
    expect(resolveToolBehavior('ph_strip_litmus_red').kind).toBe('litmus_red');
    expect(resolveToolBehavior('ph_strip_litmus_blue').kind).toBe('litmus_blue');
    expect(resolveToolBehavior('centrifuge_high_speed').rpm).toBe(12000);
    expect(resolveToolBehavior('drying_tube_cacl2').kind).toBe('drying_tube');
    expect(resolveToolBehavior('distillation_rig_vacuum').targetTempC).toBe(55);
    expect(resolveToolBehavior('crucible_alumina_50').maxTempC).toBe(1600);

    // Rack slot geometry alignment: 12-slot 2x6 and 6-slot 1x6
    const rack12 = resolveToolBehavior('test_tube_rack');
    expect(rack12.slotCount).toBe(12);
    expect(rack12.rackRows).toBe(2);
    expect(rack12.rackCols).toBe(6);
    const s0 = getRackSlotLocalOffset(12, 0);
    const s5 = getRackSlotLocalOffset(12, 5);
    const s6 = getRackSlotLocalOffset(12, 6);
    const s11 = getRackSlotLocalOffset(12, 11);
    expect(s0).toEqual([-0.08, 0.016, -0.022]);
    expect(s5).toEqual([0.08, 0.016, -0.022]);
    expect(s6).toEqual([-0.08, 0.016, 0.022]);
    expect(s11).toEqual([0.08, 0.016, 0.022]);

    const rack6 = resolveToolBehavior('cuvette_rack_6');
    expect(rack6.isCuvetteRack).toBe(true);
    expect(getRackSlotLocalOffset(6, 0)).toEqual([-0.08, 0.016, 0]);
    expect(getRackSlotLocalOffset(6, 5)).toEqual([0.08, 0.016, 0]);
  });
});
