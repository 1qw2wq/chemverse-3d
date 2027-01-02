import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, STAND_RING_HEIGHT_OFFSET, useLabStore } from '@/store/labStore';
import { useTelemetryStore } from '@/store/telemetryStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import {
  getEffectiveBurette,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

function createBuretteScaleTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    const stroke = 'rgba(235, 245, 255, 0.88)';
    ctx.strokeStyle = stroke;
    ctx.fillStyle = stroke;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const cx = w * 0.5;
    const padY = 24;
    const usableH = h - padY * 2;
    // Class A Burette: 0 mL at top, 50 mL at bottom
    for (let ml = 0; ml <= 50; ml += 1) {
      const frac = ml / 50;
      const py = padY + frac * usableH;
      const isMajor = ml % 10 === 0;
      const isMed = ml % 5 === 0;
      ctx.lineWidth = isMajor ? 3 : isMed ? 2 : 1;
      const len = isMajor ? 30 : isMed ? 20 : 11;
      ctx.beginPath();
      ctx.moveTo(cx - len * 0.5, py);
      ctx.lineTo(cx + len * 0.5, py);
      ctx.stroke();
      if (isMajor) {
        ctx.font = '700 20px ui-monospace, monospace';
        ctx.fillText(`${ml}`, cx + len * 0.65, py);
      }
    }
    ctx.font = '600 12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CLASS A  50 mL', cx, h - 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const BURETTE_SPEC_CACHE: Record<string, { liquidBaseY: number; liquidMaxY: number }> = {};
function getTargetLiquidY(kind: string, capacityMl: number, volumeMl: number, baseYWorld: number): number {
  if (!BURETTE_SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    BURETTE_SPEC_CACHE[kind] = { liquidBaseY: s.liquidBaseY, liquidMaxY: s.liquidMaxY };
  }
  const sp = BURETTE_SPEC_CACHE[kind]!;
  const frac = THREE.MathUtils.clamp(volumeMl / Math.max(capacityMl, 1), 0.04, 0.96);
  return baseYWorld + THREE.MathUtils.lerp(sp.liquidBaseY, sp.liquidMaxY, frac) * getVesselScale(capacityMl);
}

const DROP_COUNT = 5;
const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

interface ExtendedBuretteSlice {
  burette?: {
    mountedOnStand?: boolean;
    position?: [number, number, number];
    reagentName?: string;
    colorHex?: string;
    volumeMl?: number;
    capacityMl?: number;
    reagentId?: string;
    stopcockOpen?: number;
    dropping?: boolean;
    targetVesselId?: string | null;
  };
  standMountedVesselId?: string | null;
  setBuretteMounted?: (mounted: boolean, position?: [number, number, number]) => void;
  dispenseBuretteDrop?: () => void;
}

