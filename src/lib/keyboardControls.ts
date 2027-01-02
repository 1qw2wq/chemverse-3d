import { useEffect } from 'react';
import { create } from 'zustand';
import type { CameraPresetId, CurriculumBoard, LabLightingMode } from '@/engine/types';
import {
  BENCH_TOP_Y,
  CAMERA_PRESETS,
  getAllowedDispenseModes,
  isBurnerVisible,
  isHotplateVisible,
  useLabStore,
  type BuiltinEquipmentId,
  type PipetteControlMode,
  type PresetDemoId,
  type WorkspaceTab,
} from '@/store/labStore';
import { useReplayStore } from '@/store/replayStore';
import { useCurriculumStore } from '@/store/curriculumStore';
import { soundEngine } from '@/lib/soundEngine';
import { resetCameraKeyInput, transientSceneState } from '@/scene/vfx/sceneBridge';

export type ShortcutCategoryId =
  | 'camera'
  | 'workspace'
  | 'chem_lab'
  | 'equipment'
  | 'sandbox'
  | 'courses'
  | 'replay'
  | 'landing';

export interface ShortcutEntry {
  keys: string;
  description: string;
}

export interface ShortcutGroup {
  id: ShortcutCategoryId;
  title: string;
  badge: string;
  items: ShortcutEntry[];
}

export const CAMERA_ORDER: CameraPresetId[] = [
  'overview',
  'bench_focus',
  'flask_closeup',
  'fume_hood',
  'overhead',
];

export const WORKSPACE_ORDER: WorkspaceTab[] = [
  'chem',
  'courses',
  'electro',
  'biolab',
  'circuits',
];

export const WORKSPACE_LABELS: Record<WorkspaceTab, string> = {
  chem: 'Chem Lab',
  courses: 'Courses',
  electro: 'Electrochemistry',
  biolab: 'Bio-Lab',
  circuits: 'Circuits',
};

const LIGHTING_ORDER: LabLightingMode[] = ['daylight', 'dim', 'uv_darkroom'];
const LIGHTING_LABELS: Record<LabLightingMode, string> = {
  daylight: 'Daylight',
  dim: 'Dim Lab',
  uv_darkroom: 'UV Darkroom',
};

const LANDING_STUDIOS: WorkspaceTab[] = ['chem', 'electro', 'circuits', 'biolab'];
const LANDING_DEMOS: PresetDemoId[] = [
  'titration_swirl',
  'pbi2_precipitate',
  'luminol_glow',
  'elephant_toothpaste',
];

const REPLAY_SPEEDS = [0.05, 0.25, 0.5, 1, 2, 5, 10];
const CURRICULUM_BOARDS: CurriculumBoard[] = ['AP', 'IB_SL', 'IB_HL', 'A_LEVEL'];
const STIR_CYCLE_RPMS = [0, 400, 800];
const PIPETTE_MODE_CYCLE: PipetteControlMode[] = ['auto', 'draw', 'dispense'];

export const FOCUS_INVENTORY_SEARCH_EVENT = 'chemverse:focus-inventory-search';

export interface FocusableInputLike {
  focus: () => void;
  select?: () => void;
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
}

/**
 * Focuses a search/filter input triggered by '/' while preventing any stray
 * '/' keypress/beforeinput event from the triggering keystroke from leaking
 * into the input value. Immediately accepts subsequent keystrokes (including
 * fast '/pour' bursts with 0ms delay and an intentional second '/' once focused).
 */
export function focusInputWithoutTriggerSlash(
  input: FocusableInputLike | null | undefined,
  timeoutMs = 120
): () => void {
  if (!input) return () => {};

  let active = true;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (!active) return;
    active = false;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    input.removeEventListener('keydown', onKeyDown);
    input.removeEventListener('keypress', onKeyPress);
    input.removeEventListener('beforeinput', onBeforeInput);
    input.removeEventListener('blur', cleanup);
  };

  const onKeyDown: EventListener = () => {
    // Any fresh keydown arriving directly on the focused input belongs to a new
    // keystroke (e.g. 'p' in '/pour' or an intentional second '/'), so disarm immediately.
    cleanup();
  };

  const onKeyPress: EventListener = (ev) => {
    if (!active) return;
    const kev = ev as KeyboardEvent;
    if (kev.key === '/') {
      kev.preventDefault();
    }
  };

  const onBeforeInput: EventListener = (ev) => {
    if (!active) return;
    const iev = ev as InputEvent;
    const isTextInsert = !iev.inputType || iev.inputType === 'insertText';
    if (isTextInsert && iev.data === '/') {
      iev.preventDefault();
      cleanup();
    } else if (iev.data && iev.data !== '/') {
      cleanup();
    }
  };

  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('keypress', onKeyPress);
  input.addEventListener('beforeinput', onBeforeInput);
  input.addEventListener('blur', cleanup);
  timerId = setTimeout(cleanup, timeoutMs);

  input.focus();
  input.select?.();

  return cleanup;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'camera',
    title: 'Camera & Navigation',
    badge: '3D View',
    items: [
      { keys: '1 – 5', description: 'Camera presets (Overview, Bench, Close-Up, Hood, Overhead)' },
      { keys: '0', description: 'Reset camera to Lab Overview' },
      { keys: 'F', description: 'Focus camera on selected object or active sandbox rig' },
      { keys: 'W A S D', description: 'Pan & move 3D camera smoothly along benchtop' },
      { keys: 'Q / E', description: 'Orbit camera left / right around bench' },
      { keys: '+ / −', description: 'Zoom camera in / out smoothly' },
      { keys: 'Arrows', description: 'Nudge selected object (or orbit/tilt camera if none selected)' },
      { keys: 'Shift + Arrows', description: 'Precision fine-nudge selected object (2 cm step)' },
    ],
  },
  {
    id: 'workspace',
    title: 'Workspaces, Panels & View',
    badge: 'Global',
    items: [
      { keys: 'Shift + 1–5', description: 'Switch studio (Chem, Courses, Electro, Bio-Lab, Circuits)' },
      { keys: 'I', description: 'Toggle Lab Inventory / Tools drawer' },
      { keys: '/', description: 'Open Inventory & focus reagent/tool search' },
      { keys: 'C', description: 'Toggle Courses / Curriculum Hub' },
      { keys: 'P', description: 'Toggle live Telemetry Plots dock' },
      { keys: 'V', description: 'Toggle 3D Molecular Viewer & Periodic Table' },
      { keys: 'O', description: 'Toggle Offline & Saved Benches manager' },
      { keys: 'M', description: 'Mute / Unmute simulation sound effects' },
      { keys: 'L', description: 'Cycle lab lighting (Daylight → Dim → UV Darkroom)' },
      { keys: 'G', description: 'Toggle benchtop snap grid' },
      { keys: 'H', description: 'Toggle Zen / Hide all UI' },
      { keys: 'Shift + H', description: 'Return to Landing Page (Home)' },
      { keys: 'Esc', description: 'Close modal, cancel pour/selection, close panel, exit replay or Zen' },
      { keys: '?', description: 'Open / close this Keyboard Controls guide' },
    ],
  },
  {
    id: 'chem_lab',
    title: 'Vessels, Pouring, Bottles & Pipettes',
    badge: 'Chem Lab',
    items: [
      { keys: 'N / Shift + N', description: 'Select next / previous vessel, bottle, tool, or equipment' },
      { keys: 'Space (Hold)', description: 'Stream pour (staged vessel or bottle), trigger pipette/tool, or burette drop' },
      { keys: 'Enter', description: 'Stage pour (or cycle target vessel), bottle dose, or trigger selected tool' },
      { keys: 'X', description: 'Cycle stir RPM (vessel), dispense mode (bottle), or pipette mode' },
      { keys: 'Z', description: 'Toggle vessel seal/cap, cycle staged bottles, or toggle burette stopcock' },
      { keys: 'J', description: 'Cycle selected vessel heat station (Hotplate → Burner → Off Heat)' },
      { keys: 'U', description: 'Mount / unmount selected vessel or bottle on Retort Stand' },
      { keys: '[ / ]', description: 'Decrease / increase pour flow rate (or active equipment setting)' },
      { keys: 'Shift + E', description: 'Rinse & empty selected vessel' },
      { keys: 'Del / ⌫', description: 'Delete selected vessel/item or put away staged bottle' },
      { keys: 'Shift + Click', description: 'Select 3D object without pairing for 2-object interaction' },
    ],
  },
  {
    id: 'equipment',
    title: 'Bench Equipment & Instruments',
    badge: 'Hardware',
    items: [
      { keys: 'B', description: 'Toggle Bunsen Burner flame ([ / ] gas flow, Shift+[ / ] air collar)' },
      { keys: 'Y', description: 'Toggle Magnetic Hotplate ([ / ] target °C, Shift+[ / ] stir RPM)' },
      { keys: 'T / Shift + T', description: 'Toggle Thermometer probe / Tare Analytical Balance' },
      { keys: 'Shift + B', description: 'Toggle 50 mL Burette visibility' },
      { keys: 'Shift + D', description: 'Dispense 0.5 mL Burette drop (or dose active bottle)' },
      { keys: 'Shift + S', description: 'Toggle Retort Stand visibility' },
      { keys: 'PgUp / PgDn', description: 'Raise / lower Retort Stand clamp ring (or camera pitch)' },
      { keys: 'Shift + A', description: 'Toggle Analytical Balance' },
      { keys: 'Shift + F', description: 'Toggle Lab Lighter' },
      { keys: 'Shift + K', description: 'Toggle Volumetric Smoke Generator' },
      { keys: 'Shift + L', description: 'Toggle Laser Pointer' },
    ],
  },
  {
    id: 'sandbox',
    title: 'Electrochemistry, Circuits & Bio-Lab',
    badge: 'Sim Studios',
    items: [
      { keys: 'Space / X', description: 'Toggle Circuit Switch (Electro/Circuits) or Gel Run/Hold (Bio-Lab)' },
      { keys: '[ / ]', description: 'Adjust Load Resistor (Circuits), Electrolyte Conc (Electro), or [S] (Bio)' },
      { keys: 'Shift + [ / ]', description: 'Adjust DC Voltage (Circuits), Series Cells (Electro), or Enzyme °C (Bio)' },
      { keys: 'Z', description: 'Replace burned LED (Circuits) or toggle Galvanic/Electrolytic (Electro)' },
    ],
  },
  {
    id: 'courses',
    title: 'Courses & 3D Molecular Viewer',
    badge: 'AP / IB / Mol',
    items: [
      { keys: '[ / ]', description: 'Previous / next lab practical in active board (when Courses open)' },
      { keys: 'Shift + [ / ]', description: 'Switch curriculum board (AP / IB SL / IB HL / A-Level)' },
      { keys: 'Enter', description: 'Load active practical onto the 3D bench (when Courses open)' },
      { keys: '1–4 / T / 0', description: 'Inside 3D Molecular Modal: view mode / Periodic Table tab / reset view' },
    ],
  },
  {
    id: 'replay',
    title: 'Replay Studio & Timeline',
    badge: '60 FPS',
    items: [
      { keys: 'R', description: 'Start / Stop replay recording' },
      { keys: 'K', description: 'Play / Pause replay timeline' },
      { keys: ', / .', description: 'Step replay 1 frame backward / forward' },
      { keys: '< / >', description: 'Decrease / increase replay playback speed (0.05× – 10×)' },
    ],
  },
  {
    id: 'landing',
    title: 'Landing Page Quick Launch',
    badge: 'Home',
    items: [
      { keys: 'Enter', description: 'Enter 3D Chemistry Lab immediately' },
      { keys: '1 – 4', description: 'Launch Chemistry, Electrochemistry, Circuits, or Bio-Lab' },
      { keys: 'C', description: 'Open AP / IB / A-Level Courses' },
      { keys: 'Shift + 1–4', description: 'Launch one-click live demo experiments' },
      { keys: 'M / ?', description: 'Toggle Sound / Open Keyboard Controls' },
    ],
  },
];

