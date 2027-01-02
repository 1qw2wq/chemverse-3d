import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { Phase } from '@/engine/types';
import {
  BENCH_TOP_Y,
  computeVesselSolidState,
  getAllowedDispenseModes,
  STAND_RING_HEIGHT_OFFSET,
  useLabStore,
} from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import {
  GRAB_DEADZONE_PX,
  GRAB_LIFT_Y,
  resolveLiveDragPosition,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';
import {
  applyPourStreamMaterial,
  createDynamicPourStreamGeometry,
  flowRateToStreamRadius,
  flowRateToTiltAngle,
  updateDynamicPourStreamGeometry,
} from '../vfx/pourStreamGeometry';

export type DispenseToolMode = 'pour' | 'pipette' | 'spoon';

export interface StagedReagentState {
  id?: string;
  reagentId: string;
  name: string;
  formula: string;
  phase: Phase;
  category: string;
  colorHex: string;
  opacity: number;
  position: [number, number, number];
  toolMode: DispenseToolMode;
  isDispensing: boolean;
  totalAddedMol: number;
  totalAddedMl: number;
  scoopCount: number;
  targetVesselId: string | null;
  flowRateMlPerSec?: number;
  targetVolumeMl?: number | null;
  pouredSessionMl?: number;
}

interface ExtendedDispenserStore {
  stagedReagent?: StagedReagentState | null;
  stagedReagents?: StagedReagentState[];
  activeStagedReagentId?: string | null;
  selectStagedBottle?: (bottleId: string | null) => void;
  moveStagedBottle?: (
    bottleId: string,
    position: [number, number, number],
    targetVesselId?: string | null
  ) => void;
  dismissStagedBottle?: (bottleId?: string) => void;
  setStagedDispensing?: (active: boolean) => void;
  dispenseFromStaged?: (amountMol?: number, explicitVolumeMl?: number) => void;
}

type SolidArchetype = 'alkali' | 'metal' | 'crystal' | 'pellet' | 'powder';

const ALKALI_METALS = new Set(['na', 'k', 'li', 'sodium_metal_piece']);
const OTHER_METALS = new Set([
  'mg',
  'zn',
  'cu',
  'copper_wire',
  'fe',
  'steel_wool',
  'al',
  'ca',
  'pb',
  'ag',
  'sn',
  'ni',
]);
const CRYSTAL_SALTS = new Set([
  'cuso4',
  'kmno4',
  'k2cr2o7',
  'k2cro4',
  'niso4',
  'cocl2',
  'fecl3',
  'i2',
  's',
  'nacl',
  'ki',
  'sucrose',
  'glucose',
  'na_acetate',
  'crcl3',
  'k3fe_cn_6',
  'k4fe_cn_6',
]);
const PELLET_SOLIDS = new Set(['naoh', 'koh']);

const REAL_SOLID_COLORS: Record<string, string> = {
  na: '#8f98a6',
  sodium_metal_piece: '#8f98a6',
  k: '#9ba4b2',
  li: '#7c8490',
  mg: '#c2cad4',
  al: '#bfc7d1',
  zn: '#86909c',
  fe: '#4d535c',
  steel_wool: '#4d535c',
  cu: '#b5623a',
  copper_wire: '#b5623a',
  ca: '#8a8f96',
  pb: '#545c66',
  ag: '#d4dae2',
  cuso4: '#1868b8',
  kmno4: '#3d144d',
  k2cr2o7: '#cf4a12',
  k2cro4: '#d9ad14',
  i2: '#2c1a38',
  s: '#d4b81e',
  mno2: '#22252a',
  cuo: '#242629',
  fe2o3: '#7c2d1d',
  niso4: '#1f8a64',
  cocl2: '#9e2246',
  fecl3: '#8f5416',
};

function classifySolid(reagentId: string): SolidArchetype {
  const id = reagentId.toLowerCase();
  if (ALKALI_METALS.has(id)) return 'alkali';
  if (OTHER_METALS.has(id)) return 'metal';
  if (PELLET_SOLIDS.has(id)) return 'pellet';
  if (CRYSTAL_SALTS.has(id)) return 'crystal';
  return 'powder';
}

function getTrueSolidColor(reagentId: string, fallback: string): string {
  const id = reagentId.toLowerCase();
  return REAL_SOLID_COLORS[id] ?? fallback;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const NECK_Y = 0.152;
const FALLING_GRAINS = 28;
const PIPETTE_DROPS = 4;
const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

function createBottleLabelTexture(formula: string, name: string, subline: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 210;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ece8de';
    ctx.fillRect(0, 0, 320, 210);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 6;
    ctx.strokeRect(7, 7, 306, 196);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 50px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const shortFormula = formula.length > 10 ? formula.slice(0, 10) : formula;
    ctx.fillText(shortFormula, 160, 74);
    ctx.fillStyle = '#334155';
    ctx.font = '600 26px system-ui, sans-serif';
    const shortName = name.length > 18 ? `${name.slice(0, 17)}…` : name;
    ctx.fillText(shortName, 160, 134);
    ctx.fillStyle = '#64748b';
    ctx.font = '600 14px ui-monospace, monospace';
    ctx.fillText(subline, 160, 178);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a realistic micro-grain bump + subtle tonal variation texture
 * for crystalline salts and matte mineral powders inside jars.
 */
function createGranularTexture(baseHex: string, isCrystal: boolean): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 128;
  const cMap = document.createElement('canvas');
  cMap.width = size;
  cMap.height = size;
  const cBump = document.createElement('canvas');
  cBump.width = size;
  cBump.height = size;
  const ctxM = cMap.getContext('2d');
  const ctxB = cBump.getContext('2d');
  const base = new THREE.Color(baseHex);
  const rand = seededRand(isCrystal ? 4242 : 9191);

  if (ctxM && ctxB) {
    const r0 = Math.round(base.r * 255);
    const g0 = Math.round(base.g * 255);
    const b0 = Math.round(base.b * 255);
    ctxM.fillStyle = `rgb(${r0},${g0},${b0})`;
    ctxM.fillRect(0, 0, size, size);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, size, size);

    const specks = isCrystal ? 900 : 1600;
    for (let i = 0; i < specks; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rad = isCrystal ? 1.2 + rand() * 3.0 : 0.8 + rand() * 2.0;
      const v = isCrystal ? 0.72 + rand() * 0.56 : 0.86 + rand() * 0.24;
      const rr = Math.min(255, Math.round(r0 * v));
      const gg = Math.min(255, Math.round(g0 * v));
      const bb = Math.min(255, Math.round(b0 * v));
      ctxM.fillStyle = `rgb(${rr},${gg},${bb})`;
      if (isCrystal) {
        ctxM.save();
        ctxM.translate(x, y);
        ctxM.rotate(rand() * Math.PI);
        ctxM.fillRect(-rad * 0.5, -rad * 0.5, rad, rad * (0.6 + rand() * 0.8));
        ctxM.restore();
      } else {
        ctxM.beginPath();
        ctxM.arc(x, y, rad, 0, Math.PI * 2);
        ctxM.fill();
      }

      const bVal = Math.round(60 + rand() * 170);
      ctxB.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      ctxB.beginPath();
      ctxB.arc(x, y, rad, 0, Math.PI * 2);
      ctxB.fill();
    }
  }

  const map = new THREE.CanvasTexture(cMap);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(cBump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

interface TargetRimDims {
  height: number;
  rimRadius: number;
  liquidBaseY: number;
  liquidMaxY: number;
}

const HEIGHT_CACHE: Record<string, TargetRimDims> = {};
function getTargetRimDims(kind: string): TargetRimDims {
  if (!HEIGHT_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    HEIGHT_CACHE[kind] = {
      height: s.height,
      rimRadius: s.rimRadius,
      liquidBaseY: s.liquidBaseY,
      liquidMaxY: s.liquidMaxY,
    };
  }
  return HEIGHT_CACHE[kind]!;
}

// Pre-computed organic jar chunk/crystal/ribbon positions (deterministic per index)
const ALKALI_JAR_CHUNKS = [
  { pos: [-0.014, 0.015, 0.008] as [number, number, number], rot: [0.3, 0.6, 0.2] as [number, number, number], scale: [1.15, 0.9, 1.0] as [number, number, number], shade: 0.95 },
  { pos: [0.013, 0.014, 0.01] as [number, number, number], rot: [0.7, 1.4, -0.3] as [number, number, number], scale: [0.95, 1.05, 1.1] as [number, number, number], shade: 1.04 },
  { pos: [0.001, 0.016, -0.015] as [number, number, number], rot: [-0.2, 2.2, 0.5] as [number, number, number], scale: [1.22, 0.85, 0.95] as [number, number, number], shade: 0.88 },
  { pos: [-0.01, 0.029, -0.004] as [number, number, number], rot: [0.5, 0.2, 0.8] as [number, number, number], scale: [0.92, 0.82, 1.08] as [number, number, number], shade: 1.08 },
  { pos: [0.012, 0.027, -0.006] as [number, number, number], rot: [-0.4, 1.8, -0.6] as [number, number, number], scale: [0.85, 0.95, 0.92] as [number, number, number], shade: 0.92 },
  { pos: [-0.001, 0.031, 0.011] as [number, number, number], rot: [0.2, -0.9, 0.4] as [number, number, number], scale: [0.98, 0.76, 0.88] as [number, number, number], shade: 1.02 },
];

const METAL_JAR_PIECES = Array.from({ length: 14 }, (_, i) => {
  const rand = seededRand(1337 + i * 97);
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(rand()) * 0.024;
  return {
    pos: [Math.cos(a) * r, 0.012 + (i / 14) * 0.044, Math.sin(a) * r] as [number, number, number],
    rot: [rand() * 3.14, rand() * 3.14, rand() * 3.14] as [number, number, number],
    s: 0.75 + rand() * 0.55,
    shade: 0.86 + rand() * 0.26,
  };
});

const CRYSTAL_CROWN_PIECES = Array.from({ length: 14 }, (_, i) => {
  const rand = seededRand(5051 + i * 73);
  const a = rand() * Math.PI * 2;
  const r = Math.sqrt(rand()) * 0.026;
  return {
    pos: [Math.cos(a) * r, 0.066 + rand() * 0.012, Math.sin(a) * r] as [number, number, number],
    rot: [rand() * 1.4, rand() * 3.14, rand() * 1.4] as [number, number, number],
    sx: 0.7 + rand() * 0.65,
    sy: 0.8 + rand() * 0.9,
    sz: 0.65 + rand() * 0.55,
    shade: 0.84 + rand() * 0.3,
  };
});

const SPOON_CRYSTAL_SHARDS = [
  { pos: [-0.008, 0.005, 0.002] as [number, number, number], rot: [0.2, 0.4, 0.1] as [number, number, number], s: [0.85, 1.25, 0.75] as [number, number, number], shade: 1.08 },
  { pos: [-0.002, 0.004, -0.004] as [number, number, number], rot: [0.6, 1.2, -0.3] as [number, number, number], s: [0.78, 0.95, 0.82] as [number, number, number], shade: 0.9 },
  { pos: [-0.012, 0.004, -0.003] as [number, number, number], rot: [-0.3, 0.8, 0.5] as [number, number, number], s: [0.72, 1.15, 0.68] as [number, number, number], shade: 1.12 },
  { pos: [-0.005, 0.007, 0.005] as [number, number, number], rot: [0.9, -0.5, 0.2] as [number, number, number], s: [0.68, 0.88, 0.72] as [number, number, number], shade: 0.86 },
  { pos: [-0.01, 0.008, 0.0] as [number, number, number], rot: [0.4, 2.0, -0.4] as [number, number, number], s: [0.62, 1.05, 0.62] as [number, number, number], shade: 1.02 },
  { pos: [-0.003, 0.004, 0.005] as [number, number, number], rot: [-0.5, 1.5, 0.3] as [number, number, number], s: [0.74, 0.8, 0.66] as [number, number, number], shade: 0.94 },
  { pos: [-0.007, 0.003, -0.006] as [number, number, number], rot: [0.1, -1.2, 0.6] as [number, number, number], s: [0.66, 0.92, 0.7] as [number, number, number], shade: 1.06 },
  { pos: [-0.014, 0.003, 0.004] as [number, number, number], rot: [0.7, 0.3, -0.5] as [number, number, number], s: [0.6, 0.86, 0.62] as [number, number, number], shade: 0.88 },
];

const SPOON_POWDER_LOBES = [
  { pos: [-0.006, 0.0045, 0] as [number, number, number], s: [1.1, 0.62, 0.95] as [number, number, number], shade: 1.0 },
  { pos: [-0.011, 0.0035, 0.004] as [number, number, number], s: [0.78, 0.48, 0.72] as [number, number, number], shade: 0.94 },
  { pos: [-0.001, 0.0032, -0.004] as [number, number, number], s: [0.74, 0.44, 0.68] as [number, number, number], shade: 0.9 },
  { pos: [-0.009, 0.0058, -0.003] as [number, number, number], s: [0.68, 0.5, 0.64] as [number, number, number], shade: 1.04 },
  { pos: [-0.003, 0.005, 0.003] as [number, number, number], s: [0.62, 0.42, 0.6] as [number, number, number], shade: 0.96 },
];

interface BottleUnitProps {
  bottle: StagedReagentState;
  bottleId: string;
  isActive: boolean;
}

function ReagentBottleUnit({ bottle, bottleId, isActive }: BottleUnitProps) {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);

  const bottleGroupRef = useRef<THREE.Group>(null);
  const capMeshRef = useRef<THREE.Mesh>(null);
  const activeRingRef = useRef<THREE.Mesh>(null);
  const landingRingRef = useRef<THREE.Mesh>(null);
  const labelAnchorRef = useRef<THREE.Group>(null);
  const pourStreamRef = useRef<THREE.Mesh>(null);
  const pipetteGroupRef = useRef<THREE.Group>(null);
  const pipetteBulbRef = useRef<THREE.Mesh>(null);
  const pipetteDropRefs = useRef<Array<THREE.Mesh | null>>([]);
  const spoonGroupRef = useRef<THREE.Group>(null);
  const spoonPayloadRef = useRef<THREE.Group>(null);
  const forcepsLeftRef = useRef<THREE.Mesh>(null);
  const forcepsRightRef = useRef<THREE.Mesh>(null);
  const grainRefs = useRef<Array<THREE.Mesh | null>>([]);

  const pointerDownRef = useRef(false);
  const selectOnlyClickRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const dragTargetRef = useRef(new THREE.Vector3(...bottle.position));
  const curBenchPosRef = useRef(new THREE.Vector3(...bottle.position));
  const pourTargetIdRef = useRef<string | null>(null);

  const animProgressRef = useRef(0);
  const dispenseAccumRef = useRef(0);
  const suppressAutoUntilRef = useRef(0);
  const dropPhasesRef = useRef<number[]>([0, 0.25, 0.5, 0.75]);
  const grainPhasesRef = useRef<number[]>(
    Array.from({ length: FALLING_GRAINS }, (_, i) => i / FALLING_GRAINS)
  );

  const isSolid = bottle.phase === 'solid';
  const solidId = bottle.reagentId.toLowerCase();
  const archetype: SolidArchetype =
    isSolid || bottle.toolMode === 'spoon' ? classifySolid(solidId) : 'powder';
  const isAlkali = isSolid && archetype === 'alkali';
  const isMetal = isSolid && (archetype === 'alkali' || archetype === 'metal');
  const isForceps = isMetal;
  const trueSolidHex =
    isSolid || bottle.toolMode === 'spoon'
      ? getTrueSolidColor(solidId, bottle.colorHex)
      : bottle.colorHex;

  const isAmber =
    !isAlkali &&
    (bottle.category === 'oxidizer' ||
      bottle.category === 'indicator' ||
      bottle.category === 'fluorophore');
  const bottleR = isSolid ? 0.042 : 0.036;
  const neckR = isSolid ? 0.031 : 0.015;
  const collisionR = bottleR + 0.01;

  const labelSubline = isAlkali
    ? 'STORED IN MINERAL OIL'
    : archetype === 'metal'
      ? 'REAGENT GRADE METAL'
      : archetype === 'crystal'
        ? 'CRYSTALLINE SOLID'
        : 'CHEMVERSE REAGENT';

  const labelTex = useMemo(
    () =>
      createBottleLabelTexture(
        bottle.formula || bottle.reagentId,
        bottle.name || bottle.reagentId,
        labelSubline
      ),
    [bottle.formula, bottle.name, bottle.reagentId, labelSubline]
  );

  const granularTex = useMemo(
    () =>
      isSolid && (archetype === 'crystal' || archetype === 'powder')
        ? createGranularTexture(trueSolidHex, archetype === 'crystal')
        : null,
    [isSolid, archetype, trueSolidHex]
  );

  const streamGeo = useMemo(() => createDynamicPourStreamGeometry(), []);
  const grainGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0034, 0), []);
  const chunkGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0105, 0), []);
  const crystalShardGeo = useMemo(() => new THREE.OctahedronGeometry(0.0044, 0), []);
  const dropGeo = useMemo(() => new THREE.SphereGeometry(0.0032, 8, 8), []);

  const mats = useMemo(
    () => ({
      bottleAmber: new THREE.MeshPhysicalMaterial({
        color: '#6b421f',
        transparent: true,
        opacity: 0.72,
        roughness: 0.18,
        metalness: 0.0,
        clearcoat: 0.12,
        depthWrite: false,
      }),
      bottleClear: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.18,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.12,
        depthWrite: false,
      }),
      mineralOil: new THREE.MeshPhysicalMaterial({
        color: '#d8cca0',
        transparent: true,
        opacity: 0.28,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.28,
        depthWrite: false,
      }),
      streamMat: new THREE.MeshPhysicalMaterial({
        color: '#cde4f2',
        transparent: true,
        opacity: 0.28,
        roughness: 0.06,
        metalness: 0.0,
        clearcoat: 0.45,
        clearcoatRoughness: 0.08,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      capMat: new THREE.MeshStandardMaterial({ color: '#262d36', roughness: 0.82, metalness: 0.05 }),
      steelMat: new THREE.MeshStandardMaterial({ color: '#a5aeb8', roughness: 0.34, metalness: 0.74 }),
      rubberMat: new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.88, metalness: 0.0 }),
      pipetteGlass: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.24,
        roughness: 0.14,
        depthWrite: false,
      }),
      metalChunk: new THREE.MeshStandardMaterial({
        color: trueSolidHex,
        metalness: 0.86,
        roughness: isAlkali ? 0.3 : 0.28,
      }),
      pelletMat: new THREE.MeshStandardMaterial({
        color: '#e8e4da',
        roughness: 0.46,
        metalness: 0.02,
      }),
    }),
    [trueSolidHex, isAlkali]
  );

  // Pre-build tinted shade variants for natural crystals/chunks/powders (disposed on unmount)
  const shadeColors = useMemo(() => {
    const base = new THREE.Color(trueSolidHex);
    return (shade: number) =>
      new THREE.Color(
        Math.min(1, base.r * shade),
        Math.min(1, base.g * shade),
        Math.min(1, base.b * shade)
      );
  }, [trueSolidHex]);

  useEffect(() => () => labelTex.dispose(), [labelTex]);
  useEffect(() => {
    return () => {
      granularTex?.map.dispose();
      granularTex?.bumpMap.dispose();
    };
  }, [granularTex]);
  useEffect(() => {
    return () => {
      streamGeo.dispose();
      grainGeo.dispose();
      chunkGeo.dispose();
      crystalShardGeo.dispose();
      dropGeo.dispose();
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [streamGeo, grainGeo, chunkGeo, crystalShardGeo, dropGeo, mats]);

  // Tactile drag-to-move with 6px deadzone, +0.032m lift, collision & vessel retargeting
  useEffect(() => {
    const dom = gl.domElement;

    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDown && !wasDragging) return;

      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (landingRingRef.current) landingRingRef.current.visible = false;

      const ext = useLabStore.getState() as unknown as ExtendedDispenserStore;
      const targetVessel = pourTargetIdRef.current;
      pourTargetIdRef.current = null;

      if (!commit) return;

      if (wasDragging) {
        const p = dragTargetRef.current;
        if (typeof ext.moveStagedBottle === 'function') {
          ext.moveStagedBottle(bottleId, [p.x, BENCH_TOP_Y, p.z], targetVessel ?? undefined);
        }
        curBenchPosRef.current.set(p.x, BENCH_TOP_Y, p.z);
        if (targetVessel) {
          useLabStore.getState().interactBetweenObjects(
            { kind: 'staged_bottle', id: bottleId, label: bottle.formula },
            { kind: 'vessel', id: targetVessel, label: 'Vessel' }
          );
        }
      } else {
        useLabStore.getState().handleObjectClick(
          { kind: 'staged_bottle', id: bottleId, label: bottle.formula },
          { selectOnly: selectOnlyClickRef.current }
        );
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (!pointerDownRef.current) return;
      if (!draggingRef.current) {
        if (
          Math.hypot(ev.clientX - dragStartPxRef.current.x, ev.clientY - dragStartPxRef.current.y) <
          GRAB_DEADZONE_PX
        ) {
          return;
        }
        draggingRef.current = true;
        transientSceneState.orbitLockedByDrag = true;
        dom.style.cursor = 'grabbing';
        const ext = useLabStore.getState() as unknown as ExtendedDispenserStore;
        ext.selectStagedBottle?.(bottleId);
      }

      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const rawX = hitPointRef.current.x + dragOffsetRef.current.x;
        const rawZ = hitPointRef.current.z + dragOffsetRef.current.z;
        const res = resolveLiveDragPosition(
          bottleId,
          rawX,
          rawZ,
          collisionR,
          useLabStore.getState().showGrid,
          true
        );
        dragTargetRef.current.set(res.position[0], res.position[1], res.position[2]);
        pourTargetIdRef.current = res.pourTargetVesselId;

        if (landingRingRef.current) {
          landingRingRef.current.visible = true;
          landingRingRef.current.position.set(res.position[0], res.position[1] + 0.004, res.position[2]);
          const mat = landingRingRef.current.material as THREE.MeshBasicMaterial;
          mat.color.set(
            res.pourTargetVesselId ? '#06b6d4' : res.collided ? '#f59e0b' : '#10b981'
          );
        }
      }
    };

    const onUp = () => finish(true);
    const onCancel = () => finish(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      finish(false);
    };
  }, [bottleId, camera, collisionR, gl, raycaster]);

  useFrame((state, delta) => {
    const store = useLabStore.getState();
    const ext = store as unknown as ExtendedDispenserStore;
    const liveBottle =
      ext.stagedReagents?.find((b) => (b.id ?? b.reagentId) === bottleId) ??
      (ext.stagedReagent && (ext.stagedReagent.id ?? ext.stagedReagent.reagentId) === bottleId
        ? ext.stagedReagent
        : bottle);

    const activeBottle =
      ext.activeStagedReagentId !== undefined
        ? ext.activeStagedReagentId === bottleId
        : isActive;

    const standState = store.retortStand;
    const isMountedOnStand = standState.mountedBottleId === bottleId;

    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const pouringNow = activeBottle && liveBottle.isDispensing && !draggingRef.current;

    // Resolve this bottle's target vessel
    const targetId = liveBottle.targetVesselId ?? store.selectedVesselId;
    const target = store.vessels.find((v) => v.id === targetId) ?? store.vessels[0];
    const targetPos: [number, number, number] = target ? target.position : [0, BENCH_TOP_Y, 0.08];
    const targetDims = target
      ? getTargetRimDims(target.kind)
      : { height: 0.168, rimRadius: 0.068, liquidBaseY: 0.007, liquidMaxY: 0.15 };
    const targetScale = target ? getVesselScale(target.capacityMl) : 1.0;
    const rimR = targetDims.rimRadius * targetScale;
    const rimY = targetPos[1] + targetDims.height * targetScale;
    const fillFrac = target
      ? THREE.MathUtils.clamp(
          Math.max(
            target.volumeMl / Math.max(target.capacityMl, 1),
            computeVesselSolidState(target).bedFillFrac
          ),
          0.04,
          0.96
        )
      : 0.1;
    const landY =
      targetPos[1] +
      THREE.MathUtils.lerp(targetDims.liquidBaseY, targetDims.liquidMaxY, fillFrac) * targetScale;

    if (draggingRef.current) {
      curBenchPosRef.current.lerp(dragTargetRef.current, Math.min(1, dt * 18));
    } else if (isMountedOnStand) {
      curBenchPosRef.current.set(
        standState.position[0],
        standState.position[1] + STAND_RING_HEIGHT_OFFSET,
        standState.position[2]
      );
    } else {
      curBenchPosRef.current.set(liveBottle.position[0], liveBottle.position[1], liveBottle.position[2]);
    }
    const basePosX = curBenchPosRef.current.x;
    const basePosY = curBenchPosRef.current.y;
    const basePosZ = curBenchPosRef.current.z;

    // Screw cap resting cleanly OUTSIDE the active blue selection ring (15mm+ clearance!)
    if (capMeshRef.current) {
      const capY = isMountedOnStand ? standState.position[1] + 0.011 : basePosY + 0.011;
      capMeshRef.current.position.set(
        basePosX + bottleR + 0.056,
        capY,
        basePosZ + 0.036
      );
    }

    const goal = pouringNow && Boolean(target) ? 1 : 0;
    animProgressRef.current = THREE.MathUtils.lerp(
      animProgressRef.current,
      goal,
      Math.min(1, dt * 7.5)
    );
    const p = animProgressRef.current;

    // Side-aware approach + unified flow-rate-driven tilt angle (matches vessel-to-vessel pour!)
    const side = basePosX <= targetPos[0] ? -1 : 1;
    const mouthTargetX = targetPos[0] + side * Math.min(0.028, rimR * 0.42);
    const mouthTargetY = rimY + 0.044;
    const mouthTargetZ = targetPos[2];
    const flowRate = liveBottle.flowRateMlPerSec ?? 10;
    const targetTilt = isSolid
      ? 1.12
      : Math.max(0.72, flowRateToTiltAngle(flowRate, true));

    const rotZ = liveBottle.toolMode === 'pour' ? side * p * targetTilt : 0;
    let bottleX = basePosX;
    let bottleY = basePosY + (draggingRef.current ? GRAB_LIFT_Y : 0);
    let bottleZ = basePosZ;

    if (liveBottle.toolMode === 'pour' && p > 0.002 && !draggingRef.current) {
      const pourOriginX = mouthTargetX + side * NECK_Y * Math.sin(targetTilt);
      const pourOriginY = mouthTargetY - NECK_Y * Math.cos(targetTilt);
      bottleX = THREE.MathUtils.lerp(basePosX, pourOriginX, p);
      bottleY = THREE.MathUtils.lerp(basePosY, pourOriginY, p);
      bottleZ = THREE.MathUtils.lerp(basePosZ, mouthTargetZ, p);
    }

    if (bottleGroupRef.current) {
      bottleGroupRef.current.position.set(bottleX, bottleY, bottleZ);
      bottleGroupRef.current.rotation.z = rotZ;
    }

    const lipX = bottleX - NECK_Y * Math.sin(rotZ);
    const lipY = bottleY + NECK_Y * Math.cos(rotZ);
    const lipZ = bottleZ;

    if (labelAnchorRef.current) {
      labelAnchorRef.current.position.set(
        (bottleX + lipX) * 0.5,
        Math.max(lipY, bottleY + 0.14) + 0.055,
        bottleZ
      );
    }

    // Keep active blue selection ring strictly flat on the benchtop (NEVER lifts/tilts, hidden while elevated on stand!)
    if (activeRingRef.current) {
      activeRingRef.current.visible =
        activeBottle && !draggingRef.current && !isMountedOnStand && p < 0.06;
      activeRingRef.current.position.set(basePosX, BENCH_TOP_Y + 0.003, basePosZ);
    }

    // Shared Dynamic World-Space Curved Liquid Stream (identical for solutions AND solvents!)
    if (pourStreamRef.current) {
      const showStream =
        !isSolid &&
        liveBottle.toolMode === 'pour' &&
        p > 0.55 &&
        Boolean(target) &&
        !draggingRef.current;
      pourStreamRef.current.visible = showStream;
      if (showStream) {
        updateDynamicPourStreamGeometry(
          streamGeo,
          lipX,
          lipY,
          lipZ,
          targetPos[0],
          Math.min(lipY - 0.015, landY),
          targetPos[2],
          t,
          flowRateToStreamRadius(flowRate)
        );
        applyPourStreamMaterial(
          mats.streamMat,
          liveBottle.colorHex || '#1c7ca6',
          liveBottle.opacity,
          flowRate
        );
      }
    }

    // Glass Pasteur Pipette (active bottle only, side-aware so left/right bottles never clip vessel!)
    if (pipetteGroupRef.current) {
      pipetteGroupRef.current.visible =
        activeBottle && liveBottle.toolMode === 'pipette' && !draggingRef.current;
      if (pipetteGroupRef.current.visible) {
        const arcLift = Math.sin(p * Math.PI) * 0.08;
        const px = THREE.MathUtils.lerp(basePosX + side * (bottleR + 0.045), targetPos[0] + side * 0.008, p);
        const py = THREE.MathUtils.lerp(basePosY + 0.11, rimY + 0.058, p) + arcLift;
        const pz = THREE.MathUtils.lerp(basePosZ - 0.025, targetPos[2], p);
        pipetteGroupRef.current.position.set(px, py, pz);
        pipetteGroupRef.current.rotation.z = THREE.MathUtils.lerp(side * 0.18, side * 0.02, p);

        if (pipetteBulbRef.current) {
          const squeeze = pouringNow ? 0.78 + Math.sin(t * 9.0) * 0.14 : 1.0;
          pipetteBulbRef.current.scale.set(squeeze, 1.0, squeeze);
        }

        for (let i = 0; i < PIPETTE_DROPS; i++) {
          const dMesh = pipetteDropRefs.current[i];
          if (!dMesh) continue;
          if (pouringNow && p > 0.55) {
            dropPhasesRef.current[i] = (dropPhasesRef.current[i]! + dt * 2.1) % 1.0;
            const dp = dropPhasesRef.current[i]!;
            const dropSpan = Math.max(0.04, py - 0.05 - landY);
            dMesh.position.set(0, -0.05 - dp * dp * dropSpan, 0);
            dMesh.scale.set(0.9, 1.15 + dp * 0.35, 0.9);
            (dMesh.material as THREE.MeshStandardMaterial).color.set(
              liveBottle.opacity <= 0.3 ? '#cde4f2' : liveBottle.colorHex || '#c41e68'
            );
            dMesh.visible = true;
          } else {
            dMesh.visible = false;
          }
        }
      }
    }

    // Stainless-Steel Lab Forceps (metals) or Spatula/Spoon (crystals/pellets/powders):
    // Side-aware resting & approach so left-side bottles approach from the left and right-side from the right!
    if (spoonGroupRef.current) {
      spoonGroupRef.current.visible =
        activeBottle && liveBottle.toolMode === 'spoon' && !draggingRef.current;
      if (spoonGroupRef.current.visible) {
        const restX = basePosX + side * (bottleR + 0.046);
        const restY = basePosY + 0.012;
        const restZ = basePosZ - 0.038;
        const arcLift = Math.sin(p * Math.PI) * 0.14;
        const sx = THREE.MathUtils.lerp(restX, targetPos[0] + side * 0.016, p);
        const sy = THREE.MathUtils.lerp(restY, rimY + 0.056, p) + arcLift;
        const sz = THREE.MathUtils.lerp(restZ, targetPos[2], p);

        spoonGroupRef.current.position.set(sx, sy, sz);
        // In Three.js 'XYZ' Euler order, Rz(+tilt) tilts the -X tip downward BEFORE Ry(yaw) mirrors it to +X when side=-1!
        const baseYaw = side >= 0 ? 0 : Math.PI;
        spoonGroupRef.current.rotation.y = baseYaw + THREE.MathUtils.lerp(-side * 0.38, 0.0, p);
        spoonGroupRef.current.rotation.z =
          pouringNow && p > 0.5
            ? isForceps
              ? 0.28 + Math.sin(t * 7.0) * 0.04
              : 0.58 + Math.sin(t * 8.0) * 0.08
            : THREE.MathUtils.lerp(-0.04, -0.06, p);

        // Gently open forceps jaws on release
        if (isForceps && forcepsLeftRef.current && forcepsRightRef.current) {
          const jawSpread = pouringNow && p > 0.55 ? 0.0085 : 0.0046;
          forcepsLeftRef.current.position.z = jawSpread;
          forcepsRightRef.current.position.z = -jawSpread;
        }

        if (spoonPayloadRef.current) {
          const payloadScale =
            pouringNow && p > 0.55
              ? isForceps
                ? 0.0
                : 0.42 + 0.58 * Math.max(0, 1 - (t % 1.2))
              : 1.0;
          spoonPayloadRef.current.visible = payloadScale > 0.05;
          spoonPayloadRef.current.scale.set(1, payloadScale, 1);
        }
      }
    }

    // Unified falling dry grains driver: handles BOTH Spoon/Forceps AND Solid Jar "Shake" (pour mode)
    const shakeSolidNow =
      isSolid && liveBottle.toolMode === 'pour' && pouringNow && p > 0.55 && !draggingRef.current;
    const spoonDropNow =
      activeBottle && liveBottle.toolMode === 'spoon' && pouringNow && p > 0.55 && !draggingRef.current;

    if (shakeSolidNow || spoonDropNow) {
      const useForcepsDrop = spoonDropNow && isForceps;
      const activeDrops = useForcepsDrop ? 2 : FALLING_GRAINS;
      const originX = shakeSolidNow ? lipX : targetPos[0];
      const originY = shakeSolidNow ? lipY : rimY + 0.038;
      const originZ = shakeSolidNow ? lipZ : targetPos[2];
      const dropSpan = Math.max(0.05, originY - landY);
      for (let i = 0; i < FALLING_GRAINS; i++) {
        const gMesh = grainRefs.current[i];
        if (!gMesh) continue;
        if (i < activeDrops) {
          grainPhasesRef.current[i] =
            (grainPhasesRef.current[i]! + dt * (useForcepsDrop ? 1.35 : 1.9)) % 1.0;
          const gp = grainPhasesRef.current[i]!;
          const spreadX = useForcepsDrop
            ? (i === 0 ? -0.004 : 0.005) * gp
            : Math.sin(i * 2.1 + t) * 0.012 * gp;
          const spreadZ = useForcepsDrop
            ? (i === 0 ? 0.003 : -0.004) * gp
            : Math.cos(i * 1.7 + t) * 0.012 * gp;
          gMesh.position.set(
            THREE.MathUtils.lerp(originX, targetPos[0], gp * 0.85) + spreadX,
            originY - gp * gp * dropSpan,
            THREE.MathUtils.lerp(originZ, targetPos[2], gp * 0.85) + spreadZ
          );
          gMesh.rotation.set(t * 3 + i, t * 2, i);
          const gs = useForcepsDrop ? 1.55 : 0.9 + (i % 3) * 0.18;
          gMesh.scale.set(gs * 1.05, gs * 0.85, gs);
          gMesh.visible = true;
        } else {
          gMesh.visible = false;
        }
      }
    } else {
      for (let i = 0; i < FALLING_GRAINS; i++) {
        const gMesh = grainRefs.current[i];
        if (gMesh) gMesh.visible = false;
      }
    }

    // SINGLE continuous dispense driver — smooth 16 Hz volumetric stream matching vessel-to-vessel pour!
    // Skip auto-tick during explicit one-shot burst buttons (+1 Scoop / +5 Scoops / +Heap) to prevent double-dosing!
    if (
      activeBottle &&
      pouringNow &&
      p > 0.55 &&
      target &&
      Date.now() > suppressAutoUntilRef.current &&
      typeof ext.dispenseFromStaged === 'function'
    ) {
      dispenseAccumRef.current += dt;
      const isLiquidPour = !isSolid && liveBottle.toolMode === 'pour';
      const tickInterval = isLiquidPour ? 0.065 : liveBottle.toolMode === 'pour' ? 0.16 : 0.38;
      if (dispenseAccumRef.current >= tickInterval) {
        const elapsed = dispenseAccumRef.current;
        dispenseAccumRef.current = 0;
        if (isLiquidPour) {
          const stepMl = Math.max(0.05, flowRate * elapsed);
          ext.dispenseFromStaged(undefined, stepMl);
        } else {
          ext.dispenseFromStaged();
        }
      }
    } else if (activeBottle) {
      dispenseAccumRef.current = 0;
    }
  });

  const bottleMat = isAmber ? mats.bottleAmber : mats.bottleClear;

  const handleBottlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = new THREE.Vector3();
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    selectOnlyClickRef.current = Boolean(e.shiftKey || e.altKey);
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      dragOffsetRef.current.set(
        curBenchPosRef.current.x - hit.x,
        0,
        curBenchPosRef.current.z - hit.z
      );
      dragTargetRef.current.copy(curBenchPosRef.current);
    }
  };

  const handleDoubleFocus = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const p = bottleGroupRef.current?.position ?? curBenchPosRef.current;
    safeFocusCameraOnPoint(
      [p.x, p.y + 0.08, p.z],
      bottle.name || bottle.formula || 'Reagent Bottle',
      0.44
    );
  };

  const handleRightClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    (useLabStore.getState() as unknown as ExtendedDispenserStore).dismissStagedBottle?.(bottleId);
  };

  const renderJarInterior = () => {
    if (!isSolid) {
      return (
        <mesh position={[0, 0.042, 0]}>
          <cylinderGeometry args={[bottleR - 0.004, bottleR - 0.004, 0.076, 18]} />
          <meshStandardMaterial
            color={bottle.opacity <= 0.3 ? '#d4e4ee' : bottle.colorHex}
            transparent
            opacity={Math.max(0.22, bottle.opacity)}
            roughness={0.3}
            metalness={0.02}
          />
        </mesh>
      );
    }

    if (archetype === 'alkali') {
      // Real-life alkali metals stored under translucent pale-straw mineral oil!
      return (
        <group>
          <mesh position={[0, 0.042, 0]} material={mats.mineralOil} renderOrder={2}>
            <cylinderGeometry args={[bottleR - 0.0038, bottleR - 0.0038, 0.078, 20]} />
          </mesh>
          <mesh
            position={[0, 0.0812, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={mats.mineralOil}
            renderOrder={2}
          >
            <circleGeometry args={[bottleR - 0.004, 20]} />
          </mesh>
          {ALKALI_JAR_CHUNKS.map((ch, idx) => (
            <mesh
              key={idx}
              geometry={chunkGeo}
              position={ch.pos}
              rotation={ch.rot}
              scale={ch.scale}
              renderOrder={1}
            >
              <meshStandardMaterial
                color={shadeColors(ch.shade)}
                metalness={0.86}
                roughness={0.3}
              />
            </mesh>
          ))}
        </group>
      );
    }

    if (archetype === 'metal') {
      // Morphology-specific real metallic jar fillings
      return (
        <group>
          {METAL_JAR_PIECES.map((mp, idx) => {
            if (solidId === 'mg') {
              return (
                <mesh
                  key={idx}
                  position={mp.pos}
                  rotation={mp.rot}
                  scale={[mp.s * 1.9, mp.s * 0.16, mp.s * 0.55]}
                >
                  <boxGeometry args={[0.015, 0.01, 0.01]} />
                  <meshStandardMaterial color={shadeColors(mp.shade)} metalness={0.85} roughness={0.28} />
                </mesh>
              );
            }
            if (solidId === 'cu' || solidId === 'copper_wire') {
              return (
                <mesh key={idx} position={mp.pos} rotation={mp.rot} scale={mp.s}>
                  <torusGeometry args={[0.0072, 0.0018, 6, 12, Math.PI * 1.55]} />
                  <meshStandardMaterial color={shadeColors(mp.shade)} metalness={0.88} roughness={0.26} />
                </mesh>
              );
            }
            if (solidId === 'fe' || solidId === 'steel_wool') {
              return (
                <mesh
                  key={idx}
                  position={[mp.pos[0], mp.pos[1] * 0.85, mp.pos[2]]}
                  rotation={mp.rot}
                  scale={[mp.s * 0.55, mp.s * 0.36, mp.s * 0.42]}
                  geometry={chunkGeo}
                >
                  <meshStandardMaterial color={shadeColors(mp.shade)} metalness={0.78} roughness={0.44} />
                </mesh>
              );
            }
            return (
              <mesh
                key={idx}
                geometry={chunkGeo}
                position={mp.pos}
                rotation={mp.rot}
                scale={[mp.s * 0.85, mp.s * 0.65, mp.s * 0.78]}
              >
                <meshStandardMaterial color={shadeColors(mp.shade)} metalness={0.84} roughness={0.32} />
              </mesh>
            );
          })}
        </group>
      );
    }

    if (archetype === 'crystal') {
      // Vivid faceted crystalline heap topped with real crystal prisms
      return (
        <group>
          <mesh position={[0, 0.036, 0]}>
            <cylinderGeometry args={[bottleR - 0.0042, bottleR - 0.0042, 0.064, 20]} />
            <meshStandardMaterial
              color="#ffffff"
              map={granularTex?.map}
              bumpMap={granularTex?.bumpMap}
              bumpScale={0.0022}
              roughness={0.34}
              metalness={0.06}
            />
          </mesh>
          {CRYSTAL_CROWN_PIECES.map((cp, idx) => (
            <mesh
              key={idx}
              geometry={crystalShardGeo}
              position={cp.pos}
              rotation={cp.rot}
              scale={[cp.sx, cp.sy, cp.sz]}
            >
              <meshStandardMaterial
                color={shadeColors(cp.shade)}
                roughness={0.26}
                metalness={0.08}
                transparent
                opacity={0.92}
              />
            </mesh>
          ))}
        </group>
      );
    }

    if (archetype === 'pellet') {
      // Waxy pearl pellets (NaOH / KOH)
      return (
        <group>
          <mesh position={[0, 0.032, 0]} material={mats.pelletMat}>
            <cylinderGeometry args={[bottleR - 0.0045, bottleR - 0.0045, 0.056, 18]} />
          </mesh>
          {CRYSTAL_CROWN_PIECES.map((cp, idx) => (
            <mesh
              key={idx}
              position={[cp.pos[0], cp.pos[1] - 0.006, cp.pos[2]]}
              scale={0.8 + (idx % 3) * 0.14}
              material={mats.pelletMat}
            >
              <sphereGeometry args={[0.0065, 10, 8]} />
            </mesh>
          ))}
        </group>
      );
    }

    // Fine matte mineral powder bed with procedural micro-grain bump texture
    return (
      <group>
        <mesh position={[0, 0.036, 0]}>
          <cylinderGeometry args={[bottleR - 0.0042, bottleR - 0.0042, 0.064, 20]} />
          <meshStandardMaterial
            color="#ffffff"
            map={granularTex?.map}
            bumpMap={granularTex?.bumpMap}
            bumpScale={0.0018}
            roughness={0.94}
            metalness={0.0}
          />
        </mesh>
        <mesh position={[0.003, 0.068, -0.002]} scale={[1, 0.36, 0.94]}>
          <sphereGeometry args={[bottleR - 0.006, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
          <meshStandardMaterial
            color="#ffffff"
            map={granularTex?.map}
            bumpMap={granularTex?.bumpMap}
            bumpScale={0.0015}
            roughness={0.95}
            metalness={0.0}
          />
        </mesh>
      </group>
    );
  };

  const renderToolPayload = () => {
    if (archetype === 'alkali') {
      return (
        <mesh geometry={chunkGeo} position={[-0.011, 0.0, 0]} rotation={[0.35, 0.8, 0.25]} scale={[0.92, 0.72, 0.86]}>
          <meshStandardMaterial color={trueSolidHex} metalness={0.88} roughness={0.26} />
        </mesh>
      );
    }
    if (archetype === 'metal') {
      if (solidId === 'mg') {
        return (
          <mesh position={[-0.012, 0.0, 0]} rotation={[0.15, 0.25, 0.08]} scale={[2.1, 0.16, 0.52]}>
            <boxGeometry args={[0.014, 0.01, 0.01]} />
            <meshStandardMaterial color={trueSolidHex} metalness={0.86} roughness={0.26} />
          </mesh>
        );
      }
      if (solidId === 'cu' || solidId === 'copper_wire') {
        return (
          <mesh position={[-0.011, 0.0, 0]} rotation={[0.8, 0.3, 0.4]}>
            <torusGeometry args={[0.0075, 0.0018, 6, 12, Math.PI * 1.6]} />
            <meshStandardMaterial color={trueSolidHex} metalness={0.88} roughness={0.24} />
          </mesh>
        );
      }
      return (
        <mesh geometry={chunkGeo} position={[-0.011, 0.0, 0]} rotation={[0.5, 1.1, 0.2]} scale={[0.82, 0.65, 0.76]}>
          <meshStandardMaterial color={trueSolidHex} metalness={0.84} roughness={0.32} />
        </mesh>
      );
    }
    if (archetype === 'crystal') {
      return (
        <group>
          {SPOON_CRYSTAL_SHARDS.map((sh, idx) => (
            <mesh
              key={idx}
              geometry={crystalShardGeo}
              position={sh.pos}
              rotation={sh.rot}
              scale={sh.s}
            >
              <meshStandardMaterial
                color={shadeColors(sh.shade)}
                roughness={0.26}
                metalness={0.08}
                transparent
                opacity={0.92}
              />
            </mesh>
          ))}
        </group>
      );
    }
    if (archetype === 'pellet') {
      return (
        <group>
          {SPOON_POWDER_LOBES.map((lb, idx) => (
            <mesh key={idx} position={lb.pos} material={mats.pelletMat}>
              <sphereGeometry args={[0.0046, 10, 8]} />
            </mesh>
          ))}
        </group>
      );
    }
    // Irregular multi-lobe granular powder mound (ZERO smooth white snowball!)
    return (
      <group>
        {SPOON_POWDER_LOBES.map((lb, idx) => (
          <mesh key={idx} position={lb.pos} scale={lb.s} geometry={grainGeo}>
            <meshStandardMaterial
              color={shadeColors(lb.shade)}
              roughness={0.94}
              metalness={0.0}
            />
          </mesh>
        ))}
      </group>
    );
  };

  return (
    <group>
      {/* Physical 3D Reagent Bottle / Wide-Mouth Solid Jar */}
      <group
        ref={bottleGroupRef}
        position={bottle.position}
        onPointerDown={handleBottlePointerDown}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleDoubleFocus}
        onContextMenu={handleRightClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <mesh position={[0, 0.056, 0]} material={bottleMat} receiveShadow>
          <cylinderGeometry args={[bottleR, bottleR, 0.112, 22]} />
        </mesh>
        <mesh position={[0, 0.122, 0]} material={bottleMat}>
          <cylinderGeometry args={[neckR, bottleR * 0.96, 0.022, 20]} />
        </mesh>
        <mesh position={[0, 0.142, 0]} material={bottleMat}>
          <cylinderGeometry args={[neckR, neckR, 0.022, 18]} />
        </mesh>
        {renderJarInterior()}
        {/* Curved cylindrical label hugging the curved glass wall (zero flat corners) */}
        <mesh position={[0, 0.056, 0]}>
          <cylinderGeometry
            args={[bottleR + 0.0009, bottleR + 0.0009, 0.044, 24, 1, true, -0.78, 1.56]}
          />
          <meshStandardMaterial map={labelTex} roughness={0.9} side={THREE.FrontSide} />
        </mesh>
      </group>

      {/* Active bottle ring decoupled from bottleGroupRef so it stays FLAT on the benchtop */}
      <mesh
        ref={activeRingRef}
        position={[bottle.position[0], BENCH_TOP_Y + 0.003, bottle.position[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={isActive}
      >
        <ringGeometry args={[bottleR + 0.008, bottleR + 0.013, 28]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.48} side={THREE.DoubleSide} />
      </mesh>

      {/* Open screw cap ALWAYS resting flat cleanly outside the blue selection ring */}
      <mesh
        ref={capMeshRef}
        position={[
          bottle.position[0] + bottleR + 0.056,
          BENCH_TOP_Y + 0.011,
          bottle.position[2] + 0.036,
        ]}
        material={mats.capMat}
        castShadow
      >
        <cylinderGeometry args={[neckR + 0.003, neckR + 0.003, 0.022, 16]} />
      </mesh>

      {/* Drop landing ring while dragging this bottle */}
      <mesh
        ref={landingRingRef}
        position={[bottle.position[0], BENCH_TOP_Y + 0.004, bottle.position[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[collisionR, collisionR + 0.01, 28]} />
        <meshBasicMaterial color="#10b981" transparent opacity={0.55} side={THREE.DoubleSide} />
      </mesh>

      {/* Upright floating 3D Reagent Bottle Control Card decoupled from tilt */}
      <group
        ref={labelAnchorRef}
        position={[bottle.position[0], BENCH_TOP_Y + 0.205, bottle.position[2]]}
      >
        {(hovered || isActive) && (
          <Html center zIndexRange={[isActive ? 9 : 2, 0]} style={{ pointerEvents: 'none' }}>
            {!isActive ? (
              <div className="whitespace-nowrap rounded border border-slate-500/40 bg-slate-950/85 px-1.5 py-0.5 text-[9px] font-medium text-slate-100 backdrop-blur-sm">
                {bottle.formula} · {bottle.name}
              </div>
            ) : (
              <div
                role="toolbar"
                aria-label={`${bottle.formula} bottle controls`}
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex min-w-[200px] flex-col gap-1 rounded-lg border border-sky-400/55 bg-slate-950/92 px-2.5 py-1.5 text-[10px] text-slate-100 shadow-xl backdrop-blur-md"
              >
                <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                  <span className="font-semibold text-sky-200">
                    {bottle.formula} · <span className="font-normal text-slate-300">{bottle.name}</span>
                  </span>
                  <button
                    type="button"
                    title="Put away bottle"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().dismissStagedBottle(bottleId);
                    }}
                    className="rounded px-1 text-[10px] font-bold text-rose-300 hover:bg-rose-500/30"
                  >
                    ✕
                  </button>
                </div>

                {/* Physically Valid Tool Mode Selector + Added Counter */}
                <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                  <div className="flex items-center gap-0.5 rounded bg-slate-900 p-0.5">
                    {getAllowedDispenseModes(bottle.reagentId, bottle.phase).map((m) => {
                      const lbl =
                        m === 'spoon'
                          ? isForceps
                            ? 'Forceps'
                            : 'Spoon'
                          : m === 'pipette'
                            ? 'Dropper'
                            : isSolid
                              ? 'Shake'
                              : 'Pour';
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={bottle.toolMode === m}
                          onClick={(e) => {
                            e.stopPropagation();
                            useLabStore.getState().setStagedToolMode(m);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[8.5px] font-semibold ${
                            bottle.toolMode === m
                              ? 'bg-sky-500/35 text-sky-100'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono text-[8.5px] text-slate-400">
                    {isSolid || bottle.toolMode === 'spoon'
                      ? `${bottle.scoopCount} scoops`
                      : `${bottle.totalAddedMl.toFixed(1)} mL`}
                  </span>
                </div>

                {/* Direct Dispense Actions right on the 3D Bottle */}
                {isSolid || bottle.toolMode === 'spoon' ? (
                  <div className="flex items-center gap-1 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const s = useLabStore.getState();
                        s.selectStagedBottle(bottleId);
                        if (s.vessels.filter((v) => !v.shattered).length === 0) {
                          const vid = s.spawnVessel('beaker', `250 mL Beaker`, 250, {
                            focusToolbar: false,
                          });
                          s.moveStagedBottle(bottleId, bottle.position, vid);
                        }
                        suppressAutoUntilRef.current = Date.now() + 500;
                        s.setStagedDispensing(true);
                        s.dispenseFromStaged(0.025);
                        window.setTimeout(() => useLabStore.getState().setStagedDispensing(false), 420);
                      }}
                      className="rounded bg-cyan-500/30 px-1.5 py-0.5 text-[9px] font-bold text-cyan-100 hover:bg-cyan-500/45"
                    >
                      +1 Scoop
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const s = useLabStore.getState();
                        s.selectStagedBottle(bottleId);
                        if (s.vessels.filter((v) => !v.shattered).length === 0) {
                          const vid = s.spawnVessel('beaker', `250 mL Beaker`, 250, {
                            focusToolbar: false,
                          });
                          s.moveStagedBottle(bottleId, bottle.position, vid);
                        }
                        suppressAutoUntilRef.current = Date.now() + 560;
                        s.setStagedDispensing(true);
                        for (let k = 0; k < 5; k++) s.dispenseFromStaged(0.04);
                        window.setTimeout(() => useLabStore.getState().setStagedDispensing(false), 480);
                      }}
                      className="rounded bg-cyan-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 hover:bg-cyan-500/40"
                    >
                      +5 Scoops
                    </button>
                    <button
                      type="button"
                      title="Pour heavy solid batch to build up granular heap"
                      onClick={(e) => {
                        e.stopPropagation();
                        const s = useLabStore.getState();
                        s.selectStagedBottle(bottleId);
                        if (s.vessels.filter((v) => !v.shattered).length === 0) {
                          const vid = s.spawnVessel('beaker', `250 mL Beaker`, 250, {
                            focusToolbar: false,
                          });
                          s.moveStagedBottle(bottleId, bottle.position, vid);
                        }
                        suppressAutoUntilRef.current = Date.now() + 650;
                        s.setStagedDispensing(true);
                        for (let k = 0; k < 10; k++) s.dispenseFromStaged(0.08);
                        window.setTimeout(() => useLabStore.getState().setStagedDispensing(false), 560);
                      }}
                      className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200 hover:bg-emerald-500/40"
                    >
                      +Heap
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={bottle.isDispensing}
                        onClick={(e) => {
                          e.stopPropagation();
                          const s = useLabStore.getState();
                          s.selectStagedBottle(bottleId);
                          if (s.vessels.filter((v) => !v.shattered).length === 0) {
                            const vid = s.spawnVessel(
                              'beaker',
                              `250 mL Beaker (${bottle.formula})`,
                              250,
                              { focusToolbar: false }
                            );
                            s.moveStagedBottle(bottleId, bottle.position, vid);
                          }
                          suppressAutoUntilRef.current = 0;
                          s.setStagedDispensing(!bottle.isDispensing);
                        }}
                        className={`rounded px-2 py-0.5 text-[9px] font-bold ${
                          bottle.isDispensing
                            ? 'bg-amber-500/35 text-amber-100'
                            : 'bg-cyan-500/30 text-cyan-100 hover:bg-cyan-500/45'
                        }`}
                      >
                        {bottle.isDispensing ? '⏸ Pause' : '▶ Pour'}
                      </button>
                      {([
                        ['Drop', 2],
                        ['Med', 10],
                        ['Fast', 25],
                      ] as const).map(([lbl, rate]) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            useLabStore.getState().setStagedPourFlow(rate);
                          }}
                          className={`rounded px-1.5 py-0.5 text-[8.5px] font-medium ${
                            Math.abs((bottle.flowRateMlPerSec ?? 10) - rate) < 1.5
                              ? 'bg-cyan-500/35 text-cyan-100'
                              : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                      <input
                        type="range"
                        min={0.5}
                        max={35}
                        step={0.5}
                        aria-label="Bottle pour flow rate mL/s"
                        value={bottle.flowRateMlPerSec ?? 10}
                        onChange={(e) => useLabStore.getState().setStagedPourFlow(Number(e.target.value))}
                        className="h-1.5 w-12 accent-cyan-400"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const s = useLabStore.getState();
                          s.selectStagedBottle(bottleId);
                          if (s.vessels.filter((v) => !v.shattered).length === 0) {
                            const vid = s.spawnVessel(
                              'beaker',
                              `250 mL Beaker (${bottle.formula})`,
                              250,
                              { focusToolbar: false }
                            );
                            s.moveStagedBottle(bottleId, bottle.position, vid);
                          }
                          s.dispenseFromStaged(undefined, 0.25);
                        }}
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[8.5px] text-slate-200 hover:bg-slate-700"
                      >
                        +Drop
                      </button>
                      {([5, 25] as const).map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          title={`Animated pour +${amt} mL into target vessel`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const s = useLabStore.getState();
                            s.selectStagedBottle(bottleId);
                            suppressAutoUntilRef.current = 0;
                            s.startStagedMeasuredPour(amt, 14);
                          }}
                          className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold text-sky-200 hover:bg-sky-500/40"
                        >
                          +{amt} mL
                        </button>
                      ))}
                      <button
                        type="button"
                        title="Get a fresh beaker filled with this solvent/solution"
                        onClick={(e) => {
                          e.stopPropagation();
                          useLabStore.getState().quickGetSolvent(bottle.reagentId, 60, true);
                        }}
                        className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold text-emerald-200 hover:bg-emerald-500/40"
                      >
                        +Beaker
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Html>
        )}
      </group>

      {/* Dynamic World-Space Parabolic Tapered Pour Stream */}
      <mesh
        ref={pourStreamRef}
        geometry={streamGeo}
        material={mats.streamMat}
        visible={false}
        frustumCulled={false}
        renderOrder={7}
      />

      {/* Glass Pasteur Pipette (active bottle only) */}
      <group ref={pipetteGroupRef} visible={false} onDoubleClick={handleDoubleFocus}>
        <mesh position={[0, 0.008, 0]} material={mats.pipetteGlass}>
          <cylinderGeometry args={[0.0052, 0.0018, 0.11, 12]} />
        </mesh>
        <mesh position={[0, -0.022, 0]}>
          <cylinderGeometry args={[0.0036, 0.0014, 0.044, 10]} />
          <meshStandardMaterial
            color={bottle.opacity <= 0.3 ? '#cde4f2' : bottle.colorHex}
            transparent
            opacity={bottle.opacity <= 0.3 ? 0.36 : 0.78}
            roughness={0.28}
          />
        </mesh>
        <mesh ref={pipetteBulbRef} position={[0, 0.072, 0]} material={mats.rubberMat}>
          <capsuleGeometry args={[0.0088, 0.022, 6, 12]} />
        </mesh>
        {Array.from({ length: PIPETTE_DROPS }).map((_, i) => (
          <mesh
            key={i}
            ref={(el) => {
              pipetteDropRefs.current[i] = el;
            }}
            geometry={dropGeo}
            visible={false}
          >
            <meshStandardMaterial
              color={bottle.opacity <= 0.3 ? '#cde4f2' : bottle.colorHex}
              transparent
              opacity={bottle.opacity <= 0.3 ? 0.36 : 0.78}
              roughness={0.22}
            />
          </mesh>
        ))}
      </group>

      {/* Stainless-Steel Lab Forceps (metals) OR Spatula/Spoon (crystals/pellets/powders) */}
      <group ref={spoonGroupRef} visible={false} onDoubleClick={handleDoubleFocus}>
        {isForceps ? (
          <group>
            {/* Spring-joined precision stainless-steel lab forceps (tweezers) */}
            <mesh position={[0.078, 0, 0]} material={mats.steelMat} castShadow>
              <boxGeometry args={[0.016, 0.004, 0.014]} />
            </mesh>
            <mesh
              ref={forcepsLeftRef}
              position={[0.032, 0, 0.0048]}
              rotation={[0, 0.055, 0]}
              material={mats.steelMat}
              castShadow
            >
              <boxGeometry args={[0.095, 0.0028, 0.0045]} />
            </mesh>
            <mesh
              ref={forcepsRightRef}
              position={[0.032, 0, -0.0048]}
              rotation={[0, -0.055, 0]}
              material={mats.steelMat}
              castShadow
            >
              <boxGeometry args={[0.095, 0.0028, 0.0045]} />
            </mesh>
          </group>
        ) : (
          <group>
            <mesh position={[0.068, 0, 0]} material={mats.steelMat} castShadow>
              <boxGeometry args={[0.135, 0.0032, 0.009]} />
            </mesh>
            <mesh position={[-0.006, -0.002, 0]} material={mats.steelMat} castShadow>
              <cylinderGeometry args={[0.015, 0.011, 0.006, 14]} />
            </mesh>
          </group>
        )}
        <group ref={spoonPayloadRef}>{renderToolPayload()}</group>
      </group>

      {/* Falling metallic chunks or solid crystal/powder grains */}
      {Array.from({ length: FALLING_GRAINS }).map((_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            grainRefs.current[i] = el;
          }}
          geometry={isForceps ? chunkGeo : archetype === 'crystal' ? crystalShardGeo : grainGeo}
          visible={false}
        >
          <meshStandardMaterial
            color={shadeColors(0.9 + (i % 3) * 0.08)}
            metalness={isForceps ? 0.86 : archetype === 'crystal' ? 0.08 : 0.0}
            roughness={isForceps ? 0.28 : archetype === 'crystal' ? 0.28 : 0.92}
            transparent={archetype === 'crystal'}
            opacity={archetype === 'crystal' ? 0.92 : 1.0}
          />
        </mesh>
      ))}
    </group>
  );
}

export function ReagentDispenser3D() {
  // Stable slice ref selectors (zero React #185 loops!)
  const stagedReagents = useLabStore(
    (s) => (s as unknown as ExtendedDispenserStore).stagedReagents
  );
  const legacySingle = useLabStore(
    (s) => (s as unknown as ExtendedDispenserStore).stagedReagent ?? null
  );
  const activeId = useLabStore(
    (s) => (s as unknown as ExtendedDispenserStore).activeStagedReagentId ?? null
  );

  const list =
    stagedReagents && stagedReagents.length > 0
      ? stagedReagents
      : legacySingle
        ? [legacySingle]
        : [];

  if (list.length === 0) return null;

  return (
    <group>
      {list.map((b) => {
        const key = b.id ?? b.reagentId;
        const isActive = activeId !== null && activeId === key;
        return <ReagentBottleUnit key={key} bottle={b} bottleId={key} isActive={isActive} />;
      })}
    </group>
  );
}
