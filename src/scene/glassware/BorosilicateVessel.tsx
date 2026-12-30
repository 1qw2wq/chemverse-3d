import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { FluidPlumeKind, VesselState } from '@/engine/types';
import { BENCH_TOP_Y, FUME_HOOD_FLOOR_Y, useLabStore } from '@/store/labStore';
import {
  buildLiquidGeometry,
  buildVesselSpec,
  createFrostTexture,
  createGlassCrackTexture,
  createGraduationsTexture,
  getVesselScale,
} from './glassGeometries';
import {
  createLiquidDiffusionMaterial,
  MAX_PLUMES,
} from './LiquidDiffusionMaterial';
import {
  commitVesselPosition,
  getEffectiveBalance,
  getEffectiveBurner,
  getEffectiveHotplate,
  getEffectivePour,
  getEffectiveRingHeight,
  getExtendedStore,
  getVesselOuterRadius,
  getVesselSnapshotOrLive,
  GRAB_DEADZONE_PX,
  GRAB_LIFT_Y,
  resolveLiveDragPosition,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

function plumeKindToFloat(kind: FluidPlumeKind): number {
  switch (kind) {
    case 'diffusion':
      return 0;
    case 'precipitate_cloud':
      return 1;
    case 'clock_wave':
      return 2;
    case 'glow':
      return 3;
  }
}

interface BorosilicateVesselProps {
  vesselId: string;
}

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);
function createFloorCausticTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);
    // Soft radial caustic glow + delicate bright refractive ring
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.48)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.22)');
    grad.addColorStop(0.68, 'rgba(255,255,255,0.36)');
    grad.addColorStop(0.86, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SHARD_LAYOUT = [
  { x: -0.055, z: 0.032, ry: 0.4, rx: 0.12, sx: 0.042, sz: 0.032 },
  { x: 0.062, z: -0.025, ry: 1.9, rx: -0.08, sx: 0.05, sz: 0.028 },
  { x: 0.015, z: 0.068, ry: 2.5, rx: 0.16, sx: 0.036, sz: 0.04 },
  { x: -0.072, z: -0.04, ry: 0.95, rx: -0.1, sx: 0.034, sz: 0.026 },
  { x: 0.085, z: 0.048, ry: 3.1, rx: 0.09, sx: 0.026, sz: 0.022 },
  { x: -0.018, z: -0.078, ry: 1.25, rx: 0.06, sx: 0.044, sz: 0.024 },
  { x: -0.102, z: 0.012, ry: 0.25, rx: 0.04, sx: 0.022, sz: 0.018 },
  { x: 0.044, z: 0.096, ry: 2.1, rx: -0.05, sx: 0.024, sz: 0.018 },
];

export function BorosilicateVessel({ vesselId }: BorosilicateVesselProps) {
  const vesselMeta = useLabStore((s) =>
    s.vessels.find((v) => v.id === vesselId)
  );
  const isSelected = useLabStore((s) => s.selectedVesselId === vesselId);
  const isDispenseTargetActive = useLabStore((s) => {
    const staged = (
      s as unknown as {
        stagedReagent?: { targetVesselId?: string | null; isDispensing?: boolean } | null;
      }
    ).stagedReagent;
    return Boolean(staged && staged.isDispensing && (staged.targetVesselId ?? s.selectedVesselId) === vesselId);
  });
  const selectVessel = useLabStore((s) => s.selectVessel);
  const { camera, raycaster, gl } = useThree();

  const rootRef = useRef<THREE.Group>(null);
  const tiltGroupRef = useRef<THREE.Group>(null);
  const stirBarRef = useRef<THREE.Mesh>(null);
  const stirPadRef = useRef<THREE.Group>(null);
  const groundShadowRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const crackMeshRef = useRef<THREE.Mesh>(null);
  const frostMeshRef = useRef<THREE.Mesh>(null);
  const causticMeshRef = useRef<THREE.Mesh>(null);
  const pourStreamRef = useRef<THREE.Mesh>(null);
  const snapGhostRef = useRef<THREE.Mesh>(null);
  const receiveRingRef = useRef<THREE.Mesh>(null);
  const [hoverPourLabel, setHoverPourLabel] = useState<string | null>(null);
  const lastHoverPourLabelRef = useRef<string | null>(null);
  const pourSideRef = useRef<number>(-1);
  const pourPreTiltRef = useRef<number>(0);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const dragTargetPosRef = useRef(new THREE.Vector3());
  const dragPrevPosRef = useRef(new THREE.Vector3());
  const dragVelTiltRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const pourTargetIdRef = useRef<string | null>(null);
  const dragCollidedRef = useRef(false);
  const currentTiltRef = useRef(0);
  const currentPosRef = useRef(new THREE.Vector3());
  const pourArcRef = useRef(0);
  const lastPourPosRef = useRef(new THREE.Vector3());
  const scratchColor = useMemo(() => new THREE.Color(), []);

  const kind = vesselMeta?.kind ?? 'beaker';
  const capacityMl = vesselMeta?.capacityMl ?? 250;
  const volumeMl = vesselMeta?.volumeMl ?? 0;
  const vesselScale = getVesselScale(capacityMl);

  const spec = useMemo(() => buildVesselSpec(kind), [kind]);
  const fillQuantized =
    Math.round(THREE.MathUtils.clamp(volumeMl / Math.max(capacityMl, 1), 0.04, 0.96) * 40) / 40;

  const liquidGeo = useMemo(
    () => buildLiquidGeometry(spec, fillQuantized),
    [spec, fillQuantized]
  );

  const gradThetaLen =
    kind === 'burette'
      ? Math.PI * 1.15
      : kind === 'graduated_cylinder' || kind === 'test_tube'
        ? Math.PI * 0.72
        : 1.24;

  const labelYBottom =
    kind === 'separatory_funnel'
      ? 0.145
      : kind === 'volumetric_flask'
        ? 0.035
        : spec.labelYBottom;
  const labelYTop =
    kind === 'separatory_funnel'
      ? 0.215
      : kind === 'volumetric_flask'
        ? 0.105
        : spec.labelYTop;
  const labelHeight = Math.max(0.02, labelYTop - labelYBottom);
  const labelCenterY = labelYBottom + labelHeight * 0.5;
  const labelRTop =
    kind === 'erlenmeyer'
      ? 0.044
      : kind === 'separatory_funnel'
        ? 0.0635
        : kind === 'volumetric_flask'
          ? 0.046
          : kind === 'round_bottom' || kind === 'pressure_flask'
            ? 0.088
            : spec.labelRadius;
  const labelRBottom =
    kind === 'erlenmeyer'
      ? 0.077
      : kind === 'separatory_funnel'
        ? 0.044
        : kind === 'volumetric_flask'
          ? 0.068
          : kind === 'round_bottom' || kind === 'pressure_flask'
            ? 0.088
            : spec.labelRadius;

  const gradArcAspect = useMemo(() => {
    const arcWidth = ((labelRTop + labelRBottom) * 0.5) * gradThetaLen;
    return arcWidth / labelHeight;
  }, [labelRTop, labelRBottom, gradThetaLen, labelHeight]);

  const graduationsTex = useMemo(
    () => createGraduationsTexture(kind, capacityMl, gradArcAspect),
    [kind, capacityMl, gradArcAspect]
  );
  const crackTex = useMemo(() => createGlassCrackTexture(512), []);
  const frostTex = useMemo(() => createFrostTexture(512), []);
  const causticTex = useMemo(() => createFloorCausticTexture(128), []);

  const liquidMat = useMemo(() => createLiquidDiffusionMaterial(), []);

  const glassOuterMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#f4f7fa'),
        transparent: true,
        opacity: 0.09,
        roughness: 0.08,
        metalness: 0.0,
        ior: 1.47,
        reflectivity: 0.52,
        clearcoat: 0.45,
        clearcoatRoughness: 0.08,
        envMapIntensity: 0.42,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    []
  );

  const glassInnerMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#e2e8f0'),
        transparent: true,
        opacity: 0.04,
        roughness: 0.2,
        metalness: 0.0,
        depthWrite: false,
        side: THREE.BackSide,
      }),
    []
  );

  const shardGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(0.018, 0.005, 4);
    g.scale(1.2, 1.0, 0.85);
    return g;
  }, []);

  const pourGeo = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.0, 0.0),
      new THREE.Vector3(0.012, -0.025, 0.0),
      new THREE.Vector3(0.02, -0.085, 0.0),
      new THREE.Vector3(0.022, -0.175, 0.0),
    ]);
    return new THREE.TubeGeometry(curve, 18, 0.0044, 8, false);
  }, []);

  // Dispose imperative Three.js resources cleanly on unmount / change
  useEffect(() => () => spec.glassGeo.dispose(), [spec]);
  useEffect(() => () => liquidGeo.dispose(), [liquidGeo]);
  useEffect(() => () => graduationsTex.dispose(), [graduationsTex]);
  useEffect(() => () => crackTex.dispose(), [crackTex]);
  useEffect(() => () => frostTex.dispose(), [frostTex]);
  useEffect(() => () => causticTex.dispose(), [causticTex]);
  useEffect(() => () => shardGeo.dispose(), [shardGeo]);
  useEffect(() => () => pourGeo.dispose(), [pourGeo]);
  useEffect(
    () => () => {
      liquidMat.dispose();
      glassOuterMat.dispose();
      glassInnerMat.dispose();
    },
    [liquidMat, glassOuterMat, glassInnerMat]
  );

  // Global pointer listeners during active vessel drag (with 6px deadzone, collision, pour-drop, pointercancel & blur)
  useEffect(() => {
    const dom = gl.domElement;

    const finishDrag = (commit: boolean) => {
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) return;

      transientSceneState.draggingVesselId = null;
      transientSceneState.orbitLockedByDrag = false;
      transientSceneState.activeSnapTarget = null;
      getExtendedStore().setDraggingVessel?.(false);
      if (snapGhostRef.current) snapGhostRef.current.visible = false;
      dom.style.cursor = 'auto';

      const pourTargetId = pourTargetIdRef.current;
      pourTargetIdRef.current = null;
      dragCollidedRef.current = false;
      pourPreTiltRef.current = 0;
      if (lastHoverPourLabelRef.current !== null) {
        lastHoverPourLabelRef.current = null;
        setHoverPourLabel(null);
      }

      if (!commit) return;

      const store = useLabStore.getState();
      const me = store.vessels.find((item) => item.id === vesselId);
      if (pourTargetId && me && !me.shattered && me.volumeMl > 0.1) {
        const extPour = getExtendedStore();
        if (typeof extPour.stagePour === 'function') {
          extPour.stagePour(vesselId, pourTargetId);
        } else {
          extPour.pourVessel?.(vesselId, pourTargetId, Math.min(25, me.volumeMl * 0.35));
        }
        return;
      }

      const pos = transientSceneState.dragWorldPos;
      const extStand = getExtendedStore() as unknown as {
        standMountedVesselId?: string | null;
        mountVesselOnStand?: (id: string | null) => void;
        setHotplate?: (patch: { vesselId?: string | null }) => void;
      };
      const hp = getEffectiveHotplate();
      const burner = getEffectiveBurner();
      const bal = getEffectiveBalance();
      const standPos = store.retortStand.position;
      const distToHotplate = Math.hypot(pos.x - hp.position[0], pos.z - hp.position[2]);
      const distToBurner = Math.hypot(pos.x - burner.position[0], pos.z - burner.position[2]);
      const distToStand = Math.hypot(pos.x - standPos[0], pos.z - standPos[2]);
      const distToBalance = Math.hypot(pos.x - bal.position[0], pos.z - bal.position[2]);

      const nearRack =
        me?.kind === 'test_tube'
          ? store.benchItems.find(
              (bi) =>
                bi.itemModel === 'test_tube_rack' &&
                Math.hypot(pos.x - bi.position[0], pos.z - bi.position[2]) <= 0.135
            )
          : undefined;
      const extRack = store as unknown as {
        rackVesselInSlot?: (rackId: string, vesselId?: string) => string | null;
      };

      if (nearRack && typeof extRack.rackVesselInSlot === 'function') {
        if (extStand.standMountedVesselId === vesselId) extStand.mountVesselOnStand?.(null);
        extRack.rackVesselInSlot(nearRack.id, vesselId);
      } else if (store.retortStand.visible && distToStand <= 0.13) {
        extStand.mountVesselOnStand?.(vesselId);
        commitVesselPosition(
          vesselId,
          [standPos[0], standPos[1] + getEffectiveRingHeight(), standPos[2]],
          false
        );
      } else if (bal.enabled && distToBalance <= 0.095) {
        if (extStand.standMountedVesselId === vesselId) extStand.mountVesselOnStand?.(null);
        commitVesselPosition(
          vesselId,
          [bal.position[0], BENCH_TOP_Y + 0.056, bal.position[2]],
          false
        );
      } else if (distToBurner <= 0.14) {
        if (extStand.standMountedVesselId === vesselId) extStand.mountVesselOnStand?.(null);
        commitVesselPosition(vesselId, [burner.position[0], BENCH_TOP_Y + 0.185, burner.position[2]], false);
      } else if (distToHotplate <= 0.13) {
        if (extStand.standMountedVesselId === vesselId) extStand.mountVesselOnStand?.(null);
        extStand.setHotplate?.({ vesselId });
        commitVesselPosition(vesselId, [hp.position[0], BENCH_TOP_Y + 0.044, hp.position[2]], false);
      } else {
        if (extStand.standMountedVesselId === vesselId) {
          extStand.mountVesselOnStand?.(null);
        }
        const inHood = pos.x > 0.42 && pos.z < 0.22;
        commitVesselPosition(vesselId, [pos.x, inHood ? FUME_HOOD_FLOOR_Y : pos.y, pos.z], inHood);
      }
    };

    const handleMove = (ev: PointerEvent) => {
      if (!pointerDownRef.current) return;
      if (!draggingRef.current) {
        if (
          Math.hypot(ev.clientX - dragStartPxRef.current.x, ev.clientY - dragStartPxRef.current.y) <
          GRAB_DEADZONE_PX
        ) {
          return;
        }
        draggingRef.current = true;
        transientSceneState.draggingVesselId = vesselId;
        transientSceneState.orbitLockedByDrag = true;
        getExtendedStore().setDraggingVessel?.(true);
        dom.style.cursor = 'grabbing';
      }

      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const rawX = hitPointRef.current.x + dragOffsetRef.current.x;
        const rawZ = hitPointRef.current.z + dragOffsetRef.current.z;
        const itemR = getVesselOuterRadius(kind, capacityMl);
        const res = resolveLiveDragPosition(
          vesselId,
          rawX,
          rawZ,
          itemR,
          useLabStore.getState().showGrid,
          true
        );
        transientSceneState.activeSnapTarget = res.snapTarget;
        transientSceneState.dragWorldPos.set(...res.position);
        const liftY = res.pourTargetVesselId ? 0.075 : GRAB_LIFT_Y;
        dragTargetPosRef.current.set(res.position[0], res.position[1] + liftY, res.position[2]);
        pourTargetIdRef.current = res.pourTargetVesselId;
        dragCollidedRef.current = res.collided;
        pourPreTiltRef.current = res.pourTargetVesselId ? 0.22 : 0;

        const hoverTarget = res.pourTargetVesselId
          ? useLabStore.getState().vessels.find((it) => it.id === res.pourTargetVesselId)
          : undefined;
        if (hoverTarget) {
          pourSideRef.current = res.position[0] <= hoverTarget.position[0] ? -1 : 1;
        }
        const nextLabel = hoverTarget?.label ?? (res.pourTargetVesselId ? 'Vessel' : null);
        if (nextLabel !== lastHoverPourLabelRef.current) {
          lastHoverPourLabelRef.current = nextLabel;
          setHoverPourLabel(nextLabel);
        }

        if (snapGhostRef.current) {
          snapGhostRef.current.visible = true;
          const ringMat = snapGhostRef.current.material as THREE.MeshBasicMaterial;
          const hp = getEffectiveHotplate();
          const burner = getEffectiveBurner();
          const nearHeat =
            Math.hypot(res.position[0] - hp.position[0], res.position[2] - hp.position[2]) <= 0.13 ||
            Math.hypot(res.position[0] - burner.position[0], res.position[2] - burner.position[2]) <= 0.14;
          if (res.pourTargetVesselId) {
            ringMat.color.set('#06b6d4'); // cyan = drop to pour!
          } else if (nearHeat) {
            ringMat.color.set('#f97316'); // warm orange = snap onto hotplate / burner tripod!
          } else if (res.collided) {
            ringMat.color.set('#f59e0b'); // amber = pushed by collision
          } else {
            ringMat.color.set('#10b981'); // emerald = clear / snapped
          }
          snapGhostRef.current.position.set(0, -liftY + 0.004, 0);
        }
      }
    };

    const handleUp = () => finishDrag(true);
    const handleCancel = () => finishDrag(false);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('blur', handleCancel);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('blur', handleCancel);
      finishDrag(false);
    };
  }, [camera, capacityMl, gl, kind, raycaster, vesselId]);

  // Transient 60 Hz uniform & animation update loop — ZERO React re-renders!
  useFrame((state, delta) => {
    const store = useLabStore.getState();
    const v: VesselState | undefined = getVesselSnapshotOrLive(vesselId);
    if (!v || !rootRef.current) return;

    // Spring-damped smooth drag following + velocity tilt (or sync live/replay transform)
    const dt = Math.min(delta, 0.05);
    // Smooth arc-to-pour kinematics when activePour targets another vessel
    const pour = getEffectivePour();
    const isPouring = pour !== null && pour.sourceId === vesselId;
    const pourTarget =
      isPouring && pour?.targetId
        ? store.vessels.find((it) => it.id === pour.targetId && !it.shattered)
        : undefined;
    pourArcRef.current = THREE.MathUtils.lerp(
      pourArcRef.current,
      isPouring && pourTarget ? 1 : 0,
      Math.min(1, dt * 6.0)
    );

    // Tilt-to-pour target angle computed first so exact lip-over-target IK uses live pose
    const targetTilt = draggingRef.current
      ? pourPreTiltRef.current
      : isPouring
        ? THREE.MathUtils.clamp(pour.tiltAngle, 0, 1.2)
        : 0;
    const isFlying = draggingRef.current || isPouring || pourArcRef.current > 0.02;

    if (draggingRef.current) {
      dragPrevPosRef.current.copy(currentPosRef.current);
      currentPosRef.current.lerp(dragTargetPosRef.current, Math.min(1, dt * 18));
      const vx = (currentPosRef.current.x - dragPrevPosRef.current.x) / Math.max(dt, 0.008);
      const vz = (currentPosRef.current.z - dragPrevPosRef.current.z) / Math.max(dt, 0.008);
      dragVelTiltRef.current.z = THREE.MathUtils.lerp(
        dragVelTiltRef.current.z,
        THREE.MathUtils.clamp(-vx * 0.14, -0.18, 0.18),
        Math.min(1, dt * 10)
      );
      dragVelTiltRef.current.x = THREE.MathUtils.lerp(
        dragVelTiltRef.current.x,
        THREE.MathUtils.clamp(vz * 0.14, -0.18, 0.18),
        Math.min(1, dt * 10)
      );
      rootRef.current.position.copy(currentPosRef.current);
      rootRef.current.rotation.set(dragVelTiltRef.current.x, 0, dragVelTiltRef.current.z);
    } else {
      dragVelTiltRef.current.x = THREE.MathUtils.lerp(dragVelTiltRef.current.x, 0, Math.min(1, dt * 12));
      dragVelTiltRef.current.z = THREE.MathUtils.lerp(dragVelTiltRef.current.z, 0, Math.min(1, dt * 12));
      const liveStand = store.retortStand;
      const homeX = liveStand.mountedVesselId === vesselId ? liveStand.position[0] : v.position[0];
      const homeY =
        liveStand.mountedVesselId === vesselId
          ? liveStand.position[1] + getEffectiveRingHeight()
          : v.position[1];
      const homeZ = liveStand.mountedVesselId === vesselId ? liveStand.position[2] : v.position[2];

      if (pourTarget) {
        const tSpec = buildVesselSpec(pourTarget.kind);
        const tScale = getVesselScale(pourTarget.capacityMl);
        const tRimR = tSpec.rimRadius * tScale;
        const tHeight = tSpec.height * tScale;
        const side = homeX <= pourTarget.position[0] ? -1 : 1;
        pourSideRef.current = side;
        // Exact rotated lower-lip IK so the pouring lip hovers right above the target opening
        const poseAlpha = side * targetTilt;
        const lipLocalX = -side * spec.rimRadius * vesselScale;
        const lipLocalY = (spec.height - 0.004) * vesselScale;
        const cosP = Math.cos(poseAlpha);
        const sinP = Math.sin(poseAlpha);
        const lipDx = lipLocalX * cosP - lipLocalY * sinP;
        const lipDy = lipLocalX * sinP + lipLocalY * cosP;
        const desiredLipX = pourTarget.position[0] + side * (tRimR * 0.36);
        const desiredLipY = pourTarget.position[1] + tHeight + 0.055;
        let pourRootX = desiredLipX - lipDx;
        const pourRootY = desiredLipY - lipDy;
        if (pourRootY < pourTarget.position[1] + tHeight + 0.01) {
          const minSepX = tRimR + spec.outerRadius * vesselScale + 0.014;
          if (Math.abs(pourRootX - pourTarget.position[0]) < minSepX) {
            pourRootX = pourTarget.position[0] + side * minSepX;
          }
        }
        lastPourPosRef.current.set(pourRootX, pourRootY, pourTarget.position[2]);
      }

      const arc = pourArcRef.current;
      if (arc > 0.005) {
        const lift = Math.sin(arc * Math.PI) * 0.055;
        currentPosRef.current.set(
          THREE.MathUtils.lerp(homeX, lastPourPosRef.current.x, arc),
          THREE.MathUtils.lerp(homeY, lastPourPosRef.current.y, arc) + lift,
          THREE.MathUtils.lerp(homeZ, lastPourPosRef.current.z, arc)
        );
      } else {
        currentPosRef.current.set(homeX, homeY, homeZ);
      }
      rootRef.current.position.copy(currentPosRef.current);
      rootRef.current.rotation.set(
        v.rotation[0] + dragVelTiltRef.current.x,
        v.rotation[1],
        v.rotation[2] + dragVelTiltRef.current.z
      );
    }

    // Soft pulsing target ring: EMERALD for pipette draw/aspirate, CYAN for pour/dispense!
    if (receiveRingRef.current) {
      const pipAct = (
        store as unknown as {
          activePipetteAction?: { targetVesselId?: string; phase?: string } | null;
        }
      ).activePipetteAction;
      const isPourTarget = Boolean(pour && pour.targetId === vesselId);
      const isPipetteTarget = Boolean(pipAct && pipAct.targetVesselId === vesselId);
      const isPipetteHover = transientSceneState.pipetteHoverVesselId === vesselId;
      const isReceiving = isPourTarget || isPipetteTarget || isPipetteHover;
      receiveRingRef.current.visible = isReceiving;
      if (isReceiving) {
        const isDraw =
          (isPipetteHover && transientSceneState.pipetteHoverMode === 'draw') ||
          (isPipetteTarget && pipAct?.phase === 'aspirating');
        const rMat = receiveRingRef.current.material as THREE.MeshBasicMaterial;
        rMat.color.set(isDraw ? '#10b981' : '#06b6d4');
        const pulse = 1 + Math.sin(state.clock.elapsedTime * 5.0) * 0.06;
        receiveRingRef.current.scale.set(pulse, pulse, 1);
      }
    }

    // Tilt-to-pour animation (side=+1 right->left uses +rotZ, side=-1 left->right uses -rotZ)
    currentTiltRef.current = THREE.MathUtils.lerp(
      currentTiltRef.current,
      targetTilt,
      Math.min(1, delta * 7.0)
    );
    const tiltDir = pourSideRef.current === 1 ? 1 : -1;
    if (tiltGroupRef.current) {
      tiltGroupRef.current.rotation.z = tiltDir * currentTiltRef.current;
    }
    if (pourStreamRef.current) {
      // Show stream ONLY while actively streaming liquid (isStreaming !== false for legacy pours)
      const streamingNow = Boolean(
        isPouring &&
          (pour.isStreaming === true || pour.staged === undefined) &&
          v.volumeMl > 0.05 &&
          !v.shattered &&
          currentTiltRef.current > 0.2
      );
      pourStreamRef.current.visible = streamingNow;
      if (streamingNow) {
        const flow = THREE.MathUtils.clamp(pour?.flowRate ?? 10, 0.5, 35);
        const thick = THREE.MathUtils.lerp(0.45, 1.35, (flow - 0.5) / 34.5);
        // Attach stream origin to the EXACT rotated lower pouring lip in rootRef local space
        const alpha = tiltDir * currentTiltRef.current;
        const lipLocalX = -tiltDir * spec.rimRadius;
        const lipLocalY = spec.height - 0.004;
        const cosA = Math.cos(alpha);
        const sinA = Math.sin(alpha);
        const lipX = lipLocalX * cosA - lipLocalY * sinA;
        const lipY = lipLocalX * sinA + lipLocalY * cosA;
        let streamLenLocal = 0.175;
        if (pourTarget) {
          const tSpec = buildVesselSpec(pourTarget.kind);
          const tScale = getVesselScale(pourTarget.capacityMl);
          const tFill = THREE.MathUtils.clamp(
            pourTarget.volumeMl / Math.max(pourTarget.capacityMl, 1),
            0.04,
            0.96
          );
          const targetLiquidWorldY =
            pourTarget.position[1] +
            THREE.MathUtils.lerp(tSpec.liquidBaseY, tSpec.liquidMaxY, tFill) * tScale;
          const lipWorldY = rootRef.current.position.y + lipY * vesselScale;
          const dropWorld = THREE.MathUtils.clamp(lipWorldY - targetLiquidWorldY, 0.05, 0.34);
          streamLenLocal = dropWorld / Math.max(vesselScale, 0.3);
        }
        pourStreamRef.current.position.set(lipX, lipY, 0);
        // Rotate 180 deg around Y when pouring right->left so pourGeo curves inward (-X) with positive scale
        pourStreamRef.current.rotation.set(0, tiltDir === 1 ? Math.PI : 0, 0);
        pourStreamRef.current.scale.set(thick, streamLenLocal / 0.175, thick);
        const pMat = pourStreamRef.current.material as THREE.MeshPhysicalMaterial;
        pMat.color.set(pour?.colorHex ?? v.baseColorHex);
        pMat.opacity = THREE.MathUtils.clamp(0.45 + thick * 0.28, 0.38, 0.88);
      }
    }

    const u = liquidMat.uniforms;
    const t = state.clock.elapsedTime;
    const fillFrac = THREE.MathUtils.clamp(
      v.volumeMl / Math.max(v.capacityMl, 1),
      0.04,
      0.96
    );
    const liquidTopY = THREE.MathUtils.lerp(spec.liquidBaseY, spec.liquidMaxY, fillFrac);

    const modeDim =
      store.lightingMode === 'daylight'
        ? 0.0
        : store.lightingMode === 'dim'
          ? 0.55
          : 1.0;

    u.uTime!.value = t;
    (u.uBaseColor!.value as THREE.Color).set(v.baseColorHex);
    u.uBaseOpacity!.value = v.baseOpacity;

    (u.uEmissiveGlow!.value as THREE.Color).set(v.emissiveGlowHex ?? '#000000');
    // Shader applies lighting-mode attenuation (0.08x daylight, 0.55x dim, 0.95x uv)
    u.uEmissiveIntensity!.value = v.emissiveIntensity;

    u.uStirSpeed!.value = v.hasStirBar ? v.stirRpm / 600 : 0;
    u.uConvection!.value = THREE.MathUtils.clamp(
      v.heatPower + Math.max(0, (v.temperatureK - 305) / 65),
      0,
      1.5
    );
    const boiling = THREE.MathUtils.clamp((v.temperatureK - 365) / 14, 0, 1.0);
    const frost = THREE.MathUtils.clamp((273.15 - v.temperatureK) / 18, 0, 1.0);
    u.uBoiling!.value = boiling;
    u.uFrost!.value = frost;
    if (u.uSplash) {
      let youngestPlume = 99;
      for (let pi = 0; pi < v.plumes.length; pi++) {
        const age = v.plumes[pi]!.ageSec;
        if (age < youngestPlume) youngestPlume = age;
      }
      const plumeSplash = youngestPlume < 1.2 ? THREE.MathUtils.clamp(1 - youngestPlume / 1.2, 0, 1) : 0;
      const hasGasOrRxn =
        v.smokeEmissions.length > 0 ||
        Object.keys(v.activeReactionRates).length > 0;
      const rxnAgitation = hasGasOrRxn ? 0.42 : 0;
      const motionSplash = draggingRef.current ? 0.55 : currentTiltRef.current > 0.12 ? 0.45 : 0;
      u.uSplash.value = Math.max(plumeSplash, rxnAgitation, motionSplash);
    }

    u.uLiquidMinY!.value = spec.liquidBaseY;
    u.uLiquidMaxY!.value = liquidTopY;
    u.uVesselRadius!.value = Math.max(
      0.02,
      spec.innerRadiusAtY(THREE.MathUtils.lerp(spec.liquidBaseY, liquidTopY, 0.4))
    );
    u.uSedimentHeight!.value = v.sedimentHeight;
    (u.uSedimentColor!.value as THREE.Color).set(v.sedimentColorHex);

    if (v.layers && v.layers.length >= 2) {
      u.uHasLayer!.value = 1.0;
      u.uLayerSplit!.value = v.layers[0]!.fraction;
      (u.uLayerTopColor!.value as THREE.Color).set(v.layers[1]!.colorHex);
      u.uLayerTopOpacity!.value = v.layers[1]!.opacity;
    } else {
      u.uHasLayer!.value = 0.0;
    }

    u.uLightingDim!.value = modeDim;

    const plumeCount = Math.min(v.plumes.length, MAX_PLUMES);
    u.uPlumeCount!.value = plumeCount;
    const origins = u.uPlumeOrigin!.value as THREE.Vector3[];
    const colors = u.uPlumeColor!.value as THREE.Color[];
    const params = u.uPlumeParams!.value as THREE.Vector4[];

    for (let i = 0; i < plumeCount; i++) {
      const p = v.plumes[i]!;
      origins[i]!.set(p.originLocal[0], p.originLocal[1], p.originLocal[2]);
      scratchColor.set(p.colorHex);
      colors[i]!.copy(scratchColor);
      params[i]!.set(p.radius, p.intensity, p.ageSec, plumeKindToFloat(p.kind));
    }

    // Over-pressure glass crack overlay (> 2.0 atm starts visibly fracturing)
    if (crackMeshRef.current) {
      const pressureAtm = v.pressurePa / 101325;
      const crackOpacity = THREE.MathUtils.clamp((pressureAtm - 1.9) / 2.2, 0, 0.92);
      crackMeshRef.current.visible = crackOpacity > 0.02 && !v.shattered;
      if (crackMeshRef.current.visible) {
        const cm = crackMeshRef.current.material as THREE.MeshBasicMaterial;
        cm.opacity = crackOpacity;
      }
    }

    // Outer glass frost crystal veil when T < 273.15 K
    if (frostMeshRef.current) {
      frostMeshRef.current.visible = frost > 0.02 && !v.shattered;
      if (frostMeshRef.current.visible) {
        const fm = frostMeshRef.current.material as THREE.MeshBasicMaterial;
        fm.opacity = frost * 0.72;
      }
    }

    // Spin PTFE magnetic stir bar
    if (stirBarRef.current && v.hasStirBar && v.stirRpm > 0 && !v.shattered) {
      const radPerSec = (v.stirRpm / 60) * Math.PI * 2;
      stirBarRef.current.rotation.y += Math.min(radPerSec, 18) * delta;
    }

    // Transmitted liquid floor caustic pool (hidden while lifted/pouring)
    if (causticMeshRef.current) {
      const showCaustic = !isFlying && !v.shattered && v.volumeMl > 2 && v.sedimentHeight < 0.22;
      causticMeshRef.current.visible = showCaustic;
      if (showCaustic) {
        const cm = causticMeshRef.current.material as THREE.MeshBasicMaterial;
        cm.color.set(v.baseColorHex);
        const clarity = THREE.MathUtils.clamp(1.15 - v.baseOpacity * 0.72, 0.25, 0.85);
        const modeScale = store.lightingMode === 'daylight' ? 0.52 : store.lightingMode === 'dim' ? 0.36 : 0.22;
        cm.opacity = clarity * modeScale * THREE.MathUtils.clamp(v.volumeMl / 40, 0.25, 1.0);
      }
    }

    // Keep bench-resting stir pad, contact shadow & selection ring flat and hidden while flying/pouring
    if (stirPadRef.current) {
      stirPadRef.current.visible = !isFlying;
    }
    if (groundShadowRef.current) {
      groundShadowRef.current.visible = !isFlying;
    }

    // Subtle pulse on selection ring (hidden while flying/pouring so it never floats in mid-air)
    if (ringRef.current) {
      ringRef.current.visible = !isFlying;
      if (ringRef.current.visible) {
        const mat = ringRef.current.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.34 + Math.sin(t * 2.6) * 0.1;
      }
    }
  });

  if (!vesselMeta) return null;

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (vesselMeta.shattered) return;
    e.stopPropagation();
    selectVessel(vesselMeta.id);

    if (e.button === 0 && !e.shiftKey) {
      const hit = new THREE.Vector3();
      DRAG_PLANE.constant = -vesselMeta.position[1];
      if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
        pointerDownRef.current = true;
        dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
        dragOffsetRef.current.set(
          vesselMeta.position[0] - hit.x,
          0,
          vesselMeta.position[2] - hit.z
        );
        dragTargetPosRef.current.set(...vesselMeta.position);
        currentPosRef.current.set(...vesselMeta.position);
        transientSceneState.dragWorldPos.set(...vesselMeta.position);
      }
    }
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const pos = rootRef.current?.position ?? currentPosRef.current;
    safeFocusCameraOnPoint(
      [pos.x, pos.y + spec.height * vesselScale * 0.55, pos.z],
      vesselMeta.label,
      0.52
    );
  };

  const overlayHeight = spec.height * 0.82;
  const overlayRTop = labelRTop + 0.0018;
  const overlayRBottom = labelRBottom + 0.0018;
  const isMountedOnStand = useLabStore((s) => s.retortStand.mountedVesselId === vesselId);

  return (
    <group
      ref={rootRef}
      position={vesselMeta.position}
      rotation={vesselMeta.rotation}
      scale={vesselScale}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
    >
      {/* Shattered Glass State */}
      {vesselMeta.shattered ? (
        <group>
          {/* Fractured liquid puddle on bench */}
          <mesh position={[0, 0.0018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[spec.outerRadius * 1.65, 28]} />
            <meshPhysicalMaterial
              color={vesselMeta.baseColorHex}
              transparent
              opacity={Math.min(0.75, vesselMeta.baseOpacity + 0.1)}
              roughness={0.2}
              clearcoat={0.15}
              depthWrite={false}
            />
          </mesh>
          {/* Broken glass base ring */}
          <mesh position={[0, 0.009, 0]} castShadow>
            <cylinderGeometry args={[spec.outerRadius * 0.72, spec.outerRadius * 0.78, 0.018, 12, 1, true]} />
            <meshPhysicalMaterial
              color="#eef2f6"
              transparent
              opacity={0.32}
              roughness={0.16}
              side={THREE.DoubleSide}
            />
          </mesh>
          {/* Scattered shards */}
          {SHARD_LAYOUT.map((s, idx) => (
            <mesh
              key={idx}
              geometry={shardGeo}
              position={[s.x, 0.003, s.z]}
              rotation={[s.rx, s.ry, 0]}
              scale={[s.sx / 0.025, 1, s.sz / 0.025]}
              castShadow
            >
              <meshPhysicalMaterial
                color="#eef2f6"
                transparent
                opacity={0.38}
                roughness={0.16}
                clearcoat={0.12}
              />
            </mesh>
          ))}
        </group>
      ) : (
        <group ref={tiltGroupRef}>
          {/* Cork support ring for round-bottom / pressure flasks */}
          {(vesselMeta.kind === 'round_bottom' || vesselMeta.kind === 'pressure_flask') && (
            <>
              <mesh position={[0, 0.011, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[0.056, 0.06, 0.022, 32, 1, true]} />
                <meshStandardMaterial
                  color="#7a5436"
                  roughness={0.92}
                  metalness={0.02}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <mesh position={[0, 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.038, 0.056, 32]} />
                <meshStandardMaterial color="#8c6240" roughness={0.95} />
              </mesh>
            </>
          )}

          {/* Optional stopper when sealed (ground-glass for separatory funnel, rubber otherwise) */}
          {vesselMeta.sealed &&
            (vesselMeta.kind === 'separatory_funnel' ? (
              <group position={[0, spec.height, 0]}>
                <mesh position={[0, 0.006, 0]} castShadow>
                  <cylinderGeometry args={[spec.rimRadius * 0.86, spec.rimRadius * 0.72, 0.022, 20]} />
                  <meshPhysicalMaterial color="#e8eef3" roughness={0.62} transparent opacity={0.86} />
                </mesh>
                <mesh position={[0, 0.026, 0]} castShadow>
                  <cylinderGeometry args={[spec.rimRadius * 1.15, spec.rimRadius * 0.9, 0.016, 20]} />
                  <meshPhysicalMaterial color="#eef3f7" roughness={0.35} transparent opacity={0.82} />
                </mesh>
              </group>
            ) : (
              <mesh position={[0, spec.height + 0.004, 0]} castShadow>
                <cylinderGeometry
                  args={[spec.rimRadius * 0.96, spec.rimRadius * 0.78, 0.028, 24]}
                />
                <meshStandardMaterial color="#1e293b" roughness={0.85} />
              </mesh>
            ))}

          {/* Realistic PTFE stopcock valves & compact benchtop support bases for narrow-stem glassware */}
          {vesselMeta.kind === 'separatory_funnel' && (
            <group>
              {/* Clickable PTFE stopcock at stem throat */}
              <group
                position={[0, 0.052, 0]}
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().drainSeparatoryLayer(vesselMeta.id);
                }}
              >
                <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.0072, 0.0072, 0.044, 14]} />
                  <meshStandardMaterial color="#f1f5f9" roughness={0.42} />
                </mesh>
                <mesh position={[0.024, 0, 0]} castShadow>
                  <boxGeometry args={[0.007, 0.036, 0.013]} />
                  <meshStandardMaterial color="#0284c7" roughness={0.45} metalness={0.18} />
                </mesh>
              </group>
              {/* Brushed-steel bench support ring cradle (hidden when mounted on Retort Stand) */}
              {!isMountedOnStand && (
                <group>
                  <mesh position={[0, 0.006, 0]} castShadow receiveShadow>
                    <cylinderGeometry args={[0.054, 0.06, 0.012, 24]} />
                    <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.62} />
                  </mesh>
                  <mesh position={[0, 0.08, -0.052]} castShadow>
                    <cylinderGeometry args={[0.0045, 0.0045, 0.148, 10]} />
                    <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.65} />
                  </mesh>
                  <mesh position={[0, 0.15, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.052, 0.0038, 8, 28]} />
                    <meshStandardMaterial color="#64748b" roughness={0.46} metalness={0.68} />
                  </mesh>
                </group>
              )}
            </group>
          )}

          {vesselMeta.kind === 'burette' && (
            <group>
              {/* Clickable PTFE stopcock on burette vessel */}
              <group
                position={[0, 0.044, 0]}
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().dispenseFromBuretteVessel(vesselMeta.id, 1.0);
                }}
              >
                <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.006, 0.006, 0.038, 12]} />
                  <meshStandardMaterial color="#f1f5f9" roughness={0.42} />
                </mesh>
                <mesh position={[0.021, 0, 0]} castShadow>
                  <boxGeometry args={[0.006, 0.032, 0.012]} />
                  <meshStandardMaterial color="#0369a1" roughness={0.44} metalness={0.2} />
                </mesh>
              </group>
              {/* Weighted lab burette base collar (hidden when mounted on Retort Stand) */}
              {!isMountedOnStand && (
                <mesh position={[0, 0.008, 0]} castShadow receiveShadow>
                  <cylinderGeometry args={[0.028, 0.034, 0.016, 20]} />
                  <meshStandardMaterial color="#273240" roughness={0.58} metalness={0.58} />
                </mesh>
              )}
            </group>
          )}

          {vesselMeta.kind === 'test_tube' && !isMountedOnStand && (
            <mesh position={[0, 0.01, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.026, 0.03, 0.02, 20]} />
              <meshStandardMaterial color="#334155" roughness={0.6} metalness={0.5} />
            </mesh>
          )}

          {vesselMeta.kind === 'volumetric_flask' && (
            <mesh position={[0, 0.195, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={5}>
              <torusGeometry args={[0.0145, 0.001, 6, 24]} />
              <meshBasicMaterial color="#e0f2fe" transparent opacity={0.9} />
            </mesh>
          )}

          {/* PTFE Magnetic Stir Bar */}
          {vesselMeta.hasStirBar && (
            <mesh
              ref={stirBarRef}
              position={[0, spec.liquidBaseY + 0.0055, 0]}
              rotation={[0, 0, Math.PI / 2]}
              renderOrder={1}
            >
              <capsuleGeometry args={[0.0042, 0.028, 6, 12]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.28} metalness={0.05} />
            </mesh>
          )}

          {/* Inner liquid volume with custom GLSL swirl/diffusion/frost/boiling shader */}
          {vesselMeta.volumeMl > 0.5 && (
            <mesh geometry={liquidGeo} material={liquidMat} renderOrder={2} />
          )}

          {/* Subtle glass interior back sheen */}
          <mesh geometry={spec.glassGeo} material={glassInnerMat} renderOrder={3} />

          {/* Outer borosilicate glass shell (IOR 1.47; no castShadow for fast shadow passes) */}
          <mesh
            geometry={spec.glassGeo}
            material={glassOuterMat}
            renderOrder={4}
          />

          {/* White enamel volumetric graduation markings (unstretched front-facing curved arc) */}
          {vesselMeta.kind !== 'round_bottom' && vesselMeta.kind !== 'pressure_flask' && (
            <mesh position={[0, labelCenterY, 0]} renderOrder={5}>
              <cylinderGeometry
                args={[labelRTop, labelRBottom, labelHeight, 28, 1, true, -gradThetaLen * 0.5, gradThetaLen]}
              />
              <meshBasicMaterial
                map={graduationsTex}
                transparent
                opacity={0.92}
                depthWrite={false}
                side={THREE.FrontSide}
              />
            </mesh>
          )}

          {/* Over-pressure crack network overlay */}
          <mesh
            ref={crackMeshRef}
            position={[0, overlayHeight * 0.48, 0]}
            visible={false}
            renderOrder={6}
          >
            <cylinderGeometry
              args={[overlayRTop, overlayRBottom, overlayHeight, 36, 1, true]}
            />
            <meshBasicMaterial
              map={crackTex}
              transparent
              opacity={0.0}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>

          {/* Outer glass frost crystal veil when T < 273.15 K */}
          <mesh
            ref={frostMeshRef}
            position={[0, overlayHeight * 0.46, 0]}
            visible={false}
            renderOrder={6}
          >
            <cylinderGeometry
              args={[overlayRTop + 0.0005, overlayRBottom + 0.0005, overlayHeight, 36, 1, true]}
            />
            <meshBasicMaterial
              map={frostTex}
              transparent
              opacity={0.0}
              depthWrite={false}
              side={THREE.FrontSide}
            />
          </mesh>

          {/* Rolled glass rim specular accent ring */}
          <mesh
            position={[0, spec.height + spec.wallThickness * 0.6, 0]}
            rotation={[Math.PI / 2, 0, 0]}
            renderOrder={5}
          >
            <torusGeometry args={[spec.rimRadius, 0.0022, 10, 40]} />
            <meshStandardMaterial
              color="#e5ebf0"
              roughness={0.22}
              metalness={0.0}
              transparent
              opacity={0.26}
            />
          </mesh>

        </group>
      )}

      {/* Subtle magnetic stir plate pad (kept outside tiltGroupRef & hidden while flying/pouring) */}
      {!vesselMeta.shattered && vesselMeta.hasStirBar && !vesselMeta.inFumeHood && (
        <group ref={stirPadRef} position={[0, -0.002, 0]}>
          <mesh position={[0, 0.002, 0]} receiveShadow>
            <cylinderGeometry
              args={[spec.outerRadius * 1.12, spec.outerRadius * 1.15, 0.004, 32]}
            />
            <meshStandardMaterial color="#1f2937" roughness={0.45} metalness={0.65} />
          </mesh>
          {vesselMeta.heatPower > 0.05 && (
            <mesh position={[0, 0.0042, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry
                args={[spec.outerRadius * 0.65, spec.outerRadius * 0.92, 32]}
              />
              <meshBasicMaterial
                color="#991b1b"
                transparent
                opacity={Math.min(0.55, vesselMeta.heatPower * 0.6)}
              />
            </mesh>
          )}
        </group>
      )}

      {/* Tilt-to-pour fluid stream (outside tiltGroupRef so it falls vertically from exact rotated lower lip) */}
      {!vesselMeta.shattered && (
        <mesh
          ref={pourStreamRef}
          geometry={pourGeo}
          position={[spec.rimRadius, spec.height - 0.004, 0]}
          rotation={[0, 0, 0]}
          visible={false}
          renderOrder={6}
        >
          <meshPhysicalMaterial
            color={vesselMeta.baseColorHex}
            transparent
            opacity={0.7}
            roughness={0.2}
            clearcoat={0.15}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Crisp subtle contact grounding shadow ring directly under vessel (zero extra render pass) */}
      {!vesselMeta.shattered && (
        <mesh ref={groundShadowRef} position={[0, 0.0012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[spec.outerRadius * 1.12, 24]} />
          <meshBasicMaterial
            color="#020617"
            transparent
            opacity={0.22}
            depthWrite={false}
          />
        </mesh>
      )}
      {/* Lightweight transmitted liquid floor caustic pool tinted to live solution color */}
      {!vesselMeta.shattered && (
        <mesh
          ref={causticMeshRef}
          position={[0.012, 0.0022, 0.012]}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
        >
          <circleGeometry args={[spec.outerRadius * 1.24, 24]} />
          <meshBasicMaterial
            map={causticTex}
            color={vesselMeta.baseColorHex}
            transparent
            opacity={0.22}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Holographic snap reticle while dragging onto an equipment pad */}
      <mesh
        ref={snapGhostRef}
        position={[0, 0.004, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[spec.outerRadius + 0.022, spec.outerRadius + 0.032, 48]} />
        <meshBasicMaterial
          color="#38bdf8"
          transparent
          opacity={0.48}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Soft pulsing cyan receiving ring on target vessel during pour staging/streaming */}
      <mesh
        ref={receiveRingRef}
        position={[0, 0.004, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[spec.outerRadius + 0.022, spec.outerRadius + 0.036, 48]} />
        <meshBasicMaterial
          color="#06b6d4"
          transparent
          opacity={0.72}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Drag-over pour target confirmation pill */}
      {hoverPourLabel && (
        <Html position={[0, spec.height + 0.06, 0]} center zIndexRange={[2, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap rounded-md border border-cyan-400/70 bg-slate-950/92 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 shadow-lg backdrop-blur-md">
            Drop to Pour into {hoverPourLabel}
          </div>
        </Html>
      )}

      {/* Active selection ring on benchtop */}
      {isSelected && (
        <mesh ref={ringRef} position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[spec.outerRadius + 0.012, spec.outerRadius + 0.02, 48]} />
          <meshBasicMaterial
            color={vesselMeta.shattered ? '#be123c' : '#38bdf8'}
            transparent
            opacity={0.42}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Floating glass badge with inline 1-click Delete (✕) button when selected (hidden while actively pouring into this vessel) */}
      {isSelected && !isDispenseTargetActive && (
        <Html position={[0, spec.height + 0.055, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-cyan-400/40 bg-slate-950/85 px-2 py-0.5 text-[10px] font-medium tracking-wide text-cyan-200 shadow-lg backdrop-blur-md">
            <span>
              {vesselMeta.shattered ? 'SHATTERED · ' : ''}
              {Object.keys(vesselMeta.activeReactionRates).length > 0 ? '⚗ Reacting · ' : ''}
              {vesselMeta.label} · {(vesselMeta.temperatureK - 273.15).toFixed(1)}°C
              {vesselMeta.pressurePa > 140000
                ? ` · ${(vesselMeta.pressurePa / 101325).toFixed(1)} atm`
                : ''}
            </span>
            {vesselMeta.volumeMl > 0.1 && (
              <button
                type="button"
                title="Pour into nearest vessel"
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  const s = useLabStore.getState();
                  const others = s.vessels.filter((it) => it.id !== vesselMeta.id && !it.shattered);
                  if (others.length === 0) return;
                  let nearest = others[0]!;
                  let bestD = Infinity;
                  for (const o of others) {
                    const d = Math.hypot(
                      o.position[0] - vesselMeta.position[0],
                      o.position[2] - vesselMeta.position[2]
                    );
                    if (d < bestD) {
                      bestD = d;
                      nearest = o;
                    }
                  }
                  const extPour = getExtendedStore();
                  if (typeof extPour.stagePour === 'function') {
                    extPour.stagePour(vesselMeta.id, nearest.id);
                  } else {
                    extPour.pourVessel?.(vesselMeta.id, nearest.id, Math.min(25, vesselMeta.volumeMl * 0.35));
                  }
                }}
                className="rounded bg-cyan-500/25 px-1 text-[9px] font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/45"
              >
                Pour
              </button>
            )}
            <button
              type="button"
              title="Mount on / take off Retort Stand"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const s = useLabStore.getState();
                const onStand = s.retortStand.mountedVesselId === vesselMeta.id;
                s.mountVesselOnStand(onStand ? null : vesselMeta.id);
              }}
              className="rounded bg-sky-500/25 px-1 text-[9px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/45"
            >
              Stand
            </button>
            <button
              type="button"
              title="Delete vessel (Del)"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const s = useLabStore.getState() as unknown as {
                  removeVessel?: (id: string) => void;
                };
                if (typeof s.removeVessel === 'function') {
                  s.removeVessel(vesselMeta.id);
                } else {
                  useLabStore.setState((prev) => ({
                    vessels: prev.vessels.filter((v) => v.id !== vesselMeta.id),
                    selectedVesselId:
                      prev.selectedVesselId === vesselMeta.id ? null : prev.selectedVesselId,
                  }));
                }
              }}
              className="ml-0.5 rounded px-1 text-[10px] font-bold leading-none text-rose-300 transition-colors hover:bg-rose-500/30 hover:text-rose-100"
            >
              ✕
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}
