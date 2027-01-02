import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, computeBalanceGrossMassG, useLabStore } from '@/store/labStore';
import {
  getEffectiveBalance,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

function createBalanceDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 80;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

function estimateGrossBalanceMassG(balPos: [number, number, number]): number {
  const store = useLabStore.getState();
  return computeBalanceGrossMassG({
    balance: { ...store.balance, position: balPos },
    vessels: store.vessels,
    stagedReagents: store.stagedReagents,
    benchItems: store.benchItems,
  });
}

export function AnalyticalBalance3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore((s) => s.selectedEquipment === 'balance');
  const balState = useLabStore((s) => s.balance);
  const groupRef = useRef<THREE.Group>(null);
  const lastDrawRef = useRef(-10);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef(new THREE.Vector3(-0.78, BENCH_TOP_Y, 0.14));

  const display = useMemo(() => createBalanceDisplay(), []);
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
            kind: 'balance',
            id: 'balance',
            label: 'Analytical Balance',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (groupRef.current) {
        groupRef.current.position.set(localPosRef.current.x, BENCH_TOP_Y, localPosRef.current.z);
      }
      if (commit && movedRef.current) {
        const p = localPosRef.current;
        const ext = getExtendedStore();
        if (typeof ext.moveBalance === 'function') {
          ext.moveBalance([p.x, BENCH_TOP_Y, p.z]);
        } else {
          ext.setBalance?.({ position: [p.x, BENCH_TOP_Y, p.z] });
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
        if (groupRef.current) groupRef.current.position.set(x, BENCH_TOP_Y + 0.016, z);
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
    const bal = getEffectiveBalance();
    if (groupRef.current && !draggingRef.current) {
      groupRef.current.position.set(...bal.position);
      localPosRef.current.set(...bal.position);
    }

    const now = state.clock.elapsedTime;
    if (now - lastDrawRef.current < 0.2) return;
    lastDrawRef.current = now;

    const grossMass = estimateGrossBalanceMassG(bal.position);
    const netMass = grossMass - bal.taredOffsetG;

    const ctx = display.canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#071c16';
      ctx.fillRect(0, 0, 256, 80);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, 252, 76);
      ctx.font = '700 32px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = '#34d399';
      ctx.textAlign = 'right';
      ctx.fillText(`${netMass.toFixed(2)} g`, 242, 54);
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillStyle = '#6ee7b7';
      ctx.textAlign = 'left';
      ctx.fillText(Math.abs(bal.taredOffsetG) > 0.01 ? 'TARED' : '0.01 g', 12, 22);
    }
    display.tex.needsUpdate = true;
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
      const cur = groupRef.current?.position ?? localPosRef.current;
      dragOffsetRef.current.set(cur.x - hit.x, 0, cur.z - hit.z);
    }
  };

  const handleTare = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const ext = getExtendedStore();
    if (typeof ext.tareBalance === 'function') {
      ext.tareBalance();
    } else {
      const bal = getEffectiveBalance();
      const gross = estimateGrossBalanceMassG(bal.position);
      ext.setBalance?.({ taredOffsetG: gross });
    }
    lastDrawRef.current = -10;
  };

  return (
    <group
      ref={groupRef}
      position={[-0.78, BENCH_TOP_Y, 0.14]}
      onPointerDown={handlePointerDown}
      onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const bal = getEffectiveBalance();
        safeFocusCameraOnPoint(
          [bal.position[0], bal.position[1] + 0.08, bal.position[2]],
          'Analytical Balance',
          0.48
        );
      }}
    >
      {/* Main white/slate precision balance body */}
      <mesh position={[0, 0.024, 0.015]} castShadow receiveShadow>
        <boxGeometry args={[0.175, 0.048, 0.21]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.38} metalness={0.25} />
      </mesh>
      {/* Stainless steel weighing pan */}
      <mesh position={[0, 0.054, -0.01]} castShadow receiveShadow>
        <cylinderGeometry args={[0.058, 0.054, 0.006, 28]} />
        <meshStandardMaterial color="#d4dde6" roughness={0.26} metalness={0.82} />
      </mesh>
      {/* Glass draft shield enclosure (back, left, right) */}
      <mesh position={[0, 0.135, -0.082]}>
        <boxGeometry args={[0.165, 0.17, 0.005]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.14}
          roughness={0.08}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[-0.082, 0.135, -0.005]}>
        <boxGeometry args={[0.005, 0.17, 0.155]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.12}
          roughness={0.08}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0.082, 0.135, -0.005]}>
        <boxGeometry args={[0.005, 0.17, 0.155]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.12}
          roughness={0.08}
          depthWrite={false}
        />
      </mesh>
      {/* Top draft shield aluminum frame */}
      <mesh position={[0, 0.222, -0.005]}>
        <boxGeometry args={[0.17, 0.008, 0.16]} />
        <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.62} />
      </mesh>
      {/* Slanted front LCD readout + clickable green TARE button */}
      <group position={[0, 0.022, 0.122]} rotation={[-0.42, 0, 0]}>
        <mesh>
          <boxGeometry args={[0.162, 0.038, 0.008]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} />
        </mesh>
        <mesh position={[-0.014, 0, 0.0046]}>
          <planeGeometry args={[0.114, 0.028]} />
          <meshBasicMaterial map={display.tex} />
        </mesh>
        <mesh
          position={[0.059, 0, 0.006]}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={handleTare}
        >
          <boxGeometry args={[0.026, 0.02, 0.006]} />
          <meshStandardMaterial
            color="#10b981"
            emissive="#059669"
            emissiveIntensity={0.45}
            roughness={0.4}
          />
        </mesh>
      </group>

      {(hovered || isSelected) && (
        <Html position={[0, 0.26, 0]} center zIndexRange={[isSelected ? 9 : 2, 0]} style={{ pointerEvents: 'none' }}>
          {!isSelected ? (
            <div className="whitespace-nowrap rounded border border-emerald-400/45 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-emerald-100 backdrop-blur-sm">
              Analytical Balance · {(estimateGrossBalanceMassG(balState.position) - balState.taredOffsetG).toFixed(2)} g
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="Analytical Balance controls"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-400/50 bg-slate-950/92 px-2 py-1 text-[9.5px] font-medium text-emerald-100 shadow-lg backdrop-blur-md"
            >
              <span>
                Balance · {(estimateGrossBalanceMassG(balState.position) - balState.taredOffsetG).toFixed(2)} g
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  useLabStore.getState().tareBalance();
                  lastDrawRef.current = -10;
                }}
                className="rounded bg-emerald-500/30 px-1.5 py-0.5 font-bold text-emerald-100 hover:bg-emerald-500/45"
              >
                Tare (0.00)
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const s = useLabStore.getState();
                  const v =
                    s.vessels.find((x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered) ??
                    s.vessels.find((x) => !x.shattered);
                  if (v) {
                    s.interactBetweenObjects(
                      { kind: 'vessel', id: v.id, label: v.label },
                      { kind: 'balance', id: 'balance', label: 'Analytical Balance' }
                    );
                  }
                  lastDrawRef.current = -10;
                }}
                className="rounded bg-cyan-500/25 px-1.5 py-0.5 font-semibold text-cyan-200 hover:bg-cyan-500/40"
              >
                Weigh Vessel
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const s = useLabStore.getState();
                  const boatId = s.spawnBenchItem({
                    id: 'weighing_boat_pack',
                    name: 'Weighing Boat',
                    category: 'handling',
                    itemModel: 'evaporating_dish',
                  });
                  s.interactBetweenObjects(
                    { kind: 'bench_item', id: boatId, label: 'Weighing Boat' },
                    { kind: 'balance', id: 'balance', label: 'Analytical Balance' }
                  );
                  lastDrawRef.current = -10;
                }}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700"
              >
                +Boat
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
          )}
        </Html>
      )}
    </group>
  );
}
