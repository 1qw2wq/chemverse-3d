import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, FUME_HOOD_FLOOR_Y, useLabStore } from '@/store/labStore';
import { createLabFlameMaterial } from './flameShader';
import {
  getEffectiveRingHeight,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

interface ExtendedLighterSlice {
  lighter?: {
    enabled?: boolean;
    targetVesselId?: string | null;
    flamePower?: number;
  };
  setLighter?: (patch: { enabled?: boolean; targetVesselId?: string | null; flamePower?: number }) => void;
}

const FLAME_PLANE_ANGLES = [0, Math.PI / 3, (Math.PI * 2) / 3];
const LIGHTER_FLAME_H = 0.056;
const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

/**
 * Portable 3D Lab Piezo Lighter / Pocket Torch positioned beneath the
 * target vessel or upright beneath the Retort Stand ring.
 * Clickable to toggle flame, draggable on bench, GLSL turbulent flame.
 */
export function LabLighter3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore((s) => s.selectedEquipment === 'lighter');
  const lighterState = useLabStore((s) => s.lighter);
  const enabled = useLabStore((s) =>
    Boolean(
      (s as unknown as ExtendedLighterSlice).lighter?.enabled ||
        s.retortStand.underStandHeat === 'lighter' ||
        s.selectedEquipment === 'lighter'
    )
  );
  const targetVesselId = useLabStore(
    (s) => (s as unknown as ExtendedLighterSlice).lighter?.targetVesselId ?? null
  );

  const rootRef = useRef<THREE.Group>(null);
  const flameRigRef = useRef<THREE.Group>(null);
  const flameWrapRef = useRef<THREE.Group>(null);
  const lightRef = useRef<THREE.PointLight>(null);

  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const customPosRef = useRef<THREE.Vector3 | null>(null);

  const flamePlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.028, LIGHTER_FLAME_H, 1, 8);
    g.translate(0, LIGHTER_FLAME_H * 0.5, 0);
    return g;
  }, []);
  const flameMat = useMemo(() => createLabFlameMaterial(), []);

  useEffect(
    () => () => {
      flamePlaneGeo.dispose();
      flameMat.dispose();
    },
    [flamePlaneGeo, flameMat]
  );

  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) {
        if (wasDown && commit && !movedRef.current) {
          useLabStore.getState().handleObjectClick({
            kind: 'lighter',
            id: 'lighter',
            label: 'Lab Lighter',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (commit && movedRef.current && customPosRef.current) {
        const stand = useLabStore.getState().retortStand;
        const p = customPosRef.current;
        if (stand.visible && Math.hypot(p.x - stand.position[0], p.z - stand.position[2]) < 0.14) {
          useLabStore.getState().placeLighterUnderStand();
          customPosRef.current = null;
        }
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (!pointerDownRef.current) return;
      if (
        !movedRef.current &&
        Math.hypot(ev.clientX - dragStartRef.current.x, ev.clientY - dragStartRef.current.y) <
          GRAB_DEADZONE_PX
      ) {
        return;
      }
      if (!draggingRef.current) {
        movedRef.current = true;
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
        if (!customPosRef.current) customPosRef.current = new THREE.Vector3();
        customPosRef.current.set(x, BENCH_TOP_Y + 0.084, z);
        if (rootRef.current) {
          rootRef.current.position.copy(customPosRef.current);
          rootRef.current.rotation.set(0, 0, 0);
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
    if (!rootRef.current) return;
    const store = useLabStore.getState();
    const l = (store as unknown as ExtendedLighterSlice).lighter;
    const stand = store.retortStand;
    const underStandLighter = stand.visible && stand.underStandHeat === 'lighter';
    const showBody = Boolean(l?.enabled || underStandLighter || store.selectedEquipment === 'lighter');
    if (!showBody) {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    const vId = l?.targetVesselId ?? stand.mountedVesselId ?? store.selectedVesselId;
    const v = vId ? store.vessels.find((item) => item.id === vId) : undefined;
    const targetOnStand = Boolean(
      underStandLighter || (stand.visible && v && v.id === stand.mountedVesselId)
    );

    if (!targetOnStand && (!v || v.shattered) && !customPosRef.current && store.selectedEquipment !== 'lighter') {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    rootRef.current.visible = true;
    const isLit = Boolean(l?.enabled);
    const t = state.clock.elapsedTime;
    const power = THREE.MathUtils.clamp(l?.flamePower ?? 0.7, 0.2, 1.0);
    const ringH = getEffectiveRingHeight();

    if (!draggingRef.current) {
      if (customPosRef.current && !underStandLighter) {
        rootRef.current.position.copy(customPosRef.current);
        rootRef.current.rotation.set(0, 0, 0);
        if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, 0);
      } else if (targetOnStand) {
        // Upright directly centered underneath the Retort Stand ring/gauze resting flush on bench!
        rootRef.current.position.set(stand.position[0], stand.position[1] + 0.084, stand.position[2]);
        rootRef.current.rotation.set(0, 0, 0);
        if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, 0);
      } else if (v) {
        // Handheld lighter angled neatly right beside the bench vessel, bottom corner ALWAYS grounded on bench/hood surface!
        const lx = v.position[0] + 0.075;
        const lz = v.position[2] + 0.03;
        const surfaceY = lx > 0.465 && lz < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
        rootRef.current.position.set(lx, surfaceY + 0.06, lz);
        rootRef.current.rotation.set(0, -0.35, 0.92);
        if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, -0.92);
      } else {
        rootRef.current.position.set(-0.22, BENCH_TOP_Y + 0.084, 0.26);
        rootRef.current.rotation.set(0, 0, 0);
        if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, 0);
      }
    }

    const flicker = 1 + Math.sin(t * 27.0) * 0.06 + Math.cos(t * 19.0) * 0.035;
    if (flameRigRef.current) {
      flameRigRef.current.visible = isLit;
      const rawScaleY = (0.75 + power * 0.65) * flicker;
      const maxScaleY = targetOnStand
        ? Math.max(0.25, (ringH - 0.094) / LIGHTER_FLAME_H)
        : rawScaleY;
      flameRigRef.current.scale.set(
        0.82 + power * 0.3,
        Math.min(rawScaleY, maxScaleY),
        0.82 + power * 0.3
      );
    }

    const fu = flameMat.uniforms;
    fu.uTime!.value = t;
    fu.uAirCollar!.value = 0.26;
    fu.uGasFlow!.value = power;
    fu.uClamped!.value = targetOnStand && ringH < 0.165 ? 1.0 : 0.0;
    fu.uSaltMix!.value = 0.0;
    fu.uOpacityScale!.value = 1.15;

    if (lightRef.current) {
      const modeMult =
        store.lightingMode === 'daylight' ? 0.32 : store.lightingMode === 'uv_darkroom' ? 1.1 : 0.78;
      lightRef.current.intensity = isLit ? (0.36 + power * 0.38) * modeMult * flicker : 0;
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      const cur = rootRef.current?.position ?? new THREE.Vector3();
      dragOffsetRef.current.set(cur.x - hit.x, 0, cur.z - hit.z);
    }
  };

  if (!enabled && !targetVesselId) return null;

  return (
    <group
      ref={rootRef}
      visible={false}
      onPointerDown={handlePointerDown}
      onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const p = rootRef.current?.position ?? new THREE.Vector3();
        safeFocusCameraOnPoint([p.x, p.y + 0.02, p.z], 'Lab Lighter', 0.42);
      }}
    >
      {/* Matte polymer handheld body */}
      <mesh position={[0, -0.048, 0]} castShadow>
        <boxGeometry args={[0.022, 0.072, 0.014]} />
        <meshStandardMaterial color="#b91c1c" roughness={0.62} metalness={0.05} />
      </mesh>
      {/* Brushed steel nozzle collar */}
      <mesh position={[0, -0.004, 0]}>
        <cylinderGeometry args={[0.0085, 0.0095, 0.018, 12]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.65} />
      </mesh>
      {/* Thumb ignition trigger */}
      <mesh position={[-0.013, -0.018, 0]}>
        <boxGeometry args={[0.008, 0.016, 0.009]} />
        <meshStandardMaterial color="#1f2937" roughness={0.82} />
      </mesh>
      {/* Volumetric 3-plane crossed GLSL turbulent pocket torch flame pointing upward */}
      <group ref={flameWrapRef} position={[0, 0.004, 0]} rotation={[0, 0, -0.92]}>
        <group ref={flameRigRef}>
          {FLAME_PLANE_ANGLES.map((ang, i) => (
            <mesh
              key={i}
              geometry={flamePlaneGeo}
              material={flameMat}
              rotation={[0, ang, 0]}
              renderOrder={8}
            />
          ))}
        </group>
      </group>
      <pointLight
        ref={lightRef}
        position={[0, 0.028, 0]}
        intensity={0}
        distance={0.65}
        decay={2}
        color="#fb923c"
      />
      {(hovered || isSelected) && (
        <Html position={[0, 0.085, 0]} center zIndexRange={[isSelected ? 9 : 2, 0]} style={{ pointerEvents: 'none' }}>
          {!isSelected ? (
            <div className="whitespace-nowrap rounded border border-amber-400/40 bg-slate-950/88 px-1.5 py-0.5 text-[9px] font-medium text-amber-100 backdrop-blur-sm">
              Lab Lighter · {lighterState.enabled ? 'Lit' : 'Off'} · Click for controls
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="Lab Lighter controls"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/55 bg-slate-950/92 px-2 py-1 text-[9px] font-medium text-amber-100 shadow-lg backdrop-blur-md"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().setLighter({ enabled: !lighterState.enabled });
                }}
                className={`rounded px-1.5 py-0.5 font-bold ${
                  lighterState.enabled ? 'bg-rose-500/35 text-rose-100' : 'bg-amber-500/35 text-amber-100'
                }`}
              >
                {lighterState.enabled ? 'Off' : '🔥 Ignite'}
              </button>
              <input
                type="range"
                min={0.25}
                max={1}
                step={0.05}
                aria-label="Lighter flame power"
                value={lighterState.flamePower}
                onChange={(e) =>
                  useLabStore.getState().setLighter({ flamePower: Number(e.target.value), enabled: true })
                }
                className="h-1.5 w-12 accent-amber-400"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().placeLighterUnderStand();
                }}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
              >
                Under Stand
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().setLighter({ enabled: false, targetVesselId: null });
                  useLabStore.getState().selectEquipment(null);
                }}
                className="rounded px-1 text-slate-400 hover:text-slate-100"
              >
                ✕
              </button>
            </div>
          )}
        </Html>
      )}
    </group>
  );
}