export interface KeyToast {
  id: number;
  keys: string;
  label: string;
}

interface KeyboardUiState {
  shortcutsOpen: boolean;
  lastToast: KeyToast | null;
  focusInventorySearchNonce: number;
  focusShortcutsFilterNonce: number;
  setShortcutsOpen: (open: boolean) => void;
  toggleShortcutsOpen: () => void;
  showToast: (keys: string, label: string) => void;
  clearToast: () => void;
  requestInventorySearchFocus: () => void;
  requestShortcutsFilterFocus: () => void;
}

let toastSeq = 0;

export const useKeyboardUiStore = create<KeyboardUiState>((set) => ({
  shortcutsOpen: false,
  lastToast: null,
  focusInventorySearchNonce: 0,
  focusShortcutsFilterNonce: 0,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  toggleShortcutsOpen: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  showToast: (keys, label) => {
    toastSeq += 1;
    set({ lastToast: { id: toastSeq, keys, label } });
  },
  clearToast: () => set({ lastToast: null }),
  requestInventorySearchFocus: () =>
    set((s) => ({ focusInventorySearchNonce: s.focusInventorySearchNonce + 1 })),
  requestShortcutsFilterFocus: () =>
    set((s) => ({ focusShortcutsFilterNonce: s.focusShortcutsFilterNonce + 1 })),
}));

export interface KeyboardEventLike {
  key: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
  preventDefault?: () => void;
}

const NON_TYPING_INPUT_TYPES = new Set([
  'range',
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'color',
  'file',
  'image',
  'hidden',
]);

export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const inputType = (el.type ?? 'text').toLowerCase();
    return !NON_TYPING_INPUT_TYPES.has(inputType);
  }
  return false;
}

function isRangeTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; type?: string };
  return (el.tagName ?? '').toUpperCase() === 'INPUT' && (el.type ?? '').toLowerCase() === 'range';
}

function isInteractiveControlTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    type?: string;
    getAttribute?: (name: string) => string | null;
  };
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'BUTTON' || tag === 'A') return true;
  if (tag === 'INPUT') {
    const t = (el.type ?? 'text').toLowerCase();
    return t === 'checkbox' || t === 'radio' || t === 'button' || t === 'submit' || t === 'reset';
  }
  const role = el.getAttribute?.('role')?.toLowerCase();
  return (
    role === 'button' ||
    role === 'link' ||
    role === 'checkbox' ||
    role === 'switch' ||
    role === 'tab'
  );
}

const SHIFT_DIGIT_MAP: Record<string, number> = {
  ')': 0,
  '!': 1,
  '@': 2,
  '#': 3,
  $: 4,
  '%': 5,
  '^': 6,
  '&': 7,
  '*': 8,
  '(': 9,
};

function parseDigit(e: KeyboardEventLike): number | null {
  if (e.code) {
    if (e.code.startsWith('Digit') && e.code.length === 6) {
      const n = Number(e.code.slice(5));
      if (Number.isInteger(n)) return n;
    }
    if (e.code.startsWith('Numpad') && e.code.length === 7 && e.key >= '0' && e.key <= '9') {
      const n = Number(e.code.slice(6));
      if (Number.isInteger(n)) return n;
    }
  }
  if (e.key >= '0' && e.key <= '9') return Number(e.key);
  if (e.key in SHIFT_DIGIT_MAP) return SHIFT_DIGIT_MAP[e.key] ?? null;
  return null;
}

function isBracketLeft(e: KeyboardEventLike): boolean {
  return e.key === '[' || e.key === '{';
}

function isBracketRight(e: KeyboardEventLike): boolean {
  return e.key === ']' || e.key === '}';
}

function isCommaKey(e: KeyboardEventLike): boolean {
  return e.key === ',' || e.key === '<';
}

function isPeriodKey(e: KeyboardEventLike): boolean {
  return e.key === '.' || e.key === '>';
}

function isQuestionKey(e: KeyboardEventLike): boolean {
  return e.key === '?' || (Boolean(e.shiftKey) && e.code === 'Slash' && e.key !== '/');
}

function isSlashKey(e: KeyboardEventLike): boolean {
  return e.key === '/' || (!e.shiftKey && e.code === 'Slash');
}

function isPlusKey(e: KeyboardEventLike): boolean {
  return e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
}

function isMinusKey(e: KeyboardEventLike): boolean {
  return e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract';
}

function isSpaceKey(e: KeyboardEventLike): boolean {
  return e.key === ' ' || e.code === 'Space';
}

function clampBenchCoord(x: number, z: number): [number, number] {
  return [
    Math.max(-1.24, Math.min(1.2, Number(x.toFixed(4)))),
    Math.max(-0.44, Math.min(0.44, Number(z.toFixed(4)))),
  ];
}

function isPipetteBenchItem(item: {
  itemModel?: string;
  pipettePayload?: { volumeMl: number };
}): boolean {
  return (
    item.itemModel === 'dropper_pipette' ||
    item.itemModel === 'pipette_pump' ||
    Boolean(item.pipettePayload)
  );
}

function notify(keys: string, label: string): void {
  useKeyboardUiStore.getState().showToast(keys, label);
}

type SelectableBenchTarget =
  | { kind: 'vessel'; id: string; label: string }
  | { kind: 'bottle'; id: string; label: string }
  | { kind: 'bench_item'; id: string; label: string }
  | { kind: 'equipment'; id: BuiltinEquipmentId; label: string };

function collectSelectableBenchTargets(): SelectableBenchTarget[] {
  const s = useLabStore.getState();
  const list: SelectableBenchTarget[] = [];
  for (const v of s.vessels) {
    if (!v.shattered) list.push({ kind: 'vessel', id: v.id, label: v.label });
  }
  for (const b of s.stagedReagents) {
    list.push({ kind: 'bottle', id: b.id, label: `${b.formula} Bottle` });
  }
  for (const it of s.benchItems) {
    list.push({ kind: 'bench_item', id: it.id, label: it.name });
  }
  if (isBurnerVisible(s)) list.push({ kind: 'equipment', id: 'burner', label: 'Bunsen Burner' });
  if (isHotplateVisible(s)) list.push({ kind: 'equipment', id: 'hotplate', label: 'Magnetic Hotplate' });
  if (s.retortStand.visible) list.push({ kind: 'equipment', id: 'stand', label: 'Retort Stand' });
  if (s.burette.visible) list.push({ kind: 'equipment', id: 'burette', label: '50 mL Burette' });
  if (s.balance.enabled) list.push({ kind: 'equipment', id: 'balance', label: 'Analytical Balance' });
  if (s.probes.thermometer) list.push({ kind: 'equipment', id: 'thermometer', label: 'Thermometer' });
  if (s.lighter.enabled) list.push({ kind: 'equipment', id: 'lighter', label: 'Lab Lighter' });
  if (s.smokeGenerator.enabled) list.push({ kind: 'equipment', id: 'smoke_gen', label: 'Smoke Generator' });
  if (s.laserPointer.enabled) list.push({ kind: 'equipment', id: 'laser', label: 'Laser Pointer' });
  return list;
}

