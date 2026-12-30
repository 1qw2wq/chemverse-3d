import { describe, expect, it } from 'vitest';
import {
  FARADAY_CONSTANT,
  calculateElectrolysisGasMoles,
  calculateFaradayMassG,
  calculateNernstVoltage,
  createDefaultElectroCellConfig,
  createElectroCellState,
  evaluateElectroCell,
  stepElectroCell,
} from '@/engine/electrochem/electrochemSolver';
import {
  DEFAULT_DNA_LADDER_BP,
  calculateDnaMigrationFraction,
  createDefaultGelConfig,
  evaluateColorimetricAssay,
  evaluateEnzymeKinetics,
  simulateGelElectrophoresis,
  simulateMichaelisMentenCurve,
} from '@/engine/biochem/biochemSolver';
import {
  createBreadboardNetlist,
  createElectrolysisNetlist,
  createGelTankNetlist,
  solveCircuitMNA,
} from '@/engine/circuits/mnaSolver';
import { getResistorColorBands } from '@/scene/electro-sandbox/ElectroBioTypes';
import type { CircuitNetlist } from '@/engine/types';

describe('Electrochemistry Solver (Nernst & Faraday)', () => {
  it('computes standard Daniell cell (Zn|Cu) E° = +1.1037 V', () => {
    const cfg = createDefaultElectroCellConfig({
      leftElectrode: 'Zn',
      rightElectrode: 'Cu',
      leftConcentrationM: 1.0,
      rightConcentrationM: 1.0,
      temperatureK: 298.15,
    });
    const res = evaluateElectroCell(cfg);
    expect(res.anodeId).toBe('Zn');
    expect(res.cathodeId).toBe('Cu');
    expect(res.electronsTransferredN).toBe(2);
    expect(res.e0CellV).toBeCloseTo(1.1037, 3);
    expect(res.nernstVoltageV).toBeCloseTo(1.1037, 3);
    expect(res.spontaneous).toBe(true);
    expect(res.electronDirection).toBe('left_to_right');
  });

  it('reverses anode/cathode automatically when electrodes are swapped', () => {
    const cfg = createDefaultElectroCellConfig({
      leftElectrode: 'Cu',
      rightElectrode: 'Ag',
      leftConcentrationM: 1.0,
      rightConcentrationM: 1.0,
    });
    const res = evaluateElectroCell(cfg);
    // Cu (0.3419) is anode, Ag (0.7996) is cathode, E° = 0.4577 V
    expect(res.anodeId).toBe('Cu');
    expect(res.cathodeId).toBe('Ag');
    expect(res.e0CellV).toBeCloseTo(0.4577, 3);
    expect(res.electronsTransferredN).toBe(2);
    expect(res.electronDirection).toBe('left_to_right');
  });

  it('matches Nernst equation for non-standard concentrations and temperature', () => {
    // Zn|Cu with [Zn2+] = 0.01 M, [Cu2+] = 1.0 M -> Q = 0.01 -> E increases by ~0.0592 V
    const cfg = createDefaultElectroCellConfig({
      leftElectrode: 'Zn',
      rightElectrode: 'Cu',
      leftConcentrationM: 0.01,
      rightConcentrationM: 1.0,
      temperatureK: 298.15,
    });
    const res = evaluateElectroCell(cfg);
    const expected = calculateNernstVoltage(1.1037, 2, 0.01, 298.15);
    expect(res.reactionQuotientQ).toBeCloseTo(0.01, 6);
    expect(res.nernstVoltageV).toBeCloseTo(expected, 4);
    expect(res.nernstVoltageV).toBeGreaterThan(1.15);

    // Higher temperature widens the Nernst shift for Q != 1
    const hot = evaluateElectroCell({ ...cfg, temperatureK: 348.15 });
    expect(hot.nernstVoltageV).toBeGreaterThan(res.nernstVoltageV);
  });

  it('stops current when salt bridge is removed (open circuit)', () => {
    const cfg = createDefaultElectroCellConfig({
      leftElectrode: 'Mg',
      rightElectrode: 'Cu',
      saltBridge: 'none',
    });
    const res = evaluateElectroCell(cfg);
    expect(res.currentA).toBe(0);
    expect(res.electronDirection).toBe('none');
    expect(res.internalResistanceOhm).toBeGreaterThan(1e8);
  });

  it('calculates exact Faraday plating mass, anode corrosion, and 2:1 H2:O2 gas moles', () => {
    // 1.5 A for 1000 s plating Cu (M=63.546, n=2)
    const expectedCuG = (1.5 * 1000 * 63.546) / (2 * FARADAY_CONSTANT);
    expect(calculateFaradayMassG(1.5, 1000, 63.546, 2)).toBeCloseTo(expectedCuG, 6);

    // Water electrolysis with inert Pt electrodes: H2 (n=2) vs O2 (n=4) -> exactly 2:1 molar ratio
    const h2 = calculateElectrolysisGasMoles(2.0, 500, 2);
    const o2 = calculateElectrolysisGasMoles(2.0, 500, 4);
    expect(h2 / o2).toBeCloseTo(2.0, 6);

    // Stepping an electrolytic Pt|Pt cell accumulates H2:O2 in 2:1 ratio
    let eState = createElectroCellState({
      mode: 'electrolytic',
      leftElectrode: 'Pt',
      rightElectrode: 'Pt',
      appliedVoltageV: 6.0,
      externalLoadOhm: 10,
      saltBridge: 'KCl',
    });
    eState = stepElectroCell(eState, 10, undefined, 10);
    expect(eState.cathodeGasMoles).toBeGreaterThan(0);
    expect(eState.anodeGasMoles).toBeGreaterThan(0);
    expect(eState.cathodeGasMoles / eState.anodeGasMoles).toBeCloseTo(2.0, 5);
  });

  it('accumulates cathode plating thickness and anode corrosion mass over steps', () => {
    let state = createElectroCellState({
      mode: 'galvanic',
      leftElectrode: 'Mg',
      rightElectrode: 'Cu',
      externalLoadOhm: 20,
    });
    for (let i = 0; i < 5; i++) {
      state = stepElectroCell(state, 1, undefined, 100);
    }
    expect(state.cathodePlatedMassG).toBeGreaterThan(0);
    expect(state.anodeCorrodedMassG).toBeGreaterThan(0);
    expect(state.cathodePlatingThicknessMm).toBeGreaterThan(0);
    expect(state.anodeCorrosionDepthMm).toBeGreaterThan(0);
    // Mg plates slower by mass than Cu due to lower molar mass (24.305 vs 63.546)
    expect(state.cathodePlatedMassG / state.anodeCorrodedMassG).toBeCloseTo(
      63.546 / 24.305,
      2
    );
  });

  it('evolves half-cell concentrations and Nernst voltage dynamically during stepping', () => {
    let state = createElectroCellState({
      mode: 'galvanic',
      leftElectrode: 'Zn',
      rightElectrode: 'Cu',
      leftConcentrationM: 1.0,
      rightConcentrationM: 1.0,
      halfCellVolumeMl: 250,
      externalLoadOhm: 15,
    });
    const initialE = state.telemetry.nernstVoltageV;
    // Pass identical configPatch (like useFrame does) to verify concentrations are NOT overwritten
    for (let i = 0; i < 40; i++) {
      state = stepElectroCell(state, 1, { ...state.config }, 1500);
    }
    expect(state.leftConcM).toBeGreaterThan(1.0);
    expect(state.rightConcM).toBeLessThan(1.0);
    expect(state.leftConcM).toBeLessThanOrEqual(5.0);
    expect(state.rightConcM).toBeGreaterThanOrEqual(0.005);
    expect(state.telemetry.nernstVoltageV).toBeLessThan(initialE);
  });
});

