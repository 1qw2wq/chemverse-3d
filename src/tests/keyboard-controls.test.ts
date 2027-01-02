import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchKeyboardDown,
  dispatchKeyboardUp,
  focusInputWithoutTriggerSlash,
  isTypingTarget,
  releaseAllHeldKeys,
  SHORTCUT_GROUPS,
  useKeyboardUiStore,
  type FocusableInputLike,
  type KeyboardEventLike,
} from '@/lib/keyboardControls';
import { useLabStore } from '@/store/labStore';
import { useReplayStore } from '@/store/replayStore';
import { useCurriculumStore } from '@/store/curriculumStore';
import { transientSceneState } from '@/scene/vfx/sceneBridge';

function keyDown(
  key: string,
  opts: Partial<Omit<KeyboardEventLike, 'key'>> = {}
): boolean {
  const preventDefault = opts.preventDefault ?? vi.fn();
  return dispatchKeyboardDown({ key, ...opts, preventDefault });
}

function keyUp(
  key: string,
  opts: Partial<Omit<KeyboardEventLike, 'key'>> = {}
): void {
  dispatchKeyboardUp({ key, ...opts });
}

describe('Unified Keyboard Controls Across All Modes, Tools & Modals', () => {
  beforeEach(() => {
    releaseAllHeldKeys();
    useLabStore.getState().resetBench();
    useLabStore.getState().setShowLandingPage(false);
    useLabStore.getState().selectWorkspace('chem');
    useLabStore.getState().setMolecularModalOpen(false);
    useLabStore.getState().setOfflineModalOpen(false);
    useLabStore.getState().setInventoryOpen(false);
    useLabStore.getState().setTelemetryOpen(false);
    useLabStore.getState().setCurriculumOpen(false);
    useLabStore.getState().setZenMinimized(false);
    useLabStore.getState().setSoundMuted(false);
    useReplayStore.getState().clearReplay();
    useKeyboardUiStore.getState().setShortcutsOpen(false);
    useKeyboardUiStore.getState().clearToast();
  });

  it('guards text inputs, selects, contenteditable elements, focused buttons, and browser modifier combos', () => {
    expect(isTypingTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);

    // Letter shortcuts do NOT fire while typing in inputs
    const blur = vi.fn();
    const inputTarget = { tagName: 'INPUT', blur } as unknown as EventTarget;
    expect(keyDown('m', { target: inputTarget })).toBe(false);
    expect(useLabStore.getState().soundMuted).toBe(false);
    expect(keyDown('b', { target: inputTarget })).toBe(false);
    expect(useLabStore.getState().burner.enabled).toBe(false);

    // Escape blurs active input cleanly
    expect(keyDown('Escape', { target: inputTarget })).toBe(true);
    expect(blur).toHaveBeenCalledTimes(1);

    // Browser modifier combos (Ctrl/Cmd/Alt) are NEVER hijacked
    expect(keyDown('c', { ctrlKey: true })).toBe(false);
    expect(keyDown('r', { metaKey: true })).toBe(false);
    expect(keyDown('f', { altKey: true })).toBe(false);
    expect(useLabStore.getState().curriculumOpen).toBe(false);
    expect(useReplayStore.getState().mode).toBe('live');

    // Focused <button> retains native Enter / Space activation
    const btnTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
    expect(keyDown('Enter', { target: btnTarget })).toBe(false);
    expect(keyDown(' ', { code: 'Space', target: btnTarget })).toBe(false);
  });

  it('supports full Landing Page keyboard controls (Enter, 1-4 studios, C courses, Shift+1-4 demos, M mute, ?)', () => {
    useLabStore.getState().setShowLandingPage(true);

    // Mute toggle on landing page
    expect(keyDown('m')).toBe(true);
    expect(useLabStore.getState().soundMuted).toBe(true);

    // Shortcuts modal toggle & Esc close on landing page
    expect(keyDown('?')).toBe(true);
    expect(useKeyboardUiStore.getState().shortcutsOpen).toBe(true);
    // While modal open, Enter does not leak behind it
    expect(keyDown('Enter')).toBe(false);
    expect(useLabStore.getState().showLandingPage).toBe(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useKeyboardUiStore.getState().shortcutsOpen).toBe(false);

    // Press '2' -> Launch Electrochemistry studio
    expect(keyDown('2', { code: 'Digit2' })).toBe(true);
    expect(useLabStore.getState().showLandingPage).toBe(false);
    expect(useLabStore.getState().activeWorkspace).toBe('electro');

    // Return home via Shift+H, then press 'C' -> Courses
    expect(keyDown('H', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().showLandingPage).toBe(true);
    expect(keyDown('c')).toBe(true);
    expect(useLabStore.getState().showLandingPage).toBe(false);
    expect(useLabStore.getState().activeWorkspace).toBe('courses');

    // Return home, press Shift+1 -> Quick Experiment demo
    expect(keyDown('H', { shiftKey: true })).toBe(true);
    expect(keyDown('!', { code: 'Digit1', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().showLandingPage).toBe(false);
    expect(useLabStore.getState().activeWorkspace).toBe('chem');
    expect(useLabStore.getState().vessels.length).toBeGreaterThan(0);

    // Return home, press Enter -> Enter Chemistry Lab
    useLabStore.getState().setShowLandingPage(true);
    expect(keyDown('Enter')).toBe(true);
    expect(useLabStore.getState().showLandingPage).toBe(false);
    expect(useLabStore.getState().activeWorkspace).toBe('chem');
  });

  it('controls 3D camera presets (1-5, 0), Focus (F), continuous WASD/QE/+- movement & clean key release', () => {
    expect(keyDown('3', { code: 'Digit3' })).toBe(true);
    expect(useLabStore.getState().cameraPreset).toBe('flask_closeup');

    expect(keyDown('0', { code: 'Digit0' })).toBe(true);
    expect(useLabStore.getState().cameraPreset).toBe('overview');

    // Spawn a vessel and focus camera with F
    const vId = useLabStore.getState().spawnVessel('beaker', 'Focus Beaker', 250);
    useLabStore.getState().selectVessel(vId);
    expect(keyDown('f')).toBe(true);
    expect(useLabStore.getState().cameraFocusTarget?.label).toBe('Focus Beaker');

    // Continuous camera navigation keys (W/A/S/D, Q/E, +/-)
    expect(keyDown('w', { code: 'KeyW' })).toBe(true);
    expect(keyDown('a', { code: 'KeyA' })).toBe(true);
    expect(keyDown('q', { code: 'KeyQ' })).toBe(true);
    expect(keyDown('=', { code: 'Equal' })).toBe(true);
    expect(transientSceneState.cameraKeyInput.forward).toBe(true);
    expect(transientSceneState.cameraKeyInput.panLeft).toBe(true);
    expect(transientSceneState.cameraKeyInput.orbitLeft).toBe(true);
    expect(transientSceneState.cameraKeyInput.zoomIn).toBe(true);

    keyUp('w', { code: 'KeyW' });
    expect(transientSceneState.cameraKeyInput.forward).toBe(false);
    expect(transientSceneState.cameraKeyInput.panLeft).toBe(true);

    // releaseAllHeldKeys (window blur safety) clears every held camera key
    releaseAllHeldKeys();
    expect(Object.values(transientSceneState.cameraKeyInput).every((v) => v === false)).toBe(true);
  });

  it('switches workspaces (Shift+1..5), toggles panels (I, C, P, V, O, /), lighting (L), grid (G), audio (M), zen (H) & isolates modals', () => {
    expect(keyDown('@', { code: 'Digit2', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().activeWorkspace).toBe('courses');

    expect(keyDown('#', { code: 'Digit3', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().activeWorkspace).toBe('electro');

    expect(keyDown('$', { code: 'Digit4', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().activeWorkspace).toBe('biolab');

    expect(keyDown('%', { code: 'Digit5', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().activeWorkspace).toBe('circuits');

    expect(keyDown('!', { code: 'Digit1', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().activeWorkspace).toBe('chem');

    // Panels & view toggles
    expect(keyDown('i')).toBe(true);
    expect(useLabStore.getState().inventoryOpen).toBe(true);
    expect(keyDown('p')).toBe(true);
    expect(useLabStore.getState().telemetryOpen).toBe(true);
    const grid0 = useLabStore.getState().showGrid;
    expect(keyDown('g')).toBe(true);
    expect(useLabStore.getState().showGrid).toBe(!grid0);

    // Lighting cycles Daylight -> Dim -> UV Darkroom -> Daylight
    const initialLight = useLabStore.getState().lightingMode;
    expect(keyDown('l')).toBe(true);
    expect(useLabStore.getState().lightingMode).not.toBe(initialLight);

    // Mute & Zen toggles
    expect(keyDown('m')).toBe(true);
    expect(useLabStore.getState().soundMuted).toBe(true);
    expect(keyDown('h')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(true);
    expect(keyDown('h')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);

    // Modal isolation: open Molecular Modal (V), verify burner key 'b' does NOT leak to 3D lab
    expect(keyDown('v')).toBe(true);
    expect(useLabStore.getState().molecularModalOpen).toBe(true);
    expect(keyDown('b')).toBe(false);
    expect(useLabStore.getState().burner.enabled).toBe(false);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().molecularModalOpen).toBe(false);

    // Offline Manager (O) isolation & Esc close
    expect(keyDown('o')).toBe(true);
    expect(useLabStore.getState().offlineModalOpen).toBe(true);
    expect(keyDown('y')).toBe(false);
    expect(useLabStore.getState().hotplate.enabled).toBe(false);
    expect(keyDown('o')).toBe(true);
    expect(useLabStore.getState().offlineModalOpen).toBe(false);
  });

  it('controls Chem Lab vessels: cycling (N/Shift+N), arrow nudging, stir (X), seal (Z), heat cycle (J), stand mount (U), empty (Shift+E), delete', () => {
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Beaker A', 250);
    const v2 = useLabStore.getState().spawnVessel('erlenmeyer', 'Flask B', 250);
    useLabStore.getState().addReagent(v1, 'h2o', 2.0);
    useLabStore.getState().selectVessel(v1);

    // Arrow nudge moves selected vessel on benchtop
    const beforePos = [...useLabStore.getState().vessels.find((v) => v.id === v1)!.position];
    expect(keyDown('ArrowRight')).toBe(true);
    const afterPos = useLabStore.getState().vessels.find((v) => v.id === v1)!.position;
    expect(afterPos[0]).toBeGreaterThan(beforePos[0]!);

    // Precision Shift+ArrowLeft moves smaller step back
    expect(keyDown('ArrowLeft', { shiftKey: true })).toBe(true);
    const finePos = useLabStore.getState().vessels.find((v) => v.id === v1)!.position;
    expect(finePos[0]).toBeLessThan(afterPos[0]);
    expect(finePos[0]).toBeGreaterThan(beforePos[0]!);

    // Cycle Stir RPM (X)
    expect(keyDown('x')).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.stirRpm).toBe(400);
    expect(keyDown('x')).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.stirRpm).toBe(800);
    expect(keyDown('x')).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.stirRpm).toBe(0);

    // Toggle Seal (Z)
    expect(keyDown('z')).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.sealed).toBe(true);
    expect(keyDown('z')).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.sealed).toBe(false);

    // Heat station cycle (J): Hotplate -> Burner -> Off Heat
    expect(keyDown('j')).toBe(true);
    expect(useLabStore.getState().hotplate.vesselId).toBe(v1);
    expect(keyDown('j')).toBe(true);
    expect(useLabStore.getState().burner.attachedVesselId).toBe(v1);
    expect(keyDown('j')).toBe(true);
    expect(useLabStore.getState().burner.attachedVesselId).toBeNull();

    // Retort Stand mount/unmount (U)
    expect(keyDown('u')).toBe(true);
    expect(useLabStore.getState().retortStand.mountedVesselId).toBe(v1);
    expect(keyDown('u')).toBe(true);
    expect(useLabStore.getState().retortStand.mountedVesselId).toBeNull();

    // Empty vessel (Shift+E)
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.volumeMl).toBeGreaterThan(0);
    expect(keyDown('E', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.volumeMl).toBe(0);

    // Object cycling (N -> next vessel v2, Shift+N -> back to v1)
    expect(keyDown('n')).toBe(true);
    expect(useLabStore.getState().selectedVesselId).toBe(v2);
    expect(keyDown('N', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().selectedVesselId).toBe(v1);

    // Delete selected vessel
    expect(keyDown('Delete')).toBe(true);
    expect(useLabStore.getState().vessels.some((v) => v.id === v1)).toBe(false);

    // Arrow key with nothing selected falls back to camera orbit
    useLabStore.getState().clearSelection();
    expect(keyDown('ArrowLeft')).toBe(true);
    expect(transientSceneState.cameraKeyInput.orbitLeft).toBe(true);
    keyUp('ArrowLeft');
    expect(transientSceneState.cameraKeyInput.orbitLeft).toBe(false);
  });

  it('controls vessel-to-vessel pouring, staged reagent bottles & pipettes via Enter, Space (hold/release), X, Z, and [ / ]', () => {
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Source Beaker', 250);
    const v2 = useLabStore.getState().spawnVessel('beaker', 'Dest Beaker', 250);
    useLabStore.getState().addReagent(v1, 'h2o', 4.0);
    useLabStore.getState().selectVessel(v1);

    // Enter stages pour from v1 -> v2
    expect(keyDown('Enter')).toBe(true);
    expect(useLabStore.getState().activePour?.staged).toBe(true);
    expect(useLabStore.getState().activePour?.sourceId).toBe(v1);
    expect(useLabStore.getState().activePour?.targetId).toBe(v2);

    // [ / ] adjusts pour flow rate
    const initialFlow = useLabStore.getState().activePour!.flowRate;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().activePour!.flowRate).toBeGreaterThan(initialFlow);

    // Hold Space streams pour; keyUp Space stops streaming while keeping staged
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().activePour?.isStreaming).toBe(true);
    keyUp(' ', { code: 'Space' });
    expect(useLabStore.getState().activePour?.isStreaming).toBe(false);
    expect(useLabStore.getState().activePour?.staged).toBe(true);

    // Esc cancels staged pour
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().activePour).toBeNull();

    // Staged Reagent Bottle: Space hold/release, X mode cycle, [ / ] flow rate, Del puts away
    useLabStore.getState().stageStandaloneBottle('hcl', 'pour');
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('pour');

    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().stagedReagent?.isDispensing).toBe(true);
    expect(useLabStore.getState().stagedReagent?.targetVesselId).toBeTruthy();
    keyUp(' ', { code: 'Space' });
    expect(useLabStore.getState().stagedReagent?.isDispensing).toBe(false);

    // Cycle bottle dispense mode pour -> pipette via X
    expect(keyDown('x')).toBe(true);
    expect(useLabStore.getState().stagedReagent?.toolMode).toBe('pipette');

    // Delete puts away active bottle
    expect(keyDown('Delete')).toBe(true);
    expect(useLabStore.getState().stagedReagent).toBeNull();

    // Spawned Pipette: X cycles mode, Space aspirates then dispenses
    const pipId = useLabStore.getState().spawnBenchItem({
      id: 'dropper-pipette',
      name: 'Glass Dropper Pipette',
      category: 'glassware',
      itemModel: 'dropper_pipette',
    });
    useLabStore.getState().selectBenchItem(pipId);
    expect(keyDown('x')).toBe(true);
    const pipAfterMode = useLabStore.getState().benchItems.find((b) => b.id === pipId)!;
    expect(pipAfterMode.pipetteMode).toBe('draw');
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    const pipAfterDraw = useLabStore.getState().benchItems.find((b) => b.id === pipId)!;
    expect(pipAfterDraw.pipettePayload?.volumeMl ?? 0).toBeGreaterThan(0);
  });

  it('controls built-in equipment: Burner, Hotplate, Burette, Retort Stand, Balance, Thermometer, Lighter, Smoke & Laser', () => {
    // Bunsen Burner (B) + gas flow ([ / ]) + air collar (Shift+[ / ])
    expect(keyDown('b')).toBe(true);
    expect(useLabStore.getState().burner.enabled).toBe(true);
    expect(useLabStore.getState().selectedEquipment).toBe('burner');
    const gas0 = useLabStore.getState().burner.gasFlow;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().burner.gasFlow).toBeGreaterThan(gas0);
    const collar0 = useLabStore.getState().burner.airCollarOpen;
    expect(keyDown('{', { code: 'BracketLeft', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().burner.airCollarOpen).toBeLessThan(collar0);

    // Hotplate (Y) + target temp ([ / ]) + stir RPM (Shift+[ / ])
    expect(keyDown('y')).toBe(true);
    expect(useLabStore.getState().hotplate.enabled).toBe(true);
    const temp0 = useLabStore.getState().hotplate.targetTempK;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().hotplate.targetTempK).toBeGreaterThan(temp0);
    expect(keyDown('}', { code: 'BracketRight', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().hotplate.stirRpm).toBeGreaterThan(0);

    // Retort Stand (Shift+S) + PageUp/PageDown ring height
    expect(keyDown('S', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().retortStand.visible).toBe(true);
    const ring0 = useLabStore.getState().retortStand.ringHeight;
    expect(keyDown('PageUp')).toBe(true);
    expect(useLabStore.getState().retortStand.ringHeight).toBeGreaterThan(ring0);

    // Burette (Shift+B) + drop (Shift+D / Space) + stopcock (Z)
    const vTarget = useLabStore.getState().spawnVessel('erlenmeyer', 'Titration Flask', 250);
    useLabStore.getState().selectVessel(vTarget);
    expect(keyDown('B', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().burette.visible).toBe(true);
    const burVol0 = useLabStore.getState().burette.volumeMl;
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().burette.volumeMl).toBeLessThan(burVol0);
    expect(keyDown('z')).toBe(true);
    expect(useLabStore.getState().burette.stopcockOpen).toBeGreaterThan(0);

    // Analytical Balance (Shift+A) + Tare (Shift+T)
    expect(keyDown('A', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().balance.enabled).toBe(true);
    expect(keyDown('T', { shiftKey: true })).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toContain('Tared');

    // Thermometer (T), Lab Lighter (Shift+F), Smoke Generator (Shift+K), Laser Pointer (Shift+L)
    const therm0 = useLabStore.getState().probes.thermometer;
    expect(keyDown('t')).toBe(true);
    expect(useLabStore.getState().probes.thermometer).toBe(!therm0);

    expect(keyDown('F', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().lighter.enabled).toBe(true);

    expect(keyDown('K', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().smokeGenerator.enabled).toBe(true);

    expect(keyDown('L', { shiftKey: true })).toBe(true);
    expect(useLabStore.getState().laserPointer.enabled).toBe(true);
  });

  it('controls Electrochemistry, Circuits, Bio-Lab, Courses & Replay Studio completely via keyboard', () => {
    // Electrochemistry workspace
    useLabStore.getState().selectWorkspace('electro');
    const sw0 = useLabStore.getState().sandbox.switchClosed;
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().sandbox.switchClosed).toBe(!sw0);
    const conc0 = useLabStore.getState().sandbox.electrolyteConcM;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().sandbox.electrolyteConcM).toBeGreaterThan(conc0);
    expect(keyDown('z')).toBe(true);
    expect(useLabStore.getState().sandbox.cellMode).toBe('electrolytic');

    // Circuits workspace
    useLabStore.getState().selectWorkspace('circuits');
    const r0 = useLabStore.getState().sandbox.resistorOhm;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().sandbox.resistorOhm).toBeGreaterThan(r0);
    expect(keyDown('}', { code: 'BracketRight', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().sandbox.powerMode).toBe('dc_supply');
    useLabStore.getState().updateSandbox({ ledBurnedOut: true });
    expect(keyDown('z')).toBe(true);
    expect(useLabStore.getState().sandbox.ledBurnedOut).toBe(false);

    // Bio-Lab workspace
    useLabStore.getState().selectWorkspace('biolab');
    const gel0 = useLabStore.getState().sandbox.gelRunning;
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().sandbox.gelRunning).toBe(!gel0);
    const sub0 = useLabStore.getState().sandbox.substrateConcMm;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useLabStore.getState().sandbox.substrateConcMm).toBeGreaterThan(sub0);
    const temp0 = useLabStore.getState().sandbox.enzymeTempC;
    expect(keyDown('}', { code: 'BracketRight', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().sandbox.enzymeTempC).toBeGreaterThan(temp0);

    // Courses workspace: [ / ] cycles labs, Shift+[ / ] switches board, Enter loads on bench
    useLabStore.getState().selectWorkspace('courses');
    const labId0 = useCurriculumStore.getState().activeLabId;
    expect(keyDown(']', { code: 'BracketRight' })).toBe(true);
    expect(useCurriculumStore.getState().activeLabId).not.toBe(labId0);
    const board0 = useCurriculumStore.getState().selectedBoard;
    expect(keyDown('}', { code: 'BracketRight', shiftKey: true })).toBe(true);
    expect(useCurriculumStore.getState().selectedBoard).not.toBe(board0);
    expect(keyDown('Enter')).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toContain('Loaded');

    // Replay Studio: R starts & stops recording, K toggles play/pause, , / . steps frames, < / > adjusts speed
    useLabStore.getState().selectWorkspace('chem');
    expect(keyDown('r')).toBe(true);
    expect(useReplayStore.getState().mode).toBe('recording');
    useReplayStore.getState().pushLiveSample('Mid Sample');
    expect(keyDown('r')).toBe(true);
    expect(useReplayStore.getState().mode).toBe('playback');

    expect(keyDown('k')).toBe(true);
    expect(useReplayStore.getState().isPlaying).toBe(true);
    expect(keyDown('k')).toBe(true);
    expect(useReplayStore.getState().isPlaying).toBe(false);

    expect(keyDown('.', { code: 'Period' })).toBe(true);
    expect(keyDown(',', { code: 'Comma' })).toBe(true);

    const sp0 = useReplayStore.getState().playbackSpeed;
    expect(keyDown('>', { code: 'Period', shiftKey: true })).toBe(true);
    expect(useReplayStore.getState().playbackSpeed).toBeGreaterThan(sp0);
    expect(keyDown('<', { code: 'Comma', shiftKey: true })).toBe(true);
    expect(useReplayStore.getState().playbackSpeed).toBe(sp0);

    // Shortcuts catalog covers all 8 core contexts
    expect(SHORTCUT_GROUPS.length).toBe(8);
    expect(SHORTCUT_GROUPS.every((g) => g.items.length >= 4)).toBe(true);
  });

  it('keeps shortcuts working after dragging sliders/checkboxes, blocks IME composition, and prevents repeat-key flicker & cascades', () => {
    const rangeTarget = { tagName: 'INPUT', type: 'range' } as unknown as EventTarget;
    const checkboxTarget = { tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget;
    const textTarget = { tagName: 'INPUT', type: 'text' } as unknown as EventTarget;

    expect(isTypingTarget(rangeTarget)).toBe(false);
    expect(isTypingTarget(checkboxTarget)).toBe(false);
    expect(isTypingTarget(textTarget)).toBe(true);

    // Range slider keeps Arrow / PageUp native adjustment while allowing letter & Space shortcuts
    expect(keyDown('ArrowRight', { target: rangeTarget })).toBe(false);
    expect(keyDown('PageUp', { target: rangeTarget })).toBe(false);
    expect(keyDown('b', { target: rangeTarget })).toBe(true);
    expect(useLabStore.getState().burner.enabled).toBe(true);

    // Checkbox keeps native Space toggle while allowing letter shortcuts
    expect(keyDown(' ', { code: 'Space', target: checkboxTarget })).toBe(false);
    expect(keyDown('m', { target: checkboxTarget })).toBe(true);
    expect(useLabStore.getState().soundMuted).toBe(true);

    // IME composition is ignored
    expect(keyDown('b', { isComposing: true })).toBe(false);
    expect(useLabStore.getState().burner.enabled).toBe(true);

    // Auto-repeat does NOT flicker toggles or double-delete vessels
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Beaker 1', 250);
    const v2 = useLabStore.getState().spawnVessel('beaker', 'Beaker 2', 250);
    useLabStore.getState().selectVessel(v1);
    expect(keyDown('m', { repeat: true })).toBe(true);
    expect(useLabStore.getState().soundMuted).toBe(true); // unchanged on repeat

    expect(keyDown('Delete', { repeat: true })).toBe(true);
    expect(useLabStore.getState().vessels.some((v) => v.id === v1)).toBe(true); // not deleted on repeat
    expect(keyDown('Delete')).toBe(true);
    expect(useLabStore.getState().vessels.some((v) => v.id === v1)).toBe(false);
    expect(useLabStore.getState().vessels.some((v) => v.id === v2)).toBe(true);

    // Escape repeat does not cascade across layers
    useLabStore.getState().setTelemetryOpen(true);
    useLabStore.getState().setMolecularModalOpen(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().molecularModalOpen).toBe(false);
    expect(useLabStore.getState().telemetryOpen).toBe(true);
    expect(keyDown('Escape', { repeat: true })).toBe(true);
    expect(useLabStore.getState().telemetryOpen).toBe(true);
  });

  it('handles non-QWERTY layouts (AZERTY/Colemak/DE/ISO), NumLock-off numpad, sandbox isolation, Escape deselection/Zen exit, and held-key release', () => {
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Layout Beaker', 250);
    useLabStore.getState().selectVessel(v1);

    // AZERTY 'z' sits on physical KeyW -> must seal vessel, NOT pan camera forward
    expect(keyDown('z', { code: 'KeyW' })).toBe(true);
    expect(useLabStore.getState().vessels.find((v) => v.id === v1)!.sealed).toBe(true);
    expect(transientSceneState.cameraKeyInput.forward).toBe(false);

    // Colemak 'f' sits on physical KeyE -> must focus vessel, NOT orbit camera right
    expect(keyDown('f', { code: 'KeyE' })).toBe(true);
    expect(useLabStore.getState().cameraFocusTarget?.label).toBe('Layout Beaker');
    expect(transientSceneState.cameraKeyInput.orbitRight).toBe(false);

    // German '+' sits on physical BracketRight -> must zoom in, NOT adjust vessel stir RPM
    expect(keyDown('+', { code: 'BracketRight' })).toBe(true);
    expect(transientSceneState.cameraKeyInput.zoomIn).toBe(true);
    keyUp('+', { code: 'BracketRight' });
    expect(transientSceneState.cameraKeyInput.zoomIn).toBe(false);

    // NumLock-off Numpad1 sends key='End' -> must NOT trigger camera preset 1
    useLabStore.getState().setCameraPreset('overhead');
    expect(keyDown('End', { code: 'Numpad1' })).toBe(false);
    expect(useLabStore.getState().cameraPreset).toBe('overhead');

    // ISO unshifted '<' decreases replay speed; shifted '/' opens Inventory search
    const sp0 = useReplayStore.getState().playbackSpeed;
    expect(keyDown('<', { code: 'IntlBackslash', shiftKey: false })).toBe(true);
    expect(useReplayStore.getState().playbackSpeed).toBeLessThan(sp0);

    // Zen mode + '/' restores HUD, opens Inventory, and bumps deterministic focus nonce
    useLabStore.getState().setZenMinimized(true);
    const nonce0 = useKeyboardUiStore.getState().focusInventorySearchNonce;
    expect(keyDown('/', { code: 'Digit7', shiftKey: true })).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().inventoryOpen).toBe(true);
    expect(useKeyboardUiStore.getState().focusInventorySearchNonce).toBe(nonce0 + 1);

    // '/' inside KeyboardShortcutsModal bumps shortcuts filter focus nonce
    expect(keyDown('?')).toBe(true);
    const filterNonce0 = useKeyboardUiStore.getState().focusShortcutsFilterNonce;
    expect(keyDown('/')).toBe(true);
    expect(useKeyboardUiStore.getState().focusShortcutsFilterNonce).toBe(filterNonce0 + 1);
    expect(keyDown('Escape')).toBe(true);

    // Escape clears plain vessel selection (even when armedObject is null) so Arrows orbit camera again
    useLabStore.getState().setInventoryOpen(false);
    useLabStore.getState().selectVessel(v1);
    expect(useLabStore.getState().selectedVesselId).toBe(v1);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().selectedVesselId).toBeNull();

    // Escape exits Zen mode as final fallback
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);

    // Opening a modal or switching workspace releases held camera keys and streaming pour
    expect(keyDown('w', { code: 'KeyW' })).toBe(true);
    expect(transientSceneState.cameraKeyInput.forward).toBe(true);
    expect(keyDown('v')).toBe(true);
    expect(transientSceneState.cameraKeyInput.forward).toBe(false);
    expect(keyDown('Escape')).toBe(true);

    // Sandbox isolation: Bio-Lab/Electro/Circuits never mutate hidden Chem Lab vessels or equipment
    useLabStore.getState().selectVessel(v1);
    useLabStore.getState().selectWorkspace('biolab');
    expect(keyDown('Delete')).toBe(false);
    expect(keyDown('b')).toBe(false);
    expect(keyDown('y')).toBe(false);
    expect(keyDown('z')).toBe(false);
    expect(keyDown('n')).toBe(false);
    expect(useLabStore.getState().vessels.some((v) => v.id === v1)).toBe(true);
    expect(useLabStore.getState().burner.enabled).toBe(false);
    expect(useLabStore.getState().hotplate.enabled).toBe(false);
  });

  it('respects pipetteMode on Space/Enter, cycles multi-vessel pour targets on Enter, and gives truthful Burette/Replay feedback', () => {
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Beaker 1', 250);
    const v2 = useLabStore.getState().spawnVessel('beaker', 'Beaker 2', 250);
    const v3 = useLabStore.getState().spawnVessel('erlenmeyer', 'Flask 3', 250);
    useLabStore.getState().addReagent(v1, 'h2o', 4.0);
    useLabStore.getState().selectVessel(v1);

    // Multi-vessel Enter cycles pour targets v2 -> v3
    expect(keyDown('Enter')).toBe(true);
    expect(useLabStore.getState().activePour?.targetId).toBe(v2);
    expect(keyDown('Enter')).toBe(true);
    expect(useLabStore.getState().activePour?.targetId).toBe(v3);
    expect(keyDown('Escape')).toBe(true);

    // Pipette in explicit 'draw' mode aspirates even when already holding liquid;
    // 'dispense' mode when empty does NOT aspirate
    const pipId = useLabStore.getState().spawnBenchItem({
      id: 'dropper-pipette',
      name: 'Glass Dropper Pipette',
      category: 'glassware',
      itemModel: 'dropper_pipette',
    });
    useLabStore.getState().selectBenchItem(pipId);
    useLabStore.getState().setPipetteMode(pipId, 'dispense');
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useLabStore.getState().benchItems.find((b) => b.id === pipId)!.pipettePayload?.volumeMl ?? 0).toBe(0);
    expect(useKeyboardUiStore.getState().lastToast?.label).toContain('Empty');

    // Switch to 'draw' mode, draw once, then draw again -> stays drawn (does NOT dispense)
    useLabStore.getState().setPipetteMode(pipId, 'draw');
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    const afterFirstDraw =
      useLabStore.getState().benchItems.find((b) => b.id === pipId)!.pipettePayload?.volumeMl ?? 0;
    expect(afterFirstDraw).toBeGreaterThan(0);
    expect(keyDown('Enter')).toBe(true);
    const afterSecondDraw =
      useLabStore.getState().benchItems.find((b) => b.id === pipId)!.pipettePayload?.volumeMl ?? 0;
    expect(afterSecondDraw).toBeGreaterThanOrEqual(afterFirstDraw);

    // Empty burette reports truthful toast
    useLabStore.getState().setBurette({ visible: true, volumeMl: 0 });
    useLabStore.getState().selectEquipment('burette');
    expect(keyDown(' ', { code: 'Space' })).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toContain('Empty');

    // Pressing K with 0 prior keyframes reports paused snapshot truthfully
    useReplayStore.getState().clearReplay();
    expect(keyDown('k')).toBe(true);
    expect(useReplayStore.getState().isPlaying).toBe(false);
    expect(useKeyboardUiStore.getState().lastToast?.label).toContain('Paused');
  });

  it('calls preventDefault on "/" in KeyboardShortcutsModal (lab & landing) and preserves literal "/" when already focused in filter input', () => {
    // Main lab: '?' opens shortcuts modal, '/' calls preventDefault and bumps filter focus nonce
    expect(keyDown('?')).toBe(true);
    expect(useKeyboardUiStore.getState().shortcutsOpen).toBe(true);

    const invNonce0 = useKeyboardUiStore.getState().focusInventorySearchNonce;
    const filterNonce0 = useKeyboardUiStore.getState().focusShortcutsFilterNonce;
    const preventMain = vi.fn();
    expect(keyDown('/', { code: 'Slash', preventDefault: preventMain })).toBe(true);
    expect(preventMain).toHaveBeenCalledTimes(1);
    expect(useKeyboardUiStore.getState().focusShortcutsFilterNonce).toBe(filterNonce0 + 1);
    expect(useKeyboardUiStore.getState().focusInventorySearchNonce).toBe(invNonce0);
    expect(useLabStore.getState().inventoryOpen).toBe(false);

    // Auto-repeat '/' still prevents default without double-bumping focus nonce
    const preventRepeat = vi.fn();
    expect(keyDown('/', { code: 'Slash', repeat: true, preventDefault: preventRepeat })).toBe(true);
    expect(preventRepeat).toHaveBeenCalledTimes(1);
    expect(useKeyboardUiStore.getState().focusShortcutsFilterNonce).toBe(filterNonce0 + 1);

    // ISO/DE shifted '/' (Shift+7) inside shortcuts modal also prevents default
    const preventShifted = vi.fn();
    expect(
      keyDown('/', { code: 'Digit7', shiftKey: true, preventDefault: preventShifted })
    ).toBe(true);
    expect(preventShifted).toHaveBeenCalledTimes(1);
    expect(useKeyboardUiStore.getState().focusShortcutsFilterNonce).toBe(filterNonce0 + 2);

    // Once focus is inside the filter <input>, typing '/' is NOT intercepted
    const filterInputTarget = { tagName: 'INPUT', type: 'text' } as unknown as EventTarget;
    const preventInInput = vi.fn();
    expect(keyDown('/', { code: 'Slash', target: filterInputTarget, preventDefault: preventInInput })).toBe(false);
    expect(preventInInput).not.toHaveBeenCalled();

    // Landing page: '/' inside shortcuts modal also prevents default and bumps filter focus nonce
    useKeyboardUiStore.getState().setShortcutsOpen(false);
    useLabStore.getState().setShowLandingPage(true);
    expect(keyDown('?')).toBe(true);
    const landingNonce0 = useKeyboardUiStore.getState().focusShortcutsFilterNonce;
    const preventLanding = vi.fn();
    expect(keyDown('/', { code: 'Slash', preventDefault: preventLanding })).toBe(true);
    expect(preventLanding).toHaveBeenCalledTimes(1);
    expect(useKeyboardUiStore.getState().focusShortcutsFilterNonce).toBe(landingNonce0 + 1);
  });

  it('restores Zen Mode cleanly on I/P/C (even when panel was already open) and on Escape before hidden background panels', () => {
    // 1. Panel already open prior to Zen Mode -> pressing I / P / C exits Zen & keeps panel open
    useLabStore.getState().setInventoryOpen(true);
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('i')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().inventoryOpen).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toBe('Opened Inventory');
    // Pressing I again when NOT in Zen toggles it closed as usual
    expect(keyDown('i')).toBe(true);
    expect(useLabStore.getState().inventoryOpen).toBe(false);

    useLabStore.getState().setTelemetryOpen(true);
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('p')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().telemetryOpen).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toBe('Opened Telemetry Plots');
    expect(keyDown('p')).toBe(true);
    expect(useLabStore.getState().telemetryOpen).toBe(false);

    useLabStore.getState().setCurriculumOpen(true);
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('c')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().curriculumOpen).toBe(true);
    expect(useKeyboardUiStore.getState().lastToast?.label).toBe('Opened Courses');
    expect(keyDown('c')).toBe(true);
    expect(useLabStore.getState().curriculumOpen).toBe(false);

    // Panel closed prior to Zen Mode -> pressing I / P / C also exits Zen & opens panel
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('p')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().telemetryOpen).toBe(true);

    // 2. Escape in Zen Mode with hidden panels & selection restores HUD immediately without closing them
    const v1 = useLabStore.getState().spawnVessel('beaker', 'Zen Beaker', 250);
    const v2 = useLabStore.getState().spawnVessel('beaker', 'Zen Target', 250);
    useLabStore.getState().addReagent(v1, 'h2o', 3.0);
    useLabStore.getState().setInventoryOpen(true);
    useLabStore.getState().setTelemetryOpen(true);
    useLabStore.getState().selectVessel(v1);
    useLabStore.getState().setZenMinimized(true);

    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useKeyboardUiStore.getState().lastToast?.label).toBe('HUD Restored');
    // Background panels & selection remained intact when HUD was restored
    expect(useLabStore.getState().inventoryOpen).toBe(true);
    expect(useLabStore.getState().telemetryOpen).toBe(true);
    expect(useLabStore.getState().selectedVesselId).toBe(v1);

    // 3. Escape in Zen Mode still prioritizes open modals and active pours first
    useLabStore.getState().setZenMinimized(true);
    useLabStore.getState().setMolecularModalOpen(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().molecularModalOpen).toBe(false);
    expect(useLabStore.getState().zenMinimized).toBe(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);

    useLabStore.getState().stagePour(v1, v2);
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().activePour).toBeNull();
    expect(useLabStore.getState().zenMinimized).toBe(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);

    // Shortcuts modal & Offline modal also close before restoring Zen Mode
    useLabStore.getState().setZenMinimized(true);
    useKeyboardUiStore.getState().setShortcutsOpen(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useKeyboardUiStore.getState().shortcutsOpen).toBe(false);
    expect(useLabStore.getState().zenMinimized).toBe(true);
    useLabStore.getState().setOfflineModalOpen(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().offlineModalOpen).toBe(false);
    expect(useLabStore.getState().zenMinimized).toBe(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);

    // Staged bottle & replay playback stay intact when Escape restores HUD from Zen Mode
    useLabStore.getState().stageStandaloneBottle('hcl', 'pour');
    useReplayStore.getState().startRecording('Zen Rec');
    useReplayStore.getState().pushLiveSample('Mid');
    useReplayStore.getState().stopRecording();
    expect(useReplayStore.getState().mode).toBe('playback');
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('Escape')).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().stagedReagent).not.toBeNull();
    expect(useReplayStore.getState().mode).toBe('playback');

    // Auto-repeat on I/P/C from Zen Mode does not flicker panel back off
    useLabStore.getState().setInventoryOpen(true);
    useLabStore.getState().setZenMinimized(true);
    expect(keyDown('i')).toBe(true);
    expect(keyDown('i', { repeat: true })).toBe(true);
    expect(useLabStore.getState().zenMinimized).toBe(false);
    expect(useLabStore.getState().inventoryOpen).toBe(true);
  });

  it('focusInputWithoutTriggerSlash blocks stray "/" keypress/beforeinput while immediately accepting fast follow-up typing and intentional "/"', () => {
    const createMockInput = () => {
      const listeners = new Map<string, Set<EventListener>>();
      const focus = vi.fn();
      const select = vi.fn();
      const input: FocusableInputLike & {
        emit: (type: string, ev: Record<string, unknown>) => { prevented: boolean };
        listenerCount: () => number;
      } = {
        focus,
        select,
        addEventListener(type, fn) {
          let set = listeners.get(type);
          if (!set) {
            set = new Set();
            listeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener(type, fn) {
          listeners.get(type)?.delete(fn);
        },
        emit(type, ev) {
          let prevented = false;
          const eventObj = {
            ...ev,
            preventDefault: () => {
              prevented = true;
            },
          } as unknown as Event;
          for (const fn of [...(listeners.get(type) ?? [])]) {
            fn(eventObj);
          }
          return { prevented };
        },
        listenerCount() {
          let total = 0;
          for (const set of listeners.values()) total += set.size;
          return total;
        },
      };
      return input;
    };

    // 1. Focuses & selects immediately and suppresses stray '/' keypress + beforeinput (no keydown on input)
    const input1 = createMockInput();
    const cleanup1 = focusInputWithoutTriggerSlash(input1, 5000);
    expect(input1.focus).toHaveBeenCalledTimes(1);
    expect(input1.select).toHaveBeenCalledTimes(1);
    expect(input1.emit('keypress', { key: '/' }).prevented).toBe(true);
    expect(input1.emit('beforeinput', { inputType: 'insertText', data: '/' }).prevented).toBe(true);
    // Consuming stray beforeinput disarms and removes all listeners cleanly
    expect(input1.listenerCount()).toBe(0);
    cleanup1();

    // 2. Fast burst '/pour' (0ms after focus): fresh keydown('p') disarms immediately -> zero dropped chars
    const input2 = createMockInput();
    focusInputWithoutTriggerSlash(input2, 5000);
    expect(input2.emit('keydown', { key: 'p' }).prevented).toBe(false);
    expect(input2.emit('keypress', { key: 'p' }).prevented).toBe(false);
    expect(input2.emit('beforeinput', { inputType: 'insertText', data: 'p' }).prevented).toBe(false);
    expect(input2.listenerCount()).toBe(0);

    // 3. Intentional second '/' typed once focused: keydown('/') disarms guard so '/' is NOT blocked
    const input3 = createMockInput();
    focusInputWithoutTriggerSlash(input3, 5000);
    expect(input3.emit('keydown', { key: '/' }).prevented).toBe(false);
    expect(input3.emit('keypress', { key: '/' }).prevented).toBe(false);
    expect(input3.emit('beforeinput', { inputType: 'insertText', data: '/' }).prevented).toBe(false);
    expect(input3.listenerCount()).toBe(0);

    // 4. Pasting '/' (insertFromPaste) is never blocked
    const input4 = createMockInput();
    const cleanup4 = focusInputWithoutTriggerSlash(input4, 5000);
    expect(input4.emit('beforeinput', { inputType: 'insertFromPaste', data: '/' }).prevented).toBe(false);
    cleanup4();
    expect(input4.listenerCount()).toBe(0);

    // 5. Blur removes all listeners immediately
    const input5 = createMockInput();
    focusInputWithoutTriggerSlash(input5, 5000);
    expect(input5.listenerCount()).toBeGreaterThan(0);
    input5.emit('blur', {});
    expect(input5.listenerCount()).toBe(0);
  });
});