function getCurrentSelectionIndex(list: SelectableBenchTarget[]): number {
  const s = useLabStore.getState();
  if (s.selectedBenchItemId) {
    return list.findIndex((t) => t.kind === 'bench_item' && t.id === s.selectedBenchItemId);
  }
  if (s.selectedEquipment) {
    return list.findIndex((t) => t.kind === 'equipment' && t.id === s.selectedEquipment);
  }
  if (s.selectedVesselId) {
    return list.findIndex((t) => t.kind === 'vessel' && t.id === s.selectedVesselId);
  }
  if (s.activeStagedReagentId) {
    return list.findIndex((t) => t.kind === 'bottle' && t.id === s.activeStagedReagentId);
  }
  return -1;
}

function selectBenchTarget(target: SelectableBenchTarget): void {
  const s = useLabStore.getState();
  if (target.kind === 'vessel') s.selectVessel(target.id);
  else if (target.kind === 'bottle') s.selectStagedBottle(target.id);
  else if (target.kind === 'bench_item') s.selectBenchItem(target.id);
  else if (target.kind === 'equipment') s.selectEquipment(target.id);
}

function focusSelectedObject(): boolean {
  const s = useLabStore.getState();
  if (s.showElectroSandbox || s.sandbox.activeTab !== 'none') {
    s.focusCameraOnPoint([-0.22, BENCH_TOP_Y + 0.12, 0.24], 'Electro / Bio Rig', 0.85);
    notify('F', 'Focus: Electro / Bio Rig');
    return true;
  }
  if (s.selectedVesselId) {
    const v = s.vessels.find((item) => item.id === s.selectedVesselId);
    if (v) {
      s.focusCameraOnPoint([v.position[0], v.position[1] + 0.1, v.position[2]], v.label, 0.52);
      notify('F', `Focus: ${v.label}`);
      return true;
    }
  }
  if (s.selectedBenchItemId) {
    const it = s.benchItems.find((item) => item.id === s.selectedBenchItemId);
    if (it) {
      s.focusCameraOnPoint([it.position[0], it.position[1] + 0.08, it.position[2]], it.name, 0.46);
      notify('F', `Focus: ${it.name}`);
      return true;
    }
  }
  if (s.selectedEquipment) {
    const eqPosMap: Record<BuiltinEquipmentId, { pos: [number, number, number]; label: string }> = {
      burner: { pos: s.burner.position, label: 'Bunsen Burner' },
      hotplate: { pos: s.hotplate.position, label: 'Magnetic Hotplate' },
      stand: { pos: s.retortStand.position, label: 'Retort Stand' },
      burette: { pos: s.burette.position, label: '50 mL Burette' },
      balance: { pos: s.balance.position, label: 'Analytical Balance' },
      thermometer: { pos: s.probes.thermometerPos, label: 'Thermometer' },
      lighter: { pos: [-0.82, BENCH_TOP_Y + 0.06, 0.26], label: 'Lab Lighter' },
      smoke_gen: { pos: s.smokeGenerator.position, label: 'Smoke Generator' },
      laser: { pos: s.laserPointer.origin, label: 'Laser Pointer' },
    };
    const info = eqPosMap[s.selectedEquipment];
    s.focusCameraOnPoint([info.pos[0], info.pos[1] + 0.08, info.pos[2]], info.label, 0.48);
    notify('F', `Focus: ${info.label}`);
    return true;
  }
  if (s.stagedReagent) {
    const p = s.stagedReagent.position;
    s.focusCameraOnPoint([p[0], p[1] + 0.08, p[2]], s.stagedReagent.formula, 0.48);
    notify('F', `Focus: ${s.stagedReagent.formula} Bottle`);
    return true;
  }
  if (s.vessels.length > 0) {
    const v = s.vessels[0]!;
    s.focusCameraOnPoint([v.position[0], v.position[1] + 0.1, v.position[2]], v.label, 0.52);
    notify('F', `Focus: ${v.label}`);
    return true;
  }
  s.setCameraPreset('bench_focus');
  notify('F', 'Focus: Bench');
  return true;
}

function tryNudgeSelectedObject(dx: number, dz: number): boolean {
  const s = useLabStore.getState();
  if (s.showElectroSandbox || s.sandbox.activeTab !== 'none') return false;

  if (s.selectedBenchItemId) {
    const it = s.benchItems.find((item) => item.id === s.selectedBenchItemId);
    if (!it) return false;
    const [nx, nz] = clampBenchCoord(it.position[0] + dx, it.position[2] + dz);
    s.moveBenchItem(it.id, [nx, it.position[1], nz]);
    return true;
  }

  if (s.selectedVesselId) {
    const v = s.vessels.find((item) => item.id === s.selectedVesselId && !item.shattered);
    if (!v) return false;
    const [nx, nz] = clampBenchCoord(v.position[0] + dx, v.position[2] + dz);
    s.moveVessel(v.id, [nx, v.position[1], nz]);
    return true;
  }

  if (s.selectedEquipment) {
    switch (s.selectedEquipment) {
      case 'hotplate': {
        const [nx, nz] = clampBenchCoord(s.hotplate.position[0] + dx, s.hotplate.position[2] + dz);
        s.moveHotplate([nx, s.hotplate.position[1], nz]);
        return true;
      }
      case 'burner': {
        const [nx, nz] = clampBenchCoord(s.burner.position[0] + dx, s.burner.position[2] + dz);
        s.setBurner({ position: [nx, s.burner.position[1], nz] });
        return true;
      }
      case 'balance': {
        const [nx, nz] = clampBenchCoord(s.balance.position[0] + dx, s.balance.position[2] + dz);
        s.moveBalance([nx, s.balance.position[1], nz]);
        return true;
      }
      case 'stand': {
        const [nx, nz] = clampBenchCoord(s.retortStand.position[0] + dx, s.retortStand.position[2] + dz);
        s.moveRetortStand([nx, s.retortStand.position[1], nz]);
        return true;
      }
      case 'burette': {
        if (s.burette.mountedOnStand) {
          const [nx, nz] = clampBenchCoord(s.retortStand.position[0] + dx, s.retortStand.position[2] + dz);
          s.moveRetortStand([nx, s.retortStand.position[1], nz]);
        } else {
          const [nx, nz] = clampBenchCoord(s.burette.position[0] + dx, s.burette.position[2] + dz);
          s.setBuretteMounted(false, [nx, BENCH_TOP_Y, nz]);
        }
        return true;
      }
      case 'smoke_gen': {
        const [nx, nz] = clampBenchCoord(s.smokeGenerator.position[0] + dx, s.smokeGenerator.position[2] + dz);
        s.moveSmokeGenerator([nx, s.smokeGenerator.position[1], nz]);
        return true;
      }
      case 'laser': {
        const [nx, nz] = clampBenchCoord(s.laserPointer.origin[0] + dx, s.laserPointer.origin[2] + dz);
        s.moveLaserPointer([nx, s.laserPointer.origin[1], nz]);
        return true;
      }
      case 'thermometer': {
        const [nx, nz] = clampBenchCoord(s.probes.thermometerPos[0] + dx, s.probes.thermometerPos[2] + dz);
        s.moveThermometer([nx, s.probes.thermometerPos[1], nz], null);
        return true;
      }
      default:
        return false;
    }
  }

  if (s.stagedReagent) {
    const b = s.stagedReagent;
    const [nx, nz] = clampBenchCoord(b.position[0] + dx, b.position[2] + dz);
    s.moveStagedBottle(b.id, [nx, b.position[1], nz]);
    return true;
  }

  return false;
}

