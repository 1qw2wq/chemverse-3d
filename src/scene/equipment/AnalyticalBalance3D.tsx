import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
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
  const ext = getExtendedStore();
  // Prefer authoritative stoichiometric mass helper if available
  const storeAny = store as unknown as {
    computeBalanceGrossMassG?: () => number;
    computeObjectMassG?: (v: (typeof store.vessels)[number]) => number;
  };
  if (typeof storeAny.computeBalanceGrossMassG === 'function') {
    const val = storeAny.computeBalanceGrossMassG();
    if (Number.isFinite(val)) return val;
  }
  let totalMassG = 0;
  for (let i = 0; i < store.vessels.length; i++) {
    const v = store.vessels[i]!;
    if (v.shattered) continue;
    const dx = v.position[0] - balPos[0];
    const dz = v.position[2] - balPos[2];
    if (Math.hypot(dx, dz) < 0.095) {
      if (typeof storeAny.computeObjectMassG === 'function') {
        totalMassG += storeAny.computeObjectMassG(v);
      } else {
        const glassMass = v.capacityMl * 0.42;
        totalMassG += glassMass + v.volumeMl * 1.0;
      }
    }
  }
  // Bench items sitting on the pan
  for (let i = 0; i < store.benchItems.length; i++) {
    const it = store.benchItems[i]!;
    if (Math.hypot(it.position[0] - balPos[0], it.position[2] - balPos[2]) < 0.095) {
      totalMassG += 48.0;
    }
  }
  void ext;
  return totalMassG;
}

export function AnalyticalBalance3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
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
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) return;
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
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

      {hovered && (
        <Html position={[0, 0.255, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div className="flex items-center gap-1 whitespace-nowrap rounded border border-emerald-400/40 bg-slate-950/90 px-2 py-0.5 text-[9px] font-medium text-emerald-100 shadow-md backdrop-blur-sm">
            <span>Balance · Drag to move</span>
            <button
              type="button"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const ext = getExtendedStore();
                if (typeof ext.tareBalance === 'function') {
                  ext.tareBalance();
                } else {
                  const bal = getEffectiveBalance();
                  ext.setBalance?.({ taredOffsetG: estimateGrossBalanceMassG(bal.position) });
                }
                lastDrawRef.current = -10;
              }}
              className="rounded bg-emerald-500/25 px-1 font-semibold text-emerald-200 hover:bg-emerald-500/45"
            >
              Tare
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}
