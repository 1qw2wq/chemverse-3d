import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { Phase } from '@/engine/types';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import {
  GRAB_DEADZONE_PX,
  GRAB_LIFT_Y,
  resolveLiveDragPosition,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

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
  dispenseFromStaged?: (amountMol?: number) => void;
}

const NECK_Y = 0.152;
const TILT_ANGLE = 1.18; // ~67.6 degrees
const FALLING_GRAINS = 8;
const PIPETTE_DROPS = 4;
const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

// Pre-allocated tapered parabolic stream mesh parameters (0 GC per frame)
const STREAM_SEGS = 12;
const STREAM_RADIAL = 8;

function createDynamicStreamGeometry(): THREE.BufferGeometry {
  const ringVerts = STREAM_RADIAL + 1;
  const vertCount = (STREAM_SEGS + 1) * ringVerts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i < STREAM_SEGS; i++) {
    for (let j = 0; j < STREAM_RADIAL; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function updateDynamicStreamGeometry(
  geo: THREE.BufferGeometry,
  lipX: number,
  lipY: number,
  lipZ: number,
  landX: number,
  landY: number,
  landZ: number,
  time: number,
  baseRadius: number
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const ringVerts = STREAM_RADIAL + 1;

  for (let i = 0; i <= STREAM_SEGS; i++) {
    const t = i / STREAM_SEGS;
    const cx = THREE.MathUtils.lerp(lipX, landX, Math.pow(t, 0.72));
    const cy = THREE.MathUtils.lerp(lipY, landY, Math.pow(t, 1.55));
    const cz = THREE.MathUtils.lerp(lipZ, landZ, t);

    const ripple = 1 + Math.sin(t * 22.0 - time * 26.0) * 0.08;
    const rad = THREE.MathUtils.lerp(baseRadius, baseRadius * 0.56, t) * ripple;

    for (let j = 0; j <= STREAM_RADIAL; j++) {
      const angle = (j / STREAM_RADIAL) * Math.PI * 2;
      const idx = (i * ringVerts + j) * 3;
      arr[idx] = cx + Math.cos(angle) * rad;
      arr[idx + 1] = cy;
      arr[idx + 2] = cz + Math.sin(angle) * rad;
    }
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
}

function createBottleLabelTexture(formula: string, name: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ece8de';
    ctx.fillRect(0, 0, 256, 144);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, 246, 134);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 34px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const shortFormula = formula.length > 10 ? formula.slice(0, 10) : formula;
    ctx.fillText(shortFormula, 128, 54);
    ctx.fillStyle = '#334155';
    ctx.font = '600 18px system-ui, sans-serif';
    const shortName = name.length > 20 ? `${name.slice(0, 19)}…` : name;
    ctx.fillText(shortName, 128, 96);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px ui-monospace, monospace';
    ctx.fillText('CHEMVERSE REAGENT', 128, 124);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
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
  const landingRingRef = useRef<THREE.Mesh>(null);
  const labelAnchorRef = useRef<THREE.Group>(null);
  const pourStreamRef = useRef<THREE.Mesh>(null);
  const pipetteGroupRef = useRef<THREE.Group>(null);
  const pipetteBulbRef = useRef<THREE.Mesh>(null);
  const pipetteDropRefs = useRef<Array<THREE.Mesh | null>>([]);
  const spoonGroupRef = useRef<THREE.Group>(null);
  const spoonMoundRef = useRef<THREE.Mesh>(null);
  const grainRefs = useRef<Array<THREE.Mesh | null>>([]);

  const pointerDownRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const dragTargetRef = useRef(new THREE.Vector3(...bottle.position));
  const curBenchPosRef = useRef(new THREE.Vector3(...bottle.position));
  const pourTargetIdRef = useRef<string | null>(null);

  const animProgressRef = useRef(0);
  const dispenseAccumRef = useRef(0);
  const dropPhasesRef = useRef<number[]>([0, 0.25, 0.5, 0.75]);
  const grainPhasesRef = useRef<number[]>([0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87]);

  const isSolid = bottle.phase === 'solid';
  const isAmber =
    bottle.category === 'oxidizer' ||
    bottle.category === 'indicator' ||
    bottle.category === 'fluorophore';
  const bottleR = isSolid ? 0.042 : 0.036;
  const neckR = isSolid ? 0.031 : 0.015;
  const collisionR = bottleR + 0.01;

  const labelTex = useMemo(
    () => createBottleLabelTexture(bottle.formula || bottle.reagentId, bottle.name || bottle.reagentId),
    [bottle.formula, bottle.name, bottle.reagentId]
  );

  const streamGeo = useMemo(() => createDynamicStreamGeometry(), []);
  const grainGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0034, 0), []);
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
      steelMat: new THREE.MeshStandardMaterial({ color: '#9aa4b0', roughness: 0.42, metalness: 0.62 }),
      rubberMat: new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.88, metalness: 0.0 }),
      pipetteGlass: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.24,
        roughness: 0.14,
        depthWrite: false,
      }),
    }),
    []
  );

  useEffect(() => () => labelTex.dispose(), [labelTex]);
  useEffect(() => {
    return () => {
      streamGeo.dispose();
      grainGeo.dispose();
      dropGeo.dispose();
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [streamGeo, grainGeo, dropGeo, mats]);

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
      } else {
        ext.selectStagedBottle?.(bottleId);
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
      ? THREE.MathUtils.clamp(target.volumeMl / Math.max(target.capacityMl, 1), 0.04, 0.96)
      : 0.1;
    const landY =
      targetPos[1] +
      THREE.MathUtils.lerp(targetDims.liquidBaseY, targetDims.liquidMaxY, fillFrac) * targetScale;

    // Resting bench coordinates come from persistent bottle.position (or live dragged coords)
    if (draggingRef.current) {
      curBenchPosRef.current.lerp(dragTargetRef.current, Math.min(1, dt * 18));
    } else {
      curBenchPosRef.current.set(liveBottle.position[0], liveBottle.position[1], liveBottle.position[2]);
    }
    const basePosX = curBenchPosRef.current.x;
    const basePosY = curBenchPosRef.current.y;
    const basePosZ = curBenchPosRef.current.z;

    // Grounded screw cap stays flat beside THIS bottle's resting spot
    if (capMeshRef.current) {
      capMeshRef.current.position.set(basePosX + bottleR + 0.024, basePosY + 0.011, basePosZ + 0.018);
    }

    const goal = pouringNow ? 1 : 0;
    animProgressRef.current = THREE.MathUtils.lerp(
      animProgressRef.current,
      goal,
      Math.min(1, dt * 7.5)
    );
    const p = animProgressRef.current;

    const mouthTargetX = targetPos[0] + Math.min(0.028, rimR * 0.42);
    const mouthTargetY = rimY + 0.038;
    const mouthTargetZ = targetPos[2];

    const rotZ = liveBottle.toolMode === 'pour' ? p * TILT_ANGLE : 0;
    let bottleX = basePosX;
    let bottleY = basePosY + (draggingRef.current ? GRAB_LIFT_Y : 0);
    let bottleZ = basePosZ;

    if (liveBottle.toolMode === 'pour' && p > 0.002 && !draggingRef.current) {
      const pourOriginX = mouthTargetX + NECK_Y * Math.sin(TILT_ANGLE);
      const pourOriginY = mouthTargetY - NECK_Y * Math.cos(TILT_ANGLE);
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

    // Dynamic World-Space Curved Liquid Stream
    if (pourStreamRef.current) {
      const showStream = liveBottle.toolMode === 'pour' && p > 0.55 && Boolean(target) && !draggingRef.current;
      pourStreamRef.current.visible = showStream;
      if (showStream) {
        updateDynamicStreamGeometry(
          streamGeo,
          lipX,
          lipY,
          lipZ,
          targetPos[0],
          Math.min(lipY - 0.015, landY),
          targetPos[2],
          t,
          0.0042
        );
        const sMat = mats.streamMat;
        if (liveBottle.opacity <= 0.3) {
          sMat.color.set('#cde4f2');
          sMat.opacity = THREE.MathUtils.lerp(0.22, 0.32, Math.min(1, (p - 0.55) * 2.2));
        } else {
          sMat.color.set(liveBottle.colorHex || '#1c7ca6');
          sMat.opacity = THREE.MathUtils.clamp(liveBottle.opacity * 0.85, 0.38, 0.72);
        }
      }
    }

    // Glass Pasteur Pipette (only active bottle shows pipette)
    if (pipetteGroupRef.current) {
      pipetteGroupRef.current.visible = activeBottle && liveBottle.toolMode === 'pipette' && !draggingRef.current;
      if (pipetteGroupRef.current.visible) {
        const px = THREE.MathUtils.lerp(basePosX, targetPos[0] + 0.008, p);
        const py = THREE.MathUtils.lerp(basePosY + 0.14, rimY + 0.055, p);
        const pz = THREE.MathUtils.lerp(basePosZ, targetPos[2], p);
        pipetteGroupRef.current.position.set(px, py, pz);
        pipetteGroupRef.current.rotation.z = THREE.MathUtils.lerp(0.18, 0.02, p);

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

    // Stainless-Steel Lab Spoon / Spatula (only active bottle shows spoon)
    if (spoonGroupRef.current) {
      spoonGroupRef.current.visible = activeBottle && liveBottle.toolMode === 'spoon' && !draggingRef.current;
      if (spoonGroupRef.current.visible) {
        const sx = THREE.MathUtils.lerp(basePosX - 0.03, targetPos[0] + 0.02, p);
        const sy = THREE.MathUtils.lerp(basePosY + 0.135, rimY + 0.048, p);
        const sz = THREE.MathUtils.lerp(basePosZ, targetPos[2], p);
        spoonGroupRef.current.position.set(sx, sy, sz);
        spoonGroupRef.current.rotation.z = pouringNow && p > 0.5 ? 0.58 + Math.sin(t * 8.0) * 0.08 : -0.06;

        if (spoonMoundRef.current) {
          const moundScale = pouringNow && p > 0.55 ? 0.45 + 0.55 * Math.max(0, 1 - (t % 1.2)) : 1.0;
          spoonMoundRef.current.scale.set(1, moundScale, 1);
          (spoonMoundRef.current.material as THREE.MeshStandardMaterial).color.set(
            liveBottle.colorHex || '#d8d4c8'
          );
        }

        const dropSpan = Math.max(0.05, rimY + 0.032 - landY);
        for (let i = 0; i < FALLING_GRAINS; i++) {
          const gMesh = grainRefs.current[i];
          if (!gMesh) continue;
          if (pouringNow && p > 0.55) {
            grainPhasesRef.current[i] = (grainPhasesRef.current[i]! + dt * 1.9) % 1.0;
            const gp = grainPhasesRef.current[i]!;
            const spreadX = Math.sin(i * 2.1 + t) * 0.012 * gp;
            const spreadZ = Math.cos(i * 1.7 + t) * 0.012 * gp;
            gMesh.position.set(
              targetPos[0] + spreadX,
              rimY + 0.032 - gp * gp * dropSpan,
              targetPos[2] + spreadZ
            );
            gMesh.rotation.set(t * 3 + i, t * 2, i);
            (gMesh.material as THREE.MeshStandardMaterial).color.set(liveBottle.colorHex || '#d8d4c8');
            gMesh.visible = true;
          } else {
            gMesh.visible = false;
          }
        }
      }
    }

    // SINGLE continuous dispense driver — only ticks for active bottle once tilted/positioned (p > 0.55)
    if (activeBottle && pouringNow && p > 0.55 && target && typeof ext.dispenseFromStaged === 'function') {
      dispenseAccumRef.current += dt;
      const tickInterval = liveBottle.toolMode === 'pour' ? 0.2 : 0.42;
      if (dispenseAccumRef.current >= tickInterval) {
        dispenseAccumRef.current = 0;
        ext.dispenseFromStaged();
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
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      dragOffsetRef.current.set(curBenchPosRef.current.x - hit.x, 0, curBenchPosRef.current.z - hit.z);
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

  return (
    <group>
      {/* Physical 3D Reagent Bottle / Wide-Mouth Solid Jar */}
      <group
        ref={bottleGroupRef}
        position={bottle.position}
        onPointerDown={handleBottlePointerDown}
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
        <mesh position={[0, 0.042, 0]}>
          <cylinderGeometry args={[bottleR - 0.004, bottleR - 0.004, isSolid ? 0.068 : 0.076, 18]} />
          <meshStandardMaterial
            color={bottle.opacity <= 0.3 && !isSolid ? '#d4e4ee' : bottle.colorHex}
            transparent={!isSolid}
            opacity={isSolid ? 0.95 : Math.max(0.22, bottle.opacity)}
            roughness={isSolid ? 0.86 : 0.3}
            metalness={0.02}
          />
        </mesh>
        <mesh position={[0, 0.056, bottleR + 0.0008]}>
          <planeGeometry args={[bottleR * 1.4, 0.042]} />
          <meshStandardMaterial map={labelTex} roughness={0.9} />
        </mesh>
        {/* Subtle active bottle ring on bench */}
        {isActive && (
          <mesh position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[bottleR + 0.008, bottleR + 0.013, 28]} />
            <meshBasicMaterial color="#38bdf8" transparent opacity={0.48} side={THREE.DoubleSide} />
          </mesh>
        )}
      </group>

      {/* Open screw cap ALWAYS resting flat beside this bottle */}
      <mesh
        ref={capMeshRef}
        position={[bottle.position[0] + bottleR + 0.024, BENCH_TOP_Y + 0.011, bottle.position[2] + 0.018]}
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

      {/* Upright floating Html label decoupled from tilt (shown on hover or when active) */}
      <group
        ref={labelAnchorRef}
        position={[bottle.position[0], BENCH_TOP_Y + 0.195, bottle.position[2]]}
      >
        {(hovered || isActive) && (
          <Html center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
            <div className="whitespace-nowrap rounded border border-slate-500/40 bg-slate-950/82 px-1.5 py-0.5 text-[9px] font-medium text-slate-100 backdrop-blur-sm">
              {bottle.formula}
              {isActive ? ` · ${bottle.toolMode}` : ' · Click / Drag'}
            </div>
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

      {/* Stainless-Steel Lab Spoon / Spatula (active bottle only) */}
      <group ref={spoonGroupRef} visible={false} onDoubleClick={handleDoubleFocus}>
        <mesh position={[0.068, 0, 0]} material={mats.steelMat} castShadow>
          <boxGeometry args={[0.135, 0.0032, 0.009]} />
        </mesh>
        <mesh position={[-0.006, -0.002, 0]} material={mats.steelMat} castShadow>
          <cylinderGeometry args={[0.015, 0.011, 0.006, 14]} />
        </mesh>
        <mesh ref={spoonMoundRef} position={[-0.006, 0.005, 0]}>
          <sphereGeometry args={[0.012, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
          <meshStandardMaterial color={bottle.colorHex} roughness={0.9} metalness={0.02} />
        </mesh>
      </group>

      {/* Falling solid grains tipped from spoon */}
      {Array.from({ length: FALLING_GRAINS }).map((_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            grainRefs.current[i] = el;
          }}
          geometry={grainGeo}
          visible={false}
        >
          <meshStandardMaterial color={bottle.colorHex} roughness={0.86} metalness={0.04} />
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
        const isActive = activeId !== null ? activeId === key : list.length === 1 || key === list[0]!.id;
        return <ReagentBottleUnit key={key} bottle={b} bottleId={key} isActive={isActive} />;
      })}
    </group>
  );
}
