/**
 * ChemVerse 3D — Per-tool physical & visual behavior specifications.
 * Covers all 226 entries in src/engine/data/tools.json without generic collapse.
 * Pure TypeScript (zero React / Three.js imports).
 */

export type ToolBehaviorKind =
  | 'standard'
  | 'wash_bottle'
  | 'kipp_generator'
  | 'water_bath'
  | 'ice_bath'
  | 'burner'
  | 'laser'
  | 'balance'
  | 'probe'
  | 'pipette'
  | 'melting_point'
  | 'gas_syringe'
  | 'reagent_bottle'
  | 'dewar_ln2'
  | 'desiccator'
  | 'titration_tile'
  | 'filter_paper'
  | 'weighing_boat'
  | 'watch_glass'
  | 'stir_retriever'
  | 'litmus_red'
  | 'litmus_blue'
  | 'ph_universal'
  | 'centrifuge'
  | 'test_tube_rack'
  | 'drying_tube'
  | 'distillation'
  | 'calorimeter'
  | 'cuvette'
  | 'tongs';

export interface ToolBehaviorSpec {
  kind: ToolBehaviorKind;
  toolId: string;
  labelTitle?: string;
  dispenseReagentId?: string;
  dispenseMl?: number;
  capColor?: string;
  liquidColor?: string;
  glassTint?: string;
  accentColor?: string;
  gasId?: string;
  gasMolarMass?: number;
  buoyancyFactor?: number;
  gasColor?: string;
  targetTempC?: number;
  bathFluidColor?: string;
  bathLabel?: string;
  shakingRpm?: number;
  emitsCryoMist?: boolean;
  flameTempC?: number;
  gasFlow?: number;
  airCollarOpen?: number;
  isTripod?: boolean;
  wavelengthNm?: number;
  beamColor?: string;
  isUvLamp?: boolean;
  precisionDecimals?: number;
  probeKey?: 'thermometer' | 'ph' | 'pressure' | 'conductivity';
  capacityMl?: number;
  stepMl?: number;
  scaleFactor?: number;
  massG?: number;
  slotCount?: number;
  rackRows?: number;
  rackCols?: number;
  rackMaterial?: 'wood' | 'steel' | 'plastic';
  isCuvetteRack?: boolean;
  rpm?: number;
  maxTempC?: number;
  coolingEfficiency?: number;
  material?:
    | 'glass'
    | 'ptfe'
    | 'quartz'
    | 'wood'
    | 'steel'
    | 'rubber'
    | 'porcelain'
    | 'agate'
    | 'ceramic'
    | 'alumina'
    | 'plastic';
  actionNote?: string;
}

/**
 * Computes the local `[x, y, z]` seat offset (meters) for a slot inside a
 * 6-slot (1x6) or 12-slot (2x6) test tube / cuvette rack.
 * Spans `x in [-0.080, +0.080]`, `z in [-0.022, +0.022]` (2 rows) or `z = 0` (1 row),
 * base seat at `y = 0.016`.
 */
export function getRackSlotLocalOffset(
  slotCount: number,
  slotIndex: number
): [number, number, number] {
  const safeCount = Math.max(1, Math.floor(slotCount));
  const idx = ((Math.floor(slotIndex) % safeCount) + safeCount) % safeCount;

  if (safeCount >= 12) {
    const cols = 6;
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const x = -0.08 + (col / (cols - 1)) * 0.16;
    const z = row === 0 ? -0.022 : 0.022;
    return [Number(x.toFixed(4)), 0.016, Number(z.toFixed(4))];
  }

  if (safeCount === 1) {
    return [0, 0.016, 0];
  }

  const x = -0.08 + (idx / (safeCount - 1)) * 0.16;
  return [Number(x.toFixed(4)), 0.016, 0];
}

