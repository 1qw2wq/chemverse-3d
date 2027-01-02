import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BENCH_TOP_Y,
  BURNER_TRIPOD_HEIGHT_OFFSET,
  FUME_HOOD_FLOOR_Y,
  HOTPLATE_TOP_HEIGHT,
  HOTPLATE_VISIBLE_TEMP_K,
  isBurnerVisible,
  isHotplateVisible,
  useLabStore,
} from '@/store/labStore';
import { resolveLiveDragPosition } from '@/scene/vfx/sceneBridge';
import { soundEngine } from '@/lib/soundEngine';
import {
  flowRateToStreamRadius,
  flowRateToTiltAngle,
} from '@/scene/vfx/pourStreamGeometry';

describe('Sound Effects, Unified Solution/Solvent Pouring, Anti-Floating Grounding, Real Particles & Landing Page', () => {
  beforeEach(() => {
    useLabStore.getState().resetBench();
  });

  it('sound engine covers all simulations safely and syncs mute/volume state with store', () => {
    const lab = useLabStore.getState();
    lab.setSoundVolume(0.72);
    expect(useLabStore.getState().soundVolume).toBeCloseTo(0.72, 2);
    expect(soundEngine.getVolume()).toBeCloseTo(0.72, 2);

    lab.setSoundMuted(true);
    expect(useLabStore.getState().soundMuted).toBe(true);
    expect(soundEngine.isMuted()).toBe(true);

    lab.setSoundMuted(false);
    expect(useLabStore.getState().soundMuted).toBe(false);

    // Exercise all continuous loops & one-shot SFX across Chem, Electro, Circuits & Bio-Lab
    expect(() => {
      soundEngine.updatePourLoop(true, 12, 0.4);
      soundEngine.updateBurnerLoop(true, 0.7, 0.9);
      soundEngine.updateBoilingLoop(0.8);
      soundEngine.updateFizzLoop(0.7);
      soundEngine.updateStirLoop(600);
      soundEngine.updateSmokeLoop(true, 0.6);
      soundEngine.updateElectroLoop(true, 22);
      soundEngine.updateCircuitHum(true, 5, 18);
      soundEngine.updateGelLoop(true, 120);
      soundEngine.silenceAllLoops();

      soundEngine.playDropPlink(0.1);
      soundEngine.playPipetteSuction();
      soundEngine.playSolidRattle(false);
      soundEngine.playSolidRattle(true);
      soundEngine.playGlassClink(0.6);
      soundEngine.playGlassShatter();
      soundEngine.playLighterIgnite();
      soundEngine.playReactionPop();
      soundEngine.playFoamWhoosh();
      soundEngine.playCrystalChime();
      soundEngine.playBalanceBeep();
      soundEngine.playLaserToggle(true);
      soundEngine.playSwitchClick(true);
      soundEngine.playDialTick();
      soundEngine.playLedBurnout();
      soundEngine.playBioPing();
      soundEngine.playToolAction('grind');
      soundEngine.playToolAction('spin');
      soundEngine.playToolAction('hiss');
      soundEngine.playToolAction('dip');
      soundEngine.playUiClick();
    }).not.toThrow();
  });

  it('solutions and solvents pour identically with unified flow rate, tilt, stream radius & measured auto-stop', () => {
    const lab = useLabStore.getState();
    const vSolvent = lab.spawnVessel('beaker', 'Solvent Target', 250);
    const vSolution = lab.spawnVessel('beaker', 'Solution Target', 250);

    // Shared stream physics helpers
    expect(flowRateToStreamRadius(10)).toBeGreaterThan(flowRateToStreamRadius(2));
    expect(flowRateToStreamRadius(25)).toBeGreaterThan(flowRateToStreamRadius(10));
    expect(flowRateToTiltAngle(10, false)).toBeCloseTo(0.22, 2);
    expect(flowRateToTiltAngle(25, true)).toBeGreaterThan(flowRateToTiltAngle(2, true));

    // 1) Pure solvent bottle (ethanol, phase = liquid)
    useLabStore.getState().selectVessel(vSolvent);
    const ethBottle = useLabStore.getState().stageStandaloneBottle('ethanol');
    expect(useLabStore.getState().stagedReagent?.flowRateMlPerSec).toBe(10);
    useLabStore.getState().setStagedPourFlow(14);
    useLabStore.getState().startStagedMeasuredPour(12, 14);
    expect(useLabStore.getState().stagedReagent?.isDispensing).toBe(true);
    let solventSteps = 0;
    while (useLabStore.getState().stagedReagent?.isDispensing && solventSteps < 30) {
      useLabStore.getState().dispenseFromStaged(undefined, 1.5);
      solventSteps++;
    }
    expect(solventSteps).toBe(8);
    const solventAfter = useLabStore.getState().vessels.find((v) => v.id === vSolvent)!;
    expect(solventAfter.volumeMl).toBeCloseTo(12, 1);
    expect(useLabStore.getState().stagedReagent?.isDispensing).toBe(false);
    useLabStore.getState().dismissStagedBottle(ethBottle);

    // 2) Aqueous solution bottle (hcl, phase = aqueous) — pours at the EXACT same rate, steps & volume!
    useLabStore.getState().selectVessel(vSolution);
    useLabStore.getState().stageStandaloneBottle('hcl');
    expect(useLabStore.getState().stagedReagent?.flowRateMlPerSec).toBe(10);
    useLabStore.getState().startStagedMeasuredPour(12, 14);
    let solutionSteps = 0;
    while (useLabStore.getState().stagedReagent?.isDispensing && solutionSteps < 30) {
      useLabStore.getState().dispenseFromStaged(undefined, 1.5);
      solutionSteps++;
    }
    expect(solutionSteps).toBe(solventSteps);
    const solutionAfter = useLabStore.getState().vessels.find((v) => v.id === vSolution)!;
    expect(solutionAfter.volumeMl).toBeCloseTo(solventAfter.volumeMl, 1);
    expect(solutionAfter.contents['h2o'] ?? 0).toBeGreaterThan(0.5);
    expect(solutionAfter.pH).toBeLessThan(2.5);
    expect(useLabStore.getState().stagedReagent?.isDispensing).toBe(false);
  });

  it('anti-floating grounding: items NEVER float when moved near disabled equipment or when supports are hidden/moved', () => {
    const lab = useLabStore.getState();
    const vId = lab.spawnVessel('beaker', 'Grounded Beaker', 250);

    // 1) Moving over OFF hotplate MUST stay on BENCH_TOP_Y (never float in empty air!)
    expect(useLabStore.getState().hotplate.enabled).toBe(false);
    const hpPos = useLabStore.getState().hotplate.position;
    useLabStore.getState().moveVessel(vId, [hpPos[0], BENCH_TOP_Y, hpPos[2]]);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // Moving onto burner coordinates seats on tripod AND sets attachedVesselId (so LabScene always renders the physical tripod!),
    // and turning burner OFF immediately drops the tripod vessel cleanly back to BENCH_TOP_Y!
    const bPos = useLabStore.getState().burner.position;
    useLabStore.getState().moveVessel(vId, [bPos[0], BENCH_TOP_Y, bPos[2]]);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
      4
    );
    expect(useLabStore.getState().burner.attachedVesselId).toBe(vId);
    useLabStore.getState().setBurner({ enabled: false });
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    expect(useLabStore.getState().burner.attachedVesselId).toBeNull();

    // 2) Place on ACTIVE hotplate -> rises to HOTPLATE_TOP_HEIGHT; turning hotplate OFF drops it back to BENCH_TOP_Y!
    useLabStore.getState().placeVesselOnHotplate(vId);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
      4
    );
    useLabStore.getState().setHotplate({ enabled: false });
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 3) Place over ACTIVE burner -> rises to BURNER_TRIPOD_HEIGHT_OFFSET; turning burner OFF drops it back to BENCH_TOP_Y!
    useLabStore.getState().placeVesselOverBurner(vId);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
      4
    );
    useLabStore.getState().setBurner({ enabled: false });
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 4) Moving active burner away from a tripod vessel drops the vessel back to BENCH_TOP_Y!
    useLabStore.getState().placeVesselOverBurner(vId);
    useLabStore.getState().setBurner({ position: [-0.2, BENCH_TOP_Y, 0.25] });
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 5) Mounting vessel + bench item on Retort Stand, then hiding stand drops ALL back to BENCH_TOP_Y!
    const itemId = useLabStore.getState().spawnBenchItem({
      id: 'crucible',
      name: 'Porcelain Crucible',
      category: 'heating',
      itemModel: 'crucible',
    });
    useLabStore.getState().mountVesselOnStand(vId);
    useLabStore.getState().toggleBenchItemOnStand(itemId);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeGreaterThan(BENCH_TOP_Y + 0.14);
    expect(useLabStore.getState().benchItems.find((b) => b.id === itemId)!.position[1]).toBeGreaterThan(BENCH_TOP_Y + 0.14);

    useLabStore.getState().setRetortStandVisible(false);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    expect(useLabStore.getState().benchItems.find((b) => b.id === itemId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 6) Disabling Analytical Balance drops any vessel or item sitting on its pan down to BENCH_TOP_Y,
    // AND placing a vessel on the balance snaps its X/Z directly onto the pan (never pushed sideways while elevated)!
    useLabStore.getState().setBalance({ enabled: true });
    const balPos = useLabStore.getState().balance.position;
    useLabStore.getState().moveVessel(vId, [balPos[0], BENCH_TOP_Y + 0.056, balPos[2]]);
    useLabStore.getState().moveBenchItem(itemId, [balPos[0], BENCH_TOP_Y + 0.056, balPos[2]]);
    const vOnBal = useLabStore.getState().vessels.find((v) => v.id === vId)!;
    expect(vOnBal.position[0]).toBeCloseTo(balPos[0], 3);
    expect(vOnBal.position[1]).toBeCloseTo(BENCH_TOP_Y + 0.056, 3);
    expect(vOnBal.position[2]).toBeCloseTo(balPos[2], 3);
    expect(useLabStore.getState().balance.vesselId).toBe(vId);
    expect(useLabStore.getState().benchItems.find((b) => b.id === itemId)!.position[1]).toBeCloseTo(BENCH_TOP_Y + 0.056, 3);

    useLabStore.getState().setBalance({ enabled: false });
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    expect(useLabStore.getState().benchItems.find((b) => b.id === itemId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 6b) Seating a vessel on a vortex_mixer / heating_mantle, then deleting the appliance MUST ground the vessel!
    const vortexId = useLabStore.getState().spawnBenchItem({
      id: 'vortex_mixer',
      name: 'Vortex Mixer',
      category: 'mixing',
      itemModel: 'vortex_mixer',
    });
    useLabStore.getState().interactBetweenObjects(
      { kind: 'bench_item', id: vortexId, label: 'Vortex Mixer' },
      { kind: 'vessel', id: vId, label: 'Grounded Beaker' }
    );
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + 0.095,
      3
    );
    // Moving the vortex mixer carries the vessel cleanly with it
    useLabStore.getState().moveBenchItem(vortexId, [0.05, BENCH_TOP_Y, 0.22]);
    const vortexAfterMove = useLabStore.getState().benchItems.find((b) => b.id === vortexId)!;
    const vesselAfterVortexMove = useLabStore.getState().vessels.find((v) => v.id === vId)!;
    expect(vesselAfterVortexMove.position[0]).toBeCloseTo(vortexAfterMove.position[0], 3);
    expect(vesselAfterVortexMove.position[2]).toBeCloseTo(vortexAfterMove.position[2], 3);
    // Deleting the vortex mixer immediately drops the vessel cleanly back to BENCH_TOP_Y (never floats!)
    useLabStore.getState().removeBenchItem(vortexId);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 7) Passing a stale elevated Y to moveVessel onto empty bench or fume hood grounds it cleanly!
    useLabStore.getState().moveVessel(vId, [0.1, BENCH_TOP_Y + 0.25, 0.1]);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    useLabStore.getState().moveVessel(vId, [0.85, FUME_HOOD_FLOOR_Y + 0.2, -0.15]);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(FUME_HOOD_FLOOR_Y, 4);
  });

  it('real amount of particles scales proportionally with moles added and animates smoothly via spatial grid', () => {
    const lab = useLabStore.getState();
    const smallId = lab.spawnVessel('beaker', 'Small Dose', 250);
    const largeId = lab.spawnVessel('beaker', 'Large Dose', 250);

    // Small dose (0.02 mol) vs Large dose (0.5 mol) — no artificial 18-chunk cap!
    useLabStore.getState().addReagent(smallId, 'nacl', 0.02);
    useLabStore.getState().addReagent(largeId, 'nacl', 0.5);

    const smallCount = useLabStore.getState().solidParticles.filter((p) => p.vesselId === smallId).length;
    const largeCount = useLabStore.getState().solidParticles.filter((p) => p.vesselId === largeId).length;
    expect(smallCount).toBeGreaterThanOrEqual(12);
    expect(largeCount).toBeGreaterThan(smallCount * 4);
    expect(largeCount).toBeGreaterThanOrEqual(100);

    // Add water & stir: particles must animate smoothly across frames (non-zero displacement, finite coords)
    useLabStore.getState().addReagent(largeId, 'h2o', 4.44, undefined, 80);
    useLabStore.getState().updateVesselParam(largeId, { hasStirBar: true, stirRpm: 600 });

    const beforePos = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === largeId)
      .slice(0, 20)
      .map((p) => [...p.localPos] as [number, number, number]);

    for (let f = 0; f < 25; f++) {
      useLabStore.getState().advancePlumes(0.03);
    }

    const afterParticles = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === largeId);
    expect(afterParticles.length).toBeGreaterThan(50);

    let movedCount = 0;
    for (let i = 0; i < Math.min(20, afterParticles.length); i++) {
      const p = afterParticles[i]!;
      expect(Number.isFinite(p.localPos[0])).toBe(true);
      expect(Number.isFinite(p.localPos[1])).toBe(true);
      expect(Number.isFinite(p.localPos[2])).toBe(true);
      const b = beforePos[i];
      if (b && Math.hypot(p.localPos[0] - b[0], p.localPos[1] - b[1], p.localPos[2] - b[2]) > 0.01) {
        movedCount++;
      }
    }
    expect(movedCount).toBeGreaterThan(10);

    // Extra large dose (1.5 mol) scales well beyond old 180 cap & dry bed collisions keep grains ABOVE the core!
    const dryId = useLabStore.getState().spawnVessel('beaker', 'Heavy Dry Heap', 250);
    useLabStore.getState().addReagent(dryId, 'nacl', 1.5);
    const dryParticles = useLabStore.getState().solidParticles.filter((p) => p.vesselId === dryId);
    expect(dryParticles.length).toBeGreaterThan(220);
    for (let f = 0; f < 30; f++) {
      useLabStore.getState().advancePlumes(0.03);
    }
    const settledDry = useLabStore.getState().solidParticles.filter((p) => p.vesselId === dryId);
    const minSettledY = Math.min(...settledDry.map((p) => p.localPos[1]));
    expect(minSettledY).toBeGreaterThan(0.15); // Seated on top of rising granular core, never shoved down to 0.045!
  });

  it('quickGetSolvent dispenses identical volume for pure solvents and aqueous solutions, and live tool/reaction SFX fire', () => {
    const vSolventId = useLabStore.getState().quickGetSolvent('ethanol', undefined, true);
    const vSolutionId = useLabStore.getState().quickGetSolvent('hcl', undefined, true);
    const vSolvent = useLabStore.getState().vessels.find((v) => v.id === vSolventId)!;
    const vSolution = useLabStore.getState().vessels.find((v) => v.id === vSolutionId)!;
    expect(vSolvent.volumeMl).toBeCloseTo(80, 1);
    expect(vSolution.volumeMl).toBeCloseTo(80, 1);
    expect(vSolution.contents['h2o'] ?? 0).toBeGreaterThan(3);

    // Verify bench tool actions, pipette dispense, and dry solid pour actually invoke soundEngine hooks
    const toolSpy = vi.spyOn(soundEngine, 'playToolAction');
    const dropSpy = vi.spyOn(soundEngine, 'playDropPlink');
    const rattleSpy = vi.spyOn(soundEngine, 'playSolidRattle');
    const mortarId = useLabStore.getState().spawnBenchItem({
      id: 'mortar_pestle',
      name: 'Mortar & Pestle',
      category: 'prep',
      itemModel: 'mortar_pestle',
    });
    useLabStore.getState().interactBenchItem(mortarId, vSolventId);
    expect(toolSpy).toHaveBeenCalledWith('grind');

    const drySrc = useLabStore.getState().spawnVessel('beaker', 'Dry Src', 250);
    const dryDst = useLabStore.getState().spawnVessel('beaker', 'Dry Dst', 250);
    useLabStore.getState().addReagent(drySrc, 'cuso4', 0.1);
    rattleSpy.mockClear();
    useLabStore.getState().pourDrySolidsBetweenVessels(drySrc, dryDst, 1.0);
    expect(rattleSpy).toHaveBeenCalled();

    const pipId = useLabStore.getState().spawnBenchItem({
      id: 'dropper_pipette',
      name: 'Dropper Pipette',
      category: 'pipette',
      itemModel: 'dropper_pipette',
    });
    useLabStore.getState().aspiratePipette(pipId, vSolventId, 1.0);
    dropSpy.mockClear();
    useLabStore.getState().dispensePipette(pipId, vSolutionId, 0.5);
    expect(dropSpy).toHaveBeenCalled();

    toolSpy.mockRestore();
    dropSpy.mockRestore();
    rattleSpy.mockRestore();
  });

  it('soundEngine oscillator loops (stir/circuit/gel) track 2x harmonic and keep lowpass filter open above both oscillators', () => {
    const createdOscs: Array<{ freqTargets: number[] }> = [];
    const createdFilters: Array<{ type: string; freqTargets: number[] }> = [];

    const makeParam = (initial = 0, log?: number[]) => ({
      value: initial,
      setValueAtTime: vi.fn((v: number) => { log?.push(v); }),
      linearRampToValueAtTime: vi.fn((v: number) => { log?.push(v); }),
      exponentialRampToValueAtTime: vi.fn((v: number) => { log?.push(v); }),
      setTargetAtTime: vi.fn((v: number) => { log?.push(v); }),
    });

    class MockAudioContext {
      sampleRate = 44100;
      currentTime = 1.0;
      state = 'running';
      destination = {};
      resume = vi.fn(async () => {});
      createGain = () => ({ gain: makeParam(1), connect: vi.fn() });
      createBuffer = (_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
      createBufferSource = () => ({ buffer: null, loop: false, connect: vi.fn(), start: vi.fn(), stop: vi.fn() });
      createOscillator = () => {
        const freqTargets: number[] = [];
        createdOscs.push({ freqTargets });
        return { type: 'sine', frequency: makeParam(100, freqTargets), connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      };
      createBiquadFilter = () => {
        const freqTargets: number[] = [];
        const f = { type: 'lowpass', frequency: makeParam(400, freqTargets), Q: makeParam(1), connect: vi.fn() };
        createdFilters.push({ type: f.type, freqTargets });
        return f;
      };
    }

    const prevWindow = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      AudioContext: MockAudioContext,
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: () => {},
    };
    try {
      soundEngine.setMuted(false);
      expect(soundEngine.unlock()).toBe(true);
      soundEngine.updateStirLoop(600);
      // Two oscillators created for stir loop: fundamental + 2x harmonic
      expect(createdOscs.length).toBeGreaterThanOrEqual(2);
      const osc1Last = createdOscs[0]!.freqTargets.at(-1)!;
      const osc2Last = createdOscs[1]!.freqTargets.at(-1)!;
      const filterLast = createdFilters[0]!.freqTargets.at(-1)!;
      expect(osc2Last).toBeCloseTo(osc1Last * 2, 1);
      expect(filterLast).toBeGreaterThanOrEqual(240);
      expect(filterLast).toBeGreaterThan(osc2Last);

      // Exercise one-shot Web Audio synth paths under live AudioContext without throwing
      expect(() => {
        soundEngine.updatePourLoop(true, 15, 0.5);
        soundEngine.updateCircuitHum(true, 9, 25);
        soundEngine.updateGelLoop(true, 150);
        soundEngine.playDropPlink(0.1);
        soundEngine.playPipetteSuction();
        soundEngine.playSolidRattle(true);
        soundEngine.playGlassShatter();
        soundEngine.playLedBurnout();
        soundEngine.playToolAction('grind');
        soundEngine.silenceAllLoops();
      }).not.toThrow();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('landing page toggle and workspace switching work cleanly', () => {
    useLabStore.getState().setShowLandingPage(true);
    expect(useLabStore.getState().showLandingPage).toBe(true);

    useLabStore.getState().selectWorkspace('circuits');
    useLabStore.getState().setShowLandingPage(false);
    expect(useLabStore.getState().showLandingPage).toBe(false);
    expect(useLabStore.getState().activeWorkspace).toBe('circuits');
    expect(useLabStore.getState().showElectroSandbox).toBe(true);

    useLabStore.getState().selectWorkspace('chem');
    expect(useLabStore.getState().activeWorkspace).toBe('chem');
    expect(useLabStore.getState().showElectroSandbox).toBe(false);
  });

  it('hotplate visibility and vessel grounding stay strictly synchronized across cooling, selection, and power toggles (no intersection, no floating)', () => {
    const lab = useLabStore.getState();
    const vId = lab.spawnVessel('beaker', 'Heated Beaker', 250);
    lab.addReagent(vId, 'h2o', 5.55, undefined, 100);

    // 1) Turn hotplate ON, heat above HOTPLATE_VISIBLE_TEMP_K (302 K), and seat vessel
    useLabStore.getState().setHotplate({ enabled: true, targetTempK: 423.15, stirRpm: 600 });
    useLabStore.getState().placeVesselOnHotplate(vId);
    for (let i = 0; i < 40; i++) {
      useLabStore.getState().advancePlumes(0.05); // 2.0 s ramp -> ~331 K (> 302 K)
    }
    expect(useLabStore.getState().hotplate.currentTempK).toBeGreaterThan(HOTPLATE_VISIBLE_TEMP_K + 15);
    expect(isHotplateVisible(useLabStore.getState())).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
      4
    );

    // 2) Turn hotplate OFF while still hot & cooling:
    //    Hotplate mesh stays rendered while cooling (> 302 K), so vessel MUST stay seated ON TOP
    //    at BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT (NEVER drop to BENCH_TOP_Y inside the hotplate body!)
    useLabStore.getState().setHotplate({ enabled: false });
    const coolingState = useLabStore.getState();
    expect(coolingState.hotplate.enabled).toBe(false);
    expect(isHotplateVisible(coolingState)).toBe(true);
    const vWhileCooling = coolingState.vessels.find((v) => v.id === vId)!;
    expect(vWhileCooling.position[1]).toBeCloseTo(BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT, 4);
    expect(vWhileCooling.stirRpm).toBe(0);

    // 3) Dragging a second vessel onto the still-visible cooling hotplate seats it ON TOP (never clips inside!)
    const v2Id = useLabStore.getState().spawnVessel('beaker', 'Second Beaker', 250);
    const hpPos = useLabStore.getState().hotplate.position;
    useLabStore.getState().moveVessel(v2Id, [hpPos[0], BENCH_TOP_Y, hpPos[2]]);
    expect(useLabStore.getState().vessels.find((v) => v.id === v2Id)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
      4
    );

    // 4) Once the cooling hotplate crosses below HOTPLATE_VISIBLE_TEMP_K in advancePlumes,
    //    the hotplate hides AND ALL seated vessels drop cleanly to BENCH_TOP_Y on the exact same tick!
    let ticks = 0;
    while (isHotplateVisible(useLabStore.getState()) && ticks < 400) {
      useLabStore.getState().advancePlumes(0.05);
      ticks++;
    }
    const cooledState = useLabStore.getState();
    expect(isHotplateVisible(cooledState)).toBe(false);
    expect(cooledState.hotplate.currentTempK).toBeLessThanOrEqual(HOTPLATE_VISIBLE_TEMP_K);
    expect(cooledState.hotplate.vesselId).toBeNull();
    expect(cooledState.vessels.find((v) => v.id === vId)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    expect(cooledState.vessels.find((v) => v.id === v2Id)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 5) Cool hotplate with 3D toolbar selected: turning Power OFF keeps hotplate rendered & vessel ON TOP;
    //    deselecting hotplate immediately hides mesh & drops vessel to BENCH_TOP_Y!
    useLabStore.getState().resetBench();
    const v3Id = useLabStore.getState().spawnVessel('beaker', 'Toolbar Beaker', 250);
    useLabStore.getState().placeVesselOnHotplate(v3Id);
    useLabStore.getState().selectEquipment('hotplate');
    useLabStore.getState().setHotplate({ enabled: false });
    expect(isHotplateVisible(useLabStore.getState())).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v3Id)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
      4
    );
    useLabStore.getState().selectEquipment(null);
    expect(isHotplateVisible(useLabStore.getState())).toBe(false);
    expect(useLabStore.getState().vessels.find((v) => v.id === v3Id)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 6) Turning hotplate ON underneath a vessel already sitting at BENCH_TOP_Y lifts it cleanly ON TOP (no clipping!)
    const hp2Pos = useLabStore.getState().hotplate.position;
    useLabStore.getState().moveVessel(v3Id, [hp2Pos[0], BENCH_TOP_Y, hp2Pos[2]]);
    expect(useLabStore.getState().vessels.find((v) => v.id === v3Id)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
    useLabStore.getState().setHotplate({ enabled: true });
    expect(useLabStore.getState().vessels.find((v) => v.id === v3Id)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT,
      4
    );

    // 7) Live cooling temperature updates propagate to React store subscribers (HUD/3D toolbar never freeze!)
    let observedCoolingUpdates = 0;
    const unsub = useLabStore.subscribe((state, prev) => {
      if (!state.hotplate.enabled && state.hotplate.currentTempK < prev.hotplate.currentTempK) {
        observedCoolingUpdates++;
      }
    });
    useLabStore.getState().setHotplate({ enabled: true, targetTempK: 423.15 });
    for (let i = 0; i < 40; i++) useLabStore.getState().advancePlumes(0.05); // ~331 K
    useLabStore.getState().setHotplate({ enabled: false });
    for (let i = 0; i < 40; i++) useLabStore.getState().advancePlumes(0.05); // 2.0 s cooling (~4 UI syncs)
    unsub();
    expect(observedCoolingUpdates).toBeGreaterThanOrEqual(3);

    // 8) Direct external useLabStore.setState(...) cannot bypass hotplate grounding reconciliation
    useLabStore.setState((s) => ({
      hotplate: { ...s.hotplate, enabled: false, currentTempK: 295.15 },
      selectedEquipment: null,
    }));
    expect(isHotplateVisible(useLabStore.getState())).toBe(false);
    expect(useLabStore.getState().vessels.find((v) => v.id === v3Id)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
  });

  it('prevents chassis side-clipping, bench-item/bottle overlap on hotplate, moveHotplate vessel collisions, and selected-burner extinguish clipping', () => {
    const lab = useLabStore.getState();

    // 1) Moving or dragging a vessel just outside HOTPLATE_HEAT_RADIUS (0.14 m) while hotplate is visible/cooling
    //    MUST push it cleanly outside the hotplate chassis instead of embedding it into the side!
    const vSideId = lab.spawnVessel('beaker', 'Side Beaker', 250);
    useLabStore.getState().setHotplate({ enabled: true, targetTempK: 423.15 });
    for (let i = 0; i < 30; i++) useLabStore.getState().advancePlumes(0.05);
    useLabStore.getState().setHotplate({ enabled: false }); // still visible & cooling (> 302 K)
    expect(isHotplateVisible(useLabStore.getState())).toBe(true);

    const hpPos = useLabStore.getState().hotplate.position;
    useLabStore.getState().moveVessel(vSideId, [hpPos[0] + 0.14, BENCH_TOP_Y, hpPos[2]]);
    const sideAfterMove = useLabStore.getState().vessels.find((v) => v.id === vSideId)!;
    const distAfterMove = Math.hypot(
      sideAfterMove.position[0] - hpPos[0],
      sideAfterMove.position[2] - hpPos[2]
    );
    expect(distAfterMove).toBeGreaterThanOrEqual(0.185);

    const dragRes = resolveLiveDragPosition(vSideId, hpPos[0] + 0.145, hpPos[2], 0.072, false, true);
    expect(dragRes.snapTarget).toBeNull();
    expect(Math.hypot(dragRes.position[0] - hpPos[0], dragRes.position[2] - hpPos[2])).toBeGreaterThanOrEqual(
      0.195
    );

    // 2) Turning hotplate ON when a bench item or staged bottle sits at hotplate coords displaces them outside chassis
    useLabStore.getState().resetBench();
    const hpDef = useLabStore.getState().hotplate.position;
    const crucibleId = useLabStore.getState().spawnBenchItem({
      id: 'crucible',
      name: 'Porcelain Crucible',
      category: 'heating',
      itemModel: 'crucible',
    });
    const bottleId = useLabStore.getState().stageStandaloneBottle('ethanol');
    useLabStore.getState().moveBenchItem(crucibleId, [hpDef[0], BENCH_TOP_Y, hpDef[2]]);
    useLabStore.getState().moveStagedBottle(bottleId, [hpDef[0] + 0.05, BENCH_TOP_Y, hpDef[2]]);
    useLabStore.getState().setHotplate({ enabled: true });
    const crucibleAfter = useLabStore.getState().benchItems.find((b) => b.id === crucibleId)!;
    const bottleAfter = useLabStore.getState().stagedReagents.find((b) => b.id === bottleId)!;
    expect(Math.hypot(crucibleAfter.position[0] - hpDef[0], crucibleAfter.position[2] - hpDef[2])).toBeGreaterThanOrEqual(
      0.165
    );
    expect(Math.hypot(bottleAfter.position[0] - hpDef[0], bottleAfter.position[2] - hpDef[2])).toBeGreaterThanOrEqual(
      0.18
    );

    // 3) Moving a hotplate carrying a beaker onto a second bench beaker nudges the second beaker aside (zero merge!)
    useLabStore.getState().resetBench();
    const vCarry = useLabStore.getState().spawnVessel('beaker', 'Carried Beaker', 250);
    const vStationary = useLabStore.getState().spawnVessel('beaker', 'Stationary Beaker', 250);
    useLabStore.getState().placeVesselOnHotplate(vCarry);
    useLabStore.getState().moveVessel(vStationary, [0.05, BENCH_TOP_Y, 0.14]);
    useLabStore.getState().moveHotplate([0.05, BENCH_TOP_Y, 0.14]);
    const carryAfter = useLabStore.getState().vessels.find((v) => v.id === vCarry)!;
    const statAfter = useLabStore.getState().vessels.find((v) => v.id === vStationary)!;
    expect(carryAfter.position[1]).toBeCloseTo(BENCH_TOP_Y + HOTPLATE_TOP_HEIGHT, 4);
    expect(Math.hypot(carryAfter.position[0] - statAfter.position[0], carryAfter.position[2] - statAfter.position[2])).toBeGreaterThanOrEqual(
      0.18
    );

    // 4) Extinguishing a selected Bunsen burner from its 3D toolbar keeps the seated vessel cleanly on the tripod
    //    (zero barrel clipping!), and deselecting immediately hides the burner & drops the vessel to BENCH_TOP_Y!
    useLabStore.getState().resetBench();
    const vBurner = useLabStore.getState().spawnVessel('beaker', 'Burner Beaker', 250);
    useLabStore.getState().placeVesselOverBurner(vBurner);
    useLabStore.getState().selectEquipment('burner');
    useLabStore.getState().setBurner({ enabled: false });
    expect(isBurnerVisible(useLabStore.getState())).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === vBurner)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
      4
    );
    useLabStore.getState().selectEquipment(null);
    expect(isBurnerVisible(useLabStore.getState())).toBe(false);
    expect(useLabStore.getState().burner.attachedVesselId).toBeNull();
    expect(useLabStore.getState().vessels.find((v) => v.id === vBurner)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);

    // 5) Hiding Retort Stand with a lit burner underneath elevates the dropped vessel onto the burner tripod (no barrel clip!),
    //    whereas hiding Retort Stand with an extinguished burner grounds the vessel cleanly and hides the burner!
    useLabStore.getState().resetBench();
    const vStandLit = useLabStore.getState().spawnVessel('beaker', 'Stand Lit Beaker', 250);
    useLabStore.getState().mountVesselOnStand(vStandLit);
    useLabStore.getState().placeBurnerUnderStand();
    useLabStore.getState().setBurner({ enabled: true });
    useLabStore.getState().setRetortStandVisible(false);
    expect(isBurnerVisible(useLabStore.getState())).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === vStandLit)!.position[1]).toBeCloseTo(
      BENCH_TOP_Y + BURNER_TRIPOD_HEIGHT_OFFSET,
      4
    );

    useLabStore.getState().resetBench();
    const vStandOff = useLabStore.getState().spawnVessel('beaker', 'Stand Off Beaker', 250);
    useLabStore.getState().mountVesselOnStand(vStandOff);
    useLabStore.getState().placeBurnerUnderStand();
    useLabStore.getState().setBurner({ enabled: false });
    useLabStore.getState().setRetortStandVisible(false);
    expect(isBurnerVisible(useLabStore.getState())).toBe(false);
    expect(useLabStore.getState().vessels.find((v) => v.id === vStandOff)!.position[1]).toBeCloseTo(BENCH_TOP_Y, 4);
  });
});
