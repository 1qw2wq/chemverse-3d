import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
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
const STAND_POS: [number, number, number] = [-0.36, BENCH_TOP_Y, 0.14];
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
  const buretteVolumeMl = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return ext.burette?.volumeMl ?? 48.5;
  });
  const hasStandVessel = useLabStore((s) => {
    const ext = s as unknown as ExtendedBuretteSlice;
    return (ext.standMountedVesselId ?? null) !== null;
  });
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
      const p = unmountedPosRef.current;
      const distToStand = Math.hypot(p.x - STAND_POS[0], p.z - STAND_POS[2]);
      const ext = useLabStore.getState() as unknown as ExtendedBuretteSlice;
      if (distToStand <= 0.14) {
        ext.setBuretteMounted?.(true, STAND_POS);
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

  useFrame((state, delta) => {
    const store = useLabStore.getState();
    const extStore = store as unknown as ExtendedBuretteSlice;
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
        tubeGroupRef.current.position.set(STAND_POS[0], STAND_POS[1], STAND_POS[2]);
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
          0.238 - (getTargetLiquidY(targetVessel.kind, targetVessel.capacityMl, targetVessel.volumeMl, targetVessel.position[1]) - STAND_POS[1])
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
    const burette = getEffectiveBurette();
    const next = !(burette.dropping || burette.stopcockOpen > 0.05);
    transientSceneState.buretteDropPulse = 0.45;
    getExtendedStore().setBurette?.({ dropping: next, stopcockOpen: next ? 0.5 : 0 });
  };

  const handleTubePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = new THREE.Vector3();
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragStartPxRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
      const curX = tubeGroupRef.current?.position.x ?? STAND_POS[0];
      const curZ = tubeGroupRef.current?.position.z ?? STAND_POS[2];
      dragOffsetRef.current.set(curX - hit.x, 0, curZ - hit.z);
    }
  };

  return (
    <group>
      {/* Heavy Retort Stand (fixed at [-0.36, BENCH_TOP_Y, 0.14]) */}
      <group
        position={STAND_POS}
        onDoubleClick={(e) => {
          e.stopPropagation();
          safeFocusCameraOnPoint([STAND_POS[0], STAND_POS[1] + 0.34, STAND_POS[2]], 'Retort Stand', 0.72);
        }}
      >
        <mesh position={[0, 0.008, -0.175]} castShadow receiveShadow>
          <boxGeometry args={[0.16, 0.016, 0.11]} />
          <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.55} />
        </mesh>
        <mesh position={[0, 0.36, -0.205]} castShadow>
          <cylinderGeometry args={[0.007, 0.007, 0.71, 16]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.45} metalness={0.55} />
        </mesh>
        <mesh position={[0, 0.48, -0.102]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.0055, 0.0055, 0.21, 12]} />
          <meshStandardMaterial color="#8090a3" roughness={0.48} metalness={0.52} />
        </mesh>
        <mesh position={[0, 0.48, -0.205]}>
          <boxGeometry args={[0.028, 0.032, 0.028]} />
          <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.6} />
        </mesh>
        {/* Clamp jaws (empty ring when vessel/burette is taken off) */}
        <mesh position={[0, 0.48, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[hasStandVessel ? 0.028 : 0.013, 0.0032, 8, 20]} />
          <meshStandardMaterial color="#38bdf8" roughness={0.48} metalness={0.2} />
        </mesh>
      </group>

      {/* Grabbable Long Burette Tube (50 mL) */}
      {buretteVisible && (
        <group
          ref={tubeGroupRef}
          position={STAND_POS}
          onPointerDown={handleTubePointerDown}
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
          <group ref={stopcockRef} position={[0, 0.268, 0]} onClick={toggleStopcock}>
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

          {/* Interactive hover pill with reagent name, Drop, and On/Off Stand toggle */}
          {hovered && (
            <Html position={[0, 0.65, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
              <div className="flex items-center gap-1 whitespace-nowrap rounded border border-sky-400/40 bg-slate-950/88 px-1.5 py-0.5 text-[9px] font-medium text-sky-100 shadow-md backdrop-blur-sm">
                <span>
                  {buretteReagentName} ({buretteVolumeMl.toFixed(1)} mL)
                </span>
                <button
                  type="button"
                  style={{ pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    transientSceneState.buretteDropPulse = 0.45;
                    const ext = useLabStore.getState() as unknown as ExtendedBuretteSlice;
                    ext.dispenseBuretteDrop?.();
                  }}
                  className="rounded bg-cyan-500/25 px-1 font-semibold text-cyan-200 hover:bg-cyan-500/45"
                >
                  Drop
                </button>
                <button
                  type="button"
                  style={{ pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    const ext = useLabStore.getState() as unknown as ExtendedBuretteSlice;
                    const nextMounted = !(ext.burette?.mountedOnStand ?? true);
                    ext.setBuretteMounted?.(
                      nextMounted,
                      nextMounted ? STAND_POS : [-0.08, BENCH_TOP_Y, 0.34]
                    );
                  }}
                  className="rounded bg-slate-700/80 px-1 text-slate-200 hover:bg-slate-600"
                >
                  {buretteMounted ? 'Off Stand' : 'On Stand'}
                </button>
              </div>
            </Html>
          )}
        </group>
      )}
    </group>
  );
}