const EXACT_SPECS: Record<string, Omit<ToolBehaviorSpec, 'toolId'>> = {
  // === Wash Bottles (3) ===
  wash_bottle_di: {
    kind: 'wash_bottle',
    dispenseReagentId: 'h2o',
    dispenseMl: 15,
    capColor: '#36628a',
    liquidColor: '#dbeafe',
    labelTitle: 'DI H₂O',
    actionNote: 'Dispenses 15 mL deionized water rinse',
  },
  wash_bottle_ethanol: {
    kind: 'wash_bottle',
    dispenseReagentId: 'ethanol',
    dispenseMl: 15,
    capColor: '#15803d',
    liquidColor: '#e6eff5',
    labelTitle: 'C₂H₅OH',
    actionNote: 'Dispenses 15 mL ethanol rinse',
  },
  wash_bottle_acetone: {
    kind: 'wash_bottle',
    dispenseReagentId: 'acetone',
    dispenseMl: 15,
    capColor: '#b91c1c',
    liquidColor: '#eceae2',
    labelTitle: 'ACETONE',
    actionNote: 'Dispenses 15 mL acetone drying rinse',
  },

  // === Kipp Generators (5) ===
  kipp_generator_h2: {
    kind: 'kipp_generator',
    gasId: 'h2',
    gasMolarMass: 2.016,
    buoyancyFactor: 1.4,
    gasColor: '#e2e8f0',
    capacityMl: 500,
    labelTitle: 'Kipp H₂',
    actionNote: 'Generates buoyant hydrogen gas (Zn + HCl)',
  },
  kipp_generator_h2s: {
    kind: 'kipp_generator',
    gasId: 'h2s',
    gasMolarMass: 34.08,
    buoyancyFactor: -0.25,
    gasColor: '#d9d3a8',
    capacityMl: 500,
    labelTitle: 'Kipp H₂S',
    actionNote: 'Generates dense H₂S gas (precipitates dark metal sulfides)',
  },
  kipp_generator_co2: {
    kind: 'kipp_generator',
    gasId: 'co2',
    gasMolarMass: 44.01,
    buoyancyFactor: -0.7,
    gasColor: '#cbd5e1',
    capacityMl: 500,
    labelTitle: 'Kipp CO₂',
    actionNote: 'Generates dense CO₂ gas (CaCO₃ + HCl)',
  },
  kipp_generator_500: {
    kind: 'kipp_generator',
    gasId: 'co2',
    gasMolarMass: 44.01,
    buoyancyFactor: -0.7,
    gasColor: '#cbd5e1',
    capacityMl: 500,
    scaleFactor: 1.0,
    labelTitle: 'Kipp 500 mL',
    actionNote: 'Generates controlled CO₂ gas (500 mL)',
  },
  kipp_generator_1000: {
    kind: 'kipp_generator',
    gasId: 'co2',
    gasMolarMass: 44.01,
    buoyancyFactor: -0.7,
    gasColor: '#cbd5e1',
    capacityMl: 1000,
    scaleFactor: 1.16,
    labelTitle: 'Kipp 1 L',
    actionNote: 'Generates sustained CO₂ gas (1 L)',
  },

  // === Water & Oil Baths (7) ===
  water_bath_enzyme_37: {
    kind: 'water_bath',
    targetTempC: 37,
    bathFluidColor: '#98c1d9',
    bathLabel: '37°C BIO BATH',
    actionNote: 'Regulates vessel to 37 °C for enzyme assays',
  },
  water_bath: {
    kind: 'water_bath',
    targetTempC: 60,
    bathFluidColor: '#98c1d9',
    bathLabel: 'WATER BATH',
    actionNote: 'Regulates vessel smoothly to 60 °C',
  },
  water_bath_digital_2l: {
    kind: 'water_bath',
    targetTempC: 60,
    capacityMl: 2000,
    scaleFactor: 0.94,
    bathFluidColor: '#98c1d9',
    bathLabel: '2L BATH',
    actionNote: 'Regulates vessel to 60 °C (2 L PID basin)',
  },
  water_bath_digital_5l: {
    kind: 'water_bath',
    targetTempC: 60,
    capacityMl: 5000,
    scaleFactor: 1.14,
    bathFluidColor: '#98c1d9',
    bathLabel: '5L BATH',
    actionNote: 'Regulates vessel to 60 °C (5 L multi-flask basin)',
  },
  water_bath_boiling_100: {
    kind: 'water_bath',
    targetTempC: 95,
    bathFluidColor: '#a8cbe0',
    bathLabel: '95°C BOIL',
    actionNote: 'Heats vessel to 95 °C for Benedict reducing-sugar assays',
  },
  water_bath_oil_150: {
    kind: 'water_bath',
    targetTempC: 150,
    bathFluidColor: '#d4a24c',
    bathLabel: 'OIL BATH',
    actionNote: 'Silicone oil bath regulating vessel to 150 °C',
  },
  water_bath_shaking: {
    kind: 'water_bath',
    targetTempC: 60,
    shakingRpm: 180,
    bathFluidColor: '#98c1d9',
    bathLabel: 'SHAKING BATH',
    actionNote: 'Regulates vessel to 60 °C with 180 RPM orbital agitation',
  },

  // === Ice & Cryo Baths (3) ===
  ice_bath: {
    kind: 'ice_bath',
    targetTempC: 0,
    bathFluidColor: '#cfe4f2',
    labelTitle: 'ICE BATH',
    actionNote: 'Chills vessel toward 0 °C',
  },
  ice_bath_salt: {
    kind: 'ice_bath',
    targetTempC: -10,
    bathFluidColor: '#bcd6e8',
    labelTitle: 'ICE-BRINE',
    actionNote: 'Chills vessel toward -10 °C (NaCl ice-brine)',
  },
  ice_bath_cryo: {
    kind: 'ice_bath',
    targetTempC: -78,
    emitsCryoMist: true,
    bathFluidColor: '#dce4ec',
    labelTitle: 'DRY-ICE BATH',
    actionNote: 'Cryogenic CO₂(s) bath cooling toward -78 °C with cold fog',
  },

  // === Burners (4) ===
  bunsen_burner: {
    kind: 'burner',
    flameTempC: 1500,
    gasFlow: 0.72,
    airCollarOpen: 0.85,
    labelTitle: 'Bunsen Burner',
    actionNote: 'Standard roaring blue flame (1500 °C)',
  },
  meker_burner: {
    kind: 'burner',
    flameTempC: 1750,
    gasFlow: 1.0,
    airCollarOpen: 1.0,
    labelTitle: 'Meker Burner',
    actionNote: 'High-temperature grid-top burner (1750 °C)',
  },
  alcohol_lamp: {
    kind: 'burner',
    flameTempC: 650,
    gasFlow: 0.42,
    airCollarOpen: 0.18,
    labelTitle: 'Alcohol Lamp',
    actionNote: 'Gentle spirit wick flame (650 °C)',
  },
  tripod_gauze: {
    kind: 'burner',
    isTripod: true,
    labelTitle: 'Tripod & Gauze',
    actionNote: 'Positions ceramic-center wire gauze support over burner',
  },

  // === Lasers & UV Lamp (2) ===
  laser_pointer_green: {
    kind: 'laser',
    wavelengthNm: 532,
    beamColor: '#22c55e',
    isUvLamp: false,
    labelTitle: '532 nm Laser',
    actionNote: 'Toggles 532 nm green Tyndall scattering beam',
  },
  uv_lamp_365: {
    kind: 'laser',
    wavelengthNm: 365,
    beamColor: '#8b5cf6',
    isUvLamp: true,
    labelTitle: '365 nm UV Lamp',
    actionNote: 'Toggles 365 nm UV lamp & UV Darkroom lighting',
  },

  // === Balances (2) ===
  analytical_balance: {
    kind: 'balance',
    precisionDecimals: 4,
    labelTitle: 'Analytical Balance',
    actionNote: '0.0001 g precision analytical balance',
  },
  top_pan_balance: {
    kind: 'balance',
    precisionDecimals: 2,
    labelTitle: 'Top-Pan Balance',
    actionNote: '0.01 g routine top-pan balance',
  },

  // === Probes (5) ===
  thermometer_digital: {
    kind: 'probe',
    probeKey: 'thermometer',
    labelTitle: 'Digital Thermometer',
    actionNote: 'Toggles digital temperature probe',
  },
  thermometer_alcohol: {
    kind: 'probe',
    probeKey: 'thermometer',
    labelTitle: 'Spirit Thermometer',
    actionNote: 'Toggles graduated red-spirit glass thermometer',
  },
  ph_probe: {
    kind: 'probe',
    probeKey: 'ph',
    labelTitle: 'pH Electrode',
    actionNote: 'Toggles glass membrane pH electrode',
  },
  pressure_gauge: {
    kind: 'probe',
    probeKey: 'pressure',
    labelTitle: 'Pressure Gauge',
    actionNote: 'Toggles Bourdon headspace pressure gauge',
  },
  conductivity_probe: {
    kind: 'probe',
    probeKey: 'conductivity',
    labelTitle: 'Conductivity Probe',
    actionNote: 'Toggles electrical conductivity probe (mS/cm)',
  },

  // === Pipettes, Droppers, Capillary & Pipette Pumps (14) ===
  micropipette_10: {
    kind: 'pipette',
    capacityMl: 0.01,
    stepMl: 0.005,
    accentColor: '#334155',
    labelTitle: '0.5–10 µL',
    actionNote: 'Precision 10 µL micropipette (5 µL step)',
  },
  micropipette_200: {
    kind: 'pipette',
    capacityMl: 0.2,
    stepMl: 0.05,
    accentColor: '#2563eb',
    labelTitle: '20–200 µL',
    actionNote: 'Biochemistry 200 µL micropipette (50 µL step)',
  },
  micropipette_1000: {
    kind: 'pipette',
    capacityMl: 1.0,
    stepMl: 0.25,
    accentColor: '#0f766e',
    labelTitle: '100–1000 µL',
    actionNote: 'Digital 1 mL micropipette (0.25 mL step)',
  },
  pipette_vol_10: {
    kind: 'pipette',
    capacityMl: 10,
    stepMl: 5,
    accentColor: '#64748b',
    labelTitle: 'Vol 10 mL',
    actionNote: 'Class A 10 mL volumetric pipette (5 mL step)',
  },
  pipette_vol_25: {
    kind: 'pipette',
    capacityMl: 25,
    stepMl: 10,
    accentColor: '#64748b',
    labelTitle: 'Vol 25 mL',
    actionNote: 'Class A 25 mL volumetric pipette (10 mL step)',
  },
  pipette_pasteur: {
    kind: 'pipette',
    capacityMl: 1.5,
    stepMl: 0.5,
    accentColor: '#7f1d1d',
    labelTitle: 'Pasteur Pipette',
    actionNote: '1.5 mL glass Pasteur transfer pipette (0.5 mL step)',
  },
  dropper_glass_calibrated: {
    kind: 'pipette',
    capacityMl: 1.0,
    stepMl: 0.25,
    accentColor: '#475569',
    labelTitle: 'Cal. Dropper',
    actionNote: 'Calibrated 1 mL glass dropper (0.25 mL step)',
  },
  dropper_indicator_amber: {
    kind: 'pipette',
    capacityMl: 0.5,
    stepMl: 0.1,
    glassTint: '#854d0e',
    accentColor: '#78350f',
    labelTitle: 'Amber Dropper',
    actionNote: 'Light-shielded 0.5 mL amber indicator dropper',
  },
  melt_point_capillary: {
    kind: 'melting_point',
    labelTitle: 'MP Capillary',
    actionNote: 'Reads literature melting point (°C) of solids in vessel',
  },
  pipette_pump_blue_2: {
    kind: 'pipette',
    capacityMl: 2,
    stepMl: 0.5,
    accentColor: '#2563eb',
    labelTitle: 'Pump 2 mL',
    actionNote: 'Blue 2 mL pipette pump (0.5 mL step)',
  },
  pipette_pump_green_10: {
    kind: 'pipette',
    capacityMl: 10,
    stepMl: 2.5,
    accentColor: '#16a34a',
    labelTitle: 'Pump 10 mL',
    actionNote: 'Green 10 mL pipette pump (2.5 mL step)',
  },
  pipette_pump_red_25: {
    kind: 'pipette',
    capacityMl: 25,
    stepMl: 5,
    accentColor: '#dc2626',
    labelTitle: 'Pump 25 mL',
    actionNote: 'Red 25 mL pipette pump (5 mL step)',
  },
  pipette_pump_motorized: {
    kind: 'pipette',
    capacityMl: 25,
    stepMl: 5,
    accentColor: '#0284c7',
    labelTitle: 'E-Controller',
    actionNote: 'Motorized 25 mL serological pipette controller',
  },
  pipette_pump_serological_50: {
    kind: 'pipette',
    capacityMl: 50,
    stepMl: 10,
    accentColor: '#4f46e5',
    labelTitle: 'Pump 50 mL',
    actionNote: 'Macro 50 mL serological pipette pump (10 mL step)',
  },

  // === Gas Syringes (8) ===
  gas_syringe_precision_10: {
    kind: 'gas_syringe',
    capacityMl: 10,
    scaleFactor: 0.82,
    labelTitle: '10 mL Syringe',
    actionNote: 'Collects up to 10 mL evolved gas',
  },
  gas_syringe_25: {
    kind: 'gas_syringe',
    capacityMl: 25,
    scaleFactor: 0.88,
    labelTitle: '25 mL Syringe',
    actionNote: 'Collects up to 25 mL evolved gas',
  },
  gas_syringe_50: {
    kind: 'gas_syringe',
    capacityMl: 50,
    scaleFactor: 0.94,
    labelTitle: '50 mL Syringe',
    actionNote: 'Collects up to 50 mL evolved gas',
  },
  eudiometer_50: {
    kind: 'gas_syringe',
    capacityMl: 50,
    scaleFactor: 0.96,
    labelTitle: '50 mL Eudiometer',
    actionNote: '50 mL calibrated H₂ gas collection tube',
  },
  gas_syringe_100: {
    kind: 'gas_syringe',
    capacityMl: 100,
    scaleFactor: 1.0,
    labelTitle: '100 mL Syringe',
    actionNote: 'Collects up to 100 mL evolved gas',
  },
  gas_syringe_mounted: {
    kind: 'gas_syringe',
    capacityMl: 100,
    scaleFactor: 1.02,
    labelTitle: 'Mounted 100 mL',
    actionNote: 'Stand-mounted 100 mL gas kinetics syringe',
  },
  gas_syringe_ptfe: {
    kind: 'gas_syringe',
    capacityMl: 100,
    scaleFactor: 1.02,
    material: 'ptfe',
    labelTitle: 'PTFE 100 mL',
    actionNote: 'PTFE-sealed 100 mL syringe for corrosive gases',
  },
  gas_syringe_250: {
    kind: 'gas_syringe',
    capacityMl: 250,
    scaleFactor: 1.18,
    labelTitle: '250 mL Syringe',
    actionNote: 'High-volume 250 mL gas collection syringe',
  },

  // === Reagent Bottles, Dewar & Desiccators ===
  bottle_solvents_hexane: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'hexane',
    dispenseMl: 20,
    labelTitle: 'HEXANE',
    liquidColor: '#e8e4d8',
    glassTint: '#78350f',
    actionNote: 'Dispenses 20 mL nonpolar n-hexane solvent',
  },
  bottle_indicator_cabbage: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'universal_indicator',
    dispenseMl: 2,
    labelTitle: 'CABBAGE IND',
    liquidColor: '#6d28d9',
    glassTint: '#5b3c75',
    actionNote: 'Dispenses 2 mL pH spectral indicator',
  },
  reagent_bottle_green_250: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'hcl',
    dispenseMl: 15,
    labelTitle: 'ACID (HCl)',
    liquidColor: '#dbeafe',
    glassTint: '#15803d',
    actionNote: 'Dispenses 15 mL dilute HCl acid',
  },
  dropper_bottle: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'phenolphthalein',
    dispenseMl: 0.5,
    labelTitle: 'INDICATOR',
    liquidColor: '#e6eff5',
    glassTint: '#78350f',
    actionNote: 'Dispenses 0.5 mL phenolphthalein indicator',
  },
  reagent_bottle_amber_250: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'h2o2',
    dispenseMl: 10,
    labelTitle: 'AMBER 250 mL',
    liquidColor: '#e6eff5',
    glassTint: '#78350f',
    scaleFactor: 0.96,
    actionNote: 'UV-blocking amber bottle (dispenses 10 mL H₂O₂)',
  },
  reagent_bottle_brown_500: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'agno3',
    dispenseMl: 10,
    labelTitle: 'AMBER 500 mL',
    liquidColor: '#e6eff5',
    glassTint: '#78350f',
    scaleFactor: 1.12,
    actionNote: 'Light-shielded 500 mL amber bottle (AgNO₃)',
  },
  reagent_bottle_cobalt_250: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'cuso4',
    dispenseMl: 10,
    labelTitle: 'COBALT 250 mL',
    liquidColor: '#1b78bd',
    glassTint: '#1e3a8a',
    actionNote: 'Cobalt glass bottle (dispenses 10 mL CuSO₄)',
  },
  reagent_bottle_clear_500: {
    kind: 'reagent_bottle',
    dispenseReagentId: 'h2o',
    dispenseMl: 20,
    labelTitle: 'DI H₂O 500 mL',
    liquidColor: '#dbeafe',
    glassTint: '#cbd5e1',
    scaleFactor: 1.1,
    actionNote: 'Clear GL45 media bottle (dispenses 20 mL DI H₂O)',
  },
  bottle_dewar_ln2: {
    kind: 'dewar_ln2',
    targetTempC: -196,
    emitsCryoMist: true,
    dispenseReagentId: 'ln2',
    dispenseMl: 10,
    labelTitle: 'LN₂ DEWAR',
    actionNote: 'Cryogenic Dewar (-196 °C) emitting cold N₂ fog',
  },
  desiccator_glass: {
    kind: 'desiccator',
    glassTint: '#cbd5e1',
    labelTitle: 'Desiccator',
    actionNote: 'Dries sample & clears steam over silica gel',
  },
  desiccator_portable: {
    kind: 'desiccator',
    glassTint: '#d4d9de',
    scaleFactor: 0.9,
    labelTitle: 'Silica Desiccator',
    actionNote: 'Portable moisture-free drying chamber',
  },

  // === Petri / Filter / Tile (5) ===
  titration_tile_white: {
    kind: 'titration_tile',
    labelTitle: 'Titration Tile',
    actionNote: 'Places matte white porcelain contrast tile beneath flask',
  },
  filter_paper_whatman: {
    kind: 'filter_paper',
    labelTitle: 'Filter Paper',
    actionNote: 'Filters suspended precipitate flocs cleanly',
  },
  petri_dish_60: {
    kind: 'standard',
    scaleFactor: 0.72,
    labelTitle: 'Petri 60 mm',
    actionNote: 'Small 60 mm crystal/agar dish',
  },
  petri_dish_90: {
    kind: 'standard',
    scaleFactor: 1.0,
    labelTitle: 'Petri 90 mm',
    actionNote: 'Standard 90 mm crystal/agar dish',
  },
  petri_dish_150: {
    kind: 'standard',
    scaleFactor: 1.32,
    labelTitle: 'Petri 150 mm',
    actionNote: 'Oversized 150 mm dendrite viewing dish',
  },

  // === Evaporating / Watch / Weighing (6) ===
  weighing_boat_pack: {
    kind: 'weighing_boat',
    massG: 1.2,
    material: 'plastic',
    labelTitle: 'Weighing Boat',
    actionNote: 'Tare mass 1.20 g; weighs dry solids on balance',
  },
  watch_glass_100: {
    kind: 'watch_glass',
    material: 'glass',
    labelTitle: 'Watch Glass',
    actionNote: 'Covers/uncovers vessel & reduces steam loss',
  },
  evap_dish_75: {
    kind: 'standard',
    scaleFactor: 0.82,
    material: 'porcelain',
    labelTitle: 'Evap Dish 75 mm',
    actionNote: 'Compact 75 mm porcelain evaporating dish',
  },
  evaporating_dish: {
    kind: 'standard',
    scaleFactor: 1.0,
    material: 'porcelain',
    labelTitle: 'Evap Dish',
    actionNote: 'Porcelain dish for solvent evaporation',
  },
  evap_dish_porcelain_100: {
    kind: 'standard',
    scaleFactor: 1.0,
    material: 'porcelain',
    labelTitle: 'Evap Dish 100 mm',
    actionNote: 'Glazed-rim 100 mm porcelain evaporating dish',
  },
  evap_dish_120: {
    kind: 'standard',
    scaleFactor: 1.18,
    material: 'porcelain',
    labelTitle: 'Evap Dish 120 mm',
    actionNote: 'Wide 120 mm crystallization dish',
  },

  // === Test Tube Racks (4) ===
  test_tube_rack: {
    kind: 'test_tube_rack',
    slotCount: 12,
    rackRows: 2,
    rackCols: 6,
    rackMaterial: 'wood',
    labelTitle: '12-Slot Rack',
    actionNote: 'Empty 2×6 wooden rack for real 20 mL test tubes',
  },
  test_tube_rack_steel: {
    kind: 'test_tube_rack',
    slotCount: 6,
    rackRows: 1,
    rackCols: 6,
    rackMaterial: 'steel',
    labelTitle: 'Steel 6-Rack',
    actionNote: 'Empty 1×6 stainless steel test tube rack',
  },
  test_tube_rack_oak: {
    kind: 'test_tube_rack',
    slotCount: 6,
    rackRows: 1,
    rackCols: 6,
    rackMaterial: 'wood',
    labelTitle: 'Oak 6-Rack',
    actionNote: 'Empty 1×6 hardwood test tube rack',
  },
  cuvette_rack_6: {
    kind: 'test_tube_rack',
    slotCount: 6,
    rackRows: 1,
    rackCols: 6,
    rackMaterial: 'plastic',
    isCuvetteRack: true,
    labelTitle: 'Cuvette Rack',
    actionNote: '6-slot square holder for Beer-Lambert cuvettes',
  },

  // === Stir Rods & Retriever (4) ===
  magnetic_retriever: {
    kind: 'stir_retriever',
    material: 'ptfe',
    labelTitle: 'Stir Retriever',
    actionNote: 'Inserts or retrieves PTFE magnetic stir bar',
  },
  glass_rod: {
    kind: 'standard',
    material: 'glass',
    glassTint: '#e6eff5',
    labelTitle: 'Glass Rod',
    actionNote: 'Manual borosilicate glass stirring rod',
  },
  stir_rod_ptfe: {
    kind: 'standard',
    material: 'ptfe',
    accentColor: '#d8dde2',
    labelTitle: 'PTFE Rod',
    actionNote: 'Chemically inert non-scratch stirring rod',
  },
  stir_rod_quartz: {
    kind: 'standard',
    material: 'quartz',
    glassTint: '#dceaf2',
    labelTitle: 'Quartz Rod',
    actionNote: 'Thermal-shock resistant quartz stirring rod',
  },

  // === pH Strips & Litmus (4) ===
  ph_strip_litmus_red: {
    kind: 'litmus_red',
    accentColor: '#9e2b36',
    labelTitle: 'Red Litmus',
    actionNote: 'Red litmus paper (turns blue above pH 8.3)',
  },
  ph_strip_litmus_blue: {
    kind: 'litmus_blue',
    accentColor: '#2d4d8f',
    labelTitle: 'Blue Litmus',
    actionNote: 'Blue litmus paper (turns red below pH 4.5)',
  },
  ph_strip_pack_0_14: {
    kind: 'ph_universal',
    accentColor: '#c8a415',
    labelTitle: 'pH 0–14 Strips',
    actionNote: 'Universal colorimetric indicator strip pack',
  },
  color_wheel_indicator: {
    kind: 'ph_universal',
    accentColor: '#2f855a',
    labelTitle: 'pH Color Card',
    actionNote: 'Spectrophotometric pH 1–14 reference chart',
  },

  // === Centrifuges (3) ===
  centrifuge_mini: {
    kind: 'centrifuge',
    rpm: 6000,
    labelTitle: 'Mini 6000 RPM',
    actionNote: 'Spins precipitate at 6000 RPM',
  },
  centrifuge_clinical: {
    kind: 'centrifuge',
    rpm: 4000,
    labelTitle: 'Clinical 4000 RPM',
    actionNote: 'Clinical rotor settling at 4000 RPM',
  },
  centrifuge_high_speed: {
    kind: 'centrifuge',
    rpm: 12000,
    labelTitle: 'High-Speed 12k',
    actionNote: 'High-speed brushless rotor at 12000 RPM',
  },

  // === Condensers & Drying Tube (5) ===
  drying_tube_cacl2: {
    kind: 'drying_tube',
    labelTitle: 'CaCl₂ Drying Tube',
    actionNote: 'Absorbs moisture & clears water steam',
  },
  condenser_liebig: {
    kind: 'standard',
    coolingEfficiency: 0.82,
    labelTitle: 'Liebig Condenser',
    actionNote: 'Straight water-jacketed condenser (82% recovery)',
  },
  condenser_allihn: {
    kind: 'standard',
    coolingEfficiency: 0.92,
    labelTitle: 'Allihn Reflux',
    actionNote: 'High-surface-area bulb reflux condenser (92% recovery)',
  },
  condenser_vigreux: {
    kind: 'standard',
    coolingEfficiency: 0.88,
    labelTitle: 'Vigreux Column',
    actionNote: 'Indented fractional condensation column (88% recovery)',
  },
  condenser_graham: {
    kind: 'standard',
    coolingEfficiency: 0.96,
    labelTitle: 'Graham Coil',
    actionNote: 'Internal spiral cooling condenser (96% recovery)',
  },

  // === Distillation Rigs (7) ===
  distillation_adapter: {
    kind: 'distillation',
    targetTempC: 78,
    scaleFactor: 0.92,
    labelTitle: 'Still Head',
    actionNote: '3-way ground-glass distillation adapter (78 °C)',
  },
  distillation_rig_simple: {
    kind: 'distillation',
    targetTempC: 78,
    labelTitle: 'Simple Distill.',
    actionNote: 'Simple vapor distillation at 78 °C',
  },
  distillation_rig_fractional: {
    kind: 'distillation',
    targetTempC: 78,
    labelTitle: 'Fractional Distill.',
    actionNote: 'Vigreux ethanol/water separation (78 °C)',
  },
  distillation_rig_reflux: {
    kind: 'distillation',
    targetTempC: 85,
    labelTitle: 'Reflux Rig',
    actionNote: 'Esterification reflux at 85 °C',
  },
  distillation_rig_steam: {
    kind: 'distillation',
    targetTempC: 98,
    labelTitle: 'Steam Distill.',
    actionNote: 'Steam extraction distillation at 98 °C',
  },
  distillation_rig_vacuum: {
    kind: 'distillation',
    targetTempC: 55,
    labelTitle: 'Vacuum Distill.',
    actionNote: 'Reduced-pressure distillation at 55 °C',
  },
  distillation_rig_microscale: {
    kind: 'distillation',
    targetTempC: 78,
    scaleFactor: 0.84,
    labelTitle: 'Micro Distill.',
    actionNote: 'Compact 14/20 distillation kit (78 °C)',
  },

  // === Crucibles (3) ===
  crucible_alumina_50: {
    kind: 'standard',
    maxTempC: 1600,
    scaleFactor: 1.15,
    material: 'alumina',
    massG: 48.0,
    labelTitle: 'Alumina 50 mL',
    actionNote: 'Refractory crucible rated to 1600 °C',
  },
  crucible_porcelain_30: {
    kind: 'standard',
    maxTempC: 1050,
    scaleFactor: 1.0,
    material: 'porcelain',
    massG: 36.0,
    labelTitle: 'Crucible 30 mL',
    actionNote: 'Porcelain crucible rated to 1050 °C',
  },
  crucible_lid: {
    kind: 'standard',
    maxTempC: 1050,
    scaleFactor: 1.0,
    material: 'porcelain',
    massG: 38.5,
    labelTitle: 'Crucible w/ Lid',
    actionNote: 'Porcelain crucible & lid rated to 1050 °C',
  },

  // === Calorimeters (8) ===
  calorimeter_cup: {
    kind: 'calorimeter',
    labelTitle: 'Coffee-Cup Cal.',
    actionNote: 'Constant-pressure coffee-cup calorimeter (q = mcΔT)',
  },
  bomb_calorimeter: {
    kind: 'calorimeter',
    maxTempC: 900,
    scaleFactor: 1.12,
    labelTitle: 'Bomb Cal.',
    actionNote: 'Constant-volume combustion bomb calorimeter',
  },
  calorimeter_dual_cup: {
    kind: 'calorimeter',
    labelTitle: 'Nested Cal.',
    actionNote: 'Double-walled insulated styrofoam calorimeter',
  },
  calorimeter_metal_jacket: {
    kind: 'calorimeter',
    material: 'steel',
    labelTitle: 'Jacketed Cal.',
    actionNote: 'Brushed-aluminum jacketed enthalpy calorimeter',
  },
  calorimeter_solution_250: {
    kind: 'calorimeter',
    capacityMl: 250,
    labelTitle: 'Solution Cal.',
    actionNote: '250 mL solution enthalpy calorimeter',
  },
  calorimeter_ice_Dewar: {
    kind: 'calorimeter',
    labelTitle: 'Dewar Cal.',
    actionNote: 'Silvered vacuum Dewar calorimeter',
  },
  calorimeter_micro_50: {
    kind: 'calorimeter',
    capacityMl: 50,
    scaleFactor: 0.84,
    labelTitle: 'Micro Cal. 50 mL',
    actionNote: 'Low-heat-capacity 50 mL micro calorimeter',
  },
  calorimeter_adiabatic: {
    kind: 'calorimeter',
    labelTitle: 'Adiabatic Cal.',
    actionNote: 'Sealed teaching adiabatic Hess law calorimeter',
  },

  // === Cuvettes & Spectrophotometers (5) ===
  cuvette_quartz: {
    kind: 'cuvette',
    material: 'quartz',
    labelTitle: 'Quartz Cuvette',
    actionNote: 'UV-Vis 1 cm quartz optical sample cell (200–900 nm)',
  },
  cuvette_ps: {
    kind: 'cuvette',
    material: 'plastic',
    labelTitle: 'PS Cuvette',
    actionNote: 'Visible-range 1 cm polystyrene colorimetry cell',
  },
  spectrophotometer: {
    kind: 'standard',
    labelTitle: 'UV-Vis Spec',
    actionNote: 'Measures Beer-Lambert absorbance (200–900 nm)',
  },
  uv_vis_cuvette_reader: {
    kind: 'standard',
    labelTitle: 'Colorimeter',
    actionNote: 'Benchtop colorimeter / UV-Vis absorbance reader',
  },
  spectrometer_portable: {
    kind: 'standard',
    scaleFactor: 0.9,
    labelTitle: 'Vis Meter',
    actionNote: 'Portable 470/525/635 nm Beer-Lambert meter',
  },

  // === Tongs (4) ===
  wooden_tongs: {
    kind: 'tongs',
    material: 'wood',
    labelTitle: 'Tube Tongs',
    actionNote: 'Spring-clip wooden boiling-tube holder',
  },
  crucible_tongs: {
    kind: 'tongs',
    material: 'steel',
    labelTitle: 'Crucible Tongs',
    actionNote: 'Stainless long-reach crucible gripping tongs',
  },
  tongs_beaker_rubber: {
    kind: 'tongs',
    material: 'rubber',
    labelTitle: 'Beaker Tongs',
    actionNote: 'Rubber-jaw non-slip beaker lifting tongs',
  },
  tongs_flask_utility: {
    kind: 'tongs',
    material: 'steel',
    labelTitle: 'Flask Tongs',
    actionNote: 'Steel utility flask handling tongs',
  },

  // === Mortars & Pestles (3) ===
  mortar_pestle_porcelain: {
    kind: 'standard',
    material: 'porcelain',
    labelTitle: 'Porcelain Mortar',
    actionNote: 'Grinds solid chunks to increase surface area',
  },
  mortar_pestle_agate: {
    kind: 'standard',
    material: 'agate',
    accentColor: '#8c8a84',
    labelTitle: 'Agate Mortar',
    actionNote: 'Hard agate grinding set for fine crystalline powders',
  },
  mortar_pestle_ceramic_lg: {
    kind: 'standard',
    material: 'ceramic',
    scaleFactor: 1.2,
    labelTitle: 'Large Mortar',
    actionNote: 'Heavy 150 mm ceramic grinding mortar',
  },

  // === Büchner Funnels (4) ===
  buchner_funnel: {
    kind: 'standard',
    material: 'porcelain',
    labelTitle: 'Büchner Funnel',
    actionNote: 'Vacuum filtration funnel for precipitate recovery',
  },
  buchner_funnel_70: {
    kind: 'standard',
    material: 'porcelain',
    scaleFactor: 0.86,
    labelTitle: 'Büchner 70 mm',
    actionNote: 'Compact 70 mm porcelain vacuum funnel',
  },
  buchner_ceramic_90: {
    kind: 'standard',
    material: 'porcelain',
    scaleFactor: 1.0,
    labelTitle: 'Büchner 90 mm',
    actionNote: 'Standard 90 mm recrystallization vacuum funnel',
  },
  buchner_funnel_110: {
    kind: 'standard',
    material: 'porcelain',
    scaleFactor: 1.18,
    labelTitle: 'Büchner 110 mm',
    actionNote: 'Large 110 mm bulk slurry vacuum funnel',
  },

  // === Spatulas & Scoopula (4) ===
  spatula_stainless: {
    kind: 'standard',
    material: 'steel',
    labelTitle: 'Steel Spatula',
    actionNote: 'Scoops & breaks up solid reagent powders',
  },
  scoopula: {
    kind: 'standard',
    material: 'steel',
    labelTitle: 'Scoopula',
    actionNote: 'Curved trough scoop for crystalline solids',
  },
  spatula_micro: {
    kind: 'standard',
    material: 'steel',
    scaleFactor: 0.85,
    labelTitle: 'Micro Spatula',
    actionNote: 'Fine micro-spoon for trace solid transfers',
  },
  spatula_ptfe: {
    kind: 'standard',
    material: 'ptfe',
    labelTitle: 'PTFE Spatula',
    actionNote: 'Corrosion-resistant PTFE-coated spatula',
  },

  // === Remaining Apparatus, Instruments, Electrochem & Safety ===
  magnetic_hotplate: { kind: 'standard', labelTitle: 'Hotplate Stirrer', actionNote: 'PID heater (350 °C) & magnetic stirrer (1200 RPM)' },
  heating_mantle: { kind: 'standard', maxTempC: 420, labelTitle: 'Heating Mantle', actionNote: '420 W braided-fiberglass flask heating mantle' },
  smoke_generator: { kind: 'standard', labelTitle: 'Smoke Generator', actionNote: 'Emits controlled aerosol plumes for Tyndall demos' },
  retort_stand: { kind: 'standard', labelTitle: 'Retort Stand', actionNote: 'Adjustable-height heavy ring & clamp stand' },
  burette_clamp: { kind: 'standard', labelTitle: 'Burette Clamp', actionNote: 'Spring-loaded titration clamp on retort stand' },
  bosshead_clamp: { kind: 'standard', labelTitle: '3-Prong Clamp', actionNote: 'Universal bosshead flask mounting clamp' },
  magnetic_stir_bar: { kind: 'stir_retriever', material: 'ptfe', labelTitle: 'PTFE Stir Bar', actionNote: 'Toggles PTFE magnetic stir bar in selected vessel' },
  rubber_stopper: { kind: 'watch_glass', material: 'rubber', labelTitle: 'Rubber Stopper', actionNote: 'Seals or unseals vessel headspace pressure' },
  ph_meter_benchtop: { kind: 'standard', labelTitle: 'Benchtop pH Meter', actionNote: 'Measures live pH & Nernstian mV when beaker near probe' },
  ph_meter_console: { kind: 'standard', labelTitle: 'Digital pH Meter', actionNote: 'Measures live pH & mV when beaker placed under arm' },
  conductivity_meter: { kind: 'standard', labelTitle: 'Conductivity Meter', actionNote: 'Measures Kohlrausch mS/cm & electrolyte class' },
  stirrer_vortex_mixer: { kind: 'standard', rpm: 2800, labelTitle: 'Vortex Mixer', actionNote: 'High-frequency orbital mixing up to 2800 RPM' },
  vortex_mixer: { kind: 'standard', rpm: 2800, labelTitle: 'Lab Vortex Mixer', actionNote: 'Holds nearby vessel at vigorous 1200+ RPM swirl' },
  vacuum_pump_diaphragm: { kind: 'standard', labelTitle: 'Mini Vacuum Pump', actionNote: 'Pulls -85 kPa filtration vacuum for Büchner funnel' },
  vacuum_pump: { kind: 'standard', labelTitle: 'Vacuum Pump', actionNote: 'Oil-free diaphragm pump for vacuum filtration' },
  galvanic_cell_kit: { kind: 'standard', labelTitle: 'Galvanic Cell', actionNote: 'Opens dual half-cell electrochemistry sandbox' },
  electrolytic_cell_kit: { kind: 'standard', labelTitle: 'Electrolytic Cell', actionNote: 'Opens driven gas-evolving electrolysis rig' },
  dc_power_supply: { kind: 'standard', labelTitle: 'DC Supply 0–30 V', actionNote: 'Benchtop DC power supply for circuits & electrolysis' },
  breadboard_kit: { kind: 'standard', labelTitle: 'Breadboard Kit', actionNote: 'Interactive MNA circuit sandbox with resistors & LEDs' },
  digital_multimeter: { kind: 'standard', labelTitle: 'Multimeter', actionNote: 'Reads nodal voltage, current, and resistance' },
  gel_electrophoresis: { kind: 'standard', labelTitle: 'Gel Tank', actionNote: 'UV agarose gel DNA electrophoresis tank' },
  spill_tray: { kind: 'standard', labelTitle: 'Spill Tray', actionNote: 'Containment tray for overflowing foam & drips' },
  safety_goggles: { kind: 'standard', labelTitle: 'Safety Goggles', actionNote: 'ANSI Z87.1 chemical splash eye protection' },
  fume_hood_sash: { kind: 'standard', labelTitle: 'Fume Hood Sash', actionNote: 'Containment sash for toxic gases & smoke' },
  fire_extinguisher: { kind: 'standard', labelTitle: 'CO₂ Extinguisher', actionNote: 'Class B/C solvent & electrical extinguisher' },
};