function adjustActiveParameter(delta: -1 | 1, secondary: boolean): boolean {
  const s = useLabStore.getState();
  const keyBadge = secondary ? (delta < 0 ? 'Shift+[' : 'Shift+]') : delta < 0 ? '[' : ']';

  // 1. Courses open: cycle labs (or boards with Shift)
  if (s.curriculumOpen) {
    const cur = useCurriculumStore.getState();
    if (secondary) {
      const idx = CURRICULUM_BOARDS.indexOf(cur.selectedBoard);
      const nextBoard =
        CURRICULUM_BOARDS[(idx + delta + CURRICULUM_BOARDS.length) % CURRICULUM_BOARDS.length]!;
      cur.setSelectedBoard(nextBoard);
      notify(keyBadge, `Board: ${nextBoard.replace('_', ' ')}`);
      return true;
    }
    const labs = cur.getLabsForBoard(cur.selectedBoard);
    if (labs.length > 0) {
      const idx = Math.max(0, labs.findIndex((l) => l.id === cur.activeLabId));
      const nextLab = labs[(idx + delta + labs.length) % labs.length]!;
      cur.setActiveLabId(nextLab.id);
      notify(keyBadge, `Lab: ${nextLab.title}`);
      return true;
    }
  }

  // 2. Sandbox workspaces (Electro / Circuits / Bio-Lab)
  if (s.sandbox.activeTab === 'circuits') {
    if (secondary) {
      const nextV = Number(Math.max(0, Math.min(12, s.sandbox.supplyVoltageV + delta * 0.5)).toFixed(1));
      s.updateSandbox({ powerMode: 'dc_supply', supplyVoltageV: nextV });
      notify(keyBadge, `DC Supply: ${nextV.toFixed(1)} V`);
      return true;
    }
    const nextR = Math.max(10, Math.min(1000, s.sandbox.resistorOhm + delta * 20));
    s.updateSandbox({ resistorOhm: nextR });
    notify(keyBadge, `Load Resistor: ${nextR} Ω`);
    return true;
  }

  if (s.sandbox.activeTab === 'electro') {
    if (secondary) {
      const nextCount = Math.max(1, Math.min(3, s.sandbox.seriesCellCount + delta)) as 1 | 2 | 3;
      s.updateSandbox({ seriesCellCount: nextCount });
      notify(keyBadge, `Series Cells: ${nextCount}×`);
      return true;
    }
    const nextConc = Number(Math.max(0.05, Math.min(2.5, s.sandbox.electrolyteConcM + delta * 0.15)).toFixed(2));
    s.updateSandbox({ electrolyteConcM: nextConc });
    notify(keyBadge, `Electrolyte: ${nextConc.toFixed(2)} M`);
    return true;
  }

  if (s.sandbox.activeTab === 'biolab') {
    if (secondary) {
      const nextTemp = Math.max(5, Math.min(85, s.sandbox.enzymeTempC + delta * 3));
      s.updateSandbox({ enzymeTempC: nextTemp });
      notify(keyBadge, `Enzyme Temp: ${nextTemp} °C`);
      return true;
    }
    const nextSub = Math.max(1, Math.min(100, s.sandbox.substrateConcMm + delta * 5));
    s.updateSandbox({ substrateConcMm: nextSub });
    notify(keyBadge, `Substrate [S]: ${nextSub} mM`);
    return true;
  }

  // Do not leak parameter adjustments to hidden Chem Lab items while in a Sandbox studio
  if (s.showElectroSandbox) return false;

  // 3. Staged vessel pour flow rate
  if (s.activePour?.staged) {
    const nextFlow = Number(Math.max(0.5, Math.min(35, s.activePour.flowRate + delta * 2)).toFixed(1));
    s.setPourFlow(nextFlow);
    notify(keyBadge, `Pour Flow: ${nextFlow} mL/s`);
    return true;
  }

  // 4. Staged reagent bottle
  if (s.stagedReagent) {
    if (secondary && s.stagedReagents.length > 1) {
      const idx = s.stagedReagents.findIndex((b) => b.id === s.activeStagedReagentId);
      const nextB =
        s.stagedReagents[(idx + delta + s.stagedReagents.length) % s.stagedReagents.length]!;
      s.selectStagedBottle(nextB.id);
      notify(keyBadge, `Bottle: ${nextB.formula}`);
      return true;
    }
    const nextFlow = Number(
      Math.max(0.5, Math.min(35, (s.stagedReagent.flowRateMlPerSec ?? 10) + delta * 2)).toFixed(1)
    );
    s.setStagedPourFlow(nextFlow);
    notify(keyBadge, `Bottle Flow: ${nextFlow} mL/s`);
    return true;
  }

  // 5. Built-in equipment selected
  if (s.selectedEquipment === 'burner') {
    if (secondary) {
      const collar = Number(Math.max(0, Math.min(1, s.burner.airCollarOpen + delta * 0.15)).toFixed(2));
      s.setBurner({ airCollarOpen: collar });
      notify(keyBadge, `Air Collar: ${Math.round(collar * 100)}%`);
      return true;
    }
    const gas = Number(Math.max(0.1, Math.min(1, s.burner.gasFlow + delta * 0.15)).toFixed(2));
    s.setBurner({ gasFlow: gas });
    notify(keyBadge, `Burner Gas: ${Math.round(gas * 100)}%`);
    return true;
  }

  if (s.selectedEquipment === 'hotplate') {
    if (secondary) {
      const rpm = Math.max(0, Math.min(1200, s.hotplate.stirRpm + delta * 150));
      s.setHotplate({ enabled: true, stirRpm: rpm });
      notify(keyBadge, `Hotplate Stir: ${rpm} RPM`);
      return true;
    }
    const curC = Math.round(s.hotplate.targetTempK - 273.15);
    const nextC = Math.max(25, Math.min(350, curC + delta * 20));
    s.setHotplate({ enabled: true, targetTempK: nextC + 273.15 });
    notify(keyBadge, `Hotplate Target: ${nextC} °C`);
    return true;
  }

  if (s.selectedEquipment === 'stand') {
    const nextH = Number(Math.max(0.145, Math.min(0.34, s.retortStand.ringHeight + delta * 0.015)).toFixed(3));
    s.setRetortStandHeight(nextH);
    notify(keyBadge, `Stand Ring: ${(nextH * 100).toFixed(1)} cm`);
    return true;
  }

  if (s.selectedEquipment === 'burette') {
    const nextOpen = Number(Math.max(0, Math.min(1, s.burette.stopcockOpen + delta * 0.2)).toFixed(2));
    s.setBurette({ visible: true, stopcockOpen: nextOpen, dropping: nextOpen > 0 });
    notify(keyBadge, `Burette Stopcock: ${Math.round(nextOpen * 100)}%`);
    return true;
  }

  if (s.selectedEquipment === 'smoke_gen') {
    const rate = Number(Math.max(0.1, Math.min(1, s.smokeGenerator.rate + delta * 0.15)).toFixed(2));
    s.setSmokeGenerator({ enabled: true, rate });
    notify(keyBadge, `Smoke Rate: ${Math.round(rate * 100)}%`);
    return true;
  }

  // 6. Selected vessel stir RPM fallback
  if (s.selectedVesselId) {
    const v = s.vessels.find((item) => item.id === s.selectedVesselId);
    if (v) {
      const nextRpm = Math.max(0, Math.min(1200, Math.round(v.stirRpm) + delta * 150));
      s.updateVesselParam(v.id, { stirRpm: nextRpm, hasStirBar: nextRpm > 0 || v.hasStirBar });
      notify(keyBadge, `${v.label}: ${nextRpm} RPM`);
      return true;
    }
  }

  return false;
}

function triggerPipetteAction(
  it: {
    id: string;
    name: string;
    pipetteMode?: PipetteControlMode;
    pipettePayload?: { volumeMl: number };
  },
  keyBadge: string
): void {
  const lab = useLabStore.getState();
  const mode = it.pipetteMode ?? 'auto';
  const beforeVol = it.pipettePayload?.volumeMl ?? 0;

  if (mode === 'draw') {
    lab.aspiratePipette(it.id);
    const afterVol =
      useLabStore.getState().benchItems.find((b) => b.id === it.id)?.pipettePayload?.volumeMl ?? 0;
    notify(
      keyBadge,
      afterVol > beforeVol + 1e-4
        ? `Pipette Drawn (${afterVol.toFixed(1)} mL)`
        : `Pipette Draw: No Liquid (${it.name})`
    );
    return;
  }

  if (mode === 'dispense') {
    if (beforeVol <= 0.01) {
      notify(keyBadge, `Pipette Empty (${it.name})`);
      return;
    }
    lab.dispensePipette(it.id);
    notify(keyBadge, `Pipette Dispensed (${it.name})`);
    return;
  }

  // Auto mode: dispense if loaded, else aspirate
  if (beforeVol > 0.01) {
    lab.dispensePipette(it.id);
    notify(keyBadge, `Pipette Dispensed (${it.name})`);
  } else {
    lab.aspiratePipette(it.id);
    const afterVol =
      useLabStore.getState().benchItems.find((b) => b.id === it.id)?.pipettePayload?.volumeMl ?? 0;
    notify(
      keyBadge,
      afterVol > 0.01
        ? `Pipette Aspirated (${afterVol.toFixed(1)} mL)`
        : `Pipette: No Source Liquid (${it.name})`
    );
  }
}

function triggerBuretteDrop(keyBadge: string, volumeMl = 0.5): void {
  const lab = useLabStore.getState();
  const beforeVol = lab.burette.volumeMl;
  lab.dispenseBuretteDrop(volumeMl);
  const afterVol = useLabStore.getState().burette.volumeMl;
  const dispensed = Number((beforeVol - afterVol).toFixed(2));
  if (dispensed > 0) {
    notify(keyBadge, `Burette: +${dispensed} mL Drop`);
  } else {
    notify(keyBadge, beforeVol <= 0 ? 'Burette Empty' : 'Burette: No Target Vessel');
  }
}