export function BuretteStand3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const [standHovered, setStandHovered] = useState(false);
  const isStandSelected = useLabStore((s) => s.selectedEquipment === 'stand');
  const isBuretteSelected = useLabStore((s) => s.selectedEquipment === 'burette');

  const standGroupRef = useRef<THREE.Group>(null);
  const ringGroupRef = useRef<THREE.Group>(null);
  const tubeGroupRef = useRef<THREE.Group>(null);
  const stopcockRef = useRef<THREE.Group>(null);
  const liquidColRef = useRef<THREE.Mesh>(null);
  const dropRefs = useRef<Array<THREE.Mesh | null>>([]);
  const dropPhaseRef = useRef<number[]>([0, 0.2, 0.4, 0.6, 0.8]);
  const lastEmitRef = useRef(0);
  const scaleTex = useMemo(() => createBuretteScaleTexture(), []);
  useEffect(() => () => scaleTex.dispose(), [scaleTex]);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const unmountedPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.08, BENCH_TOP_Y, 0.34));

  // Stand base drag state & bosshead vertical ring drag state
  const standPointerDownRef = useRef(false);
  const standDraggingRef = useRef(false);
  const standDragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const standDragOffsetRef = useRef(new THREE.Vector3());
  const ringDraggingRef = useRef(false);
  const ringDragStartYRef = useRef(0);
  const ringStartHeightRef = useRef(0.195);

  const retortStand = useLabStore((s) => s.retortStand);
  const standPos = retortStand.position;
  const hasMainRingObject = Boolean(
    retortStand.mountedVesselId ||
      retortStand.mountedBottleId ||
      retortStand.mountedBenchItemIds.length > 0
  );
  const connectedCount =
    (retortStand.mountedVesselId ? 1 : 0) +
    (retortStand.mountedBottleId ? 1 : 0) +
    retortStand.mountedBenchItemIds.length;

  const buretteMounted = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return ext.burette?.mountedOnStand ?? true;
  });
  const buretteReagentName = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return ext.burette?.reagentName ?? ext.burette?.reagentId ?? 'Titrant';
  });
  const buretteColorHex = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return ext.burette?.colorHex ?? '#dce7ee';
  });
  const buretteFlowMode = useLabStore((s) => s.burette.flowMode);
  const buretteMolarity = useLabStore((s) => s.burette.titrantMolarity);
  const buretteDeliveredMl = useLabStore((s) => s.burette.deliveredMl);
  const buretteVolumeMl = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return ext.burette?.volumeMl ?? 48.5;
  });
  const hasStandVessel = hasMainRingObject;
  const buretteVisible = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    const b = ext.burette as (ExtendedBuretteSlice['burette'] & { visible?: boolean }) | undefined;
    return Boolean(
      b?.visible ||
        b?.dropping ||
        (b?.stopcockOpen ?? 0) > 0 ||
        (b?.targetVesselId ?? null) !== null
    );
  });

  // Burette tube drag listeners with 6px deadzone, pointercancel & blur
  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) {
        if (wasDown && commit) {
          useLabStore.getState().handleObjectClick({
            kind: 'burette',
            id: 'burette',
            label: '50 mL Burette',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (!commit) return;
      const p = unmountedPosRef.current;
      const liveStand = useLabStore.getState().retortStand.position;
      const distToStand = Math.hypot(p.x - liveStand[0], p.z - liveStand[2]);
      const ext = useLabStore.getState() as unknown as ExtendedBuretteSlice;
      if (distToStand <= 0.14) {
        ext.setBuretteMounted?.(true, liveStand);
      } else {
        ext.setBuretteMounted?.(false, [p.x, BENCH_TOP_Y, p.z]);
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
      }
      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const x = THREE.MathUtils.clamp(hitPointRef.current.x + dragOffsetRef.current.x, -1.24, 1.2);
        const z = THREE.MathUtils.clamp(hitPointRef.current.z + dragOffsetRef.current.z, -0.44, 0.44);
        unmountedPosRef.current.set(x, BENCH_TOP_Y, z);
        if (tubeGroupRef.current) {
          tubeGroupRef.current.position.set(x, BENCH_TOP_Y + 0.032, z);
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
  }, [camera, gl, raycaster]);

  // Retort Stand drag listeners — moves entire connected rig as one whole!
  useEffect(() => {
    const dom = gl.domElement;
    const finishStand = () => {
      const wasDown = standPointerDownRef.current;
      const wasDragging = standDraggingRef.current;
      standPointerDownRef.current = false;
      standDraggingRef.current = false;
      if (!wasDragging) {
        if (wasDown) {
          useLabStore.getState().handleObjectClick({
            kind: 'stand',
            id: 'stand',
            label: 'Retort Stand',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
    };
    const onStandMove = (ev: PointerEvent) => {
      if (!standPointerDownRef.current) return;
      if (!standDraggingRef.current) {
        if (
          Math.hypot(
            ev.clientX - standDragStartPxRef.current.x,
            ev.clientY - standDragStartPxRef.current.y
          ) < GRAB_DEADZONE_PX
        ) {
          return;
        }
        standDraggingRef.current = true;
        transientSceneState.orbitLockedByDrag = true;
        dom.style.cursor = 'grabbing';
      }
      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const x = hitPointRef.current.x + standDragOffsetRef.current.x;
        const z = hitPointRef.current.z + standDragOffsetRef.current.z;
        useLabStore.getState().moveRetortStand([x, BENCH_TOP_Y, z]);
      }
    };
    window.addEventListener('pointermove', onStandMove);
    window.addEventListener('pointerup', finishStand);
    window.addEventListener('pointercancel', finishStand);
    window.addEventListener('blur', finishStand);
    return () => {
      window.removeEventListener('pointermove', onStandMove);
      window.removeEventListener('pointerup', finishStand);
      window.removeEventListener('pointercancel', finishStand);
      window.removeEventListener('blur', finishStand);
      finishStand();
    };
  }, [camera, gl, raycaster]);

  // Direct vertical bosshead knob drag listeners to adjust Retort Stand ringHeight (0.145..0.340 m)
  useEffect(() => {
    const dom = gl.domElement;
    const finishRing = () => {
      if (!ringDraggingRef.current) return;
      ringDraggingRef.current = false;
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
    };
    const onRingMove = (ev: PointerEvent) => {
      if (!ringDraggingRef.current) return;
      const dyPx = ringDragStartYRef.current - ev.clientY;
      const nextH = THREE.MathUtils.clamp(ringStartHeightRef.current + dyPx * 0.0018, 0.145, 0.34);
      const ext = getExtendedStore();
      if (typeof ext.setRetortStandHeight === 'function') {
        ext.setRetortStandHeight(nextH);
      } else if (ringGroupRef.current) {
        ringGroupRef.current.position.y = nextH;
      }
    };
    window.addEventListener('pointermove', onRingMove);
    window.addEventListener('pointerup', finishRing);
    window.addEventListener('pointercancel', finishRing);
    window.addEventListener('blur', finishRing);
    return () => {
      window.removeEventListener('pointermove', onRingMove);
      window.removeEventListener('pointerup', finishRing);
      window.removeEventListener('pointercancel', finishRing);
      window.removeEventListener('blur', finishRing);
      finishRing();
    };
  }, [gl]);

  useFrame((state, delta) => {
    const store = useLabStore.getState();
    const extStore = store as unknown as ExtendedBuretteSlice;
    const liveStand = store.retortStand;
    const sPos = liveStand.position;
    const liveRingH =
      typeof (liveStand as unknown as { ringHeight?: number }).ringHeight === 'number'
        ? THREE.MathUtils.clamp((liveStand as unknown as { ringHeight: number }).ringHeight, 0.145, 0.34)
        : STAND_RING_HEIGHT_OFFSET;
    const hasMainObj = Boolean(
      liveStand.mountedVesselId ||
        liveStand.mountedBottleId ||
        liveStand.mountedBenchItemIds.length > 0
    );
    const buretteYOffset = hasMainObj ? Math.max(0.14, liveRingH - 0.055) : 0;

    if (standGroupRef.current) {
      standGroupRef.current.position.set(sPos[0], sPos[1], sPos[2]);
    }
    if (ringGroupRef.current && !ringDraggingRef.current) {
      ringGroupRef.current.position.y = liveRingH;
    }

    const burette = getEffectiveBurette();
    const mounted = extStore.burette?.mountedOnStand ?? true;
    const openVal = extStore.burette?.stopcockOpen ?? burette.stopcockOpen;
    const isOpen =
      mounted &&
      (Boolean(extStore.burette?.dropping) || openVal > 0.05) &&
      burette.volumeMl > 0.01;

    // Position the Long Burette Tube (clamped upright on stand vs resting horizontally on bench)
    if (tubeGroupRef.current && !draggingRef.current) {
      if (mounted) {
        tubeGroupRef.current.position.set(sPos[0], sPos[1] + buretteYOffset, sPos[2]);
        tubeGroupRef.current.rotation.set(0, 0, 0);
      } else {
        const bp = extStore.burette?.position ?? [unmountedPosRef.current.x, BENCH_TOP_Y, unmountedPosRef.current.z];
        unmountedPosRef.current.set(bp[0], bp[1], bp[2]);
        tubeGroupRef.current.position.set(bp[0], bp[1] + 0.015, bp[2]);
        tubeGroupRef.current.rotation.set(0, 0.15, Math.PI / 2);
      }
    }

    if (stopcockRef.current) {
      const targetRot = isOpen ? Math.PI * 0.48 * Math.max(0.45, openVal) : 0;
      stopcockRef.current.rotation.z = THREE.MathUtils.lerp(
        stopcockRef.current.rotation.z,
        targetRot,
        Math.min(1, delta * 9)
      );
    }

    if (liquidColRef.current) {
      const frac = THREE.MathUtils.clamp(burette.volumeMl / Math.max(burette.capacityMl, 1), 0.02, 0.98);
      const colH = frac * 0.33;
      liquidColRef.current.scale.y = frac;
      liquidColRef.current.position.y = 0.28 + colH * 0.5;
      const mat = liquidColRef.current.material as THREE.MeshPhysicalMaterial;
      mat.color.set(extStore.burette?.colorHex ?? burette.colorHex ?? '#dce7ee');
    }

    // Compute live landing height inside target flask below nozzle tip (local y = 0.238)
    const targetId = burette.targetVesselId ?? store.selectedVesselId;
    const targetVessel = store.vessels.find((v) => v.id === targetId);
    const dropSpan = targetVessel
      ? Math.max(
          0.04,
          0.238 +
            buretteYOffset -
            (getTargetLiquidY(targetVessel.kind, targetVessel.capacityMl, targetVessel.volumeMl, targetVessel.position[1]) - sPos[1])
        )
      : 0.135;

    const speed = isOpen ? 1.6 + openVal * 2.8 : 0;
    const pulseActive = mounted && transientSceneState.buretteDropPulse > 0;
    if (pulseActive) {
      transientSceneState.buretteDropPulse = Math.max(0, transientSceneState.buretteDropPulse - delta);
    }

    for (let i = 0; i < DROP_COUNT; i++) {
      const mesh = dropRefs.current[i];
      if (!mesh) continue;
      if (isOpen || (i === 0 && pulseActive)) {
        dropPhaseRef.current[i] = (dropPhaseRef.current[i]! + delta * Math.max(speed, 2.2)) % 1.0;
        const p = dropPhaseRef.current[i]!;
        mesh.position.y = 0.238 - p * p * dropSpan;
        mesh.scale.set(0.85 + p * 0.15, 1.15 + p * 0.45, 0.85 + p * 0.15);
        (mesh.material as THREE.MeshPhysicalMaterial).color.set(
          extStore.burette?.colorHex ?? burette.colorHex ?? '#e2ebf1'
        );
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    // Scale real drop interval smoothly with stopcockOpen (0.45s at 0.25 -> 0.12s at 1.0)
    const emitInterval = THREE.MathUtils.lerp(0.48, 0.12, THREE.MathUtils.clamp(openVal, 0, 1));
    if (isOpen && state.clock.elapsedTime - lastEmitRef.current > emitInterval) {
      lastEmitRef.current = state.clock.elapsedTime;
      if (typeof extStore.dispenseBuretteDrop === 'function') {
        extStore.dispenseBuretteDrop();
      } else if (targetId) {
        store.spawnPlume(targetId, 'diffusion', extStore.burette?.colorHex ?? '#c41e68', [0.02, 0.88, 0.0]);
      }
    }
  });

  const toggleStopcock = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const s = useLabStore.getState();
    const curMode = s.burette.flowMode;
    const nextMode =
      curMode === 'closed' ? 'dropwise' : curMode === 'dropwise' ? 'stream' : 'closed';
    transientSceneState.buretteDropPulse = nextMode !== 'closed' ? 0.45 : 0;
    s.setBurette({
      flowMode: nextMode,
      dropping: nextMode !== 'closed',
      stopcockOpen: nextMode === 'closed' ? 0 : nextMode === 'dropwise' ? 0.35 : 1.0,
    });
  };

  const handleTubePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = new THREE.Vector3();
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      const curX = tubeGroupRef.current?.position.x ?? standPos[0];
      const curZ = tubeGroupRef.current?.position.z ?? standPos[2];
      dragOffsetRef.current.set(curX - hit.x, 0, curZ - hit.z);
    }
  };

  const handleStandPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = new THREE.Vector3();
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      standPointerDownRef.current = true;
      standDragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      const livePos = useLabStore.getState().retortStand.position;
      standDragOffsetRef.current.set(livePos[0] - hit.x, 0, livePos[2] - hit.z);
    }
  };

  const liveRingHeight =
    typeof (retortStand as unknown as { ringHeight?: number }).ringHeight === 'number'
      ? THREE.MathUtils.clamp((retortStand as unknown as { ringHeight: number }).ringHeight, 0.145, 0.34)
      : STAND_RING_HEIGHT_OFFSET;
  const buretteClampOffset = hasStandVessel ? Math.max(0.14, liveRingHeight - 0.055) : 0;
  const stepRingHeight = (deltaM: number) => {
    const ext = getExtendedStore();
    const next = THREE.MathUtils.clamp(liveRingHeight + deltaM, 0.145, 0.34);
    ext.setRetortStandHeight?.(next);
  };

  return (
    <group>
      {/* Movable Heavy Retort Stand (drag base or rod to move entire connected rig!) */}
      <group
        ref={standGroupRef}
        position={standPos}
        onPointerDown={handleStandPointerDown}
        onClick={(e) => e.stopPropagation()}
        onPointerOver={(e) => {
          e.stopPropagation();
          setStandHovered(true);
        }}
        onPointerOut={() => setStandHovered(false)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const p = useLabStore.getState().retortStand.position;
          safeFocusCameraOnPoint([p[0], p[1] + 0.34, p[2]], 'Retort Stand Rig', 0.78);
        }}
      >
        <mesh position={[0, 0.008, -0.175]} castShadow receiveShadow>
          <boxGeometry args={[0.16, 0.016, 0.11]} />
          <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.55} />
        </mesh>
        <mesh position={[0, 0.39, -0.205]} castShadow>
          <cylinderGeometry args={[0.0072, 0.0072, 0.78, 16]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.45} metalness={0.55} />
        </mesh>
        {/* Main Support Ring + Ceramic-Center Wire Gauze at adjustable ringHeight (0.145..0.340 m) */}
        {hasMainRingObject && (
          <group ref={ringGroupRef} position={[0, liveRingHeight, 0]}>
            <mesh position={[0, -0.004, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.072, 0.0045, 8, 28]} />
              <meshStandardMaterial color="#475569" roughness={0.48} metalness={0.68} />
            </mesh>
            <mesh position={[0, -0.001, 0]}>
              <boxGeometry args={[0.138, 0.003, 0.138]} />
              <meshStandardMaterial color="#64748b" roughness={0.72} metalness={0.45} />
            </mesh>
            <mesh position={[0, 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.048, 22]} />
              <meshStandardMaterial color="#d6d3cb" roughness={0.92} />
            </mesh>
            {/* Bosshead & rod arm attaching ring back to stand rod — drag bosshead vertically to raise/lower! */}
            <mesh position={[0, -0.004, -0.138]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.005, 0.005, 0.135, 10]} />
              <meshStandardMaterial color="#8090a3" roughness={0.48} metalness={0.55} />
            </mesh>
            <mesh
              position={[0, -0.004, -0.205]}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                ringDraggingRef.current = true;
                ringDragStartYRef.current = e.nativeEvent.clientY;
                ringStartHeightRef.current = liveRingHeight;
                transientSceneState.orbitLockedByDrag = true;
                gl.domElement.style.cursor = 'ns-resize';
              }}
            >
              <boxGeometry args={[0.032, 0.032, 0.032]} />
              <meshStandardMaterial color="#38bdf8" roughness={0.45} metalness={0.52} />
            </mesh>
          </group>
        )}
        {/* Secondary Utility Clamp Arms for each additional attached bench item */}
        {retortStand.mountedBenchItemIds.map((mid, idx) => {
          const clampY = 0.24 + idx * 0.08;
          return (
            <group key={mid} position={[0, clampY, 0]}>
              <mesh position={[0, 0, -0.205]}>
                <boxGeometry args={[0.022, 0.022, 0.022]} />
                <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.6} />
              </mesh>
              <mesh position={[0.0475, 0, -0.102]} rotation={[0, -0.43, Math.PI / 2]}>
                <cylinderGeometry args={[0.0038, 0.0038, 0.225, 8]} />
                <meshStandardMaterial color="#8c9aab" roughness={0.46} metalness={0.58} />
              </mesh>
              <mesh position={[0.095, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.018, 0.0028, 6, 16]} />
                <meshStandardMaterial color="#38bdf8" roughness={0.46} metalness={0.25} />
              </mesh>
            </group>
          );
        })}
        {/* Upper Burette Clamp Arm (lifts cleanly above mounted vessel!) */}
        <mesh position={[0, 0.48 + buretteClampOffset, -0.102]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.0055, 0.0055, 0.21, 12]} />
          <meshStandardMaterial color="#8090a3" roughness={0.48} metalness={0.52} />
        </mesh>
        <mesh position={[0, 0.48 + buretteClampOffset, -0.205]}>
          <boxGeometry args={[0.028, 0.032, 0.028]} />
          <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.6} />
        </mesh>
        <mesh position={[0, 0.48 + buretteClampOffset, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[hasStandVessel ? 0.022 : 0.013, 0.0032, 8, 20]} />
          <meshStandardMaterial color="#38bdf8" roughness={0.48} metalness={0.2} />
        </mesh>

        {/* Interactive Stand Rig 3D Control Toolbar (compact pill on hover; full toolbar ONLY when selected) */}
        {(standHovered || isStandSelected) && (
          <Html
            position={[0, 0.82, -0.16]}
            center
            zIndexRange={[isStandSelected ? 9 : 2, 0]}
            style={{ pointerEvents: 'none' }}
          >
            {!isStandSelected ? (
              <div className="whitespace-nowrap rounded border border-cyan-400/45 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-cyan-100 backdrop-blur-sm">
                Retort Stand · {(liveRingHeight * 100).toFixed(1)} cm
                {connectedCount > 0 ? ` (${connectedCount})` : ''} · Click for controls
              </div>
            ) : (
              <div
                role="toolbar"
                aria-label="Retort Stand controls"
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-cyan-400/50 bg-slate-950/92 px-2 py-1 text-[9px] font-medium text-cyan-100 shadow-lg backdrop-blur-md"
              >
                <span>
                  Stand {(liveRingHeight * 100).toFixed(1)} cm
                  {connectedCount > 0 ? ` (${connectedCount})` : ''}
                </span>
                <button
                  type="button"
                  title="Raise Ring (+1.5 cm)"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepRingHeight(0.015);
                  }}
                  className="rounded bg-sky-500/25 px-1 font-bold text-sky-200 hover:bg-sky-500/45"
                >
                  ▲
                </button>
                <button
                  type="button"
                  title="Lower Ring (-1.5 cm)"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepRingHeight(-0.015);
                  }}
                  className="rounded bg-sky-500/25 px-1 font-bold text-sky-200 hover:bg-sky-500/45"
                >
                  ▼
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const s = useLabStore.getState();
                    const v =
                      s.vessels.find(
                        (x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered
                      ) ?? s.vessels.find((x) => !x.shattered);
                    if (v) s.mountVesselOnStand(s.retortStand.mountedVesselId === v.id ? null : v.id);
                  }}
                  className="rounded bg-cyan-500/25 px-1.5 font-semibold text-cyan-200 hover:bg-cyan-500/45"
                >
                  {hasStandVessel ? 'Unclamp' : 'Clamp Vessel'}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().placeBurnerUnderStand();
                  }}
                  className="rounded bg-orange-500/25 px-1 font-semibold text-orange-200 hover:bg-orange-500/45"
                >
                  Burner
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().placeLighterUnderStand();
                  }}
                  className="rounded bg-amber-500/25 px-1 font-semibold text-amber-200 hover:bg-amber-500/45"
                >
                  Lighter
                </button>
                {retortStand.underStandHeat !== 'none' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().removeHeatUnderStand();
                    }}
                    className="rounded bg-slate-700/80 px-1 text-slate-200 hover:bg-slate-600"
                  >
                    Clear Heat
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().selectEquipment(null);
                  }}
                  className="rounded px-1 text-[10px] text-slate-400 hover:text-slate-100"
                >
                  ✕
                </button>
              </div>
            )}
          </Html>
        )}
      </group>

      {/* Grabbable Long Burette Tube (50 mL) */}
      {buretteVisible && (
        <group
          ref={tubeGroupRef}
          position={standPos}
          onPointerDown={handleTubePointerDown}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            const p = tubeGroupRef.current?.position ?? unmountedPosRef.current;
            safeFocusCameraOnPoint([p.x, p.y + (buretteMounted ? 0.36 : 0.04), p.z], '50 mL Burette', 0.56);
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
        >
          {/* Borosilicate 50 mL Burette Tube */}
          <mesh position={[0, 0.455, 0]}>
            <cylinderGeometry args={[0.011, 0.011, 0.36, 18]} />
            <meshPhysicalMaterial
              color="#f4f7fa"
              transparent
              opacity={0.16}
              roughness={0.12}
              ior={1.47}
              clearcoat={0.15}
              clearcoatRoughness={0.18}
              envMapIntensity={0.32}
              depthWrite={false}
            />
          </mesh>
          {/* Printed Class A 0–50 mL graduation scale along burette tube */}
          <mesh position={[0, 0.445, 0]} rotation={[0, Math.PI, 0]} renderOrder={5}>
            <cylinderGeometry args={[0.0114, 0.0114, 0.33, 20, 1, true]} />
            <meshBasicMaterial
              map={scaleTex}
              transparent
              opacity={0.92}
              depthWrite={false}
              side={THREE.FrontSide}
            />
          </mesh>
          {/* Liquid titrant column colored by loaded reagent */}
          <mesh ref={liquidColRef} position={[0, 0.44, 0]}>
            <cylinderGeometry args={[0.0085, 0.0085, 0.33, 14]} />
            <meshPhysicalMaterial
              color={buretteColorHex}
              transparent
              opacity={0.62}
              roughness={0.22}
              depthWrite={false}
            />
          </mesh>

          {/* Glass taper nozzle tip */}
          <mesh position={[0, 0.256, 0]}>
            <cylinderGeometry args={[0.009, 0.0024, 0.036, 14]} />
            <meshPhysicalMaterial color="#f4f7fa" transparent opacity={0.24} roughness={0.14} />
          </mesh>

          {/* Rotatable PTFE Stopcock */}
          <group
            ref={stopcockRef}
            position={[0, 0.268, 0]}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleStopcock}
          >
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.006, 0.006, 0.038, 12]} />
              <meshStandardMaterial color="#e8edf2" roughness={0.45} />
            </mesh>
            <mesh position={[0.022, 0, 0]}>
              <boxGeometry args={[0.006, 0.036, 0.012]} />
              <meshStandardMaterial color="#36628a" roughness={0.42} metalness={0.2} />
            </mesh>
          </group>

          {/* Falling 0.05 mL droplets */}
          {Array.from({ length: DROP_COUNT }).map((_, i) => (
            <mesh
              key={i}
              ref={(el) => {
                dropRefs.current[i] = el;
              }}
              position={[0, 0.23, 0]}
              visible={false}
            >
              <sphereGeometry args={[0.0036, 10, 10]} />
              <meshPhysicalMaterial
                color={buretteColorHex}
                transparent
                opacity={0.72}
                roughness={0.2}
                clearcoat={0.15}
              />
            </mesh>
          ))}

          {/* Rich 3D Burette Control Toolbar directly on the Burette (compact pill on hover; full toolbar ONLY when selected) */}
          {(hovered || isBuretteSelected) && (
            <Html
              position={[0, 0.66, 0]}
              center
              zIndexRange={[isBuretteSelected ? 9 : 2, 0]}
              style={{ pointerEvents: 'none' }}
            >
              {!isBuretteSelected ? (
                <div className="whitespace-nowrap rounded border border-sky-400/45 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-sky-100 backdrop-blur-sm">
                  50 mL Burette · {buretteVolumeMl.toFixed(1)} mL · Click for controls
                </div>
              ) : (
                <div
                  role="toolbar"
                  aria-label="50 mL Burette controls"
                  style={{ pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="flex flex-col gap-1 rounded-lg border border-sky-400/55 bg-slate-950/92 px-2.5 py-1.5 text-[9.5px] font-medium text-sky-100 shadow-xl backdrop-blur-md"
                >
                  <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                    <span className="font-semibold">
                      {buretteReagentName} · {buretteVolumeMl.toFixed(1)}/50 mL
                      {buretteDeliveredMl > 0 ? ` (Deliv: ${buretteDeliveredMl.toFixed(2)})` : ''}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const ext = useLabStore.getState() as unknown as ExtendedBuretteSlice;
                          const nextMounted = !(ext.burette?.mountedOnStand ?? true);
                          const livePos = useLabStore.getState().retortStand.position;
                          ext.setBuretteMounted?.(
                            nextMounted,
                            nextMounted ? livePos : [livePos[0] + 0.28, BENCH_TOP_Y, livePos[2] + 0.2]
                          );
                        }}
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[8.5px] text-slate-200 hover:bg-slate-700"
                      >
                        {buretteMounted ? 'Off Stand' : 'On Stand'}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          useLabStore.getState().selectEquipment(null);
                        }}
                        className="rounded px-1 text-[10px] text-slate-400 hover:text-slate-100"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={toggleStopcock}
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                        buretteFlowMode === 'closed'
                          ? 'bg-emerald-500/30 text-emerald-100 hover:bg-emerald-500/45'
                          : buretteFlowMode === 'dropwise'
                            ? 'bg-amber-500/35 text-amber-100 hover:bg-amber-500/50'
                            : 'bg-rose-500/35 text-rose-100 hover:bg-rose-500/50'
                      }`}
                    >
                      {buretteFlowMode === 'closed'
                        ? '▶ Dropwise'
                        : buretteFlowMode === 'dropwise'
                          ? '▶▶ Stream'
                          : '⏹ Close'}
                    </button>
                    {([0.05, 1, 5] as const).map((ml) => (
                      <button
                        key={ml}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          transientSceneState.buretteDropPulse = 0.45;
                          useLabStore.getState().dispenseBuretteDrop(ml);
                        }}
                        className="rounded bg-cyan-500/25 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold text-cyan-200 hover:bg-cyan-500/40"
                      >
                        {ml === 0.05 ? '+Drop' : `+${ml}mL`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        useLabStore.getState().refillBurette();
                      }}
                      className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold text-sky-200 hover:bg-sky-500/40"
                    >
                      Refill
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        useTelemetryStore.getState().setPreferredTab('titration');
                        useLabStore.getState().setTelemetryOpen(true);
                      }}
                      className="rounded bg-violet-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold text-violet-200 hover:bg-violet-500/40"
                    >
                      Plot pH
                    </button>
                  </div>
                  <div className="flex items-center gap-1 whitespace-nowrap">
                    <span className="text-[8.5px] text-slate-400">Load:</span>
                    {([
                      ['NaOH', 'naoh', '#e0f2fe'],
                      ['HCl', 'hcl', '#fef3c7'],
                      ['KMnO₄', 'kmno4', '#7e22ce'],
                      ['AgNO₃', 'agno3', '#e2e8f0'],
                    ] as const).map(([lbl, rid, hex]) => (
                      <button
                        key={rid}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          useLabStore.getState().fillBurette(rid, 50, lbl, hex);
                        }}
                        className="rounded bg-slate-800 px-1 py-0.5 text-[8.5px] text-slate-200 hover:bg-slate-700"
                      >
                        {lbl}
                      </button>
                    ))}
                    <span className="ml-0.5 text-[8.5px] text-slate-500">|</span>
                    {([0.1, 0.2, 0.5] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const s = useLabStore.getState();
                          s.refillBurette(s.burette.reagentId, m);
                        }}
                        className={`rounded px-1 py-0.5 font-mono text-[8.5px] ${
                          Math.abs(buretteMolarity - m) < 0.01
                            ? 'bg-amber-500/35 text-amber-100'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {m}M
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Html>
          )}
        </group>
      )}
    </group>
  );
}