describe('Biochemistry Solver (Michaelis-Menten, Assays & Gel)', () => {
  it('follows Michaelis-Menten kinetics at [S] = Km and high [S]', () => {
    const atKm = evaluateEnzymeKinetics({
      enzymeId: 'catalase',
      substrateMm: 25, // Km for catalase = 25 mM
      temperatureC: 37,
      pH: 7.0,
    });
    expect(atKm.velocityMmPerMin).toBeCloseTo(atKm.apparentVmaxMmPerMin / 2, 4);
    expect(atKm.saturationFraction).toBeCloseTo(0.5, 4);

    const curve = simulateMichaelisMentenCurve(
      { enzymeId: 'amylase', temperatureC: 37, pH: 6.8 },
      500,
      20
    );
    expect(curve[0]!.velocityMmPerMin).toBe(0);
    expect(curve[curve.length - 1]!.velocityMmPerMin).toBeGreaterThan(65);
  });

  it('models competitive inhibition (higher Km, unchanged Vmax) vs non-competitive (lower Vmax, unchanged Km)', () => {
    const base = evaluateEnzymeKinetics({
      enzymeId: 'lactase',
      substrateMm: 18,
      temperatureC: 38,
      pH: 6.0,
    });
    const comp = evaluateEnzymeKinetics({
      enzymeId: 'lactase',
      substrateMm: 18,
      temperatureC: 38,
      pH: 6.0,
      competitiveInhibitorMm: 6.0, // = Ki -> Km doubles
    });
    expect(comp.apparentKmMm).toBeCloseTo(base.apparentKmMm * 2, 4);
    expect(comp.apparentVmaxMmPerMin).toBeCloseTo(base.apparentVmaxMmPerMin, 4);
    expect(comp.velocityMmPerMin).toBeLessThan(base.velocityMmPerMin);

    const nonComp = evaluateEnzymeKinetics({
      enzymeId: 'lactase',
      substrateMm: 18,
      temperatureC: 38,
      pH: 6.0,
      nonCompetitiveInhibitorMm: 9.0, // = Ki -> Vmax halves
    });
    expect(nonComp.apparentKmMm).toBeCloseTo(base.apparentKmMm, 4);
    expect(nonComp.apparentVmaxMmPerMin).toBeCloseTo(base.apparentVmaxMmPerMin * 0.5, 4);
    expect(nonComp.velocityMmPerMin).toBeCloseTo(base.velocityMmPerMin * 0.5, 4);
  });

  it('exhibits asymmetric temperature denaturation bell curve and pH optimum', () => {
    const cold = evaluateEnzymeKinetics({
      enzymeId: 'catalase',
      substrateMm: 50,
      temperatureC: 5,
      pH: 7.0,
    });
    const opt = evaluateEnzymeKinetics({
      enzymeId: 'catalase',
      substrateMm: 50,
      temperatureC: 37,
      pH: 7.0,
    });
    const denatured = evaluateEnzymeKinetics({
      enzymeId: 'catalase',
      substrateMm: 50,
      temperatureC: 78,
      pH: 7.0,
    });
    expect(opt.velocityMmPerMin).toBeGreaterThan(cold.velocityMmPerMin);
    expect(opt.velocityMmPerMin).toBeGreaterThan(denatured.velocityMmPerMin);
    expect(denatured.denaturationFraction).toBeGreaterThan(0.99);
    expect(denatured.velocityMmPerMin).toBe(0);

    const acidic = evaluateEnzymeKinetics({
      enzymeId: 'catalase',
      substrateMm: 50,
      temperatureC: 37,
      pH: 2.0,
    });
    expect(opt.phFactor).toBeCloseTo(1.0, 5);
    expect(acidic.phFactor).toBeLessThan(0.1);
  });

  it('produces gradual classic colorimetric assay transitions', () => {
    // Biuret: blue -> violet
    const biuret0 = evaluateColorimetricAssay({ assayId: 'biuret', analyteLevel: 1, temperatureC: 25, elapsedSec: 0 });
    const biuretEnd = evaluateColorimetricAssay({ assayId: 'biuret', analyteLevel: 1, temperatureC: 25, elapsedSec: 30 });
    expect(biuret0.positive).toBe(false);
    expect(biuret0.colorHex).toBe('#3b82f6');
    expect(biuretEnd.positive).toBe(true);
    expect(biuretEnd.colorHex).toBe('#6d28d9');

    // Benedict's: minimal at 25°C, brick-red at 90°C
    const benCold = evaluateColorimetricAssay({ assayId: 'benedicts', analyteLevel: 1, temperatureC: 25, elapsedSec: 30 });
    const benHot = evaluateColorimetricAssay({ assayId: 'benedicts', analyteLevel: 1, temperatureC: 90, elapsedSec: 40 });
    expect(benCold.progress).toBeLessThan(0.15);
    expect(benHot.progress).toBeGreaterThan(0.95);
    expect(benHot.colorHex).toBe('#b91c1c');

    // Lugol's starch: amber -> blue-black
    const lugol = evaluateColorimetricAssay({ assayId: 'lugols', analyteLevel: 1, temperatureC: 22, elapsedSec: 20 });
    expect(lugol.positive).toBe(true);
    expect(lugol.colorHex).toBe('#0b1024');

    // Sudan III lipid: biphasic top layer
    const sudan = evaluateColorimetricAssay({ assayId: 'sudan_iii', analyteLevel: 0.9, temperatureC: 22, elapsedSec: 15 });
    expect(sudan.positive).toBe(true);
    expect(sudan.topLayerFraction).toBeGreaterThan(0.2);
    expect(sudan.topLayerColorHex).toBeDefined();
  });

  it('migrates DNA fragments linearly with -log10(bp)', () => {
    const d100 = calculateDnaMigrationFraction(100, 110, 22, 1.2);
    const d1000 = calculateDnaMigrationFraction(1000, 110, 22, 1.2);
    const d10000 = calculateDnaMigrationFraction(10000, 110, 22, 1.2);

    expect(d100).toBeGreaterThan(d1000);
    expect(d1000).toBeGreaterThan(d10000);

    // Since log10(100)=2, log10(1000)=3, log10(10000)=4, spacing is strictly linear!
    const gapLow = d100 - d1000;
    const gapHigh = d1000 - d10000;
    expect(gapLow).toBeCloseTo(gapHigh, 4);

    // Higher agarose % slows migration
    const dense = calculateDnaMigrationFraction(500, 110, 22, 2.2);
    const loose = calculateDnaMigrationFraction(500, 110, 22, 0.8);
    expect(loose).toBeGreaterThan(dense);

    const gelRes = simulateGelElectrophoresis(createDefaultGelConfig());
    const ladderBands = gelRes.bands.filter((b) => b.laneId === 'lane-ladder');
    expect(ladderBands.length).toBe(DEFAULT_DNA_LADDER_BP.length);
  });
});

