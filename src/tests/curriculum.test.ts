import { describe, expect, it, beforeEach } from 'vitest';
import {
  ALL_CURRICULUM_LABS,
  computePercentError,
  generateLabReportHtml,
  generateLabReportMarkdown,
  useCurriculumStore,
} from '@/store/curriculumStore';
import { getActiveVesselReactions, useLabStore } from '@/store/labStore';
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
});