function handleLandingKeyDown(e: KeyboardEventLike): boolean {
  const lab = useLabStore.getState();
  const ui = useKeyboardUiStore.getState();
  const digit = parseDigit(e);

  if (e.key === 'Escape') {
    if (ui.shortcutsOpen) {
      e.preventDefault?.();
      if (!e.repeat) ui.setShortcutsOpen(false);
      return true;
    }
    return false;
  }

  if (isQuestionKey(e)) {
    e.preventDefault?.();
    if (!e.repeat) ui.toggleShortcutsOpen();
    return true;
  }

  if (ui.shortcutsOpen) {
    if (isSlashKey(e)) {
      e.preventDefault?.();
      if (!e.repeat) ui.requestShortcutsFilterFocus();
      return true;
    }
    return false;
  }

  const lower = e.key.toLowerCase();
  if (e.key === 'Enter' && !isInteractiveControlTarget(e.target)) {
    e.preventDefault?.();
    if (e.repeat) return true;
    soundEngine.unlock();
    lab.selectWorkspace('chem');
    lab.setShowLandingPage(false);
    notify('Enter', 'Entered 3D Chemistry Lab');
    return true;
  }

  if (lower === 'm' && !e.shiftKey) {
    e.preventDefault?.();
    if (e.repeat) return true;
    soundEngine.unlock();
    const nextMuted = !lab.soundMuted;
    lab.setSoundMuted(nextMuted);
    if (!nextMuted) soundEngine.playUiClick();
    notify('M', nextMuted ? 'Sound Muted' : 'Sound On');
    return true;
  }

  if (lower === 'c' && !e.shiftKey) {
    e.preventDefault?.();
    if (e.repeat) return true;
    soundEngine.unlock();
    lab.selectWorkspace('courses');
    lab.setShowLandingPage(false);
    notify('C', 'Opened AP / IB / A-Level Courses');
    return true;
  }

  if (digit !== null && digit >= 1 && digit <= 4) {
    e.preventDefault?.();
    if (e.repeat) return true;
    soundEngine.unlock();
    if (e.shiftKey) {
      const demo = LANDING_DEMOS[digit - 1];
      if (demo) {
        lab.selectWorkspace('chem');
        lab.setShowLandingPage(false);
        lab.triggerPresetDemo(demo);
        notify(`Shift+${digit}`, `Demo: ${demo.replace(/_/g, ' ')}`);
        return true;
      }
    } else {
      const ws = LANDING_STUDIOS[digit - 1];
      if (ws) {
        lab.selectWorkspace(ws);
        lab.setShowLandingPage(false);
        notify(`${digit}`, `Launched ${WORKSPACE_LABELS[ws]}`);
        return true;
      }
    }
  }

  return false;
}

/**
 * Unified keyboard keydown dispatcher for all of ChemVerse 3D.
 * Returns true if the event was handled.
 */
