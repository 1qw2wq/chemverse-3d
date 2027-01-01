import { beforeEach, describe, expect, it } from 'vitest';
import {
  BENCH_TOP_Y,
  computeBalanceGrossMassG,
  computeVesselSolidState,
  EQUIPMENT_DISPLAY_NAMES,
  getEquipmentDisplayName,
  useLabStore,
  type BuiltinEquipmentId,
} from '@/store/labStore';
import { getPipetteStepPresets } from '@/engine/chemistry/toolSpecs';
import { matchesSearchQuery } from '@/lib/utils';

describe('Two-Object Click Interactions, Seamless Pouring, Pipette, Solvents & Realistic Particle Fill', () => {
  beforeEach(() => {
    useLabStore.getState().resetBench();
  });

  it('click-2-objects: Vessel A (liquid) -> Vessel B starts seamless continuous pour and pauses on repeat click', () => {
    const lab = useLabStore.getState();
    const aId = lab.spawnVessel('beaker', 'Beaker A', 250);
    const bId = lab.spawnVessel('beaker', 'Beaker B', 250);
    lab.addReagent(aId, 'h2o', 2.775, undefined, 50);

    // Click Vessel A -> arms Vessel A
    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: aId, label: 'Beaker A' });
    expect(useLabStore.getState().armedObject?.id).toBe(aId);
    expect(useLabStore.getState().activePour).toBeNull();

    // Click Vessel B -> immediately starts continuous pour A -> B
    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: bId, label: 'Beaker B' });
    const ap = useLabStore.getState().activePour;
    expect(ap?.sourceId).toBe(aId);
    expect(ap?.targetId).toBe(bId);
    expect(ap?.isStreaming).toBe(true);

    // Step simulation -> transfers real liquid volume from A to B
    for (let i = 0; i < 20; i++) useLabStore.getState().advancePlumes(0.05);
    const vA = useLabStore.getState().vessels.find((v) => v.id === aId)!;
    const vB = useLabStore.getState().vessels.find((v) => v.id === bId)!;
    expect(vA.volumeMl).toBeLessThan(45);
    expect(vB.volumeMl).toBeGreaterThan(5);

    // Calling interactBetweenObjects(A, B) while streaming pauses cleanly
    const paused = useLabStore
      .getState()
      .interactBetweenObjects(
        { kind: 'vessel', id: aId, label: 'Beaker A' },
        { kind: 'vessel', id: bId, label: 'Beaker B' }
      );
    expect(paused).toBe(true);
    expect(useLabStore.getState().activePour?.isStreaming).toBe(false);
  });

  it('click-2-objects: Shift+Click (selectOnly) switches selection without triggering a pour', () => {
    const lab = useLabStore.getState();
    const aId = lab.spawnVessel('beaker', 'Beaker A', 250);
    const bId = lab.spawnVessel('beaker', 'Beaker B', 250);
    lab.addReagent(aId, 'h2o', 2.775, undefined, 50);

    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: aId, label: 'Beaker A' });
    useLabStore
      .getState()
      .handleObjectClick({ kind: 'vessel', id: bId, label: 'Beaker B' }, { selectOnly: true });

    expect(useLabStore.getState().activePour).toBeNull();
    expect(useLabStore.getState().selectedVesselId).toBe(bId);
    expect(useLabStore.getState().armedObject?.id).toBe(bId);
  });

  it('click-2-objects: Vessel A (dry solids) -> Vessel B transfers dry solids and spawns particles without fake water', () => {
    const lab = useLabStore.getState();
    const aId = lab.spawnVessel('beaker', 'Dry A', 250);
    const bId = lab.spawnVessel('beaker', 'Dry B', 250);
    lab.addReagent(aId, 'nacl', 0.5);

    const beforeA = computeVesselSolidState(useLabStore.getState().vessels.find((v) => v.id === aId)!);
    expect(beforeA.undissolvedSolidMl).toBeGreaterThan(10);
    expect(beforeA.totalSolidMassG).toBeGreaterThan(20);

    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: aId, label: 'Dry A' });
    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: bId, label: 'Dry B' });

    const afterA = useLabStore.getState().vessels.find((v) => v.id === aId)!;
    const afterB = useLabStore.getState().vessels.find((v) => v.id === bId)!;
    expect(afterA.contents['nacl'] ?? 0).toBeLessThan(0.01);
    expect(afterB.contents['nacl'] ?? 0).toBeGreaterThan(0.45);
    expect(afterB.volumeMl).toBe(0);
    expect(useLabStore.getState().solidParticles.some((p) => p.vesselId === bId)).toBe(true);
    expect(useLabStore.getState().activePour?.isDrySolidPour).toBe(true);
  });

  it('pipette works reliably across auto/draw/dispense modes, bottles, vessels & zero-container solvent loading', () => {
    const lab = useLabStore.getState();
    const pipId = lab.spawnBenchItem({
      id: 'pipette_pasteur',
      name: '3 mL Pasteur Pipette',
      category: 'handling',
      itemModel: 'dropper_pipette',
    });

    // 1) Load solvent directly into pipette with ZERO containers on the bench!
    expect(useLabStore.getState().vessels.length).toBe(0);
    useLabStore.getState().loadSolventIntoPipette(pipId, 'ethanol', 1.5);
    let pip = useLabStore.getState().benchItems.find((b) => b.id === pipId)!;
    expect(pip.pipettePayload?.volumeMl).toBeCloseTo(1.5, 2);

    // 2) Dispense into a newly spawned vessel via 2-object click (Pipette -> Vessel)
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Target', 100);
    useLabStore.getState().handleObjectClick({ kind: 'bench_item', id: pipId, label: pip.name }, { selectOnly: true });
    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: v1, label: 'Target' });
    pip = useLabStore.getState().benchItems.find((b) => b.id === pipId)!;
    expect(pip.pipettePayload?.volumeMl ?? 0).toBeLessThan(1.5);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.volumeMl).toBeGreaterThan(0);

    // 3) Draw directly from a standalone reagent bottle via click Pipette -> Bottle
    useLabStore.getState().emptyPipette(pipId);
    const bottleId = useLabStore.getState().stageStandaloneBottle('hcl');
    useLabStore.getState().handleObjectClick({ kind: 'bench_item', id: pipId, label: pip.name }, { selectOnly: true });
    useLabStore.getState().handleObjectClick({ kind: 'staged_bottle', id: bottleId, label: 'HCl' });
    pip = useLabStore.getState().benchItems.find((b) => b.id === pipId)!;
    expect(pip.pipettePayload?.volumeMl ?? 0).toBeGreaterThan(0);
    expect(useLabStore.getState().activePipetteAction?.phase).toBe('aspirating');

    // 4) Explicit 'draw' mode tops up from a vessel even when already partially loaded
    const v2 = useLabStore.getState().spawnVessel('beaker', 'Source', 100);
    useLabStore.getState().addReagent(v2, 'h2o', 2.0, undefined, 40);
    useLabStore.getState().setPipetteMode(pipId, 'draw');
    const volBeforeDraw = useLabStore.getState().benchItems.find((b) => b.id === pipId)!.pipettePayload!.volumeMl;
    useLabStore.getState().handleObjectClick({ kind: 'vessel', id: v2, label: 'Source' });
    const volAfterDraw = useLabStore.getState().benchItems.find((b) => b.id === pipId)!.pipettePayload!.volumeMl;
    expect(volAfterDraw).toBeGreaterThan(volBeforeDraw);
  });

  it('zero-container solvent workflow: quickGetSolvent & stageStandaloneBottle work on an empty bench', () => {
    expect(useLabStore.getState().vessels.length).toBe(0);

    // Standalone bottle does NOT force a fake water beaker onto the bench
    const bottleId = useLabStore.getState().stageStandaloneBottle('acetone');
    expect(bottleId).toBeTruthy();
    expect(useLabStore.getState().vessels.length).toBe(0);
    expect(useLabStore.getState().stagedReagents.length).toBe(1);
    expect(useLabStore.getState().stagedReagents[0]!.standalone).toBe(true);

    // quickGetSolvent creates a clean filled beaker on an empty bench with real solvent moles & volume
    const vid = useLabStore.getState().quickGetSolvent('ethanol', 75);
    const v = useLabStore.getState().vessels.find((x) => x.id === vid)!;
    expect(v).toBeDefined();
    expect(v.volumeMl).toBeCloseTo(75, 0);
    expect(v.contents['ethanol'] ?? 0).toBeGreaterThan(1.0);
  });

  it('realistic particle accumulation: adding many particles gradually fills container without disappearing', () => {
    const lab = useLabStore.getState();
    const dryId = lab.spawnVessel('beaker', 'Dry Fill Beaker', 100);

    // Add repeated batches of dry salt into an empty 100 mL beaker
    const fills: number[] = [];
    for (let i = 0; i < 6; i++) {
      useLabStore.getState().addReagent(dryId, 'nacl', 0.35);
      const st = computeVesselSolidState(useLabStore.getState().vessels.find((v) => v.id === dryId)!);
      fills.push(st.bedFillFrac);
    }

    // Bed height must strictly increase then clamp near capacity (never reset to 0!)
    expect(fills[0]!).toBeGreaterThan(0.05);
    expect(fills[2]!).toBeGreaterThan(fills[0]!);
    expect(fills[5]!).toBeGreaterThan(0.5);
    expect(fills[5]!).toBeLessThanOrEqual(0.95);

    // Step simulation for 6 seconds: dry solid particles must NOT disappear!
    const countBefore = useLabStore.getState().solidParticles.filter((p) => p.vesselId === dryId).length;
    expect(countBefore).toBeGreaterThan(20);
    for (let i = 0; i < 120; i++) useLabStore.getState().advancePlumes(0.05);
    const countAfter = useLabStore.getState().solidParticles.filter((p) => p.vesselId === dryId).length;
    expect(countAfter).toBe(countBefore);

    // Wet supersaturated vessel: adding excess CuSO4 past solubility limit persists undissolved solids!
    const wetId = useLabStore.getState().spawnVessel('beaker', 'Wet Saturated Beaker', 100);
    useLabStore.getState().addReagent(wetId, 'h2o', 1.11, undefined, 20);
    useLabStore.getState().addReagent(wetId, 'cuso4', 0.45); // >> 1.4 M * 0.02 L = 0.028 mol solubility!
    const wetSolid = computeVesselSolidState(useLabStore.getState().vessels.find((v) => v.id === wetId)!);
    expect(wetSolid.undissolvedSolidMl).toBeGreaterThan(10);
    expect(wetSolid.speciesUndissolvedFrac['cuso4']).toBeGreaterThan(0.8);
    expect(useLabStore.getState().vessels.find((v) => v.id === wetId)!.volumeMl).toBeGreaterThan(20);

    // Advance 10 full seconds — saturated excess particles MUST persist instead of vanishing!
    for (let i = 0; i < 200; i++) useLabStore.getState().advancePlumes(0.05);
    const wetParticlesAfter = useLabStore.getState().solidParticles.filter((p) => p.vesselId === wetId);
    expect(wetParticlesAfter.length).toBeGreaterThan(0);
    expect(wetParticlesAfter.every((p) => p.remainingFrac >= 0.5)).toBe(true);
  });

  it('complex tools coupling & usability: vacuum+buchner, kipp+syringe+inject, distillation, pH meter auto-positioning, emptyVessel', () => {
    const lab = useLabStore.getState();
    // 1) Vacuum Pump <-> Büchner Funnel coupling via 2-object click
    const pumpId = lab.spawnBenchItem({
      id: 'vacuum_pump',
      name: 'Vacuum Pump',
      category: 'separation',
      itemModel: 'vacuum_pump',
    });
    const buchnerId = lab.spawnBenchItem({
      id: 'buchner_funnel',
      name: 'Büchner Funnel',
      category: 'separation',
      itemModel: 'buchner_funnel',
    });
    useLabStore.getState().handleObjectClick({ kind: 'bench_item', id: pumpId, label: 'Vacuum Pump' }, { selectOnly: true });
    useLabStore.getState().handleObjectClick({ kind: 'bench_item', id: buchnerId, label: 'Büchner Funnel' });
    expect(useLabStore.getState().benchItems.find((b) => b.id === pumpId)?.linkedItemId).toBe(buchnerId);
    expect(useLabStore.getState().benchItems.find((b) => b.id === buchnerId)?.linkedItemId).toBe(pumpId);

    // 2) Kipp Generator <-> Gas Syringe -> Inject into sealed Vessel
    const kippId = lab.spawnBenchItem({
      id: 'kipp_co2',
      name: 'Kipp CO2 Generator',
      category: 'gas',
      itemModel: 'kipp_generator',
    });
    const syrId = lab.spawnBenchItem({
      id: 'gas_syringe_100',
      name: '100 mL Gas Syringe',
      category: 'gas',
      itemModel: 'gas_syringe',
    });
    useLabStore.getState().interactBetweenObjects(
      { kind: 'bench_item', id: syrId, label: 'Gas Syringe' },
      { kind: 'bench_item', id: kippId, label: 'Kipp Generator' }
    );
    expect(useLabStore.getState().benchItems.find((b) => b.id === syrId)?.numericValue).toBe(25);

    const sealedId = useLabStore.getState().spawnVessel('pressure_flask', 'Sealed Flask', 250);
    useLabStore.getState().updateVesselParam(sealedId, { sealed: true });
    const pBefore = useLabStore.getState().vessels.find((v) => v.id === sealedId)!.pressurePa;
    useLabStore.getState().injectGasSyringe(syrId, sealedId);
    expect(useLabStore.getState().vessels.find((v) => v.id === sealedId)!.pressurePa).toBeGreaterThan(pBefore);
    expect(useLabStore.getState().benchItems.find((b) => b.id === syrId)?.numericValue).toBe(0);

    // 3) Distillation rig collects volatile ethanol fraction into receiving flask
    const potId = useLabStore.getState().spawnVessel('round_bottom', 'Boiling Pot', 250);
    useLabStore.getState().addReagent(potId, 'h2o', 2.0, undefined, 40);
    useLabStore.getState().addReagent(potId, 'ethanol', 0.8, undefined, 45);
    const rigId = useLabStore.getState().spawnBenchItem({
      id: 'distillation_rig',
      name: 'Distillation Rig',
      category: 'separation',
      itemModel: 'distillation_rig',
    });
    const rxId = useLabStore.getState().collectDistillate(rigId, potId);
    expect(rxId).toBeTruthy();
    const rxVessel = useLabStore.getState().vessels.find((v) => v.id === rxId)!;
    expect(rxVessel.contents['ethanol'] ?? 0).toBeGreaterThan(0.1);

    // 4) pH meter console auto-positions vessel right beneath its electrode arm on 2-click
    const phId = useLabStore.getState().spawnBenchItem({
      id: 'ph_meter_console',
      name: 'Benchtop pH Meter',
      category: 'probes',
      itemModel: 'ph_meter_console',
    });
    const phMeter = useLabStore.getState().benchItems.find((b) => b.id === phId)!;
    useLabStore.getState().interactBetweenObjects(
      { kind: 'bench_item', id: phId, label: 'pH Meter' },
      { kind: 'vessel', id: potId, label: 'Boiling Pot' }
    );
    const movedPot = useLabStore.getState().vessels.find((v) => v.id === potId)!;
    expect(Math.hypot(movedPot.position[0] - (phMeter.position[0] + 0.168), movedPot.position[2] - (phMeter.position[2] + 0.014))).toBeLessThan(0.05);

    // 5) emptyVessel clears liquid, solids, contents, and sediment cleanly
    useLabStore.getState().emptyVessel(potId);
    const emptied = useLabStore.getState().vessels.find((v) => v.id === potId)!;
    expect(emptied.volumeMl).toBe(0);
    expect(Object.keys(emptied.contents).length).toBe(0);
  });

  it('regression: dry-solid pour animation survives advancePlumes frames and partial transfer keeps remaining source particles', () => {
    const lab = useLabStore.getState();
    const bigSrc = lab.spawnVessel('beaker', 'Big Dry Source', 250);
    const smallDst = lab.spawnVessel('beaker', 'Small 50 mL', 50);
    // Fill bigSrc with ~140 mL of packed NaCl (~3.4 mol)
    for (let i = 0; i < 6; i++) {
      useLabStore.getState().addReagent(bigSrc, 'nacl', 0.5);
    }
    const srcParticlesBefore = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === bigSrc).length;
    expect(srcParticlesBefore).toBeGreaterThan(40);

    // Pour into smaller 50 mL beaker (partial transfer only!)
    const moved = useLabStore.getState().pourDrySolidsBetweenVessels(bigSrc, smallDst, 1.0);
    expect(moved).toBeGreaterThan(0);

    // Advance 10 frames: dry-solid pour animation MUST stay streaming & tilted (not killed on frame 1!)
    for (let f = 0; f < 10; f++) {
      useLabStore.getState().advancePlumes(0.016);
    }
    const ap = useLabStore.getState().activePour;
    expect(ap?.isDrySolidPour).toBe(true);
    expect(ap?.isStreaming).toBe(true);
    expect(ap?.tiltAngle).toBeGreaterThan(0.9);

    // Source still has >50% of its NaCl, so it MUST retain solid particles too!
    const srcAfter = useLabStore.getState().vessels.find((v) => v.id === bigSrc)!;
    expect(srcAfter.contents['nacl'] ?? 0).toBeGreaterThan(1.0);
    const srcParticlesAfter = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === bigSrc).length;
    expect(srcParticlesAfter).toBeGreaterThan(15);
  });

  it('regression: wet solid additions clamp at capacity and settled grains sit on top of rising wet bed', () => {
    const lab = useLabStore.getState();
    const wetId = lab.spawnVessel('beaker', 'Shallow Wet 100 mL', 100);
    lab.addReagent(wetId, 'h2o', 0.83, undefined, 15);
    // Add huge excess of solid NaCl past 100 mL capacity
    for (let i = 0; i < 12; i++) {
      useLabStore.getState().addReagent(wetId, 'nacl', 0.5);
    }
    const vAfter = useLabStore.getState().vessels.find((v) => v.id === wetId)!;
    // Moles must be clamped (cannot cram 6.0 mol of NaCl into a 100 mL beaker!)
    expect(vAfter.contents['nacl'] ?? 0).toBeLessThan(3.5);
    const sState = computeVesselSolidState(vAfter);
    expect(sState.bedFillFrac).toBeGreaterThan(0.6);

    // Step simulation so particles settle onto wetBedBase (normalized near top of rising bed, not 0.04!)
    for (let i = 0; i < 120; i++) {
      useLabStore.getState().advancePlumes(0.05);
    }
    const settled = useLabStore.getState().solidParticles.filter((p) => p.vesselId === wetId);
    expect(settled.length).toBeGreaterThan(0);
    const avgY = settled.reduce((acc, p) => acc + p.localPos[1], 0) / settled.length;
    expect(avgY).toBeGreaterThan(0.55);
  });

  it('regression: pipette respects selectedVesselId on toolbar Dispense and triggers instant PbI2 precipitate flocs', () => {
    const lab = useLabStore.getState();
    const srcA = lab.spawnVessel('beaker', 'KI Source', 100);
    const dstB = lab.spawnVessel('beaker', 'Pb(NO3)2 Target', 100);
    lab.addReagent(srcA, 'h2o', 1.66, undefined, 30);
    lab.addReagent(srcA, 'ki', 0.05);
    lab.addReagent(dstB, 'h2o', 1.66, undefined, 30);
    lab.addReagent(dstB, 'pb_no3_2', 0.05);

    const pipId = lab.spawnBenchItem({
      id: 'pipette_pasteur',
      name: 'Pasteur Pipette',
      category: 'handling',
      itemModel: 'dropper_pipette',
    });

    // Draw from srcA
    useLabStore.getState().aspiratePipette(pipId, srcA, 1.5);
    // Now select dstB and call dispensePipette with undefined vesselId (as 3D toolbar button does!)
    useLabStore.getState().selectVessel(dstB);
    const volABefore = useLabStore.getState().vessels.find((v) => v.id === srcA)!.volumeMl;
    const volBBefore = useLabStore.getState().vessels.find((v) => v.id === dstB)!.volumeMl;
    useLabStore.getState().dispensePipette(pipId, undefined, 1.0);

    const vA = useLabStore.getState().vessels.find((v) => v.id === srcA)!;
    const vB = useLabStore.getState().vessels.find((v) => v.id === dstB)!;
    // Must dispense into selected dstB, NOT back into stale srcA!
    expect(vA.volumeMl).toBeCloseTo(volABefore, 2);
    expect(vB.volumeMl).toBeGreaterThan(volBBefore);
    // Instant golden PbI2 precipitate flocs spawned!
    const flocsB = useLabStore
      .getState()
      .solidParticles.filter((p) => p.vesselId === dstB && p.kind === 'floc');
    expect(flocsB.length).toBeGreaterThan(20);
  });

  it('regression: complex tool controls (baths Power OFF, heating mantle presets, UV-Vis wavelength persistence, analytical balance mass)', () => {
    const lab = useLabStore.getState();

    // 1) Water Bath & Ice Bath power OFF properly
    const wbId = lab.spawnBenchItem({ id: 'water_bath', name: 'Water Bath', category: 'heating', itemModel: 'water_bath' });
    useLabStore.getState().interactBenchItem(wbId, undefined, { forceActive: true });
    expect(useLabStore.getState().benchItems.find((b) => b.id === wbId)?.active).toBe(true);
    useLabStore.getState().interactBenchItem(wbId);
    expect(useLabStore.getState().benchItems.find((b) => b.id === wbId)?.active).toBe(false);

    const ibId = lab.spawnBenchItem({ id: 'ice_bath', name: 'Ice Bath', category: 'heating', itemModel: 'ice_bath' });
    useLabStore.getState().interactBenchItem(ibId, undefined, { forceActive: true });
    expect(useLabStore.getState().benchItems.find((b) => b.id === ibId)?.active).toBe(true);
    useLabStore.getState().interactBenchItem(ibId);
    expect(useLabStore.getState().benchItems.find((b) => b.id === ibId)?.active).toBe(false);

    // 2) Heating Mantle switching temperature presets stays ON (forceActive)
    const hmId = lab.spawnBenchItem({ id: 'heating_mantle', name: 'Heating Mantle', category: 'heating', itemModel: 'heating_mantle' });
    useLabStore.getState().updateBenchItemConfig(hmId, { customTempC: 180 });
    useLabStore.getState().interactBenchItem(hmId, undefined, { forceActive: true });
    expect(useLabStore.getState().benchItems.find((b) => b.id === hmId)?.active).toBe(true);
    useLabStore.getState().updateBenchItemConfig(hmId, { customTempC: 260 });
    useLabStore.getState().interactBenchItem(hmId, undefined, { forceActive: true });
    const hmAfter = useLabStore.getState().benchItems.find((b) => b.id === hmId)!;
    expect(hmAfter.active).toBe(true);
    expect(hmAfter.numericValue).toBe(260);

    // 3) UV-Vis Spectrophotometer preserves custom wavelength across 2 Hz advancePlumes sync!
    const vBlue = lab.spawnVessel('beaker', 'CuSO4 Sample', 100);
    lab.addReagent(vBlue, 'h2o', 2.0, undefined, 40);
    lab.addReagent(vBlue, 'cuso4', 0.05);
    const uvId = lab.spawnBenchItem({ id: 'spectrophotometer', name: 'UV-Vis Spec', category: 'probes', itemModel: 'uv_vis_spec' });
    useLabStore.getState().updateBenchItemConfig(uvId, { customWavelengthNm: 635 });
    useLabStore.getState().interactBenchItem(uvId, vBlue, { forceActive: true });
    for (let i = 0; i < 20; i++) useLabStore.getState().advancePlumes(0.05);
    const uvAfter = useLabStore.getState().benchItems.find((b) => b.id === uvId)!;
    expect(uvAfter.statusText).toContain('635 nm');

    // 4) Analytical Balance weighs weighing_boat_pack (1.20 g) accurately instead of 48 g fallback!
    const balPos = useLabStore.getState().balance.position;
    const boatId = lab.spawnBenchItem({
      id: 'weighing_boat_pack',
      name: 'Weighing Boat',
      category: 'handling',
      itemModel: 'evaporating_dish',
    });
    useLabStore.getState().moveBenchItem(boatId, [balPos[0], BENCH_TOP_Y + 0.056, balPos[2]]);
    const grossG = computeBalanceGrossMassG(useLabStore.getState());
    expect(grossG).toBeCloseTo(1.2, 1);
  });

  it('regression: pipette step-volume presets are strictly unique, ascending, and <= capacity across all capacities including 1.5 mL Pasteur', () => {
    const cases: Array<[number, boolean]> = [
      [0.01, false],
      [0.2, false],
      [0.5, false],
      [1.0, false],
      [1.5, false],
      [2.0, true],
      [3.0, false],
      [10.0, true],
      [25.0, true],
      [50.0, true],
    ];
    for (const [capMl, isGun] of cases) {
      const presets = getPipetteStepPresets(capMl, isGun);
      expect(presets.length).toBeGreaterThanOrEqual(3);
      // Strictly unique keys (no React duplicate key warnings!)
      expect(new Set(presets.map((v) => String(v))).size).toBe(presets.length);
      // Strictly ascending and bounded by capacity
      for (let i = 0; i < presets.length; i++) {
        expect(presets[i]!).toBeGreaterThan(0);
        expect(presets[i]!).toBeLessThanOrEqual(capMl + 1e-6);
        if (i > 0) expect(presets[i]!).toBeGreaterThan(presets[i - 1]!);
      }
      expect(presets[presets.length - 1]).toBeCloseTo(capMl, 4);
    }
    // Specifically verify Pasteur 1.5 mL has no duplicate 1.5 button
    expect(getPipetteStepPresets(1.5, false)).toEqual([0.05, 0.25, 0.5, 1.5]);
  });

  it('regression: spawning bench items and vessels avoids collisions with active built-in equipment (burner, hotplate, balance, stand, smokeGen, laser)', () => {
    const lab = useLabStore.getState();
    // Enable built-in bench stations including Bunsen Burner and Hotplate
    lab.setBurner({ enabled: true, position: [-0.88, BENCH_TOP_Y, 0.36] });
    lab.setHotplate({ enabled: true, position: [-0.36, BENCH_TOP_Y, 0.14] });
    lab.setBalance({ enabled: true, position: [-0.78, BENCH_TOP_Y, 0.14] });
    lab.setRetortStandVisible(true);
    lab.setSmokeGenerator({ enabled: true });
    lab.setLaserPointer({ enabled: true });

    // Spawn UV-Vis Spectrophotometer (large footprint r = 0.115 m) when Burner occupies slot 0
    const uvId = useLabStore.getState().spawnBenchItem({
      id: 'spectrophotometer',
      name: 'UV-Vis Spectrophotometer',
      category: 'probes',
      itemModel: 'uv_vis_spec',
    });
    const st = useLabStore.getState();
    const uv = st.benchItems.find((b) => b.id === uvId)!;
    const distBurner = Math.hypot(
      uv.position[0] - st.burner.position[0],
      uv.position[2] - st.burner.position[2]
    );
    const distHotplate = Math.hypot(
      uv.position[0] - st.hotplate.position[0],
      uv.position[2] - st.hotplate.position[2]
    );
    const distBalance = Math.hypot(
      uv.position[0] - st.balance.position[0],
      uv.position[2] - st.balance.position[2]
    );
    expect(distBurner).toBeGreaterThanOrEqual(0.26);
    expect(distHotplate).toBeGreaterThanOrEqual(0.24);
    expect(distBalance).toBeGreaterThanOrEqual(0.22);

    // Also verify default Bunsen Burner position (-0.98, 0.18) keeps UV-Vis visually clear of flame
    useLabStore.getState().resetBench();
    useLabStore.getState().setBurner({ enabled: true });
    useLabStore.getState().setHotplate({ enabled: true });
    const uvDefaultId = useLabStore.getState().spawnBenchItem({
      id: 'spectrophotometer',
      name: 'UV-Vis Spectrophotometer',
      category: 'probes',
      itemModel: 'uv_vis_spec',
    });
    const stDef = useLabStore.getState();
    const uvDef = stDef.benchItems.find((b) => b.id === uvDefaultId)!;
    expect(
      Math.hypot(uvDef.position[0] - stDef.burner.position[0], uvDef.position[2] - stDef.burner.position[2])
    ).toBeGreaterThanOrEqual(0.28);

    // Spawning multiple vessels also avoids the active hotplate and burner
    const v1Id = useLabStore.getState().spawnVessel('beaker', 'Beaker 1', 250);
    const v2Id = useLabStore.getState().spawnVessel('beaker', 'Beaker 2', 250);
    const st2 = useLabStore.getState();
    for (const vid of [v1Id, v2Id]) {
      const v = st2.vessels.find((x) => x.id === vid)!;
      expect(
        Math.hypot(v.position[0] - st2.hotplate.position[0], v.position[2] - st2.hotplate.position[2])
      ).toBeGreaterThanOrEqual(0.19);
      expect(
        Math.hypot(v.position[0] - st2.burner.position[0], v.position[2] - st2.burner.position[2])
      ).toBeGreaterThanOrEqual(0.15);
    }
  });

  it('regression: exclusive 3D toolbar focus clears other selections unless active pour/dispense, and armedObject uses human-readable labels', () => {
    const lab = useLabStore.getState();
    const vId = lab.spawnVessel('beaker', '250 mL Beaker', 250);
    const pipId = lab.spawnBenchItem({
      id: 'pipette_pasteur',
      name: 'Pasteur Glass Pipette',
      category: 'handling',
      itemModel: 'dropper_pipette',
    });
    const bottleId = lab.stageStandaloneBottle('cuso4');

    // Selecting bottle clears vessel/benchItem/equipment toolbar focus
    let s = useLabStore.getState();
    expect(s.activeStagedReagentId).toBe(bottleId);
    expect(s.selectedVesselId).toBeNull();
    expect(s.selectedBenchItemId).toBeNull();
    expect(s.selectedEquipment).toBeNull();

    // Selecting vessel clears bottle/benchItem/equipment focus
    s.selectVessel(vId);
    s = useLabStore.getState();
    expect(s.selectedVesselId).toBe(vId);
    expect(s.lastVesselId).toBe(vId);
    expect(s.activeStagedReagentId).toBeNull();
    expect(s.selectedBenchItemId).toBeNull();
    expect(s.selectedEquipment).toBeNull();

    // Selecting bench item clears vessel/bottle/equipment focus (while retaining lastVesselId)
    s.selectBenchItem(pipId);
    s = useLabStore.getState();
    expect(s.selectedBenchItemId).toBe(pipId);
    expect(s.selectedVesselId).toBeNull();
    expect(s.lastVesselId).toBe(vId);
    expect(s.activeStagedReagentId).toBeNull();
    expect(s.selectedEquipment).toBeNull();

    // Selecting each built-in equipment exclusively focuses it and uses human-readable armedObject.label
    const equipmentKeys = Object.keys(EQUIPMENT_DISPLAY_NAMES) as BuiltinEquipmentId[];
    for (const key of equipmentKeys) {
      useLabStore.getState().selectEquipment(key);
      const cur = useLabStore.getState();
      expect(cur.selectedEquipment).toBe(key);
      expect(cur.selectedVesselId).toBeNull();
      expect(cur.selectedBenchItemId).toBeNull();
      expect(cur.activeStagedReagentId).toBeNull();
      expect(cur.armedObject?.label).toBe(getEquipmentDisplayName(key));
      expect(cur.armedObject?.label).not.toBe(key);
    }
    useLabStore.getState().selectEquipment('burner');
    expect(useLabStore.getState().armedObject?.label).toBe('Bunsen Burner');

    // Active bottle dispensing is preserved when clicking another object
    useLabStore.getState().selectStagedBottle(bottleId);
    useLabStore.getState().setStagedDispensing(true);
    useLabStore.getState().selectVessel(vId);
    expect(useLabStore.getState().selectedVesselId).toBe(vId);
    expect(useLabStore.getState().activeStagedReagentId).toBe(bottleId);
    useLabStore.getState().setStagedDispensing(false);

    // Active vessel pour is preserved when clicking equipment
    const v2Id = useLabStore.getState().spawnVessel('beaker', 'Target Beaker', 250);
    useLabStore.getState().addReagent(vId, 'h2o', 2.0, undefined, 40);
    useLabStore.getState().startContinuousPour(vId, v2Id, 10);
    useLabStore.getState().selectVessel(vId);
    useLabStore.getState().selectEquipment('hotplate');
    expect(useLabStore.getState().selectedEquipment).toBe('hotplate');
    expect(useLabStore.getState().selectedVesselId).toBe(vId);
  });

  it('regression: multi-word inventory search matches all whitespace-separated tokens', () => {
    expect(
      matchesSearchQuery('Pasteur Pipette', ['Pasteur Glass Pipette', 'handling', 'pipette_pasteur'])
    ).toBe(true);
    expect(
      matchesSearchQuery('  pipette   pasteur ', ['Pasteur Glass Pipette', 'handling', 'pipette_pasteur'])
    ).toBe(true);
    expect(
      matchesSearchQuery('copper sulfate', ['Copper(II) Sulfate', 'CuSO₄', 'cuso4', 'salt'])
    ).toBe(true);
    expect(
      matchesSearchQuery('', ['Anything'])
    ).toBe(true);
    expect(
      matchesSearchQuery('Pasteur Centrifuge', ['Pasteur Glass Pipette', 'handling', 'pipette_pasteur'])
    ).toBe(false);
  });

  it('regression: crystalline salt bottle (CuSO4) in Spoon mode on empty bench dispenses dry solid crystals without fake water or losing bottle focus', () => {
    const lab = useLabStore.getState();
    expect(lab.vessels.length).toBe(0);

    // Stage standalone CuSO4 bottle (catalog phase === 'aqueous') and switch to Spoon mode
    const bottleId = lab.stageStandaloneBottle('cuso4');
    useLabStore.getState().setStagedToolMode('spoon');
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('spoon');

    // Scoop directly with 0 vessels on bench (simulates clicking +1 Scoop / +5 Scoops)
    useLabStore.getState().dispenseFromStaged(0.025);
    for (let k = 0; k < 5; k++) useLabStore.getState().dispenseFromStaged(0.04);

    const after = useLabStore.getState();
    // Bottle focus must NOT be wiped by auto-spawning the receiving beaker!
    expect(after.activeStagedReagentId).toBe(bottleId);
    expect(after.selectedVesselId).toBeNull();
    expect(after.vessels.length).toBe(1);

    const beaker = after.vessels[0]!;
    // Pure dry solid crystals: ZERO fake liquid water puddle or h2o solvent added!
    expect(beaker.volumeMl).toBe(0);
    expect(beaker.contents['h2o'] ?? 0).toBe(0);
    expect(beaker.contents['cuso4'] ?? 0).toBeGreaterThan(0.2);

    const solidState = computeVesselSolidState(beaker);
    expect(solidState.bedFillFrac).toBeGreaterThan(0.04);
    expect(solidState.totalSolidMassG).toBeGreaterThan(30);
    expect(after.solidParticles.filter((p) => p.vesselId === beaker.id).length).toBeGreaterThan(0);
    expect(after.stagedReagent?.scoopCount).toBe(6);
  });

  it('regression: quickGetSolvent respects lastVesselId & enforces exclusive toolbar focus; selectVessel/selectBenchItem sync armedObject; balance avoids benchItems', () => {
    const lab = useLabStore.getState();
    const v1 = lab.spawnVessel('beaker', 'Beaker 1', 250);
    const v2 = lab.spawnVessel('beaker', 'Beaker 2', 250);
    // Focus Beaker 2, then stage a standalone bottle (which clears selectedVesselId while keeping lastVesselId = v2)
    useLabStore.getState().selectVessel(v2);
    const bottleId = useLabStore.getState().stageStandaloneBottle('ethanol');
    expect(useLabStore.getState().selectedVesselId).toBeNull();
    expect(useLabStore.getState().lastVesselId).toBe(v2);
    expect(useLabStore.getState().activeStagedReagentId).toBe(bottleId);

    // Calling quickGetSolvent (like +25mL on bottle toolbar) fills lastVesselId (v2) AND clears bottle toolbar!
    const targetId = useLabStore.getState().quickGetSolvent('ethanol', 25, false);
    expect(targetId).toBe(v2);
    const st = useLabStore.getState();
    expect(st.vessels.find((v) => v.id === v1)!.volumeMl).toBe(0);
    expect(st.vessels.find((v) => v.id === v2)!.volumeMl).toBeCloseTo(25, 1);
    expect(st.selectedVesselId).toBe(v2);
    expect(st.activeStagedReagentId).toBeNull();

    // Switching from Equipment -> Vessel updates armedObject so stale 'Bunsen Burner' pill never lingers
    useLabStore.getState().selectEquipment('burner');
    expect(useLabStore.getState().armedObject?.label).toBe('Bunsen Burner');
    useLabStore.getState().selectVessel(v1);
    expect(useLabStore.getState().armedObject?.kind).toBe('vessel');
    expect(useLabStore.getState().armedObject?.label).toBe('Beaker 1');

    // Spawning Analytical Balance avoids existing benchItems placed at balance's default coordinates (-0.78, 0.14)
    const uvId = useLabStore.getState().spawnBenchItem({
      id: 'spectrophotometer',
      name: 'UV-Vis Spectrophotometer',
      category: 'probes',
      itemModel: 'uv_vis_spec',
    });
    useLabStore.getState().moveBenchItem(uvId, [-0.78, BENCH_TOP_Y, 0.14]);
    const uvPos = useLabStore.getState().benchItems.find((b) => b.id === uvId)!.position;
    useLabStore.getState().spawnBenchItem({
      id: 'analytical_balance',
      name: 'Analytical Balance',
      category: 'probes',
      itemModel: 'balance',
    });
    const balPos = useLabStore.getState().balance.position;
    expect(Math.hypot(balPos[0] - uvPos[0], balPos[2] - uvPos[2])).toBeGreaterThanOrEqual(0.22);
  });
});
