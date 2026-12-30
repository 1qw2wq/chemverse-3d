import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  getEffectiveProbes,
  getVesselSnapshotOrLive,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';

const SPEC_CACHE: Record<string, { height: number; liquidBaseY: number; liquidMaxY: number }> = {};

function getVesselDims(kind: string) {
  if (!SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    SPEC_CACHE[kind] = {
      height: s.height,
      liquidBaseY: s.liquidBaseY,
      liquidMaxY: s.liquidMaxY,
    };
  }
  return SPEC_CACHE[kind]!;
}

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

interface ExtendedProbeState {
  probes?: {
    thermometer?: boolean;
    ph?: boolean;
    pressure?: boolean;
    conductivity?: boolean;
    thermometerPos?: [number, number, number];
    thermometerVesselId?: string | null;
  };
  moveThermometer?: (pos: [number, number, number], attachedVesselId: string | null) => void;
}

export function AttachableProbes3D() {
  const { camera, raycaster, gl } = useThree();
  const [thermHovered, setThermHovered] = useState(false);

  const attachedRootRef = useRef<THREE.Group>(null);
  const phGroupRef = useRef<THREE.Group>(null);
  const pressGroupRef = useRef<THREE.Group>(null);
  const pressNeedleRef = useRef<THREE.Mesh>(null);
  const condGroupRef = useRef<THREE.Group>(null);

  // Independently grabbable 3D thermometer
  const thermRootRef = useRef<THREE.Group>(null);
  const thermColumnRef = useRef<THREE.Mesh>(null);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.12, BENCH_TOP_Y, 0.34));
  const localVesselIdRef = useRef<string | null>(null);
  const liveTempCRef = useRef(22.0);
  const [badgeTempC, setBadgeTempC] = useState(22.0);
  const [badgeAttached, setBadgeAttached] = useState(false);
  const lastBadgeUpdateRef = useRef(0);

  const thermVisible = useLabStore((s) => {
    const ext = s as unknown as ExtendedProbeState;
    return Boolean(ext.probes?.thermometer);
  });

  // Global drag listeners with 6px deadzone, pointercancel & blur
  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) return;
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (!commit) return;

      const store = useLabStore.getState();
      const p = localPosRef.current;
      let nearestId: string | null = null;
      let nearestDist = 0.13;
      let snapPos: [number, number, number] = [p.x, BENCH_TOP_Y, p.z];
      for (let i = 0; i < store.vessels.length; i++) {
        const v = store.vessels[i]!;
        if (v.shattered) continue;
        const d = Math.hypot(v.position[0] - p.x, v.position[2] - p.z);
        if (d <= nearestDist) {
          nearestDist = d;
          nearestId = v.id;
          snapPos = [v.position[0], v.position[1], v.position[2]];
        }
      }
      localVesselIdRef.current = nearestId;
      localPosRef.current.set(...snapPos);
      const ext = store as unknown as ExtendedProbeState;
      if (typeof ext.moveThermometer === 'function') {
        ext.moveThermometer(snapPos, nearestId);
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
        localPosRef.current.set(x, BENCH_TOP_Y, z);
        if (thermRootRef.current) {
          thermRootRef.current.position.set(x, BENCH_TOP_Y + 0.08, z);
          thermRootRef.current.rotation.set(0, 0, 0);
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

  useFrame((state) => {
    const store = useLabStore.getState();
    const ext = store as unknown as ExtendedProbeState;
    const probes = getEffectiveProbes();

    // --- 1. Independently Grabbable 3D Thermometer ---
    if (thermRootRef.current) {
      thermRootRef.current.visible = Boolean(ext.probes?.thermometer);
      if (thermRootRef.current.visible) {
        const attachedId = draggingRef.current
          ? null
          : ext.probes?.thermometerVesselId ?? localVesselIdRef.current;
        const attachedVessel = attachedId ? getVesselSnapshotOrLive(attachedId) : undefined;

        if (!draggingRef.current) {
          if (attachedVessel && !attachedVessel.shattered) {
            const dims = getVesselDims(attachedVessel.kind);
            const vScale = getVesselScale(attachedVessel.capacityMl);
            const liqBaseY = dims.liquidBaseY * vScale;
            const fillFrac = THREE.MathUtils.clamp(
              attachedVessel.volumeMl / Math.max(attachedVessel.capacityMl, 1),
              0.04,
              0.96
            );
            const liqTopY = THREE.MathUtils.lerp(dims.liquidBaseY, dims.liquidMaxY, fillFrac) * vScale;
            // Submerge the red bulb (local y = -0.038) cleanly inside the liquid
            const targetBulbY = Math.max(liqBaseY + 0.012, liqTopY - 0.042);
            thermRootRef.current.position.set(
              attachedVessel.position[0] - 0.016,
              attachedVessel.position[1] + targetBulbY + 0.038,
              attachedVessel.position[2] + 0.008
            );
            thermRootRef.current.rotation.set(0, 0, -0.14);
            liveTempCRef.current = attachedVessel.temperatureK - 273.15;
          } else {
            const bp = ext.probes?.thermometerPos ?? [localPosRef.current.x, localPosRef.current.y, localPosRef.current.z];
            localPosRef.current.set(bp[0], bp[1], bp[2]);
            // Rest cleanly flat on the benchtop when detached
            thermRootRef.current.position.set(bp[0], bp[1] + 0.012, bp[2]);
            thermRootRef.current.rotation.set(0, 0.25, Math.PI / 2);
            liveTempCRef.current = 22.0;
          }
        }

        if (thermColumnRef.current) {
          const tempNorm = THREE.MathUtils.clamp((liveTempCRef.current + 13) / 140, 0.08, 1.0);
          thermColumnRef.current.scale.y = tempNorm;
          thermColumnRef.current.position.y = -0.02 + tempNorm * 0.068;
        }

        const t = state.clock.elapsedTime;
        if (t - lastBadgeUpdateRef.current > 0.35) {
          lastBadgeUpdateRef.current = t;
          setBadgeTempC(liveTempCRef.current);
          setBadgeAttached(Boolean(attachedVessel && !attachedVessel.shattered));
        }
      }
    }

    // --- 2. Vessel-attached secondary probes (pH, Pressure, Conductivity) ---
    const vesselId = probes.vesselId;
    const v = vesselId ? getVesselSnapshotOrLive(vesselId) : undefined;
    if (!attachedRootRef.current || !v || v.shattered) {
      if (attachedRootRef.current) attachedRootRef.current.visible = false;
      return;
    }

    attachedRootRef.current.visible = true;
    const h = getVesselDims(v.kind).height * getVesselScale(v.capacityMl);
    attachedRootRef.current.position.set(v.position[0], v.position[1], v.position[2]);

    if (phGroupRef.current) {
      phGroupRef.current.visible = probes.ph;
      phGroupRef.current.position.set(0.014, h - 0.035, -0.008);
    }

    if (pressGroupRef.current) {
      pressGroupRef.current.visible = probes.pressure || v.pressurePa > 130000;
      pressGroupRef.current.position.set(0.0, h + 0.036, 0.0);
      if (pressNeedleRef.current) {
        const atm = v.pressurePa / 101325;
        const angle = THREE.MathUtils.clamp((atm - 1.0) * 1.1, -0.8, 2.1);
        pressNeedleRef.current.rotation.z = -angle;
      }
    }

    if (condGroupRef.current) {
      condGroupRef.current.visible = probes.conductivity;
      condGroupRef.current.position.set(0.0, h - 0.03, 0.016);
    }
  });

  const handleThermPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = new THREE.Vector3();
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      const curX = thermRootRef.current?.position.x ?? localPosRef.current.x;
      const curZ = thermRootRef.current?.position.z ?? localPosRef.current.z;
      dragOffsetRef.current.set(curX - hit.x, 0, curZ - hit.z);
    }
  };

  return (
    <group>
      {/* Independently Grabbable Glass Alcohol Thermometer */}
      <group
        ref={thermRootRef}
        visible={thermVisible}
        position={[-0.12, BENCH_TOP_Y + 0.012, 0.34]}
        onPointerDown={handleThermPointerDown}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const p = thermRootRef.current?.position ?? localPosRef.current;
          safeFocusCameraOnPoint([p.x, p.y + 0.04, p.z], 'Thermometer', 0.42);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setThermHovered(true);
        }}
        onPointerOut={() => setThermHovered(false)}
      >
        <mesh position={[0, 0.045, 0]}>
          <cylinderGeometry args={[0.0042, 0.0042, 0.165, 10]} />
          <meshPhysicalMaterial color="#eef2f6" transparent opacity={0.34} roughness={0.14} />
        </mesh>
        {/* Red bulb */}
        <mesh position={[0, -0.038, 0]}>
          <sphereGeometry args={[0.0064, 10, 10]} />
          <meshStandardMaterial color="#b91c1c" roughness={0.32} />
        </mesh>
        {/* Rising alcohol column */}
        <mesh ref={thermColumnRef} position={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.0018, 0.0018, 0.13, 8]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
        {/* Top eyelet cap */}
        <mesh position={[0, 0.129, 0]}>
          <cylinderGeometry args={[0.0048, 0.0044, 0.008, 10]} />
          <meshStandardMaterial color="#dc2626" roughness={0.5} />
        </mesh>
        {(thermHovered || badgeAttached) && (
          <Html position={[0, 0.145, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
            <div className="whitespace-nowrap rounded border border-rose-400/40 bg-slate-950/85 px-1.5 py-0.5 text-[9px] font-medium text-rose-100 shadow backdrop-blur-sm">
              {badgeAttached ? 'In Liquid' : 'Thermometer'} · {badgeTempC.toFixed(1)}°C
            </div>
          </Html>
        )}
      </group>

      {/* Vessel-attached secondary probes */}
      <group ref={attachedRootRef} visible={false}>
        {/* pH Glass Electrode */}
        <group ref={phGroupRef}>
          <mesh position={[0, 0.045, 0]}>
            <cylinderGeometry args={[0.0046, 0.0046, 0.16, 12]} />
            <meshStandardMaterial color="#1e40af" roughness={0.45} metalness={0.28} />
          </mesh>
          <mesh position={[0, 0.128, 0]}>
            <cylinderGeometry args={[0.006, 0.0052, 0.024, 12]} />
            <meshStandardMaterial color="#38bdf8" roughness={0.4} />
          </mesh>
          <mesh position={[0, -0.038, 0]}>
            <sphereGeometry args={[0.0048, 10, 10]} />
            <meshPhysicalMaterial color="#93c5fd" transparent opacity={0.55} roughness={0.14} />
          </mesh>
        </group>

        {/* Bourdon Dial Pressure Gauge */}
        <group ref={pressGroupRef} visible={false}>
          <mesh position={[0, -0.022, 0]}>
            <cylinderGeometry args={[0.004, 0.004, 0.045, 10]} />
            <meshStandardMaterial color="#9c7e3b" roughness={0.44} metalness={0.6} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.024, 0.024, 0.012, 20]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.6} />
          </mesh>
          <mesh position={[0, 0, 0.0065]}>
            <circleGeometry args={[0.02, 20]} />
            <meshBasicMaterial color="#e8edf2" />
          </mesh>
          <mesh ref={pressNeedleRef} position={[0, 0, 0.0072]}>
            <boxGeometry args={[0.0022, 0.016, 0.001]} />
            <meshBasicMaterial color="#b91c1c" />
          </mesh>
        </group>

        {/* Conductivity Probe */}
        <group ref={condGroupRef} visible={false}>
          <mesh position={[0, 0.04, 0]}>
            <cylinderGeometry args={[0.0042, 0.0042, 0.145, 10]} />
            <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.45} />
          </mesh>
          <mesh position={[0, 0.114, 0]}>
            <cylinderGeometry args={[0.0056, 0.0056, 0.018, 10]} />
            <meshStandardMaterial color="#10b981" roughness={0.4} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