export function dispatchKeyboardDown(e: KeyboardEventLike): boolean {
  // Never hijack IME composition or browser shortcuts (Ctrl/Cmd/Alt combinations)
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;

  const typing = isTypingTarget(e.target);
  const lab = useLabStore.getState();
  const ui = useKeyboardUiStore.getState();

  // While typing inside a text input/textarea/select, ONLY handle Escape (blur/close)
  if (typing) {
    if (e.key === 'Escape') {
      e.preventDefault?.();
      if (e.repeat) return true;
      const activeEl = e.target as { blur?: () => void } | null;
      activeEl?.blur?.();
      if (ui.shortcutsOpen) ui.setShortcutsOpen(false);
      return true;
    }
    return false;
  }

  // Landing Page shortcuts
  if (lab.showLandingPage) {
    return handleLandingKeyDown(e);
  }

  // Shortcuts Cheat Sheet Toggle (?) works anywhere
  if (isQuestionKey(e)) {
    e.preventDefault?.();
    if (!e.repeat) {
      if (!ui.shortcutsOpen) releaseAllHeldKeys();
      ui.toggleShortcutsOpen();
    }
    return true;
  }

  // Escape always closes active overlays in priority order
  if (e.key === 'Escape') {
    e.preventDefault?.();
    if (e.repeat) return true;
    releaseAllHeldKeys();
    if (ui.shortcutsOpen) {
      ui.setShortcutsOpen(false);
      return true;
    }
    if (lab.molecularModalOpen) {
      lab.setMolecularModalOpen(false);
      notify('Esc', 'Closed 3D Molecular Viewer');
      return true;
    }
    if (lab.offlineModalOpen) {
      lab.setOfflineModalOpen(false);
      notify('Esc', 'Closed Offline Manager');
      return true;
    }
    if (lab.activePour) {
      lab.stopPour(false);
      notify('Esc', 'Cancelled Pour');
      return true;
    }
    if (lab.zenMinimized) {
      lab.setZenMinimized(false);
      notify('Esc', 'HUD Restored');
      return true;
    }
    if (
      lab.armedObject ||
      lab.selectedVesselId ||
      lab.selectedBenchItemId ||
      lab.selectedEquipment
    ) {
      lab.clearSelection();
      notify('Esc', 'Cleared Selection');
      return true;
    }
    if (lab.stagedReagent) {
      lab.dismissStagedBottle();
      notify('Esc', 'Put Away Bottle');
      return true;
    }
    if (lab.activeLeftPanel !== 'none') {
      lab.setActiveLeftPanel('none');
      notify('Esc', 'Closed Side Panel');
      return true;
    }
    if (lab.telemetryOpen) {
      lab.setTelemetryOpen(false);
      notify('Esc', 'Closed Plots');
      return true;
    }
    const rep = useReplayStore.getState();
    if (rep.mode === 'playback') {
      rep.exitPlayback();
      notify('Esc', 'Returned to Live Sim');
      return true;
    }
    return false;
  }

  const lower = e.key.toLowerCase();

  // Modal isolation: when Shortcuts, Molecular, or Offline modal is open, don't leak keys to the 3D lab!
  if (ui.shortcutsOpen) {
    if (isSlashKey(e)) {
      e.preventDefault?.();
      if (!e.repeat) ui.requestShortcutsFilterFocus();
      return true;
    }
    return false;
  }
  if (lab.molecularModalOpen) {
    if (lower === 'v' && !e.shiftKey) {
      e.preventDefault?.();
      if (!e.repeat) {
        lab.setMolecularModalOpen(false);
        notify('V', 'Closed 3D Molecular Viewer');
      }
      return true;
    }
    if (lower === 'm' && !e.shiftKey) {
      e.preventDefault?.();
      if (!e.repeat) {
        soundEngine.unlock();
        const nextMuted = !lab.soundMuted;
        lab.setSoundMuted(nextMuted);
        if (!nextMuted) soundEngine.playUiClick();
        notify('M', nextMuted ? 'Sound Muted' : 'Sound On');
      }
      return true;
    }
    return false;
  }
  if (lab.offlineModalOpen) {
    if (lower === 'o' && !e.shiftKey) {
      e.preventDefault?.();
      if (!e.repeat) {
        lab.setOfflineModalOpen(false);
        notify('O', 'Closed Offline Manager');
      }
      return true;
    }
    return false;
  }

  // ==================== CONTINUOUS 3D CAMERA MOVEMENT ====================
  // Use logical lower-case letters so AZERTY/Dvorak/Colemak layouts never collide with Z/F/O commands.
  if (!e.shiftKey) {
    if (lower === 'w') {
      transientSceneState.cameraKeyInput.forward = true;
      return true;
    }
    if (lower === 's') {
      transientSceneState.cameraKeyInput.backward = true;
      return true;
    }
    if (lower === 'a') {
      transientSceneState.cameraKeyInput.panLeft = true;
      return true;
    }
    if (lower === 'd') {
      transientSceneState.cameraKeyInput.panRight = true;
      return true;
    }
    if (lower === 'q') {
      transientSceneState.cameraKeyInput.orbitLeft = true;
      return true;
    }
    if (lower === 'e') {
      transientSceneState.cameraKeyInput.orbitRight = true;
      return true;
    }
  }

  if (isPlusKey(e)) {
    e.preventDefault?.();
    transientSceneState.cameraKeyInput.zoomIn = true;
    return true;
  }
  if (isMinusKey(e)) {
    e.preventDefault?.();
    transientSceneState.cameraKeyInput.zoomOut = true;
    return true;
  }

  // ==================== ARROW KEYS: NUDGE OBJECT OR ORBIT CAMERA ====================
  if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'ArrowUp' ||
    e.key === 'ArrowDown'
  ) {
    if (isRangeTarget(e.target)) return false;
    e.preventDefault?.();
    const step = e.shiftKey ? 0.02 : 0.06;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (tryNudgeSelectedObject(dx, dz)) {
      return true;
    }
    // Fallback: smoothly orbit / tilt 3D camera
    if (e.key === 'ArrowLeft') transientSceneState.cameraKeyInput.orbitLeft = true;
    else if (e.key === 'ArrowRight') transientSceneState.cameraKeyInput.orbitRight = true;
    else if (e.key === 'ArrowUp') transientSceneState.cameraKeyInput.pitchUp = true;
    else if (e.key === 'ArrowDown') transientSceneState.cameraKeyInput.pitchDown = true;
    return true;
  }

  // ==================== PAGEUP / PAGEDOWN: STAND RING HEIGHT OR CAMERA PITCH ====================
  if (e.key === 'PageUp' || e.key === 'PageDown') {
    if (isRangeTarget(e.target)) return false;
    e.preventDefault?.();
    if (!lab.showElectroSandbox && lab.retortStand.visible) {
      const deltaH = e.key === 'PageUp' ? 0.015 : -0.015;
      const nextH = Number(
        Math.max(0.145, Math.min(0.34, lab.retortStand.ringHeight + deltaH)).toFixed(3)
      );
      lab.setRetortStandHeight(nextH);
      notify(e.key === 'PageUp' ? 'PgUp' : 'PgDn', `Stand Ring: ${(nextH * 100).toFixed(1)} cm`);
      return true;
    }
    if (e.key === 'PageUp') transientSceneState.cameraKeyInput.pitchUp = true;
    else transientSceneState.cameraKeyInput.pitchDown = true;
    return true;
  }

  // ==================== DIGITS: CAMERA PRESETS (1-5, 0) & WORKSPACES (Shift+1-5) ====================
  const digit = parseDigit(e);
  if (digit !== null) {
    if (e.shiftKey && digit >= 1 && digit <= 5) {
      e.preventDefault?.();
      if (e.repeat) return true;
      const ws = WORKSPACE_ORDER[digit - 1];
      if (ws) {
        releaseAllHeldKeys();
        if (ws === 'courses' && lab.zenMinimized) lab.setZenMinimized(false);
        lab.selectWorkspace(ws);
        notify(`Shift+${digit}`, `Studio: ${WORKSPACE_LABELS[ws]}`);
        return true;
      }
    } else if (!e.shiftKey) {
      if (digit === 0) {
        e.preventDefault?.();
        if (e.repeat) return true;
        lab.setCameraPreset('overview');
        notify('0', 'Camera: Lab Overview');
        return true;
      }
      if (digit >= 1 && digit <= 5) {
        e.preventDefault?.();
        if (e.repeat) return true;
        const preset = CAMERA_ORDER[digit - 1];
        if (preset) {
          lab.setCameraPreset(preset);
          notify(`${digit}`, `Camera: ${CAMERA_PRESETS[preset].label}`);
          return true;
        }
      }
    }
  }

  // ==================== SLASH (/): FOCUS INVENTORY SEARCH ====================
  if (isSlashKey(e)) {
    e.preventDefault?.();
    if (e.repeat) return true;
    releaseAllHeldKeys();
    if (lab.zenMinimized) lab.setZenMinimized(false);
    if (!lab.inventoryOpen) lab.setInventoryOpen(true);
    ui.requestInventorySearchFocus();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(FOCUS_INVENTORY_SEARCH_EVENT));
    }
    notify('/', 'Search Inventory');
    return true;
  }

  // ==================== SPACE: UNIVERSAL PRIMARY ACTION ====================
  if (isSpaceKey(e)) {
    if (isInteractiveControlTarget(e.target)) return false;
    // 1. Staged vessel-to-vessel pour (hold to stream)
    if (!lab.showElectroSandbox && lab.activePour?.staged && lab.activePour.targetId) {
      e.preventDefault?.();
      if (!e.repeat && !lab.activePour.isStreaming) {
        lab.startContinuousPour(
          lab.activePour.sourceId,
          lab.activePour.targetId,
          lab.activePour.flowRate
        );
        notify('Space', 'Pouring Stream (Hold)');
      }
      return true;
    }

    // 2. Staged reagent / solvent bottle (hold to pour / dispense)
    if (!lab.showElectroSandbox && lab.stagedReagent) {
      e.preventDefault?.();
      if (!e.repeat) {
        const bottle = lab.stagedReagent;
        // Auto-bind target vessel if needed so pouring starts immediately
        if (
          !bottle.targetVesselId ||
          !lab.vessels.some((v) => v.id === bottle.targetVesselId && !v.shattered)
        ) {
          let tid =
            lab.selectedVesselId ??
            lab.lastVesselId ??
            lab.vessels.find((v) => !v.shattered)?.id ??
            null;
          if (!tid) {
            tid = lab.spawnVessel('beaker', `250 mL Beaker (${bottle.formula})`, 250, {
              focusToolbar: false,
            });
          }
          if (tid) {
            lab.moveStagedBottle(bottle.id, bottle.position, tid);
          }
        }
        if (bottle.toolMode === 'pour') {
          lab.setStagedDispensing(true);
          notify('Space', `Pouring ${bottle.formula} (Hold)`);
        } else {
          lab.dispenseFromStaged();
          notify('Space', `Dispensed ${bottle.formula}`);
        }
      }
      return true;
    }

    // 3. Selected pipette / spawned bench item
    if (!lab.showElectroSandbox && lab.selectedBenchItemId) {
      const it = lab.benchItems.find((b) => b.id === lab.selectedBenchItemId);
      if (it) {
        e.preventDefault?.();
        if (!e.repeat) {
          if (isPipetteBenchItem(it)) {
            triggerPipetteAction(it, 'Space');
          } else {
            lab.interactBenchItem(it.id);
            notify('Space', `Used ${it.name}`);
          }
        }
        return true;
      }
    }

    // 4. Selected Burette -> dispense drop
    if (!lab.showElectroSandbox && lab.selectedEquipment === 'burette') {
      e.preventDefault?.();
      if (!e.repeat) {
        triggerBuretteDrop('Space', 0.5);
      }
      return true;
    }

    // 5. Electro / Circuits -> toggle Circuit Switch
    if (lab.sandbox.activeTab === 'electro' || lab.sandbox.activeTab === 'circuits') {
      e.preventDefault?.();
      if (!e.repeat) {
        const next = !lab.sandbox.switchClosed;
        lab.updateSandbox({ switchClosed: next });
        soundEngine.playUiClick();
        notify('Space', `Circuit Switch: ${next ? 'Closed' : 'Open'}`);
      }
      return true;
    }

    // 6. Bio-Lab -> toggle Gel Electrophoresis Run / Hold
    if (lab.sandbox.activeTab === 'biolab') {
      e.preventDefault?.();
      if (!e.repeat) {
        const next = !lab.sandbox.gelRunning;
        lab.updateSandbox({ gelRunning: next });
        soundEngine.playUiClick();
        notify('Space', `Gel Tank: ${next ? 'Running' : 'Hold'}`);
      }
      return true;
    }

    // 7. Replay fallback
    const rep = useReplayStore.getState();
    if (rep.keyframes.length >= 2) {
      e.preventDefault?.();
      if (!e.repeat) {
        if (rep.mode !== 'playback') {
          rep.enterPlayback();
          const playingNow = useReplayStore.getState().isPlaying;
          notify('Space', playingNow ? 'Replay Playing' : 'Replay Snapshot (Paused)');
        } else {
          const nextPlay = !rep.isPlaying;
          rep.setIsPlaying(nextPlay);
          notify('Space', nextPlay ? 'Replay Playing' : 'Replay Paused');
        }
      }
      return true;
    }
    return false;
  }

  // ==================== ENTER: CONTEXTUAL CONFIRM / STAGE POUR / LOAD LAB ====================
  if (e.key === 'Enter') {
    if (isInteractiveControlTarget(e.target)) return false;
    if (lab.curriculumOpen) {
      const activeLab = useCurriculumStore.getState().getActiveLab();
      if (activeLab) {
        e.preventDefault?.();
        if (e.repeat) return true;
        lab.loadCourseSetup(activeLab.id);
        notify('Enter', `Loaded ${activeLab.code}`);
        return true;
      }
    }
    if (!lab.showElectroSandbox) {
      if (lab.stagedReagent) {
        e.preventDefault?.();
        if (e.repeat) return true;
        const formula = lab.stagedReagent.formula;
        lab.dispenseFromStaged();
        notify('Enter', `Added ${formula}`);
        return true;
      }
      if (lab.selectedBenchItemId) {
        const it = lab.benchItems.find((b) => b.id === lab.selectedBenchItemId);
        if (it) {
          e.preventDefault?.();
          if (e.repeat) return true;
          if (isPipetteBenchItem(it)) {
            triggerPipetteAction(it, 'Enter');
          } else {
            lab.interactBenchItem(it.id);
            notify('Enter', `Activated ${it.name}`);
          }
          return true;
        }
      }
      if (lab.selectedVesselId) {
        const others = lab.vessels.filter((v) => !v.shattered && v.id !== lab.selectedVesselId);
        if (others.length > 0) {
          e.preventDefault?.();
          if (e.repeat) return true;
          let targetVessel = others[0]!;
          if (
            lab.activePour?.staged &&
            lab.activePour.sourceId === lab.selectedVesselId &&
            others.length > 1
          ) {
            const curIdx = others.findIndex((v) => v.id === lab.activePour?.targetId);
            targetVessel = others[(curIdx + 1) % others.length]!;
          }
          lab.stagePour(lab.selectedVesselId, targetVessel.id);
          notify('Enter', `Staged Pour → ${targetVessel.label} (Hold Space)`);
          return true;
        }
      }
    }
    return false;
  }

  // ==================== DELETE / BACKSPACE ====================
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (lab.showElectroSandbox) return false;
    if (lab.selectedBenchItemId || lab.selectedVesselId) {
      e.preventDefault?.();
      if (e.repeat) return true;
      lab.deleteSelected();
      notify('Del', 'Deleted Selected');
      return true;
    }
    if (lab.stagedReagent) {
      e.preventDefault?.();
      if (e.repeat) return true;
      const formula = lab.stagedReagent.formula;
      lab.dismissStagedBottle();
      notify('Del', `Put Away ${formula}`);
      return true;
    }
    return false;
  }

  // ==================== BRACKETS [ / ]: ADJUST ACTIVE PARAMETER ====================
  if (isBracketLeft(e)) {
    e.preventDefault?.();
    return adjustActiveParameter(-1, Boolean(e.shiftKey) || e.key === '{');
  }
  if (isBracketRight(e)) {
    e.preventDefault?.();
    return adjustActiveParameter(1, Boolean(e.shiftKey) || e.key === '}');
  }

  // ==================== REPLAY STEP (, / .) & SPEED (< / >) ====================
  if (isCommaKey(e)) {
    e.preventDefault?.();
    const rep = useReplayStore.getState();
    const isSpeedDown = e.key === '<' || Boolean(e.shiftKey);
    if (isSpeedDown) {
      const idx = REPLAY_SPEEDS.findIndex((sp) => sp >= rep.playbackSpeed - 1e-6);
      const next = REPLAY_SPEEDS[Math.max(0, (idx === -1 ? REPLAY_SPEEDS.length - 1 : idx) - 1)]!;
      rep.setPlaybackSpeed(next);
      notify('<', `Replay Speed: ${next}×`);
      return true;
    }
    if (rep.keyframes.length > 0) {
      rep.stepFrame(-1);
      notify(',', 'Replay: Prev Frame');
      return true;
    }
    return false;
  }

  if (isPeriodKey(e)) {
    e.preventDefault?.();
    const rep = useReplayStore.getState();
    const isSpeedUp = e.key === '>' || Boolean(e.shiftKey);
    if (isSpeedUp) {
      const idx = REPLAY_SPEEDS.findIndex((sp) => sp >= rep.playbackSpeed - 1e-6);
      const next = REPLAY_SPEEDS[Math.min(REPLAY_SPEEDS.length - 1, (idx === -1 ? 0 : idx) + 1)]!;
      rep.setPlaybackSpeed(next);
      notify('>', `Replay Speed: ${next}×`);
      return true;
    }
    if (rep.keyframes.length > 0) {
      rep.stepFrame(1);
      notify('.', 'Replay: Next Frame');
      return true;
    }
    return false;
  }

  // ==================== SINGLE-LETTER & SHIFT+LETTER COMMANDS ====================
  switch (lower) {
    case 'h': {
      e.preventDefault?.();
      if (e.repeat) return true;
      if (e.shiftKey) {
        releaseAllHeldKeys();
        lab.setShowLandingPage(true);
        notify('Shift+H', 'Returned to Home');
      } else {
        const nextZen = !lab.zenMinimized;
        lab.setZenMinimized(nextZen);
        notify('H', nextZen ? 'Zen Mode (Press H or Esc to restore)' : 'HUD Restored');
      }
      return true;
    }

    case 'm': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      soundEngine.unlock();
      const nextMuted = !lab.soundMuted;
      lab.setSoundMuted(nextMuted);
      if (!nextMuted) soundEngine.playUiClick();
      notify('M', nextMuted ? 'Sound Muted' : 'Sound On');
      return true;
    }

    case 'l': {
      if (e.shiftKey) {
        if (lab.showElectroSandbox) return false;
        e.preventDefault?.();
        if (e.repeat) return true;
        const next = !lab.laserPointer.enabled;
        lab.setLaserPointer({ enabled: next });
        if (next) lab.selectEquipment('laser');
        notify('Shift+L', `Laser Pointer: ${next ? 'ON' : 'OFF'}`);
        return true;
      }
      e.preventDefault?.();
      if (e.repeat) return true;
      const idx = LIGHTING_ORDER.indexOf(lab.lightingMode);
      const nextMode = LIGHTING_ORDER[(idx + 1) % LIGHTING_ORDER.length]!;
      lab.setLightingMode(nextMode);
      notify('L', `Lighting: ${LIGHTING_LABELS[nextMode]}`);
      return true;
    }

    case 'g': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      lab.toggleGrid();
      notify('G', `Bench Grid: ${!lab.showGrid ? 'ON' : 'OFF'}`);
      return true;
    }

    case 'i': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = lab.zenMinimized ? true : !lab.inventoryOpen;
      if (lab.zenMinimized) lab.setZenMinimized(false);
      lab.setInventoryOpen(next);
      notify('I', next ? 'Opened Inventory' : 'Closed Inventory');
      return true;
    }

    case 'c': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = lab.zenMinimized ? true : !lab.curriculumOpen;
      if (lab.zenMinimized) lab.setZenMinimized(false);
      lab.setCurriculumOpen(next);
      notify('C', next ? 'Opened Courses' : 'Closed Courses');
      return true;
    }

    case 'p': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = lab.zenMinimized ? true : !lab.telemetryOpen;
      if (lab.zenMinimized) lab.setZenMinimized(false);
      lab.setTelemetryOpen(next);
      notify('P', next ? 'Opened Telemetry Plots' : 'Closed Telemetry Plots');
      return true;
    }

    case 'v': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      releaseAllHeldKeys();
      lab.setMolecularModalOpen(true);
      notify('V', '3D Molecular Viewer');
      return true;
    }

    case 'o': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      releaseAllHeldKeys();
      lab.setOfflineModalOpen(true);
      notify('O', 'Offline & Save Manager');
      return true;
    }

    case 'f': {
      if (e.shiftKey) {
        if (lab.showElectroSandbox) return false;
        e.preventDefault?.();
        if (e.repeat) return true;
        const next = !lab.lighter.enabled;
        lab.setLighter({ enabled: next });
        if (next) lab.selectEquipment('lighter');
        notify('Shift+F', `Lab Lighter: ${next ? 'ON' : 'OFF'}`);
        return true;
      }
      e.preventDefault?.();
      if (e.repeat) return true;
      return focusSelectedObject();
    }

    case 'n': {
      if (lab.showElectroSandbox) return false;
      e.preventDefault?.();
      const targets = collectSelectableBenchTargets();
      if (targets.length === 0) return false;
      const idx = getCurrentSelectionIndex(targets);
      const step = e.shiftKey ? -1 : 1;
      const nextIdx =
        idx === -1
          ? e.shiftKey
            ? targets.length - 1
            : 0
          : (idx + step + targets.length) % targets.length;
      const chosen = targets[nextIdx]!;
      selectBenchTarget(chosen);
      notify(e.shiftKey ? 'Shift+N' : 'N', `Selected: ${chosen.label}`);
      return true;
    }

    case 'b': {
      if (lab.showElectroSandbox) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      if (e.shiftKey) {
        const next = !lab.burette.visible;
        lab.setBurette({ visible: next });
        if (next) lab.selectEquipment('burette');
        notify('Shift+B', `50 mL Burette: ${next ? 'Shown' : 'Hidden'}`);
      } else {
        const next = !lab.burner.enabled;
        lab.setBurner({ enabled: next });
        if (next) lab.selectEquipment('burner');
        notify('B', `Bunsen Burner: ${next ? 'ON' : 'OFF'}`);
      }
      return true;
    }

    case 'y': {
      if (e.shiftKey || lab.showElectroSandbox) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = !lab.hotplate.enabled;
      lab.setHotplate({ enabled: next });
      if (next) lab.selectEquipment('hotplate');
      notify('Y', `Magnetic Hotplate: ${next ? 'ON' : 'OFF'}`);
      return true;
    }

    case 't': {
      if (lab.showElectroSandbox) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      if (e.shiftKey) {
        if (!lab.balance.enabled) lab.setBalance({ enabled: true });
        lab.tareBalance();
        notify('Shift+T', 'Analytical Balance Tared');
      } else {
        const next = !lab.probes.thermometer;
        lab.toggleThermometer();
        if (next) lab.selectEquipment('thermometer');
        notify('T', `Thermometer: ${next ? 'ON' : 'OFF'}`);
      }
      return true;
    }

    case 'a': {
      if (!e.shiftKey || lab.showElectroSandbox) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = !lab.balance.enabled;
      lab.setBalance({ enabled: next });
      if (next) lab.selectEquipment('balance');
      notify('Shift+A', `Analytical Balance: ${next ? 'Shown' : 'Hidden'}`);
      return true;
    }

    case 's': {
      if (!e.shiftKey || lab.showElectroSandbox) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const next = !lab.retortStand.visible;
      lab.setRetortStandVisible(next);
      if (next) lab.selectEquipment('stand');
      notify('Shift+S', `Retort Stand: ${next ? 'Shown' : 'Hidden'}`);
      return true;
    }

    case 'd': {
      if (!e.shiftKey || lab.showElectroSandbox) return false;
      if (lab.burette.visible || lab.selectedEquipment === 'burette') {
        e.preventDefault?.();
        if (!e.repeat) triggerBuretteDrop('Shift+D', 0.5);
        return true;
      }
      if (lab.stagedReagent) {
        e.preventDefault?.();
        if (!e.repeat) {
          const formula = lab.stagedReagent.formula;
          lab.dispenseFromStaged();
          notify('Shift+D', `Dispensed ${formula}`);
        }
        return true;
      }
      return false;
    }

    case 'e': {
      if (!e.shiftKey || lab.showElectroSandbox) return false;
      const vid = lab.selectedVesselId;
      if (!vid) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      lab.emptyVessel(vid);
      notify('Shift+E', 'Rinsed & Emptied Vessel');
      return true;
    }

    case 'k': {
      if (e.shiftKey) {
        if (lab.showElectroSandbox) return false;
        e.preventDefault?.();
        if (e.repeat) return true;
        const next = !lab.smokeGenerator.enabled;
        lab.setSmokeGenerator({ enabled: next });
        if (next) lab.selectEquipment('smoke_gen');
        notify('Shift+K', `Smoke Generator: ${next ? 'ON' : 'OFF'}`);
        return true;
      }
      e.preventDefault?.();
      if (e.repeat) return true;
      const rep = useReplayStore.getState();
      if (rep.mode !== 'playback') {
        rep.enterPlayback();
        const playingNow = useReplayStore.getState().isPlaying;
        notify('K', playingNow ? 'Replay Playing' : 'Replay Snapshot (Paused)');
      } else {
        const nextPlay = !rep.isPlaying;
        rep.setIsPlaying(nextPlay);
        notify('K', nextPlay ? 'Replay Playing' : 'Replay Paused');
      }
      return true;
    }

    case 'r': {
      if (e.shiftKey) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      const rep = useReplayStore.getState();
      if (rep.mode === 'recording') {
        rep.stopRecording();
        notify('R', 'Replay Recording Stopped');
      } else {
        rep.startRecording('Keyboard Record');
        notify('R', 'Replay Recording Started');
      }
      return true;
    }

    case 'j': {
      if (e.shiftKey || lab.showElectroSandbox) return false;
      const vid = lab.selectedVesselId;
      if (!vid) return false;
      e.preventDefault?.();
      if (e.repeat) return true;
      if (lab.hotplate.vesselId === vid) {
        lab.placeVesselOverBurner(vid);
        notify('J', 'Moved Vessel to Bunsen Burner');
      } else if (lab.burner.attachedVesselId === vid) {
        lab.moveVesselOffHeat(vid);
        notify('J', 'Moved Vessel Off Heat');
      } else {
        lab.placeVesselOnHotplate(vid);
        notify('J', 'Placed Vessel on Hotplate');
      }
      return true;
    }

    case 'u': {
      if (e.shiftKey || lab.showElectroSandbox) return false;
      if (lab.selectedVesselId) {
        e.preventDefault?.();
        if (e.repeat) return true;
        const isMounted = lab.retortStand.mountedVesselId === lab.selectedVesselId;
        lab.mountVesselOnStand(isMounted ? null : lab.selectedVesselId);
        notify('U', isMounted ? 'Unmounted from Stand' : 'Mounted Vessel on Stand');
        return true;
      }
      if (lab.stagedReagent) {
        e.preventDefault?.();
        if (e.repeat) return true;
        const isMounted = lab.retortStand.mountedBottleId === lab.stagedReagent.id;
        lab.mountBottleOnStand(isMounted ? null : lab.stagedReagent.id);
        notify('U', isMounted ? 'Unmounted Bottle from Stand' : 'Mounted Bottle on Stand');
        return true;
      }
      return false;
    }

    case 'x': {
      if (e.shiftKey) return false;
      // Sandbox toggle
      if (lab.sandbox.activeTab === 'electro' || lab.sandbox.activeTab === 'circuits') {
        e.preventDefault?.();
        if (e.repeat) return true;
        const next = !lab.sandbox.switchClosed;
        lab.updateSandbox({ switchClosed: next });
        soundEngine.playUiClick();
        notify('X', `Circuit Switch: ${next ? 'Closed' : 'Open'}`);
        return true;
      }
      if (lab.sandbox.activeTab === 'biolab') {
        e.preventDefault?.();
        if (e.repeat) return true;
        const next = !lab.sandbox.gelRunning;
        lab.updateSandbox({ gelRunning: next });
        soundEngine.playUiClick();
        notify('X', `Gel Tank: ${next ? 'Running' : 'Hold'}`);
        return true;
      }
      if (lab.showElectroSandbox) return false;
      // Staged bottle: cycle valid dispense mode
      if (lab.stagedReagent) {
        const allowed = getAllowedDispenseModes(lab.stagedReagent.reagentId, lab.stagedReagent.phase);
        if (allowed.length > 1) {
          e.preventDefault?.();
          if (e.repeat) return true;
          const idx = allowed.indexOf(lab.stagedReagent.toolMode);
          const nextMode = allowed[(idx + 1) % allowed.length]!;
          lab.setStagedToolMode(nextMode);
          notify('X', `Bottle Mode: ${nextMode.toUpperCase()}`);
          return true;
        }
      }
      // Pipette bench item: cycle Auto / Draw / Dispense
      if (lab.selectedBenchItemId) {
        const it = lab.benchItems.find((b) => b.id === lab.selectedBenchItemId);
        if (it && isPipetteBenchItem(it)) {
          e.preventDefault?.();
          if (e.repeat) return true;
          const curMode = it.pipetteMode ?? 'auto';
          const nextMode =
            PIPETTE_MODE_CYCLE[(PIPETTE_MODE_CYCLE.indexOf(curMode) + 1) % PIPETTE_MODE_CYCLE.length]!;
          lab.setPipetteMode(it.id, nextMode);
          notify('X', `Pipette Mode: ${nextMode.toUpperCase()}`);
          return true;
        }
      }
      // Selected vessel: cycle magnetic stir RPM
      if (lab.selectedVesselId) {
        const v = lab.vessels.find((item) => item.id === lab.selectedVesselId);
        if (v) {
          e.preventDefault?.();
          if (e.repeat) return true;
          const idx = STIR_CYCLE_RPMS.findIndex((r) => r > v.stirRpm + 20);
          const nextRpm = idx === -1 ? STIR_CYCLE_RPMS[0]! : STIR_CYCLE_RPMS[idx]!;
          lab.updateVesselParam(v.id, { stirRpm: nextRpm, hasStirBar: nextRpm > 0 || v.hasStirBar });
          notify('X', nextRpm > 0 ? `Stirring: ${nextRpm} RPM` : 'Stirring: OFF');
          return true;
        }
      }
      return false;
    }

    case 'z': {
      if (e.shiftKey) return false;
      if (lab.sandbox.activeTab === 'circuits' && lab.sandbox.ledBurnedOut) {
        e.preventDefault?.();
        if (e.repeat) return true;
        lab.updateSandbox({ ledBurnedOut: false, resistorOhm: 220 });
        notify('Z', 'Replaced Burned LED (220 Ω)');
        return true;
      }
      if (lab.sandbox.activeTab === 'electro') {
        e.preventDefault?.();
        if (e.repeat) return true;
        const nextMode = lab.sandbox.cellMode === 'galvanic' ? 'electrolytic' : 'galvanic';
        lab.updateSandbox({ cellMode: nextMode });
        notify('Z', `Cell Mode: ${nextMode === 'galvanic' ? 'Galvanic' : 'Electrolytic'}`);
        return true;
      }
      if (lab.showElectroSandbox) return false;
      if (lab.selectedEquipment === 'burette') {
        e.preventDefault?.();
        if (e.repeat) return true;
        const opening = lab.burette.stopcockOpen <= 0.01;
        lab.setBurette({ visible: true, stopcockOpen: opening ? 0.4 : 0, dropping: opening });
        notify('Z', `Burette Stopcock: ${opening ? 'Open' : 'Closed'}`);
        return true;
      }
      if (lab.selectedEquipment === 'balance') {
        e.preventDefault?.();
        if (e.repeat) return true;
        lab.tareBalance();
        notify('Z', 'Analytical Balance Tared');
        return true;
      }
      if (lab.stagedReagents.length > 1 && lab.stagedReagent) {
        e.preventDefault?.();
        if (e.repeat) return true;
        const idx = lab.stagedReagents.findIndex((b) => b.id === lab.activeStagedReagentId);
        const nextB = lab.stagedReagents[(idx + 1) % lab.stagedReagents.length]!;
        lab.selectStagedBottle(nextB.id);
        notify('Z', `Active Bottle: ${nextB.formula}`);
        return true;
      }
      if (lab.selectedVesselId) {
        const v = lab.vessels.find((item) => item.id === lab.selectedVesselId);
        if (v) {
          e.preventDefault?.();
          if (e.repeat) return true;
          const nextSeal = !v.sealed;
          lab.updateVesselParam(v.id, { sealed: nextSeal });
          notify('Z', nextSeal ? `Sealed ${v.label}` : `Unsealed ${v.label}`);
          return true;
        }
      }
      return false;
    }

    default:
      return false;
  }
}

