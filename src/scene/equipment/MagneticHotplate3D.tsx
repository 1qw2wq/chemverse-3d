import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  getEffectiveHotplate,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

const STIR_STEPS = [0, 300, 600, 900, 1200];
const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

function createHotplateDisplayCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

export function MagneticHotplate3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore((s) => s.selectedEquipment === 'hotplate');
  const hpState = useLabStore((s) => s.hotplate);
  const groupRef = useRef<THREE.Group>(null);
  const topPlateRef = useRef<THREE.Mesh>(null);
  const heatRingRef = useRef<THREE.Mesh>(null);
  const hotLedRef = useRef<THREE.Mesh>(null);
  const tempKnobRef = useRef<THREE.Mesh>(null);
  const stirKnobRef = useRef<THREE.Mesh>(null);
  const lastDrawRef = useRef(-10);

  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef(new THREE.Vector3(-0.36, BENCH_TOP_Y, 0.14));

  const coolCeramic = useMemo(() => new THREE.Color('#d4dbe2'), []);
  const warmCeramic = useMemo(() => new THREE.Color('#d8b8ad'), []);

  const display = useMemo(() => createHotplateDisplayCanvas(), []);
  useEffect(() => () => display.tex.dispose(), [display]);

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
            kind: 'hotplate',
            id: 'hotplate',
            label: 'Magnetic Hotplate',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (commit && movedRef.current) {
        const p = localPosRef.current;
        const ext = getExtendedStore();
        if (typeof ext.moveHotplate === 'function') {
          ext.moveHotplate([p.x, BENCH_TOP_Y, p.z]);
        } else {
          ext.setHotplate?.({ position: [p.x, BENCH_TOP_Y, p.z] });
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
        localPosRef.current.set(x, BENCH_TOP_Y, z);
        if (groupRef.current) groupRef.current.position.set(x, BENCH_TOP_Y, z);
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

  const handleHeatKnobClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const hp = getEffectiveHotplate();
    const currC = Math.round(hp.targetTempK - 273.15);
    const nextC = currC >= 340 ? 25 : Math.min(350, currC + 40);
    getExtendedStore().setHotplate?.({ enabled: true, targetTempK: nextC + 273.15 });
  };

  const handleStirKnobClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const hp = getEffectiveHotplate();
    const currIdx = STIR_STEPS.findIndex((s) => s >= hp.stirRpm - 40);
    const nextRpm = STIR_STEPS[(currIdx + 1) % STIR_STEPS.length] ?? 0;
    getExtendedStore().setHotplate?.({ enabled: true, stirRpm: nextRpm });
  };

  const handleBodyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      const cur = groupRef.current?.position ?? localPosRef.current;
      dragOffsetRef.current.set(cur.x - hit.x, 0, cur.z - hit.z);
    }
  };

  useFrame((state) => {
    const hp = getEffectiveHotplate();
    const rawCurrentK = (
      useLabStore.getState() as unknown as { hotplate?: { currentTempK?: number } }
    ).hotplate?.currentTempK;
    const currentTempK = rawCurrentK ?? (hp.enabled ? hp.targetTempK : 295.15);

    if (groupRef.current && !draggingRef.current) {
      groupRef.current.position.set(hp.position[0], hp.position[1], hp.position[2]);
      localPosRef.current.set(hp.position[0], hp.position[1], hp.position[2]);
    }
    const surfaceHeatNorm = THREE.MathUtils.clamp((currentTempK - 333) / 260, 0, 1.0);
    const dialHeatNorm = hp.enabled
      ? THREE.MathUtils.clamp((hp.targetTempK - 295) / 320, 0.04, 1.0)
      : 0;

    if (topPlateRef.current) {
      const mat = topPlateRef.current.material as THREE.MeshStandardMaterial;
      mat.color.copy(coolCeramic).lerp(warmCeramic, surfaceHeatNorm * 0.65);
    }

    if (heatRingRef.current) {
      heatRingRef.current.visible = surfaceHeatNorm > 0.015;
      if (heatRingRef.current.visible) {
        const mat = heatRingRef.current.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.14 + surfaceHeatNorm * 0.56 + Math.sin(state.clock.elapsedTime * 2.8) * 0.03;
      }
    }

    if (hotLedRef.current) {
      const mat = hotLedRef.current.material as THREE.MeshStandardMaterial;
      const isHot = currentTempK > 333;
      mat.color.set(isHot ? '#dc2626' : '#334155');
      mat.emissive.set(isHot ? '#b91c1c' : '#000000');
      mat.emissiveIntensity = isHot ? 0.9 + Math.sin(state.clock.elapsedTime * 5) * 0.2 : 0;
    }

    if (tempKnobRef.current) {
      tempKnobRef.current.rotation.z = -dialHeatNorm * Math.PI * 1.4;
    }
    if (stirKnobRef.current) {
      stirKnobRef.current.rotation.z = -THREE.MathUtils.clamp(hp.stirRpm / 1200, 0, 1) * Math.PI * 1.4;
    }

    const now = state.clock.elapsedTime;
    if (now - lastDrawRef.current > 0.25) {
      lastDrawRef.current = now;
      const ctx = display.canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#07111e';
        ctx.fillRect(0, 0, 256, 96);
        ctx.strokeStyle = '#1e3a5f';
        ctx.lineWidth = 3;
        ctx.strokeRect(2, 2, 252, 92);

        ctx.font = '700 28px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = currentTempK > 333 ? '#f97316' : hp.enabled ? '#fb923c' : '#64748b';
        const surfC = (currentTempK - 273.15).toFixed(0);
        ctx.fillText(`${surfC}°C`, 14, 44);

        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(hp.stirRpm)}`, 238, 44);

        ctx.font = '600 12px system-ui, sans-serif';
        ctx.fillStyle = currentTempK > 333 ? '#ef4444' : '#94a3b8';
        ctx.textAlign = 'left';
        const setC = (hp.targetTempK - 273.15).toFixed(0);
        ctx.fillText(hp.enabled ? `SET ${setC}°` : currentTempK > 333 ? 'HOT!' : 'OFF', 14, 76);
        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'right';
        ctx.fillText('RPM', 236, 76);
      }
      display.tex.needsUpdate = true;
    }
  });

  return (
    <group
      ref={groupRef}
      position={[-0.36, BENCH_TOP_Y, 0.14]}
      onPointerDown={handleBodyPointerDown}
      onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const hp = getEffectiveHotplate();
        safeFocusCameraOnPoint(
          [hp.position[0], hp.position[1] + 0.055, hp.position[2]],
          'Magnetic Hotplate',
          0.48
        );
      }}
    >
      {/* 4 rubber leveling feet sitting flat on BENCH_TOP_Y (y = 0..0.006) */}
      {[
        [-0.088, -0.088],
        [0.088, -0.088],
        [-0.088, 0.118],
        [0.088, 0.118],
      ].map(([fx, fz], i) => (
        <mesh key={i} position={[fx!, 0.003, fz!]} castShadow receiveShadow>
          <cylinderGeometry args={[0.012, 0.013, 0.006, 12]} />
          <meshStandardMaterial color="#1f242b" roughness={0.9} metalness={0.05} />
        </mesh>
      ))}
      {/* Main powder-coated aluminum chassis raised cleanly above feet (y = 0.006..0.040) */}
      <mesh position={[0, 0.023, 0.015]} castShadow receiveShadow>
        <boxGeometry args={[0.21, 0.034, 0.24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.44} metalness={0.58} />
      </mesh>
      {/* Glazed ceramic heating top plate (y = 0.038..0.044 = HOTPLATE_TOP_HEIGHT!) */}
      <mesh ref={topPlateRef} position={[0, 0.041, 0]} receiveShadow>
        <boxGeometry args={[0.19, 0.006, 0.19]} />
        <meshStandardMaterial color="#d4dbe2" roughness={0.48} metalness={0.04} />
      </mesh>
      <mesh
        ref={heatRingRef}
        position={[0, 0.0444, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[0.048, 0.072, 36]} />
        <meshBasicMaterial color="#991b1b" transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>
      {/* Front slanted control panel cleanly above benchtop (unclipped LCD & knobs!) */}
      <group position={[0, 0.023, 0.132]} rotation={[-0.32, 0, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.206, 0.036, 0.014]} />
          <meshStandardMaterial color="#0f172a" roughness={0.48} metalness={0.38} />
        </mesh>
        {/* Front HOT residual-heat warning LED */}
        <mesh ref={hotLedRef} position={[-0.052, 0.011, 0.0085]}>
          <sphereGeometry args={[0.0038, 8, 8]} />
          <meshStandardMaterial color="#334155" roughness={0.35} />
        </mesh>
        <mesh position={[0, 0.001, 0.0076]}>
          <planeGeometry args={[0.092, 0.026]} />
          <meshBasicMaterial map={display.tex} />
        </mesh>
        {/* Clickable Heat Knob (+40°C wrapping to 25°C) */}
        <mesh
          ref={tempKnobRef}
          position={[-0.074, 0, 0.014]}
          rotation={[Math.PI / 2, 0, 0]}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={handleHeatKnobClick}
        >
          <cylinderGeometry args={[0.013, 0.014, 0.016, 16]} />
          <meshStandardMaterial color="#c2410c" roughness={0.45} metalness={0.25} />
        </mesh>
        {/* Clickable Stir Knob (0→300→600→900→1200→0 RPM) */}
        <mesh
          ref={stirKnobRef}
          position={[0.074, 0, 0.014]}
          rotation={[Math.PI / 2, 0, 0]}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={handleStirKnobClick}
        >
          <cylinderGeometry args={[0.013, 0.014, 0.016, 16]} />
          <meshStandardMaterial color="#0369a1" roughness={0.45} metalness={0.25} />
        </mesh>
      </group>
      {(hovered || isSelected) && (
        <Html
          position={[0, isSelected ? 0.145 : 0.09, 0]}
          center
          zIndexRange={[isSelected ? 9 : 2, 0]}
          style={{ pointerEvents: 'none' }}
        >
          {!isSelected ? (
            <div className="whitespace-nowrap rounded border border-orange-400/40 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-orange-100 backdrop-blur-sm">
              Hotplate · {hpState.enabled ? `${Math.round(hpState.targetTempK - 273.15)}°C · ${hpState.stirRpm} RPM` : 'OFF'}
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="Magnetic Hotplate controls"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex min-w-[210px] flex-col gap-1 rounded-lg border border-orange-400/55 bg-slate-950/92 px-2.5 py-1.5 text-[10px] text-slate-100 shadow-xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                <span className="font-semibold text-orange-200">
                  Hotplate ·{' '}
                  <span className={hpState.enabled ? 'text-emerald-300' : 'text-slate-400'}>
                    {hpState.enabled ? 'ON' : 'OFF'}
                  </span>{' '}
                  · {(hpState.currentTempK - 273.15).toFixed(0)}°C (Set {(hpState.targetTempK - 273.15).toFixed(0)}°C)
                </span>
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
              <div className="flex items-center gap-1 whitespace-nowrap">
                <button
                  type="button"
                  aria-pressed={hpState.enabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().setHotplate({ enabled: !hpState.enabled });
                  }}
                  className={`rounded px-2 py-0.5 text-[9px] font-bold ${
                    hpState.enabled
                      ? 'bg-amber-500/35 text-amber-100 hover:bg-amber-500/50'
                      : 'bg-emerald-500/30 text-emerald-100 hover:bg-emerald-500/45'
                  }`}
                >
                  {hpState.enabled ? 'Power OFF' : 'Power ON'}
                </button>
                {([60, 100, 180, 300] as const).map((tc) => (
                  <button
                    key={tc}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().setHotplate({
                        enabled: true,
                        targetTempK: tc + 273.15,
                      });
                    }}
                    className={`rounded px-1.5 py-0.5 font-mono text-[8.5px] ${
                      Math.abs(hpState.targetTempK - 273.15 - tc) < 8
                        ? 'bg-orange-500/40 text-orange-100'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {tc}°
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 whitespace-nowrap">
                <span className="text-[8.5px] text-slate-400">Stir:</span>
                {([0, 300, 600, 900, 1200] as const).map((rpm) => (
                  <button
                    key={rpm}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().setHotplate({
                        enabled: rpm > 0 ? true : hpState.enabled,
                        stirRpm: rpm,
                      });
                    }}
                    className={`rounded px-1 py-0.5 font-mono text-[8.5px] ${
                      hpState.stirRpm === rpm
                        ? 'bg-cyan-500/35 text-cyan-100'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {rpm === 0 ? 'Off' : rpm}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const s = useLabStore.getState();
                  const v =
                    s.vessels.find((x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered) ??
                    s.vessels.find((x) => !x.shattered);
                  if (v) s.placeVesselOnHotplate(v.id);
                }}
                className="rounded bg-cyan-500/25 px-2 py-0.5 text-[9px] font-semibold text-cyan-200 hover:bg-cyan-500/40"
              >
                Seat Selected Vessel
              </button>
            </div>
          )}
        </Html>
      )}
    </group>
  );
}
