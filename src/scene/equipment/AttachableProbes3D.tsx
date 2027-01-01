import { useEffect, useMemo, useRef, useState } from 'react';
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

// Thermometer calibrated geometry constants (meters, local Y)
const BULB_CENTER_Y = -0.042;
const BULB_NECK_Y = -0.032;
const SCALE_Y_BOTTOM = -0.022; // 0 °C tick
const SCALE_Y_TOP = 0.108;     // 120 °C tick
const SCALE_SPAN_Y = SCALE_Y_TOP - SCALE_Y_BOTTOM; // 0.130 m
const STEM_HEIGHT = 0.168;
const STEM_CENTER_Y = 0.048;

function createThermometerScaleTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Crisp white enamel backing strip
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, w, h);

    // Subtle side edge border
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    ctx.strokeStyle = '#0f172a';
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, monospace';

    // Map 0..120 °C across texture height (bottom -> top)
    const padPx = 18;
    const usableH = h - padPx * 2;
    for (let temp = 0; temp <= 120; temp += 2) {
      const frac = temp / 120;
      const py = h - padPx - frac * usableH;
      const isMajor = temp % 20 === 0;
      const isMed = temp % 10 === 0;
      ctx.lineWidth = isMajor ? 2.5 : isMed ? 1.6 : 0.9;
      const tickLen = isMajor ? 20 : isMed ? 14 : 8;
      ctx.beginPath();
      ctx.moveTo(w - 2, py);
      ctx.lineTo(w - 2 - tickLen, py);
      ctx.stroke();

      if (isMajor) {
        ctx.fillText(`${temp}`, 4, py);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

type ThermMedium = 'liquid' | 'vapor' | 'flame' | 'air';

interface ExtendedProbeState {
  probes?: {
    thermometer?: boolean;
    ph?: boolean;
    pressure?: boolean;
    conductivity?: boolean;
    thermometerPos?: [number, number, number];
    thermometerVesselId?: string | null;
    thermometerImmersed?: boolean;
    thermometerTempK?: number;
    thermometerMedium?: ThermMedium;
  };
  moveThermometer?: (pos: [number, number, number], attachedVesselId: string | null) => void;
}

export function AttachableProbes3D() {
  const { camera, raycaster, gl } = useThree();
  const [thermHovered, setThermHovered] = useState(false);
  const isThermSelected = useLabStore((s) => s.selectedEquipment === 'thermometer');

  const attachedRootRef = useRef<THREE.Group>(null);
  const phGroupRef = useRef<THREE.Group>(null);
  const pressGroupRef = useRef<THREE.Group>(null);
  const pressNeedleRef = useRef<THREE.Mesh>(null);
  const condGroupRef = useRef<THREE.Group>(null);

  const thermRootRef = useRef<THREE.Group>(null);
  const thermColumnRef = useRef<THREE.Mesh>(null);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const dragStartPxRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.12, BENCH_TOP_Y, 0.34));
  const targetWorldPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.12, BENCH_TOP_Y + 0.012, 0.34));
  const localVesselIdRef = useRef<string | null>(null);
  const liveTempCRef = useRef(22.0);
  const [badgeTempC, setBadgeTempC] = useState(22.0);
  const [badgeMedium, setBadgeMedium] = useState<ThermMedium>('air');
  const [badgeHasVessel, setBadgeHasVessel] = useState(false);
  const lastBadgeUpdateRef = useRef(0);

  const thermVisible = useLabStore((s) => {
    const ext = s as unknown as ExtendedProbeState;
    return Boolean(ext.probes?.thermometer);
  });

  const scaleTex = useMemo(() => createThermometerScaleTexture(), []);
  useEffect(() => () => scaleTex.dispose(), [scaleTex]);

  // Global drag listeners with 6px deadzone, pointercancel & blur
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
            kind: 'thermometer',
            id: 'thermometer',
            label: 'Thermometer',
          });
        }
        return;
      }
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

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const store = useLabStore.getState();
    const ext = store as unknown as ExtendedProbeState;
    const probes = getEffectiveProbes();

    // --- 1. Photorealistic Graduated Glass Spirit Thermometer ---
    if (thermRootRef.current) {
      thermRootRef.current.visible = Boolean(ext.probes?.thermometer);
      if (thermRootRef.current.visible) {
        const attachedId = draggingRef.current
          ? null
          : ext.probes?.thermometerVesselId ?? localVesselIdRef.current;
        const attachedVessel = attachedId ? getVesselSnapshotOrLive(attachedId) : undefined;
        const immersedFlag = ext.probes?.thermometerImmersed ?? true;
        const liveMedium: ThermMedium =
          ext.probes?.thermometerMedium ??
          (attachedVessel && !attachedVessel.shattered
            ? immersedFlag && attachedVessel.volumeMl >= 15
              ? 'liquid'
              : 'vapor'
            : 'air');

        // Use store's lagged thermometerTempK when available (fallback to ambient 22°C)
        const laggedTempK =
          ext.probes?.thermometerTempK ??
          (attachedVessel && !attachedVessel.shattered && immersedFlag && attachedVessel.volumeMl >= 15
            ? attachedVessel.temperatureK
            : 295.15);
        liveTempCRef.current = THREE.MathUtils.lerp(
          liveTempCRef.current,
          laggedTempK - 273.15,
          Math.min(1, dt * 8)
        );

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

            // Dipped into liquid vs lifted into air/vapor above meniscus
            const desiredBulbY =
              immersedFlag && attachedVessel.volumeMl >= 15
                ? Math.max(liqBaseY + 0.015, liqTopY - 0.045)
                : liqTopY + 0.036;
            const desiredX = attachedVessel.position[0] - (immersedFlag ? 0.016 : 0.012);
            const desiredY = attachedVessel.position[1] + desiredBulbY - BULB_CENTER_Y;
            const desiredZ = attachedVessel.position[2] + 0.008;

            targetWorldPosRef.current.set(desiredX, desiredY, desiredZ);
            thermRootRef.current.position.lerp(targetWorldPosRef.current, Math.min(1, dt * 8));
            thermRootRef.current.rotation.x = THREE.MathUtils.lerp(thermRootRef.current.rotation.x, 0, Math.min(1, dt * 8));
            thermRootRef.current.rotation.y = THREE.MathUtils.lerp(thermRootRef.current.rotation.y, 0, Math.min(1, dt * 8));
            thermRootRef.current.rotation.z = THREE.MathUtils.lerp(
              thermRootRef.current.rotation.z,
              immersedFlag ? -0.14 : -0.06,
              Math.min(1, dt * 8)
            );
          } else {
            const bp = ext.probes?.thermometerPos ?? [
              localPosRef.current.x,
              localPosRef.current.y,
              localPosRef.current.z,
            ];
            localPosRef.current.set(bp[0], bp[1], bp[2]);
            targetWorldPosRef.current.set(bp[0], bp[1] + 0.012, bp[2]);
            thermRootRef.current.position.lerp(targetWorldPosRef.current, Math.min(1, dt * 10));
            thermRootRef.current.rotation.x = THREE.MathUtils.lerp(thermRootRef.current.rotation.x, 0, Math.min(1, dt * 10));
            thermRootRef.current.rotation.y = THREE.MathUtils.lerp(thermRootRef.current.rotation.y, 0.25, Math.min(1, dt * 10));
            thermRootRef.current.rotation.z = THREE.MathUtils.lerp(thermRootRef.current.rotation.z, Math.PI / 2, Math.min(1, dt * 10));
          }
        }

        // Exact red spirit alcohol column aligned to printed 0..120 °C enamel scale
        if (thermColumnRef.current) {
          const tempFrac = THREE.MathUtils.clamp(liveTempCRef.current / 120, -0.02, 1.06);
          const topY = SCALE_Y_BOTTOM + tempFrac * SCALE_SPAN_Y;
          const colHeight = Math.max(0.006, topY - BULB_NECK_Y);
          thermColumnRef.current.scale.y = colHeight;
          thermColumnRef.current.position.y = BULB_NECK_Y + colHeight * 0.5;
        }

        const t = state.clock.elapsedTime;
        if (t - lastBadgeUpdateRef.current > 0.28) {
          lastBadgeUpdateRef.current = t;
          setBadgeTempC(liveTempCRef.current);
          setBadgeMedium(liveMedium);
          setBadgeHasVessel(Boolean(attachedVessel && !attachedVessel.shattered));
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

  const badgeToneClass =
    badgeMedium === 'liquid'
      ? 'border-emerald-400/50 text-emerald-100'
      : badgeMedium === 'vapor'
        ? 'border-amber-400/50 text-amber-100'
        : badgeMedium === 'flame'
          ? 'border-orange-400/50 text-orange-100'
          : 'border-slate-500/40 text-slate-200';

  const badgeLabel =
    badgeMedium === 'liquid'
      ? 'In Liquid'
      : badgeMedium === 'vapor'
        ? 'Air (Not in liquid)'
        : badgeMedium === 'flame'
          ? 'Hot Air'
          : 'Room Air';

  return (
    <group>
      {/* Photorealistic Graduated Laboratory Spirit Thermometer */}
      <group
        ref={thermRootRef}
        visible={thermVisible}
        position={[-0.12, BENCH_TOP_Y + 0.012, 0.34]}
        onPointerDown={handleThermPointerDown}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const p = thermRootRef.current?.position ?? localPosRef.current;
          safeFocusCameraOnPoint([p.x, p.y + 0.04, p.z], 'Thermometer', 0.38);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setThermHovered(true);
        }}
        onPointerOut={() => setThermHovered(false)}
      >
        {/* Clear borosilicate outer glass stem (IOR 1.47) */}
        <mesh position={[0, STEM_CENTER_Y, 0]}>
          <cylinderGeometry args={[0.0046, 0.0046, STEM_HEIGHT, 14]} />
          <meshPhysicalMaterial
            color="#f4f8fb"
            transparent
            opacity={0.28}
            roughness={0.08}
            ior={1.47}
            clearcoat={0.35}
            depthWrite={false}
          />
        </mesh>
        {/* Crisp white enamel graduated scale backing strip (0..120 °C) */}
        <mesh position={[0, (SCALE_Y_BOTTOM + SCALE_Y_TOP) * 0.5, -0.0008]}>
          <planeGeometry args={[0.0072, SCALE_SPAN_Y + 0.012]} />
          <meshStandardMaterial map={scaleTex} roughness={0.78} side={THREE.DoubleSide} />
        </mesh>
        {/* Elongated glossy crimson spirit bulb */}
        <mesh position={[0, BULB_CENTER_Y, 0]}>
          <capsuleGeometry args={[0.0056, 0.014, 6, 12]} />
          <meshPhysicalMaterial
            color="#b91c1c"
            roughness={0.14}
            clearcoat={0.55}
            metalness={0.02}
          />
        </mesh>
        {/* Thin capillary bore + live red alcohol column aligned to Celsius ticks */}
        <mesh ref={thermColumnRef} position={[0, 0.0, 0.0012]}>
          <cylinderGeometry args={[0.0012, 0.0012, 1.0, 8]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
        {/* Rounded glass top tip + hanging ring loop */}
        <mesh position={[0, STEM_CENTER_Y + STEM_HEIGHT * 0.5, 0]}>
          <sphereGeometry args={[0.0046, 10, 8]} />
          <meshPhysicalMaterial color="#f4f8fb" transparent opacity={0.32} roughness={0.1} />
        </mesh>
        <mesh position={[0, STEM_CENTER_Y + STEM_HEIGHT * 0.5 + 0.006, 0]}>
          <torusGeometry args={[0.0042, 0.0011, 6, 14]} />
          <meshPhysicalMaterial color="#f4f8fb" transparent opacity={0.45} roughness={0.12} />
        </mesh>

        {(thermHovered || badgeHasVessel || isThermSelected) && (
          <Html
            position={[0, 0.165, 0]}
            center
            zIndexRange={[isThermSelected ? 9 : 2, 0]}
            style={{ pointerEvents: 'none' }}
          >
            {!isThermSelected ? (
              <div
                className={`whitespace-nowrap rounded-md border bg-slate-950/88 px-1.5 py-0.5 text-[9px] font-medium shadow backdrop-blur-sm ${badgeToneClass}`}
              >
                {badgeTempC.toFixed(1)} °C · {badgeLabel}
              </div>
            ) : (
              <div
                role="toolbar"
                aria-label="Thermometer controls"
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
                className={`flex items-center gap-1 whitespace-nowrap rounded-md border bg-slate-950/92 px-1.5 py-0.5 text-[9px] font-medium shadow backdrop-blur-sm ${badgeToneClass}`}
              >
                <span>
                  {badgeTempC.toFixed(1)} °C · {badgeLabel}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const s = useLabStore.getState();
                    const v =
                      s.vessels.find((x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered) ??
                      s.vessels.find((x) => !x.shattered);
                    if (v) {
                      s.moveThermometer([v.position[0], v.position[1] + 0.08, v.position[2]], v.id);
                    }
                  }}
                  className="rounded bg-cyan-500/25 px-1 text-cyan-200 hover:bg-cyan-500/40"
                >
                  Dip
                </button>
                {badgeHasVessel && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().setThermometerImmersed(
                        !useLabStore.getState().probes.thermometerImmersed
                      );
                    }}
                    className="rounded bg-slate-800 px-1 text-slate-200 hover:bg-slate-700"
                  >
                    Lift/Submerge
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

      {/* Vessel-attached secondary probes */}
      <group ref={attachedRootRef} visible={false}>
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