describe('MNA Circuit Solver (mathjs)', () => {
  it('solves an exact resistor voltage divider and parallel network', () => {
    const netlist: CircuitNetlist = {
      id: 'divider',
      name: 'Voltage Divider',
      groundNode: 'gnd',
      components: [
        { id: 'v1', kind: 'dc_source', label: '10V', nodeA: 'n_in', nodeB: 'gnd', voltageV: 10, resistanceOhm: 0 },
        { id: 'r1', kind: 'resistor', label: '100Ω', nodeA: 'n_in', nodeB: 'n_mid', resistanceOhm: 100 },
        { id: 'r2', kind: 'resistor', label: '300Ω', nodeA: 'n_mid', nodeB: 'gnd', resistanceOhm: 300 },
        { id: 'r3', kind: 'resistor', label: '300Ω', nodeA: 'n_mid', nodeB: 'gnd', resistanceOhm: 300 },
      ],
    };
    // R2 || R3 = 150 Ohm -> Vmid = 10 * 150 / (100 + 150) = 6.0 V
    // Total I = 10 / 250 = 40 mA
    const res = solveCircuitMNA(netlist);
    expect(res.converged).toBe(true);
    expect(res.nodeVoltages.n_mid).toBeCloseTo(6.0, 4);
    expect(res.branchCurrentsMa.r1).toBeCloseTo(40.0, 3);
    expect(res.branchCurrentsMa.r2).toBeCloseTo(20.0, 3);
    expect(res.branchCurrentsMa.r3).toBeCloseTo(20.0, 3);
  });

  it('lights an LED from a single Mg|Cu galvanic cell (2.71 V > 2.0 V Vf)', () => {
    const cellCfg = createDefaultElectroCellConfig({
      leftElectrode: 'Mg',
      rightElectrode: 'Cu',
      saltBridge: 'KCl',
    });
    const cellEval = evaluateElectroCell(cellCfg);
    expect(cellEval.openCircuitStackVoltageV).toBeCloseTo(2.7139, 3);

    const netlist = createBreadboardNetlist({
      powerMode: 'galvanic',
      dcSupplyVoltageV: 0,
      galvanicCellVoltageV: cellEval.openCircuitStackVoltageV,
      galvanicInternalResistanceOhm: cellEval.internalResistanceOhm,
      seriesResistorOhm: 47,
      potentiometerOhm: 0,
      switchClosed: true,
      ledForwardVoltageV: 2.0,
      ledMaxCurrentMa: 35,
      ledColorHex: '#22c55e',
    });
    const res = solveCircuitMNA(netlist);
    expect(res.leds.led_1?.conducting).toBe(true);
    expect(res.leds.led_1?.burnedOut).toBe(false);
    expect(res.leds.led_1?.brightness).toBeGreaterThan(0.4);
    expect(res.ammeterReadingsMa.ammeter_1).toBeGreaterThan(5);
  });

  it('keeps a 1.85 V LED OFF on 1× Zn|Cu (1.10 V), but lights it cleanly on 2× Zn|Cu (2.20 V) with 68 Ω', () => {
    const oneCell = evaluateElectroCell(
      createDefaultElectroCellConfig({
        leftElectrode: 'Zn',
        rightElectrode: 'Cu',
        seriesCellCount: 1,
        saltBridge: 'KCl',
      })
    );
    const oneRes = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'galvanic',
        dcSupplyVoltageV: 0,
        galvanicCellVoltageV: oneCell.openCircuitStackVoltageV,
        galvanicInternalResistanceOhm: oneCell.internalResistanceOhm,
        seriesResistorOhm: 68,
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 1.85,
        ledMaxCurrentMa: 35,
        ledColorHex: '#22c55e',
      })
    );
    expect(oneRes.leds.led_1?.conducting).toBe(false);
    expect(oneRes.leds.led_1?.brightness).toBe(0);

    const twoCell = evaluateElectroCell(
      createDefaultElectroCellConfig({
        leftElectrode: 'Zn',
        rightElectrode: 'Cu',
        seriesCellCount: 2,
        saltBridge: 'KCl',
      })
    );
    const twoRes = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'galvanic',
        dcSupplyVoltageV: 0,
        galvanicCellVoltageV: twoCell.openCircuitStackVoltageV,
        galvanicInternalResistanceOhm: twoCell.internalResistanceOhm,
        seriesResistorOhm: 68,
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 1.85,
        ledMaxCurrentMa: 35,
        ledColorHex: '#22c55e',
      })
    );
    expect(twoCell.openCircuitStackVoltageV).toBeCloseTo(2.2074, 3);
    expect(twoRes.leds.led_1?.conducting).toBe(true);
    expect(twoRes.leds.led_1?.burnedOut).toBe(false);
    expect(twoRes.leds.led_1?.brightness).toBeGreaterThan(0.15);
  });

  it('keeps a 2.0 V LED OFF on a single Zn|Cu cell (1.10 V), but lights it with 2 series cells (2.20 V)', () => {
    const oneCell = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'galvanic',
        dcSupplyVoltageV: 0,
        galvanicCellVoltageV: 1.1037,
        galvanicInternalResistanceOhm: 8,
        seriesResistorOhm: 47,
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 2.0,
        ledMaxCurrentMa: 35,
        ledColorHex: '#ef4444',
      })
    );
    expect(oneCell.leds.led_1?.conducting).toBe(false);
    expect(oneCell.leds.led_1?.brightness).toBe(0);

    const twoCells = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'galvanic',
        dcSupplyVoltageV: 0,
        galvanicCellVoltageV: 2.2074,
        galvanicInternalResistanceOhm: 16,
        seriesResistorOhm: 22,
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 1.8,
        ledMaxCurrentMa: 35,
        ledColorHex: '#ef4444',
      })
    );
    expect(twoCells.leds.led_1?.conducting).toBe(true);
    expect(twoCells.leds.led_1?.brightness).toBeGreaterThan(0.3);
  });

  it('turns circuit OFF when switch is open and dims LED when potentiometer rises', () => {
    const open = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'dc_supply',
        dcSupplyVoltageV: 5.0,
        galvanicCellVoltageV: 0,
        galvanicInternalResistanceOhm: 5,
        seriesResistorOhm: 220,
        potentiometerOhm: 0,
        switchClosed: false,
        ledForwardVoltageV: 2.0,
        ledMaxCurrentMa: 35,
        ledColorHex: '#38bdf8',
      })
    );
    expect(open.leds.led_1?.conducting).toBe(false);
    expect(Math.abs(open.ammeterReadingsMa.ammeter_1 ?? 0)).toBeLessThan(1e-3);

    const bright = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'dc_supply',
        dcSupplyVoltageV: 5.0,
        galvanicCellVoltageV: 0,
        galvanicInternalResistanceOhm: 5,
        seriesResistorOhm: 220,
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 2.0,
        ledMaxCurrentMa: 35,
        ledColorHex: '#38bdf8',
      })
    );
    const dim = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'dc_supply',
        dcSupplyVoltageV: 5.0,
        galvanicCellVoltageV: 0,
        galvanicInternalResistanceOhm: 5,
        seriesResistorOhm: 220,
        potentiometerOhm: 600,
        switchClosed: true,
        ledForwardVoltageV: 2.0,
        ledMaxCurrentMa: 35,
        ledColorHex: '#38bdf8',
      })
    );
    expect(bright.leds.led_1?.brightness ?? 0).toBeGreaterThan(dim.leds.led_1?.brightness ?? 0);
  });

  it('burns out LED on over-current (> maxCurrentMa) and opens the branch', () => {
    const overloaded = solveCircuitMNA(
      createBreadboardNetlist({
        powerMode: 'dc_supply',
        dcSupplyVoltageV: 12.0,
        galvanicCellVoltageV: 0,
        galvanicInternalResistanceOhm: 5,
        seriesResistorOhm: 10, // (12 - 2) / (10 + 12) = ~454 mA >> 35 mA!
        potentiometerOhm: 0,
        switchClosed: true,
        ledForwardVoltageV: 2.0,
        ledMaxCurrentMa: 35,
        ledColorHex: '#ef4444',
      })
    );
    expect(overloaded.leds.led_1?.burnedOut).toBe(true);
    expect(overloaded.leds.led_1?.conducting).toBe(false);
    expect(overloaded.leds.led_1?.brightness).toBe(0);
    expect(overloaded.burnedOutLedIds).toContain('led_1');
    expect(Math.abs(overloaded.ammeterReadingsMa.ammeter_1 ?? 0)).toBeLessThan(1e-3);
  });

  it('solves electrolytic cell back-EMF and gel tank current accurately', () => {
    const eRes = solveCircuitMNA(createElectrolysisNetlist(5.0, 1.229, 12, true));
    // Exact loop resistance: 12 Ω cell + 0.2 Ω PSU + 0.01 Ω ammeter + 0.001 Ω switch = 12.211 Ω
    expect(eRes.ammeterReadingsMa.ammeter_1).toBeCloseTo(((5.0 - 1.229) / 12.211) * 1000, 1);

    const gRes = solveCircuitMNA(createGelTankNetlist(110, 300, true));
    // Exact loop resistance: 300 Ω gel + 0.5 Ω PSU + 0.001 Ω switch = 300.501 Ω
    expect(gRes.branchCurrentsMa.gel_1).toBeCloseTo((110 / 300.501) * 1000, 1);
  });

  it('computes accurate 4-band resistor color codes', () => {
    // 220 Ohm = Red, Red, Brown, Gold
    expect(getResistorColorBands(220)).toEqual(['#dc2626', '#dc2626', '#78350f', '#d4a017']);
    // 1000 Ohm = Brown, Black, Red, Gold
    expect(getResistorColorBands(1000)).toEqual(['#78350f', '#111827', '#dc2626', '#d4a017']);
  });
});
