import { describe, expect, it, beforeEach } from 'vitest';
import {
  ALL_CURRICULUM_LABS,
  computePercentError,
  generateLabReportHtml,
  generateLabReportMarkdown,
  useCurriculumStore,
} from '@/store/curriculumStore';
import {
  BENCH_TOP_Y,
  HOTPLATE_TOP_HEIGHT,
  STAND_RING_HEIGHT_OFFSET,
  computeBalanceGrossMassG,
  getActiveVesselReactions,
  getAllowedDispenseModes,
  getVesselThermalStatus,
  resolveSafeBenchPos,
  useLabStore,
} from '@/store/labStore';
import toolsJson from '@/engine/data/tools.json';
import { useReplayStore } from '@/store/replayStore';
import {
  findTitrationEquivalence,
  useTelemetryStore,
} from '@/store/telemetryStore';

describe('ChemVerse 3D Curriculum Hub & Auto-Verification', () => {
  beforeEach(() => {
    useLabStore.getState().loadShowcaseBench();
    useReplayStore.getState().clearReplay();
    useTelemetryStore.getState().clearTelemetry();
  });

  it('starts empty on resetBench and auto-spawns exact setup on loadCourseSetup', () => {
    useLabStore.getState().resetBench();
    expect(useLabStore.getState().vessels.length).toBe(0);
    expect(useLabStore.getState().benchItems.length).toBe(0);
    expect(useLabStore.getState().selectedVesselId).toBeNull();
    expect(useLabStore.getState().hotplate.enabled).toBe(false);
    expect(useLabStore.getState().burner.enabled).toBe(false);
    expect(useLabStore.getState().burette.targetVesselId).toBeNull();

    useLabStore.getState().loadCourseSetup('ap-titration');
    expect(useLabStore.getState().vessels.some((v) => v.id === 'vessel-erlenmeyer-1')).toBe(true);
    expect(useLabStore.getState().burette.targetVesselId).toBe('vessel-erlenmeyer-1');
    expect(useLabStore.getState().hotplate.enabled).toBe(true);

    useLabStore.getState().loadCourseSetup('ap-galvanic-nernst');
    expect(useLabStore.getState().vessels.length).toBe(0);
    expect(useLabStore.getState().showElectroSandbox).toBe(true);
    expect(useLabStore.getState().sandbox.activeTab).toBe('electro');
  });

  it('stages physical bottle/pipette/spoon, spawns solid granules, detects live reactions, and clears completely', () => {
    const store = useLabStore.getState();
    store.resetBench();
    const beforeNonce = useLabStore.getState().clearVfxNonce;

    // Staging solid metal (zn) on empty table auto-spawns beaker & selects spoon mode
    store.stageReagentBottle('zn');
    let s = useLabStore.getState();
    expect(s.vessels.length).toBe(1);
    expect(s.stagedReagent?.toolMode).toBe('spoon');

    // Scooping spawns visible 3D solid granules inside beaker
    s.dispenseFromStaged(0.02);
    s = useLabStore.getState();
    expect(s.solidParticles.length).toBeGreaterThan(0);
    expect(s.stagedReagent?.scoopCount).toBe(1);

    // Explicitly switching aqueous salt (cuso4) to Spoon also spawns visible solid crystals
    const solidsBefore = s.solidParticles.length;
    s.stageReagentBottle('cuso4', 'spoon');
    useLabStore.getState().dispenseFromStaged(0.02);
    expect(useLabStore.getState().solidParticles.length).toBeGreaterThan(solidsBefore);

    // Adding reactive pair populates Live Reactions in Beaker
    const vid = s.vessels[0]!.id;
    s.addReagent(vid, 'hcl', 0.02);
    s.addReagent(vid, 'naoh', 0.02);
    const updatedVessel = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    const activeRxns = getActiveVesselReactions(updatedVessel);
    expect(activeRxns.length).toBeGreaterThan(0);
    expect(activeRxns[0]?.equation).toBeTruthy();

    // Indicator stages in pipette mode
    s.stageReagentBottle('phenolphthalein');
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('pipette');

    // 1-click Clear Table wipes EVERYTHING cleanly and increments clearVfxNonce
    useLabStore.getState().resetBench();
    const cleared = useLabStore.getState();
    expect(cleared.vessels.length).toBe(0);
    expect(cleared.benchItems.length).toBe(0);
    expect(cleared.stagedReagent).toBeNull();
    expect(cleared.solidParticles.length).toBe(0);
    expect(cleared.burette.visible).toBe(false);
    expect(cleared.hotplate.enabled).toBe(false);
    expect(cleared.clearVfxNonce).toBeGreaterThan(beforeNonce);
  });

  it('enforces mutually exclusive left drawers, unified workspace switching, and safe vessel removal guards', () => {
    const lab = useLabStore.getState();
    lab.resetBench();

    // Mutually exclusive left drawers
    lab.setInventoryOpen(true);
    expect(useLabStore.getState().inventoryOpen).toBe(true);
    expect(useLabStore.getState().curriculumOpen).toBe(false);
    expect(useLabStore.getState().activeLeftPanel).toBe('inventory');

    lab.setCurriculumOpen(true);
    expect(useLabStore.getState().curriculumOpen).toBe(true);
    expect(useLabStore.getState().inventoryOpen).toBe(false);
    expect(useLabStore.getState().activeLeftPanel).toBe('curriculum');

    // Unified 5-tab workspace switcher
    lab.selectWorkspace('electro');
    expect(useLabStore.getState().activeWorkspace).toBe('electro');
    expect(useLabStore.getState().showElectroSandbox).toBe(true);
    expect(useLabStore.getState().activeLeftPanel).toBe('none');

    lab.selectWorkspace('chem');
    expect(useLabStore.getState().activeWorkspace).toBe('chem');
    expect(useLabStore.getState().showElectroSandbox).toBe(false);

    // Safe negative/NaN guards & deleting target vessel mid-pour clears solids and staged bottle
    lab.stageReagentBottle('zn');
    const vid = useLabStore.getState().vessels[0]!.id;
    lab.dispenseFromStaged(0.02);
    const volBefore = useLabStore.getState().vessels[0]!.volumeMl;
    lab.addReagent(vid, 'hcl', -5);
    lab.addReagent(vid, 'hcl', Number.NaN);
    expect(useLabStore.getState().vessels[0]!.volumeMl).toBe(volBefore);

    lab.removeVessel(vid);
    expect(useLabStore.getState().vessels.length).toBe(0);
    expect(useLabStore.getState().solidParticles.length).toBe(0);
    expect(useLabStore.getState().stagedReagent).toBeNull();
  });

  it('prevents overlapping spawns / fume-hood wall clipping, blocks shattered vessels, and handles focusCameraOnPoint', () => {
    // Collision solver separates overlapping circle & avoids fume-hood wall x in [0.365, 0.465] when z < 0.24
    const separated = resolveSafeBenchPos(0.0, 0.1, 0.07, [{ x: 0.0, z: 0.1, r: 0.07 }], true);
    expect(Math.hypot(separated[0] - 0.0, separated[2] - 0.1)).toBeGreaterThanOrEqual(0.14);

    const clearOfWall = resolveSafeBenchPos(0.415, 0.05, 0.07, [], true);
    expect(clearOfWall[0] <= 0.365 || clearOfWall[0] >= 0.465).toBe(true);

    // Focus camera sets target and setCameraPreset clears it
    const lab = useLabStore.getState();
    lab.focusCameraOnPoint([-0.2, 0.88, 0.14], '250 mL Beaker', 0.5);
    expect(useLabStore.getState().cameraFocusTarget?.label).toBe('250 mL Beaker');
    lab.setCameraPreset('overview');
    expect(useLabStore.getState().cameraFocusTarget).toBeNull();

    // Shattered vessel blocks addReagent & mountVesselOnStand
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', 'Test Beaker', 100);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vid ? { ...v, volumeMl: 95, shattered: true } : v
      ),
    }));
    lab.addReagent(vid, 'hcl', 0.5);
    expect(useLabStore.getState().vessels.find((v) => v.id === vid)?.volumeMl).toBe(95);
    lab.mountVesselOnStand(vid);
    expect(useLabStore.getState().standMountedVesselId).toBeNull();
  });

  it('uses real MNA + Nernst solver so 2x Zn/Cu lights LED while 1x Zn/Cu stays off', () => {
    const lab = useLabStore.getState();
    lab.updateSandbox({
      anodeMetal: 'Zn',
      cathodeMetal: 'Cu',
      seriesCellCount: 2,
      saltBridge: 'KCl',
      powerMode: 'galvanic',
      ledForwardVoltageV: 1.85,
      resistorOhm: 68,
      potentiometerOhm: 0,
      switchClosed: true,
      ledBurnedOut: false,
    });
    const twoCell = useLabStore.getState().sandbox;
    expect(twoCell.cellVoltageV).toBeGreaterThan(2.0);
    expect(twoCell.ledBrightness).toBeGreaterThan(0.1);
    expect(twoCell.ledBurnedOut).toBe(false);

    lab.updateSandbox({ seriesCellCount: 1 });
    const oneCell = useLabStore.getState().sandbox;
    expect(oneCell.cellVoltageV).toBeLessThan(1.3);
    expect(oneCell.ledBrightness).toBe(0);
  });

  it('keeps stoichiometric H2O pour volume/moles exact, stops at capacityMl, spawns no blue plume, and manages multiple moveable bottles', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '400 mL Beaker', 400);
    lab.stageReagentBottle('h2o', 'pour');

    // Pour 3 pulses of 4.0 mL pure water
    lab.dispenseFromStaged();
    lab.dispenseFromStaged();
    lab.dispenseFromStaged();

    const vessel = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    const staged = useLabStore.getState().stagedReagent!;
    expect(staged.totalAddedMl).toBeCloseTo(12.0, 2);
    expect(vessel.volumeMl).toBeCloseTo(12.0, 2);
    // 12 mL H2O @ ~1.0 g/mL / 18.015 g/mol ≈ 0.666 mol
    expect(staged.totalAddedMol).toBeGreaterThan(0.65);
    expect(staged.totalAddedMol).toBeLessThan(0.68);
    // No copper-blue #1c7ca6 smudge in pure water
    expect(vessel.plumes.some((p) => p.colorHex === '#1c7ca6')).toBe(false);

    // Stopping cleanly at capacityMl without inflating counters
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === vid ? { ...v, volumeMl: 398.5 } : v
      ),
    }));
    const mlBefore = useLabStore.getState().stagedReagent!.totalAddedMl;
    lab.dispenseFromStaged();
    const vesselFull = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(vesselFull.volumeMl).toBe(400);
    expect(useLabStore.getState().stagedReagent!.totalAddedMl).toBeCloseTo(mlBefore + 1.5, 2);

    // Next pour is cleanly rejected without incrementing counters
    lab.dispenseFromStaged();
    expect(useLabStore.getState().stagedReagent!.totalAddedMl).toBeCloseTo(mlBefore + 1.5, 2);

    // Multi-bottle staging & movement
    lab.stageReagentBottle('ethanol', 'pour');
    lab.stageReagentBottle('hcl', 'pour');
    const bottles = useLabStore.getState().stagedReagents;
    expect(bottles.length).toBe(3);

    // All 3 bottles occupy distinct non-overlapping positions
    for (let i = 0; i < bottles.length; i++) {
      for (let j = i + 1; j < bottles.length; j++) {
        const a = bottles[i]!;
        const b = bottles[j]!;
        expect(Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])).toBeGreaterThan(0.09);
      }
    }

    // Move ethanol bottle cleanly & dismiss only ethanol bottle
    const etoh = bottles[1]!;
    lab.moveStagedBottle(etoh.id, [-0.95, 0.78, 0.28]);
    const moved = useLabStore.getState().stagedReagents.find((b) => b.id === etoh.id)!;
    expect(moved.position[0]).toBeLessThan(-0.7);
    lab.dismissStagedBottle(etoh.id);
    expect(useLabStore.getState().stagedReagents.length).toBe(2);
    expect(useLabStore.getState().stagedReagents.some((b) => b.id === etoh.id)).toBe(false);
  });

  it('contains all 13 guided practicals across AP (5), IB SL/HL (4), and A-Level (4)', () => {
    expect(ALL_CURRICULUM_LABS.length).toBe(13);
    const ap = ALL_CURRICULUM_LABS.filter((l) => l.board === 'AP');
    const ib = ALL_CURRICULUM_LABS.filter(
      (l) => l.board === 'IB_SL' || l.board === 'IB_HL'
    );
    const aLevel = ALL_CURRICULUM_LABS.filter((l) => l.board === 'A_LEVEL');
    expect(ap.length).toBe(5);
    expect(ib.length).toBe(4);
    expect(aLevel.length).toBe(4);
  });

  it('passes full end-to-end auto-verification for AP Lab: ap-titration', () => {
    const lab = useLabStore.getState();
    lab.addReagent('vessel-erlenmeyer-1', 'hcl', 0.012);
    lab.addReagent('vessel-erlenmeyer-1', 'phenolphthalein', 0.0003);
    lab.updateVesselParam('vessel-erlenmeyer-1', { stirRpm: 450 });
    lab.addReagent('vessel-erlenmeyer-1', 'naoh', 0.012);
    // Ensure stoichiometric endpoint pH inside [6.8, 10.5]
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) =>
        v.id === 'vessel-erlenmeyer-1' ? { ...v, pH: 8.4 } : v
      ),
    }));

    const replay = useReplayStore.getState();
    replay.startRecording('Titration start');
    replay.pushLiveSample('Endpoint reached');
    replay.stopRecording();

    const results = useCurriculumStore.getState().evaluateLabById('ap-titration', {
      vessels: useLabStore.getState().vessels,
      circuitLedLit: false,
      replayCaptured: useReplayStore.getState().keyframes.length >= 2,
    });

    expect(results.length).toBeGreaterThanOrEqual(5);
    expect(results.every((r) => r.passed)).toBe(true);
  });

  it('passes full end-to-end auto-verification for IB SL Lab: ib-sl-molar-volume-h2', () => {
    const lab = useLabStore.getState();
    lab.addReagent('vessel-beaker-precip', 'hcl', 0.04);
    lab.addReagent('vessel-beaker-precip', 'mg', 0.01);

    const results = useCurriculumStore
      .getState()
      .evaluateLabById('ib-sl-molar-volume-h2', {
        vessels: useLabStore.getState().vessels,
        circuitLedLit: false,
        replayCaptured: false,
      });

    expect(results.length).toBe(3);
    expect(results.every((r) => r.passed)).toBe(true);
  });

  it('passes full end-to-end auto-verification for A-Level Lab: al-displacement-enthalpy', () => {
    const lab = useLabStore.getState();
    lab.addReagent('vessel-beaker-precip', 'cuso4', 0.03);
    lab.addReagent('vessel-beaker-precip', 'zn', 0.03);
    lab.updateVesselParam('vessel-beaker-precip', { stirRpm: 240 });

    const results = useCurriculumStore
      .getState()
      .evaluateLabById('al-displacement-enthalpy', {
        vessels: useLabStore.getState().vessels,
        circuitLedLit: false,
        replayCaptured: false,
      });

    expect(results.length).toBe(4);
    expect(results.every((r) => r.passed)).toBe(true);
  });

  it('computes percent error accurately and exports valid Markdown & HTML reports', () => {
    expect(computePercentError(7.35, 7.0)).toBeCloseTo(5.0, 2);
    expect(computePercentError(-55.0, -57.3)).toBeCloseTo(4.01, 2);

    const apLab = ALL_CURRICULUM_LABS.find((l) => l.id === 'ap-titration')!;
    const mockResults = apLab.steps.map((s) => ({
      stepId: s.id,
      passed: true,
      detail: 'verified',
    }));

    const md = generateLabReportMarkdown(apLab, mockResults, 7.2, 'Pale pink endpoint observed.');
    expect(md).toContain('# AP-LAB-14');
    expect(md).toContain('Percent Error');
    expect(md).toContain('Pale pink endpoint observed.');

    const html = generateLabReportHtml(apLab, mockResults, 7.2, 'Clean titration curve.');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('PASS');
    expect(html).toContain('Clean titration curve.');
  });

  it('detects titration 1st-derivative equivalence point accurately', () => {
    const points = [
      { t: 0, vesselId: 'v1', temperatureC: 22, pressureKpa: 101.3, pH: 1.5, volumeMl: 100, reactionRate: 0, titrationBaseMl: 0, absorbanceAu: 0, gasEvolvedMl: 0, conductivityMsCm: 10, voltageV: 0, currentMa: 0, powerMw: 0, speciesConcM: {} },
      { t: 1, vesselId: 'v1', temperatureC: 22.5, pressureKpa: 101.3, pH: 2.1, volumeMl: 110, reactionRate: 0, titrationBaseMl: 10, absorbanceAu: 0, gasEvolvedMl: 0, conductivityMsCm: 7, voltageV: 0, currentMa: 0, powerMw: 0, speciesConcM: {} },
      { t: 2, vesselId: 'v1', temperatureC: 23.0, pressureKpa: 101.3, pH: 2.8, volumeMl: 120, reactionRate: 0, titrationBaseMl: 20, absorbanceAu: 0, gasEvolvedMl: 0, conductivityMsCm: 4, voltageV: 0, currentMa: 0, powerMw: 0, speciesConcM: {} },
      { t: 3, vesselId: 'v1', temperatureC: 24.5, pressureKpa: 101.3, pH: 10.6, volumeMl: 125, reactionRate: 0, titrationBaseMl: 25, absorbanceAu: 0.2, gasEvolvedMl: 0, conductivityMsCm: 5, voltageV: 0, currentMa: 0, powerMw: 0, speciesConcM: {} },
      { t: 4, vesselId: 'v1', temperatureC: 24.6, pressureKpa: 101.3, pH: 12.1, volumeMl: 135, reactionRate: 0, titrationBaseMl: 35, absorbanceAu: 0.3, gasEvolvedMl: 0, conductivityMsCm: 12, voltageV: 0, currentMa: 0, powerMw: 0, speciesConcM: {} },
    ];

    const eq = findTitrationEquivalence(points);
    expect(eq).not.toBeNull();
    expect(eq?.volumeMl).toBe(25);
    expect(eq?.pH).toBe(10.6);
  });

  it('enriches all 13 labs with micro-animation, balanced equation, key equations, exam points, and recommended plots', () => {
    for (const lab of ALL_CURRICULUM_LABS) {
      expect(lab.animationType, `${lab.id} missing animationType`).toBeTruthy();
      expect(lab.balancedEquation, `${lab.id} missing balancedEquation`).toBeTruthy();
      expect(lab.keyEquations?.length ?? 0, `${lab.id} missing keyEquations`).toBeGreaterThanOrEqual(3);
      expect(lab.examKeyPoints?.length ?? 0, `${lab.id} missing examKeyPoints`).toBeGreaterThanOrEqual(3);
      expect(lab.recommendedPlots?.length ?? 0, `${lab.id} missing recommendedPlots`).toBeGreaterThanOrEqual(1);
    }
  });

  it('records telemetry continuously and supports adding custom plots AFTER an experiment finishes', () => {
    const lab = useLabStore.getState();
    const vessel = lab.vessels[0]!;
    const tel = useTelemetryStore.getState();

    // Record several points while TelemetryDock is CLOSED
    expect(lab.telemetryOpen).toBe(false);
    tel.recordSample(0.0, { ...vessel, temperatureK: 295.15, pH: 2.0 });
    tel.recordSample(0.5, { ...vessel, temperatureK: 298.65, pH: 4.5 });
    tel.recordSample(1.0, { ...vessel, temperatureK: 303.15, pH: 8.6 });

    expect(useTelemetryStore.getState().points.length).toBe(3);

    // Add a custom plot AFTER recording finishes
    const plotId = useTelemetryStore.getState().addPlot({
      title: 'Post-Experiment Temp vs Time',
      xKey: 't',
      yKeys: ['temperatureC', 'pH'],
      showDerivative: true,
      source: 'user',
    });

    const state = useTelemetryStore.getState();
    expect(state.plots.some((p) => p.id === plotId && p.source === 'user')).toBe(true);
    expect(state.exportCsv()).toContain('absorbance_AU,gas_mL,conductivity_mS_cm');

    // Load exam curriculum plots while keeping user plots intact
    const apTit = ALL_CURRICULUM_LABS.find((l) => l.id === 'ap-titration')!;
    state.loadCurriculumPlots(apTit.id, apTit.recommendedPlots ?? []);
    const after = useTelemetryStore.getState();
    expect(after.plots.some((p) => p.source === 'user')).toBe(true);
    expect(after.plots.some((p) => p.source === 'curriculum')).toBe(true);
  });

  it('simulates continuous thermal physics (Hotplate, Burner, Lighter, Newton cooling, boiling plateau) with no instant temp jump', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    lab.addReagent(vid, 'h2o', 5.55, undefined, 100); // 100 mL water @ 22 °C (295.15 K)

    // Adjusting hotplate dial alone must NOT instantaneously jump vessel temperature
    lab.setHotplate({ targetTempK: 533.15, enabled: true });
    expect(useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK).toBeCloseTo(295.15, 2);

    // Placing vessel on hotplate heats smoothly over advancePlumes ticks (hotplate warms from room temp too!)
    lab.placeVesselOnHotplate(vid);
    const startTemp = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    for (let i = 0; i < 160; i++) {
      useLabStore.getState().advancePlumes(0.05); // 8.0 simulated seconds
    }
    const heatedOnPlate = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    expect(heatedOnPlate).toBeGreaterThan(startTemp + 4.0);
    expect(heatedOnPlate).toBeLessThan(373.2);

    // Moving vessel off heat cools smoothly toward ambient 295.15 K via Newton's Law of Cooling
    lab.moveVesselOffHeat(vid);
    const tempBeforeCool = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    const coolStatus = getVesselThermalStatus(
      useLabStore.getState().vessels.find((v) => v.id === vid)!,
      useLabStore.getState()
    );
    expect(coolStatus.source).toBe('ambient');
    expect(coolStatus.rateCPerSec).toBeLessThan(0);
    for (let i = 0; i < 120; i++) {
      useLabStore.getState().advancePlumes(0.05); // 6.0 simulated seconds
    }
    const cooledTemp = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    expect(cooledTemp).toBeLessThan(tempBeforeCool);
    expect(cooledTemp).toBeGreaterThan(295.1);

    // Bunsen burner blue flame heats open water to its 373.15 K (100 °C) boiling plateau and emits steam
    lab.setBurner({ gasFlow: 1.0, airCollarOpen: 1.0 });
    lab.placeVesselOverBurner(vid);
    for (let i = 0; i < 1200; i++) {
      useLabStore.getState().advancePlumes(0.05); // 60 simulated seconds
    }
    const boilingVessel = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(boilingVessel.temperatureK).toBeCloseTo(373.15, 1);
    expect(boilingVessel.smokeEmissions.some((e) => e.gasId === 'h2o_steam')).toBe(true);

    // Portable hand lighter raises temperature on a cool vessel
    lab.moveVesselOffHeat(vid);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === vid ? { ...v, temperatureK: 295.15 } : v)),
    }));
    lab.setLighter({ enabled: true, targetVesselId: vid, flamePower: 0.9 });
    for (let i = 0; i < 120; i++) {
      useLabStore.getState().advancePlumes(0.05); // 6.0 simulated seconds
    }
    const lighterTemp = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    expect(lighterTemp).toBeGreaterThan(296.5);
  });

  it('reproduces Na + H2SO4 live exothermic reaction sync, H2 gas emission, and aqueous water solvent', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '400 mL Beaker', 400);

    // Pour aqueous H2SO4 from dispenser bottle (must automatically add water solvent too)
    lab.stageReagentBottle('h2so4', 'pour');
    for (let i = 0; i < 6; i++) lab.dispenseFromStaged(); // 24 mL aqueous H2SO4

    const afterAcid = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(afterAcid.contents['h2so4']).toBeGreaterThan(0.01);
    expect(afterAcid.contents['h2o']).toBeGreaterThan(0.5);

    // Scoop solid Na metal into H2SO4
    lab.stageReagentBottle('na', 'spoon');
    lab.dispenseFromStaged(0.02);

    // Advance simulation 2 seconds
    for (let i = 0; i < 40; i++) {
      useLabStore.getState().advancePlumes(0.05);
    }

    const reacted = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    const rxns = getActiveVesselReactions(reacted);
    expect(rxns.length).toBeGreaterThanOrEqual(1);
    expect(rxns.some((r) => /na/i.test(r.ruleId) && /h2so4/i.test(r.ruleId))).toBe(true);
    expect(reacted.temperatureK).toBeGreaterThan(296.15);
    expect(reacted.smokeEmissions.some((em) => em.gasId === 'h2')).toBe(true);
  });

  it('converges liquid colors smoothly via Beer-Lambert optics and simulates 3D vortex crystals and precipitate flocs', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    lab.addReagent(vid, 'h2o', 5.55, undefined, 100);
    lab.addReagent(vid, 'phenolphthalein', 0.0004, undefined, 0.2);
    lab.addReagent(vid, 'hcl', 0.01, undefined, 10);

    // Acidic phenolphthalein stays clear
    for (let i = 0; i < 60; i++) useLabStore.getState().advancePlumes(0.05);
    const acidColor = useLabStore.getState().vessels.find((v) => v.id === vid)!.baseColorHex.toLowerCase();
    expect(acidColor).toMatch(/^#e[0-9a-f]e[0-9a-f]f[0-9a-f]$/);

    // Adding excess NaOH must NOT snap instantaneously at t=0, and converges smoothly to magenta by t=3s
    lab.addReagent(vid, 'naoh', 0.025, undefined, 25);
    const atT0 = useLabStore.getState().vessels.find((v) => v.id === vid)!.baseColorHex.toLowerCase();
    expect(atT0).toBe(acidColor); // zero instant bulk snap!
    for (let i = 0; i < 80; i++) useLabStore.getState().advancePlumes(0.05); // 4 s
    const baseHex = useLabStore.getState().vessels.find((v) => v.id === vid)!.baseColorHex.toLowerCase();
    const rBase = parseInt(baseHex.slice(1, 3), 16);
    const gBase = parseInt(baseHex.slice(3, 5), 16);
    expect(rBase).toBeGreaterThan(gBase + 40); // unmistakable pink-magenta!

    // Re-acidifying with excess HCl smoothly turns solution clear again
    lab.addReagent(vid, 'hcl', 0.03, undefined, 30);
    for (let i = 0; i < 100; i++) useLabStore.getState().advancePlumes(0.05);
    const reAcid = useLabStore.getState().vessels.find((v) => v.id === vid)!.baseColorHex.toLowerCase();
    const rAcid = parseInt(reAcid.slice(1, 3), 16);
    const gAcid = parseInt(reAcid.slice(3, 5), 16);
    expect(Math.abs(rAcid - gAcid)).toBeLessThan(25);

    // Pb(NO3)2 + KI spawns swirling golden precipitate micro-flocs
    lab.resetBench();
    const pVid = lab.spawnVessel('beaker', 'Precip Beaker', 250);
    lab.addReagent(pVid, 'h2o', 4.0, undefined, 72);
    lab.addReagent(pVid, 'pb_no3_2', 0.01, undefined, 10);
    lab.addReagent(pVid, 'ki', 0.02, undefined, 10);
    const flocs = useLabStore.getState().solidParticles.filter((p) => p.vesselId === pVid && p.kind === 'floc');
    expect(flocs.length).toBeGreaterThanOrEqual(20);

    // Scooped CuSO4 crystals swirl in Rankine vortex and turn water sapphire blue smoothly
    lab.resetBench();
    const cVid = lab.spawnVessel('beaker', 'CuSO4 Beaker', 250);
    lab.addReagent(cVid, 'h2o', 5.55, undefined, 100);
    lab.updateVesselParam(cVid, { stirRpm: 600 });
    lab.stageReagentBottle('cuso4', 'spoon');
    useLabStore.getState().dispenseFromStaged(0.05);
    const cuso4Crystal = useLabStore.getState().solidParticles.find((p) => p.vesselId === cVid && p.reagentId === 'cuso4');
    expect(cuso4Crystal?.kind).toBe('crystal');
    expect(cuso4Crystal?.vel.length).toBe(3);
    const posBefore = [...cuso4Crystal!.localPos];
    for (let i = 0; i < 60; i++) useLabStore.getState().advancePlumes(0.05);
    const cuso4After = useLabStore.getState().solidParticles.find((p) => p.id === cuso4Crystal!.id);
    if (cuso4After) {
      expect(cuso4After.localPos[1]).toBeLessThan(posBefore[1]!);
    }
    const blueHex = useLabStore.getState().vessels.find((v) => v.id === cVid)!.baseColorHex.toLowerCase();
    const rBlue = parseInt(blueHex.slice(1, 3), 16);
    const bBlue = parseInt(blueHex.slice(5, 7), 16);
    expect(bBlue).toBeGreaterThan(rBlue + 30); // authentic Beer-Lambert sapphire-cyan blue!
  });

  it('simulates realistic thermometer immersion/thermal lag, hotplate ramp/residual heat, and boiling evaporation', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    lab.addReagent(vid, 'h2o', 5.55, undefined, 100);
    // Warm water to 90 °C (363.15 K)
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === vid ? { ...v, temperatureK: 363.15 } : v)),
    }));

    // Attach thermometer dipped in liquid: climbs smoothly with thermal lag toward 90 °C
    lab.moveThermometer([0, 0.85, 0.14], vid);
    const tStart = useLabStore.getState().probes.thermometerTempK;
    useLabStore.getState().advancePlumes(0.05);
    const tAfterOne = useLabStore.getState().probes.thermometerTempK;
    expect(useLabStore.getState().probes.thermometerMedium).toBe('liquid');
    expect(tAfterOne).toBeGreaterThan(tStart);
    expect(tAfterOne).toBeLessThan(360); // lagged, NOT instant jump!
    for (let i = 0; i < 200; i++) useLabStore.getState().advancePlumes(0.05); // 10 s
    expect(useLabStore.getState().probes.thermometerTempK).toBeGreaterThan(356);

    // Lift thermometer out of liquid: switches to 'vapor' and drops well below 90 °C
    useLabStore.getState().setThermometerImmersed(false);
    for (let i = 0; i < 300; i++) useLabStore.getState().advancePlumes(0.05); // 15 s
    const lifted = useLabStore.getState().probes;
    expect(lifted.thermometerMedium).toBe('vapor');
    expect(lifted.thermometerTempK).toBeLessThan(335); // ~59°C steam vapor, ~30°C below 90°C water!

    // Thermometer on an EMPTY beaker reads near ambient room air (~22 °C)
    lab.resetBench();
    const emptyVid = lab.spawnVessel('beaker', 'Empty Beaker', 250);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === emptyVid ? { ...v, temperatureK: 350 } : v)),
    }));
    lab.moveThermometer([0, 0.85, 0.14], emptyVid);
    for (let i = 0; i < 120; i++) useLabStore.getState().advancePlumes(0.05);
    expect(useLabStore.getState().probes.thermometerMedium).toBe('vapor');
    expect(useLabStore.getState().probes.thermometerTempK).toBeLessThan(308);

    // Hotplate currentTempK ramps smoothly when turned ON and retains residual heat when OFF
    lab.resetBench();
    expect(useLabStore.getState().hotplate.currentTempK).toBeCloseTo(295.15, 1);
    lab.setHotplate({ enabled: true, targetTempK: 523.15 });
    for (let i = 0; i < 60; i++) useLabStore.getState().advancePlumes(0.05); // 3 s
    const ramping = useLabStore.getState().hotplate.currentTempK;
    expect(ramping).toBeGreaterThan(340);
    expect(ramping).toBeLessThan(520);
    lab.setHotplate({ enabled: false });
    for (let i = 0; i < 20; i++) useLabStore.getState().advancePlumes(0.05); // 1 s off
    const cooling = useLabStore.getState().hotplate.currentTempK;
    expect(cooling).toBeLessThan(ramping);
    expect(cooling).toBeGreaterThan(330); // retains residual heat!

    // Boiling water loses volumeMl via latent heat evaporation
    const bVid = lab.spawnVessel('beaker', 'Boil Beaker', 250);
    lab.addReagent(bVid, 'h2o', 5.55, undefined, 100);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === bVid ? { ...v, temperatureK: 373.15 } : v)),
    }));
    lab.setBurner({ gasFlow: 1.0, airCollarOpen: 1.0 });
    lab.placeVesselOverBurner(bVid);
    for (let i = 0; i < 200; i++) useLabStore.getState().advancePlumes(0.05); // 10 s boiling
    expect(useLabStore.getState().vessels.find((v) => v.id === bVid)!.volumeMl).toBeLessThan(98);
  });

  it('simulates real particle physics: crystals sink unstirred, no clumping, dense PbI2 micro-flocs, distinct darting Na globules', () => {
    const lab = useLabStore.getState();

    // 1) CuSO4 crystals sink to the floor with stirRpm === 0 (no mid-water hovering)
    lab.resetBench();
    const cVid = lab.spawnVessel('beaker', 'CuSO4 Beaker', 250);
    lab.addReagent(cVid, 'h2o', 5.55, undefined, 100);
    lab.stageReagentBottle('cuso4', 'spoon');
    useLabStore.getState().dispenseFromStaged(0.05);
    expect(
      useLabStore.getState().solidParticles.filter((p) => p.vesselId === cVid && p.kind === 'crystal').length
    ).toBeGreaterThan(3);
    for (let i = 0; i < 120; i++) useLabStore.getState().advancePlumes(0.05); // 6 s
    const crystals = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === cVid && p.kind === 'crystal');
    for (const c of crystals) {
      expect(c.localPos[1]).toBeLessThan(0.2); // rests on/near the floor
    }
    // Soft-sphere separation: no two crystals overlap
    for (let i = 0; i < crystals.length; i++) {
      for (let j = i + 1; j < crystals.length; j++) {
        const a = crystals[i]!;
        const b = crystals[j]!;
        const d = Math.hypot(
          a.localPos[0] - b.localPos[0],
          a.localPos[1] - b.localPos[1],
          a.localPos[2] - b.localPos[2]
        );
        expect(d).toBeGreaterThan(0.02);
      }
    }

    // 2) Pb(NO3)2 + KI spawns 90-140 ultra-fine micro-flocs spread through 3D volume
    lab.resetBench();
    const pVid = lab.spawnVessel('beaker', 'Precip Beaker', 250);
    lab.addReagent(pVid, 'h2o', 4.0, undefined, 72);
    lab.addReagent(pVid, 'pb_no3_2', 0.01, undefined, 10);
    lab.addReagent(pVid, 'ki', 0.02, undefined, 10);
    const flocs = useLabStore.getState().solidParticles.filter((p) => p.vesselId === pVid && p.kind === 'floc');
    expect(flocs.length).toBeGreaterThanOrEqual(90);
    expect(flocs.length).toBeLessThanOrEqual(140);
    const ys = flocs.map((f) => f.localPos[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.4);
    for (const f of flocs) expect(f.size).toBeLessThan(0.55);

    // 3) Na scoop spawns 3-6 distinct globules that dart independently and never overlap
    lab.resetBench();
    const nVid = lab.spawnVessel('beaker', 'Na Beaker', 400);
    lab.addReagent(nVid, 'h2o', 11.1, undefined, 200);
    lab.stageReagentBottle('na', 'spoon');
    useLabStore.getState().dispenseFromStaged(0.04);
    const globules = () =>
      useLabStore.getState().solidParticles.filter((p) => p.vesselId === nVid && p.floating);
    expect(globules().length).toBeGreaterThanOrEqual(3);
    expect(globules().length).toBeLessThanOrEqual(6);
    const sizes = new Set(globules().map((g) => g.size.toFixed(2)));
    expect(sizes.size).toBeGreaterThan(1); // varied natural sizes
    for (let i = 0; i < 60; i++) useLabStore.getState().advancePlumes(0.05); // 3 s
    const gs = globules();
    expect(gs.length).toBeGreaterThanOrEqual(3);
    let maxR = 0;
    for (const g of gs) maxR = Math.max(maxR, Math.hypot(g.localPos[0], g.localPos[2]));
    expect(maxR).toBeLessThanOrEqual(0.87);
    for (let i = 0; i < gs.length; i++) {
      for (let j = i + 1; j < gs.length; j++) {
        const a = gs[i]!;
        const b = gs[j]!;
        const d = Math.hypot(a.localPos[0] - b.localPos[0], a.localPos[2] - b.localPos[2]);
        expect(d).toBeGreaterThan(0.03);
      }
    }
  });

  it('hits textbook exact equivalence at 25.00 mL for setupTitrationBench(strong_acid)', () => {
    const lab = useLabStore.getState();
    lab.setupTitrationBench('strong_acid');

    // Deliver 24.5 mL of 0.10 M NaOH into 25.0 mL of 0.10 M HCl
    for (let i = 0; i < 24; i++) useLabStore.getState().dispenseBuretteDrop(1.0);
    for (let i = 0; i < 10; i++) useLabStore.getState().dispenseBuretteDrop(0.05);

    const beforeEq = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    expect(useLabStore.getState().burette.deliveredMl).toBeCloseTo(24.5, 2);
    expect(beforeEq.pH).toBeLessThan(4.0);

    // Cross equivalence to 25.5 mL -> sharp jump to pH > 10!
    useLabStore.getState().dispenseBuretteDrop(1.0);
    const afterEq = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    expect(useLabStore.getState().burette.deliveredMl).toBeCloseTo(25.5, 2);
    expect(afterEq.pH).toBeGreaterThan(10.0);

    // Telemetry recorded explicit (deliveredMl, pH) S-curve points
    const pts = useTelemetryStore.getState().points;
    expect(pts.length).toBeGreaterThan(10);
    expect(pts[pts.length - 1]!.titrationBaseMl).toBeCloseTo(25.5, 1);
  });

  it('supports all 5 new interactive tools (pH meter, conductivity meter, vortex mixer, heating mantle, vacuum pump)', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    lab.addReagent(vid, 'h2o', 5.55, undefined, 100);
    lab.addReagent(vid, 'hcl', 0.05, undefined, 10);

    // 1) Digital Benchtop pH Meter
    const phId = lab.spawnBenchItem({ id: 'ph_meter_console', name: 'Digital Benchtop pH Meter', category: 'probes', itemModel: 'ph_meter_console' });
    lab.interactBenchItem(phId);
    const phItem = useLabStore.getState().benchItems.find((b) => b.id === phId)!;
    expect(phItem.active).toBe(true);
    expect(phItem.statusText).toContain('pH');
    expect(phItem.statusText).toContain('mV');

    // 2) Conductivity Meter (HCl strong acid => high conductivity)
    const condId = lab.spawnBenchItem({ id: 'conductivity_meter', name: 'Conductivity Meter', category: 'probes', itemModel: 'conductivity_meter' });
    lab.interactBenchItem(condId);
    const condItem = useLabStore.getState().benchItems.find((b) => b.id === condId)!;
    expect(condItem.numericValue).toBeGreaterThan(20);
    expect(condItem.statusText).toContain('Strong');

    // 3) Vortex Mixer boosts stir RPM to max
    const vId = lab.spawnBenchItem({ id: 'vortex_mixer', name: 'Laboratory Vortex Mixer', category: 'heating', itemModel: 'vortex_mixer' });
    lab.interactBenchItem(vId);
    expect(useLabStore.getState().vessels.find((v) => v.id === vid)!.stirRpm).toBe(1200);
    expect(useLabStore.getState().benchItems.find((b) => b.id === vId)!.statusText).toContain('2800 RPM');

    // 4) Heating Mantle raises temperature when vessel sits within 0.14 m
    const mId = lab.spawnBenchItem({ id: 'heating_mantle', name: 'Reflux Heating Mantle', category: 'heating', itemModel: 'heating_mantle' });
    lab.interactBenchItem(mId);
    const mPos = useLabStore.getState().benchItems.find((b) => b.id === mId)!.position;
    useLabStore.getState().moveVessel(vid, [mPos[0], mPos[1], mPos[2]]);
    const tBefore = useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK;
    for (let i = 0; i < 100; i++) useLabStore.getState().advancePlumes(0.05);
    expect(useLabStore.getState().vessels.find((v) => v.id === vid)!.temperatureK).toBeGreaterThan(tBefore + 2.0);

    // 5) Vacuum Pump filters out suspended precipitate flocs
    useLabStore.getState().spawnPlume(vid, 'precipitate_cloud', '#d4a017');
    expect(useLabStore.getState().solidParticles.some((sp) => sp.vesselId === vid && sp.kind === 'floc')).toBe(true);
    const vacId = lab.spawnBenchItem({ id: 'vacuum_pump', name: 'Buchner Vacuum Pump', category: 'separation', itemModel: 'vacuum_pump' });
    lab.interactBenchItem(vacId);
    expect(useLabStore.getState().solidParticles.some((sp) => sp.vesselId === vid && sp.kind === 'floc')).toBe(false);
    expect(useLabStore.getState().benchItems.find((b) => b.id === vacId)!.statusText).toContain('Filtered');
  });

  it('prevents Bunsen burner from ever piercing a beaker (elevates vessel onto tripod at +0.185 m)', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '400 mL Beaker', 400);
    const bp = useLabStore.getState().burner.position;

    // 1) Moving vessel onto the burner elevates it cleanly onto the tripod gauze
    lab.moveVessel(vid, [bp[0], bp[1], bp[2]]);
    const vOnTripod = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(vOnTripod.position[1]).toBeCloseTo(bp[1] + 0.185, 3);
    expect(useLabStore.getState().burner.attachedVesselId).toBe(vid);

    // 2) Moving vessel away drops it back to bench level, then moving burner under it elevates it again!
    lab.moveVesselOffHeat(vid);
    const vBench = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(vBench.position[1]).toBeCloseTo(bp[1], 3);

    useLabStore.getState().setBurner({ position: [vBench.position[0], bp[1], vBench.position[2]] });
    const vElevated = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(vElevated.position[1]).toBeCloseTo(bp[1] + 0.185, 3);
  });

  it('enforces valid dispense modes per reagent phase and keeps dry solid beakers free of fake water puddles/steam', () => {
    const lab = useLabStore.getState();
    lab.resetBench();

    // 1) Pure metal allows ONLY forceps ('spoon'); dry salt allows spoon + shake ('pour'); pure liquid allows pour + pipette
    expect(getAllowedDispenseModes('na', 'solid')).toEqual(['spoon']);
    expect(getAllowedDispenseModes('nacl', 'solid')).toEqual(['spoon', 'pour']);
    expect(getAllowedDispenseModes('h2o', 'liquid')).toEqual(['pour', 'pipette']);
    expect(getAllowedDispenseModes('cuso4', 'aqueous')).toEqual(['pour', 'pipette', 'spoon']);

    // Staging Na and attempting invalid 'pour' mode is ignored cleanly
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    lab.stageReagentBottle('na', 'pour');
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('spoon');
    useLabStore.getState().setStagedToolMode('pour');
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('spoon');

    // 2) Dropping dry Na into an empty dry beaker keeps volumeMl === 0 and smokeEmissions empty
    useLabStore.getState().dispenseFromStaged(0.02);
    const dryBeaker = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(dryBeaker.volumeMl).toBe(0);
    expect(dryBeaker.contents['na']).toBeGreaterThan(0);
    expect(dryBeaker.smokeEmissions.length).toBe(0);
    expect(useLabStore.getState().solidParticles.some((p) => p.vesselId === vid && p.reagentId === 'na')).toBe(true);

    // 3) Pouring water into that dry beaker immediately triggers Na + H2O reaction & H2 emission
    useLabStore.getState().addReagent(vid, 'h2o', 2.77, undefined, 50);
    const wetBeaker = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(wetBeaker.volumeMl).toBeCloseTo(50, 1);
    expect(wetBeaker.smokeEmissions.some((e) => e.gasId === 'h2')).toBe(true);
  });

  it('starts titration/course flasks with NO pre-loaded indicator, stays colorless until user adds indicator, then turns magenta', () => {
    const lab = useLabStore.getState();

    // 1) loadCourseSetup('ap-titration') has NO pre-loaded phenolphthalein
    lab.loadCourseSetup('ap-titration');
    const courseFlask = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    expect(courseFlask.contents['phenolphthalein'] ?? 0).toBe(0);

    // 2) setupTitrationBench('strong_acid') has NO pre-loaded phenolphthalein
    lab.setupTitrationBench('strong_acid');
    const flask0 = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    expect(flask0.contents['phenolphthalein'] ?? 0).toBe(0);

    // Titrate past 25.0 mL equivalence WITHOUT adding indicator -> stays colorless (#e6eff5)!
    for (let i = 0; i < 27; i++) useLabStore.getState().dispenseBuretteDrop(1.0);
    for (let i = 0; i < 60; i++) useLabStore.getState().advancePlumes(0.05);
    const basicNoInd = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    expect(basicNoInd.pH).toBeGreaterThan(10);
    const nr = parseInt(basicNoInd.baseColorHex.slice(1, 3), 16);
    const ng = parseInt(basicNoInd.baseColorHex.slice(3, 5), 16);
    const nb = parseInt(basicNoInd.baseColorHex.slice(5, 7), 16);
    expect(nr).toBeGreaterThan(220);
    expect(Math.abs(nr - ng)).toBeLessThan(12);
    expect(Math.abs(ng - nb)).toBeLessThan(12);

    // Manually adding phenolphthalein now turns the basic flask pink-magenta!
    useLabStore.getState().addReagent('vessel-erlenmeyer-1', 'phenolphthalein', 0.0003, undefined, 0.2);
    for (let i = 0; i < 80; i++) useLabStore.getState().advancePlumes(0.05);
    const basicWithInd = useLabStore.getState().vessels.find((v) => v.id === 'vessel-erlenmeyer-1')!;
    const r = parseInt(basicWithInd.baseColorHex.slice(1, 3), 16);
    const g = parseInt(basicWithInd.baseColorHex.slice(3, 5), 16);
    expect(r).toBeGreaterThan(g + 40);
  });

  it('keeps dry sodium (na and sodium_metal_piece) trapped inside empty 0 mL beaker for 5s, then erupts on H2O', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    expect(useLabStore.getState().vessels[0]!.volumeMl).toBe(0);

    // 1) Quick-add `na` directly into empty dry beaker
    useLabStore.getState().addReagent(vid, 'na', 0.02);
    // 2) Stage & dispense `sodium_metal_piece` via forceps into same empty beaker
    useLabStore.getState().stageReagentBottle('sodium_metal_piece');
    useLabStore.getState().dispenseFromStaged(0.02);

    const afterAdd = useLabStore.getState();
    expect(afterAdd.vessels.find((v) => v.id === vid)!.volumeMl).toBe(0);
    const metalChunks = afterAdd.solidParticles.filter((p) => p.vesselId === vid && p.kind === 'metal');
    expect(metalChunks.length).toBeGreaterThanOrEqual(3);
    expect(metalChunks.some((p) => p.reagentId === 'na')).toBe(true);
    expect(metalChunks.some((p) => p.reagentId === 'sodium_metal_piece')).toBe(true);

    // Simulate 300 frames (5.0 s) of dry physics
    for (let i = 0; i < 300; i++) {
      useLabStore.getState().advancePlumes(1 / 60);
    }
    const settled = useLabStore.getState().solidParticles.filter((p) => p.vesselId === vid);
    expect(settled.length).toBe(metalChunks.length);
    for (const ch of settled) {
      const r = Math.hypot(ch.localPos[0], ch.localPos[2]);
      expect(r).toBeLessThanOrEqual(0.8);
      expect(ch.localPos[1]).toBeLessThanOrEqual(0.06);
      expect(ch.remainingFrac).toBe(1);
    }

    // Pour water in -> immediately flips effervescent=true and rises to liquid surface
    useLabStore.getState().addReagent(vid, 'h2o', 4.5, undefined, 80);
    for (let i = 0; i < 30; i++) {
      useLabStore.getState().advancePlumes(1 / 60);
    }
    const wet = useLabStore.getState();
    const wetVessel = wet.vessels.find((v) => v.id === vid)!;
    expect(wetVessel.volumeMl).toBeGreaterThan(0);
    const reacting = wet.solidParticles.filter((p) => p.vesselId === vid);
    expect(reacting.length).toBeGreaterThan(0);
    expect(reacting.every((p) => p.effervescent)).toBe(true);
    expect(reacting.every((p) => p.localPos[1] > 0.85)).toBe(true);
  });

  it('moves retort stand rig rigidly with mounted beaker, attached tools, bottle, burner, and lighter under stand', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    useLabStore.getState().addReagent(vid, 'h2o', 5.5, undefined, 100);
    const itemId = useLabStore.getState().spawnBenchItem({
      id: 'crucible-1',
      name: 'Porcelain Crucible',
      category: 'heating',
      itemModel: 'crucible',
    });

    // Mount beaker & tool onto retort stand + place burner under stand
    useLabStore.getState().mountVesselOnStand(vid);
    useLabStore.getState().toggleBenchItemOnStand(itemId);
    useLabStore.getState().placeBurnerUnderStand();

    const beforeTool = useLabStore.getState().benchItems.find((i) => i.id === itemId)!;
    const beforeStand = useLabStore.getState().retortStand.position;
    const dxTool = beforeTool.position[0] - beforeStand[0];
    const dzTool = beforeTool.position[2] - beforeStand[2];

    // Move entire stand rig to [0.12, BENCH_TOP_Y, 0.22]
    useLabStore.getState().moveRetortStand([0.12, BENCH_TOP_Y, 0.22]);
    const st = useLabStore.getState();
    expect(st.retortStand.position[0]).toBeCloseTo(0.12, 3);
    expect(st.retortStand.position[2]).toBeCloseTo(0.22, 3);

    const v = st.vessels.find((item) => item.id === vid)!;
    expect(v.position[0]).toBeCloseTo(0.12, 3);
    expect(v.position[1]).toBeCloseTo(BENCH_TOP_Y + STAND_RING_HEIGHT_OFFSET, 3);
    expect(v.position[2]).toBeCloseTo(0.22, 3);

    const toolAfter = st.benchItems.find((i) => i.id === itemId)!;
    expect(toolAfter.position[0]).toBeCloseTo(0.12 + dxTool, 3);
    expect(toolAfter.position[2]).toBeCloseTo(0.22 + dzTool, 3);

    expect(st.burner.position[0]).toBeCloseTo(0.12, 3);
    expect(st.burner.position[2]).toBeCloseTo(0.22, 3);

    // Burner under stand heats the mounted beaker!
    const t0 = v.temperatureK;
    for (let i = 0; i < 60; i++) {
      useLabStore.getState().advancePlumes(0.05);
    }
    expect(useLabStore.getState().vessels.find((item) => item.id === vid)!.temperatureK).toBeGreaterThan(t0 + 1);

    // Switch heat source to lighter under stand
    useLabStore.getState().placeLighterUnderStand();
    const afterLighter = useLabStore.getState();
    expect(afterLighter.retortStand.underStandHeat).toBe('lighter');
    const thermal = getVesselThermalStatus(
      afterLighter.vessels.find((item) => item.id === vid)!,
      afterLighter
    );
    expect(thermal.source).toBe('lighter');

    // Bottle mounted on stand also moves rigidly with the stand
    useLabStore.getState().stageReagentBottle('cuso4');
    const bottleId = useLabStore.getState().activeStagedReagentId!;
    useLabStore.getState().mountBottleOnStand(bottleId);
    useLabStore.getState().moveRetortStand([-0.15, BENCH_TOP_Y, 0.18]);
    const bAfter = useLabStore.getState().stagedReagents.find((b) => b.id === bottleId)!;
    expect(bAfter.position[0]).toBeCloseTo(-0.15, 3);
    expect(bAfter.position[1]).toBeCloseTo(BENCH_TOP_Y + STAND_RING_HEIGHT_OFFSET, 3);
    expect(bAfter.position[2]).toBeCloseTo(0.18, 3);
  });

  it('supports separatory funnel draining, burette vessel dispensing, special tool routing, and all 28 bench itemModels', () => {
    const lab = useLabStore.getState();
    lab.resetBench();

    // 1) Separatory funnel biphasic drain transfers bottom aqueous layer to receiving beaker
    const sepId = lab.spawnVessel('separatory_funnel', 'Separatory Funnel 125 mL', 125);
    useLabStore.getState().addReagent(sepId, 'h2o', 2.5, undefined, 45);
    useLabStore.getState().addReagent(sepId, 'cuso4', 0.01, undefined, 2);
    useLabStore.getState().addReagent(sepId, 'hexane', 0.25, undefined, 33);
    useLabStore.getState().drainSeparatoryLayer(sepId);
    const afterDrain = useLabStore.getState();
    expect(afterDrain.vessels.length).toBeGreaterThanOrEqual(2);
    const rxBeaker = afterDrain.vessels.find((v) => v.id !== sepId)!;
    expect(rxBeaker.volumeMl).toBeGreaterThan(20);
    expect((rxBeaker.contents['h2o'] ?? 0)).toBeGreaterThan(1);

    // 2) Burette vessel stopcock dispenses accurately into receiving flask
    const burId = useLabStore.getState().spawnVessel('burette', 'Burette 50 mL', 50);
    useLabStore.getState().addReagent(burId, 'naoh', 0.01, undefined, 20);
    const beforeBur = useLabStore.getState().vessels.find((v) => v.id === burId)!.volumeMl;
    useLabStore.getState().dispenseFromBuretteVessel(burId, 2.5);
    const afterBur = useLabStore.getState().vessels.find((v) => v.id === burId)!.volumeMl;
    expect(afterBur).toBeCloseTo(beforeBur - 2.5, 1);

    // 3) Special tool routing: balance enables balance, retort_stand shows stand, fire_extinguisher extinguishes flames
    useLabStore.getState().spawnBenchItem({ id: 'balance_1', name: 'Analytical Balance', category: 'instrument', itemModel: 'balance' });
    expect(useLabStore.getState().balance.enabled).toBe(true);

    useLabStore.getState().resetBench();
    const vid = useLabStore.getState().spawnVessel('beaker', '250 mL Beaker', 250);
    useLabStore.getState().addReagent(vid, 'h2o', 5.5, undefined, 100);
    useLabStore.getState().addReagent(vid, 'cuso4', 0.02, undefined, 2);
    useLabStore.getState().selectVessel(vid);

    useLabStore.getState().spawnBenchItem({ id: 'retort_stand', name: 'Retort Ring Stand', category: 'apparatus', itemModel: 'retort_stand' });
    expect(useLabStore.getState().retortStand.visible).toBe(true);

    useLabStore.getState().placeBurnerUnderStand();
    expect(useLabStore.getState().burner.enabled).toBe(true);
    useLabStore.getState().spawnBenchItem({ id: 'fire_extinguisher', name: 'CO2 Extinguisher', category: 'safety', itemModel: 'reagent_bottle' });
    expect(useLabStore.getState().burner.enabled).toBe(false);
    expect(useLabStore.getState().lighter.enabled).toBe(false);

    // 4) ALL 28 bench itemModels execute real behavior (never bare 'Used')
    const ALL_ITEM_MODELS = [
      'crucible', 'evaporating_dish', 'petri_dish', 'buchner_funnel', 'mortar_pestle',
      'reagent_bottle', 'dropper_pipette', 'test_tube_rack', 'condenser', 'ice_bath',
      'centrifuge', 'uv_vis_spec', 'wash_bottle', 'ph_strip_pack', 'spatula',
      'stir_rod', 'crucible_tongs', 'calorimeter_cup', 'gas_syringe', 'water_bath',
      'distillation_rig', 'kipp_generator', 'pipette_pump', 'ph_meter_console',
      'vortex_mixer', 'conductivity_meter', 'heating_mantle', 'vacuum_pump',
    ];
    for (const model of ALL_ITEM_MODELS) {
      useLabStore.getState().clearBenchItems();
      const iid = useLabStore.getState().spawnBenchItem({
        id: `test-${model}`,
        name: `Test ${model}`,
        category: 'apparatus',
        itemModel: model,
      });
      useLabStore.getState().interactBenchItem(iid);
      const after = useLabStore.getState().benchItems.find((i) => i.id === iid)!;
      expect(after.statusText).not.toBe('Used');
      expect(after.statusText.length).toBeGreaterThan(3);
    }
  });

  it('weighs dry solids accurately on movable Analytical Balance with Tare, and simulates retort stand flame zones', () => {
    const lab = useLabStore.getState();
    lab.resetBench();

    // 1) Analytical Balance spawn visible, weighs empty beaker + 0.02 mol Na (+0.46 g), Tare zeroes, moveBalance carries vessel
    const balId = lab.spawnBenchItem({ id: 'balance', name: 'Analytical Balance', category: 'apparatus', itemModel: 'balance' });
    expect(balId).toBe('builtin-balance');
    expect(useLabStore.getState().balance.enabled).toBe(true);
    const vid = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    const bp = useLabStore.getState().balance.position;
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === vid ? { ...v, position: [bp[0], bp[1] + 0.056, bp[2]] } : v)),
    }));
    const emptyGross = computeBalanceGrossMassG(useLabStore.getState());
    expect(emptyGross).toBeGreaterThan(100); // 250 * 0.42 = 105 g tare
    useLabStore.getState().tareBalance();
    expect(computeBalanceGrossMassG(useLabStore.getState()) - useLabStore.getState().balance.taredOffsetG).toBeCloseTo(0, 2);

    // Add 0.02 mol dry Na (0.02 * 22.99 = ~0.46 g) -> reading jumps by ~0.46 g
    useLabStore.getState().addReagent(vid, 'na', 0.02);
    const netAfterNa = computeBalanceGrossMassG(useLabStore.getState()) - useLabStore.getState().balance.taredOffsetG;
    expect(netAfterNa).toBeCloseTo(0.46, 1);

    // moveBalance carries the seated vessel cleanly
    useLabStore.getState().moveBalance([-0.6, BENCH_TOP_Y, 0.2]);
    const carried = useLabStore.getState().vessels.find((v) => v.id === vid)!;
    expect(carried.position[0]).toBeCloseTo(-0.6, 2);
    expect(carried.position[2]).toBeCloseTo(0.2, 2);

    // resetBench() clears taredOffsetG so net mass never goes negative (-105.00 g)
    lab.resetBench();
    expect(useLabStore.getState().balance.taredOffsetG).toBe(0);
    expect(useLabStore.getState().balance.vesselId).toBeNull();
    // Hiding balance via setBalance({ enabled: false }) also clears stale tare
    useLabStore.setState((s) => ({ balance: { ...s.balance, enabled: true, taredOffsetG: 105 } }));
    useLabStore.getState().setBalance({ enabled: false });
    expect(useLabStore.getState().balance.taredOffsetG).toBe(0);

    // 2) Adjustable Retort Stand Height + simulated Bunsen flame zones
    const svid = lab.spawnVessel('beaker', 'Stand Beaker', 250);
    lab.addReagent(svid, 'h2o', 5.55, undefined, 100);
    lab.mountVesselOnStand(svid);
    lab.placeBurnerUnderStand();
    lab.setBurner({ enabled: true, airCollarOpen: 1.0, gasFlow: 0.6 });

    const powerAt = (h: number) => {
      useLabStore.getState().setRetortStandHeight(h);
      const v = useLabStore.getState().vessels.find((x) => x.id === svid)!;
      expect(v.position[1]).toBeCloseTo(BENCH_TOP_Y + h, 3);
      return getVesselThermalStatus(v, useLabStore.getState());
    };

    const zTip = powerAt(0.185);
    const zMantle = powerAt(0.225);
    const zCore = powerAt(0.155);
    const zHigh = powerAt(0.325);

    expect(zTip.flameZone?.zoneId).toBe('inner_cone_tip');
    expect(zMantle.flameZone?.zoneId).toBe('outer_mantle');
    expect(zCore.flameZone?.zoneId).toBe('cool_gas_core');
    expect(zHigh.flameZone?.zoneId).toBe('above_flame');
    expect(zTip.powerInWatts).toBeGreaterThan(zMantle.powerInWatts);
    expect(zMantle.powerInWatts).toBeGreaterThan(zCore.powerInWatts);
    expect(zCore.powerInWatts).toBeGreaterThan(zHigh.powerInWatts);
  });

  it('pours stoichiometrically between vessels (triggering dry Na + H2O) and supports dropper/pipette gun aspirate & dispense', () => {
    const lab = useLabStore.getState();
    lab.resetBench();

    // 1) Pour water from Beaker A into dry Na Beaker B
    const aId = lab.spawnVessel('beaker', 'Beaker A', 250);
    const bId = lab.spawnVessel('beaker', 'Beaker B', 250);
    useLabStore.getState().addReagent(aId, 'h2o', 2.775, undefined, 50); // 50 mL warm water
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === aId ? { ...v, temperatureK: 320 } : v)),
    }));
    useLabStore.getState().addReagent(bId, 'na', 0.02); // dry Na in B (0 mL)
    expect(useLabStore.getState().vessels.find((v) => v.id === bId)!.volumeMl).toBe(0);

    useLabStore.getState().pourVessel(aId, bId, 25);
    const aAfter = useLabStore.getState().vessels.find((v) => v.id === aId)!;
    const bAfter = useLabStore.getState().vessels.find((v) => v.id === bId)!;
    expect(aAfter.volumeMl).toBeCloseTo(25, 1);
    expect(bAfter.volumeMl).toBeCloseTo(25, 1);
    expect(bAfter.smokeEmissions.some((e) => e.gasId === 'h2')).toBe(true);
    expect(useLabStore.getState().activePour?.sourceId).toBe(aId);
    expect(useLabStore.getState().activePour?.targetId).toBe(bId);
    expect(useLabStore.getState().solidParticles.some((sp) => sp.vesselId === bId && sp.effervescent)).toBe(true);

    // 2) Dropper pipette & Serological Pipette Gun aspirate/dispense exact volumes
    const dropId = lab.spawnBenchItem({ id: 'dropper', name: 'Dropper Pipette', category: 'apparatus', itemModel: 'dropper_pipette' });
    const gunId = lab.spawnBenchItem({ id: 'pipette_gun', name: 'Pipette Gun', category: 'apparatus', itemModel: 'pipette_pump' });

    useLabStore.getState().aspiratePipette(dropId, aId, 1.5);
    expect(useLabStore.getState().benchItems.find((i) => i.id === dropId)!.pipettePayload?.volumeMl).toBeCloseTo(1.5, 2);
    useLabStore.getState().dispensePipette(dropId, bId, 0.5);
    expect(useLabStore.getState().benchItems.find((i) => i.id === dropId)!.pipettePayload?.volumeMl).toBeCloseTo(1.0, 2);

    useLabStore.getState().aspiratePipette(gunId, aId, 5.0);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gunId)!.pipettePayload?.volumeMl).toBeCloseTo(5.0, 2);
    useLabStore.getState().dispensePipette(gunId, bId, 2.5);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gunId)!.pipettePayload?.volumeMl).toBeCloseTo(2.5, 2);
    expect(useLabStore.getState().vessels.find((v) => v.id === bId)!.volumeMl).toBeCloseTo(28.0, 1);
  });

  it('Sprint 17: supports all 28 tools on an empty 0-vessel bench and enforces real cross-tool integrations', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    // 1) ALL 28 itemModels on empty 0-vessel bench (zero no-ops / never bare 'Used')
    const ALL_28 = [
      'crucible', 'evaporating_dish', 'petri_dish', 'buchner_funnel', 'mortar_pestle',
      'reagent_bottle', 'dropper_pipette', 'test_tube_rack', 'condenser', 'ice_bath',
      'centrifuge', 'uv_vis_spec', 'wash_bottle', 'ph_strip_pack', 'spatula',
      'stir_rod', 'crucible_tongs', 'calorimeter_cup', 'gas_syringe', 'water_bath',
      'distillation_rig', 'kipp_generator', 'pipette_pump', 'ph_meter_console',
      'vortex_mixer', 'conductivity_meter', 'heating_mantle', 'vacuum_pump',
    ];
    for (const model of ALL_28) {
      useLabStore.getState().clearBenchItems();
      const iid = useLabStore.getState().spawnBenchItem({
        id: `empty-${model}`,
        name: `Empty ${model}`,
        category: 'apparatus',
        itemModel: model,
      });
      useLabStore.getState().interactBenchItem(iid);
      const after = useLabStore.getState().benchItems.find((i) => i.id === iid)!;
      expect(after.statusText).not.toBe('Used');
      expect(after.statusText.length).toBeGreaterThan(5);
    }

    // 2) water_bath regulates nearby vessel toward 333.15 K (60°C)
    lab.resetBench();
    const wVid = lab.spawnVessel('beaker', 'Bath Beaker', 250);
    lab.addReagent(wVid, 'h2o', 5.55, undefined, 100);
    const wId = lab.spawnBenchItem({ id: 'wb1', name: 'Water Bath', category: 'apparatus', itemModel: 'water_bath' });
    const wPos = useLabStore.getState().vessels.find((v) => v.id === wVid)!.position;
    useLabStore.setState((s) => ({
      benchItems: s.benchItems.map((it) => (it.id === wId ? { ...it, position: [wPos[0], BENCH_TOP_Y, wPos[2]] as [number, number, number], active: true } : it)),
    }));
    const wThermal = getVesselThermalStatus(useLabStore.getState().vessels.find((v) => v.id === wVid)!, useLabStore.getState());
    expect(wThermal.label).toBe('Water Bath 60°C');
    expect(wThermal.powerWatts).toBeGreaterThan(150);

    // 3) condenser prevents boiling evaporation loss & damps steam
    lab.resetBench();
    const bVid = lab.spawnVessel('beaker', 'Boiling Beaker', 250);
    lab.addReagent(bVid, 'h2o', 5.55, undefined, 100);
    lab.mountVesselOnStand(bVid);
    lab.placeBurnerUnderStand();
    lab.setBurner({ enabled: true, airCollarOpen: 1.0, gasFlow: 0.8 });
    const bPos = useLabStore.getState().vessels.find((v) => v.id === bVid)!.position;
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === bVid ? { ...v, temperatureK: 373.15, volumeMl: 100 } : v)),
    }));
    const condId = lab.spawnBenchItem({ id: 'cond1', name: 'Liebig Condenser', category: 'apparatus', itemModel: 'condenser' });
    useLabStore.setState((s) => ({
      benchItems: s.benchItems.map((it) => (it.id === condId ? { ...it, position: [bPos[0] + 0.12, BENCH_TOP_Y, bPos[2]] as [number, number, number], active: true } : it)),
    }));
    for (let i = 0; i < 40; i++) useLabStore.getState().advancePlumes(0.05);
    const bAfter = useLabStore.getState().vessels.find((v) => v.id === bVid)!;
    expect(bAfter.volumeMl).toBeCloseTo(100, 1);
    expect(bAfter.smokeEmissions.some((e) => e.gasId === 'h2o_steam')).toBe(false);

    // 4) gas_syringe collects continuously near active kipp_generator
    lab.resetBench();
    const kippId = lab.spawnBenchItem({ id: 'kipp1', name: 'Kipp Generator', category: 'apparatus', itemModel: 'kipp_generator' });
    const syrId = lab.spawnBenchItem({ id: 'syr1', name: 'Gas Syringe', category: 'apparatus', itemModel: 'gas_syringe' });
    useLabStore.setState((s) => ({
      benchItems: s.benchItems.map((it) =>
        it.id === kippId
          ? { ...it, position: [0, BENCH_TOP_Y, 0] as [number, number, number], active: true }
          : it.id === syrId
            ? { ...it, position: [0.15, BENCH_TOP_Y, 0] as [number, number, number], numericValue: 0 }
            : it
      ),
    }));
    for (let i = 0; i < 20; i++) useLabStore.getState().advancePlumes(0.05);
    expect(useLabStore.getState().benchItems.find((i) => i.id === syrId)!.numericValue ?? 0).toBeGreaterThan(5);

    // 5) vacuum_pump + buchner_funnel synergy removes 100% of flocs & updates BOTH items
    lab.resetBench();
    const fVid = lab.spawnVessel('beaker', 'Slurry Beaker', 250);
    lab.addReagent(fVid, 'pb_no3_2', 0.05, undefined, 50);
    lab.addReagent(fVid, 'ki', 0.1, undefined, 50);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === fVid ? { ...v, sedimentHeight: 0.25 } : v)),
      solidParticles: [
        ...s.solidParticles,
        {
          id: 'floc-test-1',
          vesselId: fVid,
          reagentId: 'pbi2',
          colorHex: '#facc15',
          localPos: [0, 0.2, 0] as [number, number, number],
          vel: [0, 0, 0] as [number, number, number],
          velY: 0,
          size: 0.6,
          floating: false,
          effervescent: false,
          dissolveRate: 0,
          trailAccum: 0,
          remainingFrac: 1,
          reactive: false,
          kind: 'floc' as const,
        },
      ],
    }));
    const buchId = lab.spawnBenchItem({ id: 'bf1', name: 'Büchner Funnel', category: 'apparatus', itemModel: 'buchner_funnel' });
    const pumpId = lab.spawnBenchItem({ id: 'vp1', name: 'Vacuum Pump', category: 'apparatus', itemModel: 'vacuum_pump' });
    useLabStore.getState().interactBenchItem(pumpId);
    const pumpAfter = useLabStore.getState().benchItems.find((i) => i.id === pumpId)!;
    const buchAfter = useLabStore.getState().benchItems.find((i) => i.id === buchId)!;
    expect(useLabStore.getState().solidParticles.some((sp) => sp.vesselId === fVid && sp.kind === 'floc')).toBe(false);
    expect(useLabStore.getState().vessels.find((v) => v.id === fVid)!.sedimentHeight).toBeLessThan(0.05);
    expect(pumpAfter.statusText).toContain('-85 kPa');
    expect(buchAfter.statusText).toContain('-85 kPa');

    // 6) crucible heats on retort stand over burner & weighs 38.5 g on Analytical Balance
    lab.resetBench();
    const crucId = lab.spawnBenchItem({ id: 'cr1', name: 'Porcelain Crucible', category: 'apparatus', itemModel: 'crucible' });
    lab.setRetortStandVisible(true);
    lab.placeBurnerUnderStand();
    lab.setBurner({ enabled: true, airCollarOpen: 1.0, gasFlow: 0.6 });
    const rPos = useLabStore.getState().retortStand.position;
    useLabStore.setState((s) => ({
      retortStand: { ...s.retortStand, mountedBenchItemIds: [crucId] },
      benchItems: s.benchItems.map((it) =>
        it.id === crucId
          ? { ...it, position: [rPos[0], BENCH_TOP_Y + 0.195, rPos[2]] as [number, number, number], numericValue: 22 }
          : it
      ),
    }));
    for (let i = 0; i < 30; i++) useLabStore.getState().advancePlumes(0.05);
    const crHot = useLabStore.getState().benchItems.find((i) => i.id === crucId)!;
    expect(crHot.active).toBe(true);
    expect(crHot.numericValue ?? 0).toBeGreaterThan(300);

    // Move crucible onto balance pan -> exactly 38.5 g
    const bPan = useLabStore.getState().balance.position;
    useLabStore.setState((s) => ({
      balance: { ...s.balance, enabled: true, taredOffsetG: 0 },
      benchItems: s.benchItems.map((it) =>
        it.id === crucId ? { ...it, position: [bPan[0], BENCH_TOP_Y + 0.056, bPan[2]] as [number, number, number] } : it
      ),
    }));
    expect(computeBalanceGrossMassG(useLabStore.getState())).toBeCloseTo(38.5, 1);

    // 7) mortar_pestle shrinks solid particle size near vessel
    lab.resetBench();
    const mVid = lab.spawnVessel('beaker', 'Solid Beaker', 250);
    useLabStore.setState(() => ({
      solidParticles: [
        {
          id: 'gran-test-1',
          vesselId: mVid,
          reagentId: 'na',
          colorHex: '#cbd5e1',
          localPos: [0, 0.2, 0] as [number, number, number],
          vel: [0, 0, 0] as [number, number, number],
          velY: 0,
          size: 1.0,
          floating: false,
          effervescent: false,
          dissolveRate: 0,
          trailAccum: 0,
          remainingFrac: 1,
          reactive: false,
          kind: 'metal' as const,
        },
      ],
    }));
    const mpId = lab.spawnBenchItem({ id: 'mp1', name: 'Mortar & Pestle', category: 'apparatus', itemModel: 'mortar_pestle' });
    useLabStore.getState().interactBenchItem(mpId);
    expect(useLabStore.getState().solidParticles.find((sp) => sp.id === 'gran-test-1')!.size).toBeLessThan(0.9);
  });

  it('Sprint 18: handles ALL 226 tools in tools.json with real distinct physics and rack hosting', () => {
    const tools = toolsJson as Array<{
      id: string;
      name: string;
      category: string;
      itemModel?: string;
      vesselKind?: string;
      capacityMl?: number;
      colorHex?: string;
      actionHint?: string;
    }>;
    expect(tools.length).toBe(226);

    // 1) Iterate EVERY SINGLE tool in tools.json (68 vessels + 158 bench items)
    for (const t of tools) {
      useLabStore.getState().resetBench();
      if (t.vesselKind) {
        const vid = useLabStore.getState().spawnVessel(
          t.vesselKind as Parameters<ReturnType<typeof useLabStore.getState>['spawnVessel']>[0],
          t.name,
          t.capacityMl ?? 250
        );
        expect(vid.length).toBeGreaterThan(0);
      } else {
        const bid = useLabStore.getState().spawnBenchItem({
          id: t.id,
          name: t.name,
          category: t.category,
          itemModel: t.itemModel,
          colorHex: t.colorHex,
          actionHint: t.actionHint,
        });
        expect(bid.length).toBeGreaterThan(0);
        const spawned = useLabStore.getState().benchItems.find((i) => i.id === bid);
        if (spawned) {
          useLabStore.getState().interactBenchItem(bid);
          const after = useLabStore.getState().benchItems.find((i) => i.id === bid)!;
          expect(after.statusText).not.toBe('Used');
          expect(after.statusText.length).toBeGreaterThan(3);
        }
      }
    }

    // 2) Hotplate raised seat height HOTPLATE_TOP_HEIGHT = 0.044
    useLabStore.getState().resetBench();
    const hvId = useLabStore.getState().spawnVessel('beaker', 'HP Beaker', 250);
    useLabStore.getState().placeVesselOnHotplate(hvId);
    expect(HOTPLATE_TOP_HEIGHT).toBe(0.044);
    expect(useLabStore.getState().vessels.find((v) => v.id === hvId)!.position[1]).toBeCloseTo(BENCH_TOP_Y + 0.044, 4);

    // 3) Ethanol wash bottle dispenses ethanol
    useLabStore.getState().resetBench();
    const evId = useLabStore.getState().spawnVessel('beaker', 'EtOH Beaker', 250);
    const wbId = useLabStore.getState().spawnBenchItem({ id: 'wash_bottle_ethanol', name: 'Ethanol Wash Bottle', category: 'apparatus', itemModel: 'wash_bottle' });
    useLabStore.getState().interactBenchItem(wbId);
    expect(useLabStore.getState().vessels.find((v) => v.id === evId)!.contents['ethanol'] ?? 0).toBeGreaterThan(0.2);

    // 4) Kipp H2 (buoyant) & H2S (sulfide ppt on CuSO4)
    useLabStore.getState().resetBench();
    const kvId = useLabStore.getState().spawnVessel('beaker', 'CuSO4 Beaker', 250);
    useLabStore.getState().addReagent(kvId, 'cuso4', 0.02, undefined, 50);
    const kh2Id = useLabStore.getState().spawnBenchItem({ id: 'kipp_generator_h2', name: 'Kipp H2', category: 'apparatus', itemModel: 'kipp_generator' });
    useLabStore.getState().interactBenchItem(kh2Id);
    expect(useLabStore.getState().vessels.find((v) => v.id === kvId)!.smokeEmissions.find((e) => e.gasId === 'h2')?.buoyancyFactor).toBeGreaterThan(1);
    const kh2sId = useLabStore.getState().spawnBenchItem({ id: 'kipp_generator_h2s', name: 'Kipp H2S', category: 'apparatus', itemModel: 'kipp_generator' });
    useLabStore.getState().interactBenchItem(kh2sId);
    expect(useLabStore.getState().vessels.find((v) => v.id === kvId)!.sedimentColorHex).toBe('#1e1b18');

    // 5) Oil bath 150°C & Cryo bath -78°C
    useLabStore.getState().resetBench();
    const bvId = useLabStore.getState().spawnVessel('beaker', 'Bath Vessel', 250);
    useLabStore.getState().addReagent(bvId, 'h2o', 2.7, undefined, 50);
    const bp = useLabStore.getState().vessels.find((v) => v.id === bvId)!.position;
    const oilId = useLabStore.getState().spawnBenchItem({ id: 'water_bath_oil_150', name: 'Oil Bath 150C', category: 'apparatus', itemModel: 'water_bath' });
    useLabStore.setState((s) => ({
      benchItems: s.benchItems.map((it) => (it.id === oilId ? { ...it, position: [bp[0], BENCH_TOP_Y, bp[2]] as [number, number, number], active: true } : it)),
    }));
    expect(getVesselThermalStatus(useLabStore.getState().vessels.find((v) => v.id === bvId)!, useLabStore.getState()).label).toBe('Oil Bath 150°C');

    useLabStore.getState().resetBench();
    const cvId = useLabStore.getState().spawnVessel('beaker', 'Cryo Vessel', 250);
    const cryoId = useLabStore.getState().spawnBenchItem({ id: 'ice_bath_cryo', name: 'Cryo Bath', category: 'apparatus', itemModel: 'ice_bath' });
    useLabStore.getState().interactBenchItem(cryoId);
    expect(useLabStore.getState().vessels.find((v) => v.id === cvId)!.smokeEmissions.some((e) => e.gasId === 'co2')).toBe(true);

    // 6) UV 365 nm lamp switches to uv_darkroom
    useLabStore.getState().resetBench();
    useLabStore.getState().spawnBenchItem({ id: 'uv_lamp_365', name: 'UV Lamp 365 nm', category: 'apparatus', itemModel: 'laser' });
    expect(useLabStore.getState().laserPointer.wavelengthNm).toBe(365);
    expect(useLabStore.getState().lightingMode).toBe('uv_darkroom');

    // 7) 12-slot test tube rack real hosting, rigid drag, and un-rack on drag away
    useLabStore.getState().resetBench();
    const rackId = useLabStore.getState().spawnBenchItem({ id: 'test_tube_rack', name: '12-Slot Rack', category: 'apparatus', itemModel: 'test_tube_rack' });
    const tubeId = useLabStore.getState().rackVesselInSlot(rackId)!;
    expect(tubeId).toBeTruthy();
    expect(useLabStore.getState().benchItems.find((i) => i.id === rackId)!.rackedVesselIds).toContain(tubeId);
    const tPosBefore = useLabStore.getState().vessels.find((v) => v.id === tubeId)!.position;
    useLabStore.getState().moveBenchItem(rackId, [0.1, BENCH_TOP_Y, 0.25]);
    const tPosAfter = useLabStore.getState().vessels.find((v) => v.id === tubeId)!.position;
    expect(tPosAfter[0]).not.toBeCloseTo(tPosBefore[0], 2);
    useLabStore.getState().moveVessel(tubeId, [-0.5, BENCH_TOP_Y, 0.2]);
    expect(useLabStore.getState().benchItems.find((i) => i.id === rackId)!.rackedVesselIds).not.toContain(tubeId);

    // 8) Litmus red/blue, weighing boat (1.2 g), filter paper, magnetic retriever, desiccator, pH meter standby
    useLabStore.getState().resetBench();
    const phId = useLabStore.getState().spawnBenchItem({ id: 'ph_meter_console', name: 'pH Meter', category: 'apparatus', itemModel: 'ph_meter_console' });
    useLabStore.getState().interactBenchItem(phId);
    expect(useLabStore.getState().benchItems.find((i) => i.id === phId)!.active).toBe(false);
    expect(useLabStore.getState().benchItems.find((i) => i.id === phId)!.statusText).toContain('Standby');

    const wb2 = useLabStore.getState().spawnBenchItem({ id: 'weighing_boat_pack', name: 'Weighing Boat', category: 'apparatus', itemModel: 'weighing_boat' });
    const bPan = useLabStore.getState().balance.position;
    useLabStore.setState((s) => ({
      balance: { ...s.balance, enabled: true, taredOffsetG: 0 },
      benchItems: s.benchItems.map((it) => (it.id === wb2 ? { ...it, position: [bPan[0], BENCH_TOP_Y + 0.056, bPan[2]] as [number, number, number] } : it)),
    }));
    expect(computeBalanceGrossMassG(useLabStore.getState())).toBeCloseTo(1.2, 2);

    const aVid = useLabStore.getState().spawnVessel('beaker', 'Acid Beaker', 250);
    useLabStore.getState().addReagent(aVid, 'hcl', 0.1, undefined, 50);
    const lRed = useLabStore.getState().spawnBenchItem({ id: 'ph_strip_litmus_red', name: 'Red Litmus', category: 'apparatus', itemModel: 'ph_strip_pack' });
    const lBlue = useLabStore.getState().spawnBenchItem({ id: 'ph_strip_litmus_blue', name: 'Blue Litmus', category: 'apparatus', itemModel: 'ph_strip_pack' });
    useLabStore.getState().interactBenchItem(lRed);
    useLabStore.getState().interactBenchItem(lBlue);
    expect(useLabStore.getState().benchItems.find((i) => i.id === lRed)!.sampledColorHex).toBe('#b91c1c');
    expect(useLabStore.getState().benchItems.find((i) => i.id === lBlue)!.sampledColorHex).toBe('#b91c1c');

    const retId = useLabStore.getState().spawnBenchItem({ id: 'magnetic_retriever', name: 'Retriever', category: 'apparatus', itemModel: 'stir_rod' });
    const prevBar = useLabStore.getState().vessels.find((v) => v.id === aVid)!.hasStirBar;
    useLabStore.getState().interactBenchItem(retId);
    expect(useLabStore.getState().vessels.find((v) => v.id === aVid)!.hasStirBar).toBe(!prevBar);

    const desId = useLabStore.getState().spawnBenchItem({ id: 'desiccator_glass', name: 'Desiccator', category: 'apparatus', itemModel: 'crucible' });
    useLabStore.getState().interactBenchItem(desId);
    expect(useLabStore.getState().benchItems.find((i) => i.id === desId)!.statusText).toContain('Desiccating');

    const gs10 = useLabStore.getState().spawnBenchItem({ id: 'gas_syringe_precision_10', name: '10 mL Syringe', category: 'apparatus', itemModel: 'gas_syringe' });
    for (let i = 0; i < 20; i++) useLabStore.getState().interactBenchItem(gs10);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gs10)!.numericValue ?? 0).toBeLessThanOrEqual(10);

    // melting_point capillary reads real meltingPointK
    useLabStore.getState().addReagent(aVid, 'na', 0.01);
    const mpCap = useLabStore.getState().spawnBenchItem({ id: 'melt_point_capillary', name: 'MP Capillary', category: 'apparatus', itemModel: 'dropper_pipette' });
    useLabStore.getState().interactBenchItem(mpCap);
    expect(useLabStore.getState().benchItems.find((i) => i.id === mpCap)!.statusText).toMatch(/MP:/);
  });

  it('Sprint 18 Addendum: supports interactive continuous tilt-pouring and animated pipette targeting', () => {
    const lab = useLabStore.getState();
    lab.resetBench();
    const sId = lab.spawnVessel('beaker', 'Source', 250);
    const dId = lab.spawnVessel('beaker', 'Dest', 250);
    lab.addReagent(sId, 'h2o', 2.775, undefined, 50);
    useLabStore.setState((s) => ({
      vessels: s.vessels.map((v) => (v.id === sId ? { ...v, temperatureK: 330 } : v)),
    }));
    lab.addReagent(dId, 'hcl', 0.1, undefined, 50);
    const initialPH = useLabStore.getState().vessels.find((v) => v.id === dId)!.pH;

    // 1) stagePour -> setPourFlow -> continuous advancePlumes -> auto-stop at targetVolumeMl = 20 mL
    useLabStore.getState().stagePour(sId, dId);
    expect(useLabStore.getState().activePour?.staged).toBe(true);
    expect(useLabStore.getState().activePour?.isStreaming).toBe(false);
    useLabStore.getState().setPourFlow(25);
    expect(useLabStore.getState().activePour?.flowRate).toBeCloseTo(25, 1);
    useLabStore.getState().startContinuousPour(sId, dId, 25, 20);
    for (let i = 0; i < 30; i++) useLabStore.getState().advancePlumes(0.05);
    const apDone = useLabStore.getState().activePour!;
    expect(apDone.isStreaming).toBe(false);
    expect(apDone.pouredSoFarMl).toBeCloseTo(20, 0);
    expect(useLabStore.getState().vessels.find((v) => v.id === sId)!.volumeMl).toBeCloseTo(30, 0);
    expect(useLabStore.getState().vessels.find((v) => v.id === dId)!.volumeMl).toBeCloseTo(70, 0);
    expect(useLabStore.getState().vessels.find((v) => v.id === dId)!.temperatureK).toBeGreaterThan(300);
    expect(useLabStore.getState().vessels.find((v) => v.id === dId)!.pH).toBeGreaterThanOrEqual(initialPH);

    // stopPour(true) keeps staged; stopPour(false) clears activePour
    useLabStore.getState().stopPour(true);
    expect(useLabStore.getState().activePour?.staged).toBe(true);
    useLabStore.getState().stopPour(false);
    expect(useLabStore.getState().activePour).toBeNull();

    // 2) Pipette Addendum: setPipetteTarget, aspiratePipette, dispensePipette, emptyPipette, clearPipetteAction
    const gunId = useLabStore.getState().spawnBenchItem({
      id: 'pipette_pump_green_10',
      name: '10 mL Green Pipette Gun',
      category: 'apparatus',
      itemModel: 'pipette_pump',
    });
    useLabStore.getState().setPipetteTarget(gunId, sId);
    expect(useLabStore.getState().activePipetteAction?.phase).toBe('poised');
    expect(useLabStore.getState().activePipetteAction?.targetVesselId).toBe(sId);

    useLabStore.getState().aspiratePipette(gunId, sId, 5.0);
    expect(useLabStore.getState().activePipetteAction?.phase).toBe('aspirating');
    expect(useLabStore.getState().activePipetteAction?.targetVesselId).toBe(sId);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gunId)!.pipettePayload?.volumeMl).toBeCloseTo(5.0, 2);

    useLabStore.getState().dispensePipette(gunId, dId, 2.5);
    expect(useLabStore.getState().activePipetteAction?.phase).toBe('dispensing');
    expect(useLabStore.getState().activePipetteAction?.targetVesselId).toBe(dId);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gunId)!.pipettePayload?.volumeMl).toBeCloseTo(2.5, 2);

    useLabStore.getState().emptyPipette(gunId);
    expect(useLabStore.getState().benchItems.find((i) => i.id === gunId)!.pipettePayload).toBeUndefined();

    useLabStore.getState().clearPipetteAction();
    expect(useLabStore.getState().activePipetteAction).toBeNull();
  });
});
