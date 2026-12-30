import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, FUME_HOOD_FLOOR_Y } from '@/store/labStore';
import {
  getEffectiveSmokeGenerator,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

export function SmokeGenerator3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const groupRef = useRef<THREE.Group>(null);
  const ledRef = useRef<THREE.Mesh>(null);
  const fluidRef = useRef<THREE.Mesh>(null);

  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef(new THREE.Vector3(0.64, FUME_HOOD_FLOOR_Y, -0.18));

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
        const inHood = p.x > 0.42 && p.z < 0.22;
        const surfY = inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
        const ext = getExtendedStore();
        if (typeof ext.moveSmokeGenerator === 'function') {
          ext.moveSmokeGenerator([p.x, surfY, p.z]);
        } else {
          ext.setSmokeGenerator?.({ position: [p.x, surfY, p.z] });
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
        const inHood = x > 0.42 && z < 0.22;
        const surfY = inHood ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
        localPosRef.current.set(x, surfY, z);
        if (groupRef.current) groupRef.current.position.set(x, surfY + 0.014, z);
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
    const sg = getEffectiveSmokeGenerator();
    const active = sg.enabled;

    if (groupRef.current && !draggingRef.current) {
      groupRef.current.position.set(...sg.position);
      localPosRef.current.set(...sg.position);
    }
    if (ledRef.current) {
      const mat = ledRef.current.material as THREE.MeshStandardMaterial;
      const pulse = active ? 1.5 + Math.sin(state.clock.elapsedTime * 6) * 0.45 : 0.2;
      const color = active ? '#22d3ee' : '#475569';
      mat.color.set(color);
      mat.emissive.set(color);
      mat.emissiveIntensity = pulse;
    }
    if (fluidRef.current) {
      const tint =
        sg.mode === 'no2'
          ? '#9a3412'
          : sg.mode === 'br2'
            ? '#7c2d12'
            : sg.mode === 'i2'
              ? '#7e22ce'
              : sg.mode === 'dry_ice'
                ? '#bae6fd'
                : '#e2e8f0';
      (fluidRef.current.material as THREE.MeshStandardMaterial).color.set(tint);
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -localPosRef.current.y;
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      const cur = groupRef.current?.position ?? localPosRef.current;
      dragOffsetRef.current.set(cur.x - hit.x, 0, cur.z - hit.z);
    }
  };

  const handleToggle = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    if (movedRef.current) return;
    const next = !getEffectiveSmokeGenerator().enabled;
    getExtendedStore().setSmokeGenerator?.({ enabled: next });
  };

  return (
    <group
      ref={groupRef}
      position={[0.64, FUME_HOOD_FLOOR_Y, -0.18]}
      onPointerDown={handlePointerDown}
      onClick={handleToggle}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const sg = getEffectiveSmokeGenerator();
        safeFocusCameraOnPoint(
          [sg.position[0], sg.position[1] + 0.06, sg.position[2]],
          'Smoke Generator',
          0.52
        );
      }}
    >
      {/* Main anodized emitter box */}
      <mesh position={[0, 0.048, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.105, 0.096, 0.088]} />
        <meshStandardMaterial color="#1f2937" roughness={0.48} metalness={0.58} />
      </mesh>
      {/* Sight-glass fluid chamber */}
      <mesh ref={fluidRef} position={[-0.018, 0.052, 0.0445]}>
        <boxGeometry args={[0.036, 0.054, 0.004]} />
        <meshStandardMaterial color="#bae6fd" roughness={0.22} transparent opacity={0.8} />
      </mesh>
      {/* Vapor nozzle aimed horizontally across hood */}
      <mesh position={[0.068, 0.072, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.01, 0.014, 0.042, 16]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.32} metalness={0.82} />
      </mesh>
      {/* Status LED */}
      <mesh ref={ledRef} position={[0.03, 0.076, 0.045]}>
        <sphereGeometry args={[0.0055, 10, 10]} />
        <meshStandardMaterial
          color="#475569"
          emissive="#475569"
          emissiveIntensity={0.2}
          toneMapped={false}
        />
      </mesh>
      {/* Top carrying vent grille */}
      <mesh position={[0, 0.097, 0]}>
        <boxGeometry args={[0.075, 0.004, 0.052]} />
        <meshStandardMaterial color="#0f172a" roughness={0.78} />
      </mesh>
      {hovered && (
        <Html position={[0, 0.135, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap rounded border border-cyan-400/40 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-cyan-100 backdrop-blur-sm">
            Smoke Generator · Drag · Click ON/OFF
          </div>
        </Html>
      )}
    </group>
  );
}