function parseCapacityFromId(id: string): number | undefined {
  const match = id.match(/_(\d+)$/);
  if (!match) return undefined;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

/**
 * Resolves the exact physical & visual behavior specification for any tool ID
 * in `src/engine/data/tools.json`.
 */
export function resolveToolBehavior(
  toolId: string,
  name?: string,
  itemModel?: string
): ToolBehaviorSpec {
  const exact = EXACT_SPECS[toolId];
  if (exact) {
    return {
      toolId,
      ...exact,
      labelTitle: exact.labelTitle ?? exact.bathLabel ?? name ?? toolId,
    };
  }

  // Fallback by itemModel if an unknown/custom tool ID is passed
  const lower = `${toolId} ${name ?? ''}`.toLowerCase();
  if (itemModel === 'wash_bottle') {
    if (lower.includes('ethanol')) {
      return { toolId, ...EXACT_SPECS['wash_bottle_ethanol']! };
    }
    if (lower.includes('acetone')) {
      return { toolId, ...EXACT_SPECS['wash_bottle_acetone']! };
    }
    return { toolId, ...EXACT_SPECS['wash_bottle_di']! };
  }
  if (itemModel === 'kipp_generator') {
    if (lower.includes('h2s')) return { toolId, ...EXACT_SPECS['kipp_generator_h2s']! };
    if (lower.includes('h2')) return { toolId, ...EXACT_SPECS['kipp_generator_h2']! };
    return { toolId, ...EXACT_SPECS['kipp_generator_co2']! };
  }
  if (itemModel === 'water_bath') {
    if (lower.includes('oil')) return { toolId, ...EXACT_SPECS['water_bath_oil_150']! };
    if (lower.includes('37') || lower.includes('enzyme')) {
      return { toolId, ...EXACT_SPECS['water_bath_enzyme_37']! };
    }
    if (lower.includes('boil') || lower.includes('95')) {
      return { toolId, ...EXACT_SPECS['water_bath_boiling_100']! };
    }
    return { toolId, ...EXACT_SPECS['water_bath']! };
  }
  if (itemModel === 'ice_bath') {
    if (lower.includes('cryo') || lower.includes('dry')) {
      return { toolId, ...EXACT_SPECS['ice_bath_cryo']! };
    }
    if (lower.includes('salt') || lower.includes('brine')) {
      return { toolId, ...EXACT_SPECS['ice_bath_salt']! };
    }
    return { toolId, ...EXACT_SPECS['ice_bath']! };
  }
  if (itemModel === 'test_tube_rack') {
    return { toolId, ...EXACT_SPECS['test_tube_rack_steel']! };
  }
  if (itemModel === 'gas_syringe') {
    return { toolId, ...EXACT_SPECS['gas_syringe_100']! };
  }
  if (itemModel === 'centrifuge') {
    return { toolId, ...EXACT_SPECS['centrifuge_mini']! };
  }
  if (itemModel === 'distillation_rig') {
    return { toolId, ...EXACT_SPECS['distillation_rig_simple']! };
  }
  if (itemModel === 'calorimeter_cup') {
    return { toolId, ...EXACT_SPECS['calorimeter_cup']! };
  }

  // Standard glassware vessel fallback (with parsed capacity)
  const cap = parseCapacityFromId(toolId);
  return {
    toolId,
    kind: 'standard',
    labelTitle: name ?? toolId,
    capacityMl: cap,
    actionNote: name ? `Interact with ${name}` : `Interact with ${toolId}`,
  };
}

/**
 * Returns strictly unique, strictly ascending step-volume presets (in mL)
 * scaled cleanly to any pipette capacity (micropipettes < 1 mL, 1 mL, 1.5 mL
 * Pasteur, 2 mL, 3 mL, 10 mL, 25 mL, 50 mL serological, etc.).
 */
export function getPipetteStepPresets(capMl: number, isGun = false): number[] {
  const cap = Number(
    Math.max(0.001, Number.isFinite(capMl) ? capMl : isGun ? 10.0 : 3.0).toFixed(4)
  );
  let raw: number[];
  if (cap < 1) {
    raw = [
      Number((cap * 0.1).toFixed(4)),
      Number((cap * 0.25).toFixed(4)),
      Number((cap * 0.5).toFixed(4)),
      cap,
    ];
  } else if (cap <= 1.2) {
    raw = [0.05, 0.25, 0.5, cap];
  } else if (cap <= 2.2) {
    raw = isGun ? [0.25, 0.5, 1.0, cap] : [0.05, 0.25, 0.5, cap];
  } else if (cap <= 5.0) {
    raw = [0.05, 0.5, 1.5, cap];
  } else if (cap <= 15.0) {
    raw = [0.5, 2.5, 5, cap];
  } else {
    raw = [1, 5, Number((cap * 0.5).toFixed(1)), cap];
  }

  const unique: number[] = [];
  for (const v of raw) {
    if (!Number.isFinite(v) || v <= 0 || v > cap + 1e-6) continue;
    const clamped = Math.min(v, cap);
    if (!unique.some((u) => Math.abs(u - clamped) < 1e-6)) {
      unique.push(clamped);
    }
  }
  if (!unique.some((u) => Math.abs(u - cap) < 1e-6)) {
    unique.push(cap);
  }
  unique.sort((a, b) => a - b);
  return unique;
}