export function dispatchKeyboardUp(e: KeyboardEventLike): void {
  const inp = transientSceneState.cameraKeyInput;
  const lower = e.key.toLowerCase();

  if (lower === 'w') inp.forward = false;
  if (lower === 's') inp.backward = false;
  if (lower === 'a') inp.panLeft = false;
  if (lower === 'd') inp.panRight = false;
  if (lower === 'q') inp.orbitLeft = false;
  if (lower === 'e') inp.orbitRight = false;
  if (isPlusKey(e)) inp.zoomIn = false;
  if (isMinusKey(e)) inp.zoomOut = false;
  if (e.key === 'ArrowLeft') inp.orbitLeft = false;
  if (e.key === 'ArrowRight') inp.orbitRight = false;
  if (e.key === 'ArrowUp' || e.key === 'PageUp') inp.pitchUp = false;
  if (e.key === 'ArrowDown' || e.key === 'PageDown') inp.pitchDown = false;

  if (isSpaceKey(e)) {
    const lab = useLabStore.getState();
    if (
      lab.activePour?.staged &&
      lab.activePour.isStreaming &&
      lab.activePour.targetVolumeMl == null
    ) {
      lab.stopPour(true);
    }
    if (
      lab.stagedReagent?.isDispensing &&
      lab.stagedReagent.targetVolumeMl == null
    ) {
      lab.setStagedDispensing(false);
    }
  }
}

export function releaseAllHeldKeys(): void {
  resetCameraKeyInput();
  const lab = useLabStore.getState();
  if (
    lab.activePour?.staged &&
    lab.activePour.isStreaming &&
    lab.activePour.targetVolumeMl == null
  ) {
    lab.stopPour(true);
  }
  if (
    lab.stagedReagent?.isDispensing &&
    lab.stagedReagent.targetVolumeMl == null
  ) {
    lab.setStagedDispensing(false);
  }
}

/**
 * Mounts the unified global keyboard controller once at the App root.
 */
export function useGlobalKeyboardControls(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      dispatchKeyboardDown(e);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      dispatchKeyboardUp(e);
    };
    const onBlur = () => {
      releaseAllHeldKeys();
    };
    const onVisibility = () => {
      if (document.hidden) releaseAllHeldKeys();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseAllHeldKeys();
    };
  }, []);
}
