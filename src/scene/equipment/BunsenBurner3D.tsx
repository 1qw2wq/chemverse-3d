import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  getEffectiveBurner,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
  triggerTransientBurst,
} from '../vfx/sceneBridge';

const FLAME_SALT_COLORS: Record<string, string> = {
  na: '#f59e0b',
  k: '#c084fc',
  cu: '#10b981',
  sr: '#ef4444',
  ba: '#84cc16',
  ca: '#f97316',
  li: '#f43f5e',
  mg: '#f8fafc',
};

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);
const TRIPOD_TOP_Y = 0.185;
const NOZZLE_TOP_Y = 0.138;
const BASE_FLAME_HEIGHT = 0.125;

function createUndersideHaloTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.72)');
    grad.addColorStop(0.28, 'rgba(255,255,255,0.48)');
    grad.addColorStop(0.62, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function BunsenBurner3D() {
  const { camera, raycaster, gl } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const collarRef = useRef<THREE.Mesh>(null);
  const outerFlameRef = useRef<THREE.Mesh>(null);
  const innerFlameRef = useRef<THREE.Mesh>(null);
  const undersideHaloRef = useRef<THREE.Mesh>(null);
  const flameLightRef = useRef<THREE.PointLight>(null);
  const tripodRef = useRef<THREE.Group>(null);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.98, BENCH_TOP_Y, 0.18));
  const lastAutoElevateRef = useRef<number>(-10);

  const flameGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(0.011, 0.008),
      new THREE.Vector2(0.014, 0.028),
      new THREE.Vector2(0.009, 0.068),
      new THREE.Vector2(0.002, 0.115),
      new THREE.Vector2(0.0002, 0.125),
    ];
    return new THREE.LatheGeometry(pts, 18);
  }, []);

  const innerGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(0.007, 0.008),
      new THREE.Vector2(0.005, 0.036),
      new THREE.Vector2(0.0002, 0.056),
    ];
    return new THREE.LatheGeometry(pts, 14);
  }, []);

  const outerColor = useMemo(() => new THREE.Color('#4f86f7'), []);
  const safetyYellow = useMemo(() => new THREE.Color('#f59e0b'), []);
  const roaringBlue = useMemo(() => new THREE.Color('#4f86f7'), []);
  const innerCyan = useMemo(() => new THREE.Color('#60a5fa'), []);
  const saltTint = useMemo(() => new THREE.Color('#ffffff'), []);
  const haloTex = useMemo(() => createUndersideHaloTexture(128), []);

  useEffect(() => () => flameGeo.dispose(), [flameGeo]);
  useEffect(() => () => innerGeo.dispose(), [innerGeo]);
  useEffect(() => () => haloTex.dispose(), [haloTex]);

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
      if (commit && movedRef.current) {
        const p = localPosRef.current;
        getExtendedStore().setBurner?.({ position: [p.x, BENCH_TOP_Y, p.z] });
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
        if (groupRef.current) groupRef.current.position.set(x, BENCH_TOP_Y + 0.02, z);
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
    const burner = getEffectiveBurner();
    const on = burner.enabled;
    const collar = burner.airCollarOpen;
    const gas = THREE.MathUtils.clamp(burner.gasFlow, 0.1, 1.0);
    const t = state.clock.elapsedTime;

    if (groupRef.current && !draggingRef.current) {
      groupRef.current.position.set(...burner.position);
      localPosRef.current.set(...burner.position);
    }
    const vessels = useLabStore.getState().vessels;
    const lowCollidingVessel = vessels.find(
      (v) =>
        !v.shattered &&
        Math.hypot(v.position[0] - burner.position[0], v.position[2] - burner.position[2]) < 0.135 &&
        v.position[1] < BENCH_TOP_Y + 0.14
    );
    // Safety auto-elevate: NEVER allow the burner barrel or flame to pierce through a bench-level vessel!
    if (lowCollidingVessel && !draggingRef.current && t - lastAutoElevateRef.current > 0.35) {
      lastAutoElevateRef.current = t;
      useLabStore.getState().moveVessel(lowCollidingVessel.id, [
        burner.position[0],
        BENCH_TOP_Y + TRIPOD_TOP_Y,
        burner.position[2],
      ]);
    }
    const hasVesselAbove = vessels.some(
      (v) =>
        !v.shattered &&
        Math.hypot(v.position[0] - burner.position[0], v.position[2] - burner.position[2]) < 0.145 &&
        v.position[1] > BENCH_TOP_Y + 0.09
    );
    const hideFlameInsideVessel = Boolean(lowCollidingVessel);
    if (tripodRef.current) {
      tripodRef.current.visible = hasVesselAbove || hideFlameInsideVessel;
    }
    if (collarRef.current) {
      collarRef.current.rotation.y = collar * Math.PI * 0.65;
    }

    if (outerFlameRef.current && innerFlameRef.current) {
      const showFlame = on && !hideFlameInsideVessel;
      outerFlameRef.current.visible = showFlame;
      innerFlameRef.current.visible = showFlame && collar > 0.18;

      if (showFlame) {
        const flicker = 1 + Math.sin(t * 27.0) * 0.045 + Math.cos(t * 19.0) * 0.025;
        // Clearly visible height scaling with gasFlow (0.1..1.0), strictly clamped below gauze when vessel sits above
        const rawHeightScale = (0.38 + gas * 1.15) * (1.2 - collar * 0.25) * flicker;
        const maxScaleUnderGauze = (TRIPOD_TOP_Y - 0.003 - NOZZLE_TOP_Y) / BASE_FLAME_HEIGHT;
        const heightScale = hasVesselAbove ? Math.min(rawHeightScale, maxScaleUnderGauze) : rawHeightScale;
        const baseWidth = (0.72 + gas * 0.48) * (1.1 - collar * 0.22);
        const widthScale = hasVesselAbove ? baseWidth * 1.18 : baseWidth;

        outerFlameRef.current.scale.set(widthScale, heightScale, widthScale);
        innerFlameRef.current.scale.set(widthScale * 0.88, Math.min(heightScale * 0.72, heightScale * 0.92), widthScale * 0.88);

        outerColor.copy(safetyYellow).lerp(roaringBlue, collar);
        if (burner.flameSaltId && FLAME_SALT_COLORS[burner.flameSaltId]) {
          saltTint.set(FLAME_SALT_COLORS[burner.flameSaltId]!);
          outerColor.lerp(saltTint, 0.85);
        }

        const oMat = outerFlameRef.current.material as THREE.MeshBasicMaterial;
        oMat.color.copy(outerColor).multiplyScalar(burner.flameSaltId === 'mg' ? 2.1 : 1.32);
        oMat.opacity = 0.52 + collar * 0.14;

        const iMat = innerFlameRef.current.material as THREE.MeshBasicMaterial;
        iMat.color.copy(innerCyan).multiplyScalar(1.45);
        iMat.opacity = THREE.MathUtils.clamp((collar - 0.15) * 0.95, 0, 0.76);

        if (undersideHaloRef.current) {
          undersideHaloRef.current.visible = hasVesselAbove;
          if (hasVesselAbove) {
            const spread = (0.056 + gas * 0.048) * (0.94 + flicker * 0.08);
            undersideHaloRef.current.scale.set(spread, spread, 1);
            const hMat = undersideHaloRef.current.material as THREE.MeshBasicMaterial;
            hMat.color.copy(outerColor).multiplyScalar(1.22);
            hMat.opacity = (0.34 + gas * 0.26) * (0.88 + Math.sin(t * 23.0) * 0.12);
          }
        }

        if (flameLightRef.current) {
          flameLightRef.current.intensity = (0.16 + gas * 0.18) * flicker;
          flameLightRef.current.color.copy(outerColor);
        }
      } else {
        if (undersideHaloRef.current) undersideHaloRef.current.visible = false;
        if (flameLightRef.current) flameLightRef.current.intensity = 0;
      }
    }
  });

  const handleBasePointerDown = (e: ThreeEvent<PointerEvent>) => {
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

  const handleToggle = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    if (movedRef.current) return;
    const next = !getEffectiveBurner().enabled;
    getExtendedStore().setBurner?.({ enabled: next });
    if (next) {
      triggerTransientBurst(
        [getEffectiveBurner().position[0], getEffectiveBurner().position[1] + 0.145, getEffectiveBurner().position[2]],
        '#fbbf24',
        'sparks',
        0.55
      );
    }
  };

  const handleCollarClick = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const curr = getEffectiveBurner().airCollarOpen;
    const next = curr > 0.5 ? 0.08 : 0.92;
    getExtendedStore().setBurner?.({ airCollarOpen: next });
  };

  return (
    <group
      ref={groupRef}
      position={[-0.98, 0.78, 0.18]}
      onPointerDown={handleBasePointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const p = groupRef.current?.position ?? localPosRef.current;
        safeFocusCameraOnPoint([p.x, p.y + 0.1, p.z], 'Bunsen Burner', 0.46);
      }}
    >
      <mesh position={[0, 0.01, 0]} castShadow receiveShadow onClick={handleToggle}>
        <cylinderGeometry args={[0.044, 0.052, 0.02, 24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.72} />
      </mesh>
      <mesh position={[0.036, 0.018, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.0055, 0.0065, 0.046, 12]} />
        <meshStandardMaterial color="#9c7e3b" roughness={0.44} metalness={0.62} />
      </mesh>
      <mesh position={[0.068, 0.012, -0.025]} rotation={[0, 0.72, Math.PI / 2]}>
        <cylinderGeometry args={[0.005, 0.005, 0.072, 10]} />
        <meshStandardMaterial color="#92400e" roughness={0.85} />
      </mesh>
      <mesh ref={collarRef} position={[0, 0.038, 0]} castShadow onClick={handleCollarClick}>
        <cylinderGeometry args={[0.014, 0.0145, 0.024, 18]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.62} />
      </mesh>
      <mesh position={[0, 0.038, 0.0142]}>
        <circleGeometry args={[0.0052, 10]} />
        <meshBasicMaterial color="#0f172a" />
      </mesh>
      <mesh position={[0, 0.092, 0]} castShadow onClick={handleToggle}>
        <cylinderGeometry args={[0.011, 0.012, 0.092, 18]} />
        <meshStandardMaterial color="#9aa4b0" roughness={0.4} metalness={0.65} />
      </mesh>
      <mesh ref={outerFlameRef} geometry={flameGeo} position={[0, NOZZLE_TOP_Y, 0]} visible={false}>
        <meshBasicMaterial
          color="#4f86f7"
          transparent
          opacity={0.62}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh ref={innerFlameRef} geometry={innerGeo} position={[0, NOZZLE_TOP_Y, 0]} visible={false}>
        <meshBasicMaterial
          color="#60a5fa"
          transparent
          opacity={0.74}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Horizontal radial underside flame spread when flame meets wire gauze */}
      <mesh
        ref={undersideHaloRef}
        position={[0, TRIPOD_TOP_Y - 0.004, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        visible={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={haloTex}
          color="#4f86f7"
          transparent
          opacity={0.45}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <pointLight ref={flameLightRef} position={[0, 0.165, 0]} intensity={0} distance={0.42} decay={2} color="#4f86f7" />

      {/* Steel Tripod & Wire Gauze Support shown automatically whenever a vessel sits above the flame */}
      <group ref={tripodRef} visible={false}>
        <mesh position={[0, TRIPOD_TOP_Y - 0.005, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.068, 0.0042, 8, 24]} />
          <meshStandardMaterial color="#475569" roughness={0.5} metalness={0.68} />
        </mesh>
        {/* Ceramic-center wire gauze pad */}
        <mesh position={[0, TRIPOD_TOP_Y - 0.0015, 0]}>
          <boxGeometry args={[0.132, 0.003, 0.132]} />
          <meshStandardMaterial color="#64748b" roughness={0.72} metalness={0.45} />
        </mesh>
        <mesh position={[0, TRIPOD_TOP_Y + 0.0002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.045, 20]} />
          <meshStandardMaterial color="#d6d3cb" roughness={0.92} />
        </mesh>
        {/* Three splayed tripod legs reaching benchtop */}
        {[0, 1, 2].map((i) => {
          const a = (i / 3) * Math.PI * 2 + 0.35;
          return (
            <mesh
              key={i}
              position={[Math.cos(a) * 0.074, 0.091, Math.sin(a) * 0.074]}
              rotation={[Math.sin(a) * 0.095, 0, -Math.cos(a) * 0.095]}
              castShadow
            >
              <cylinderGeometry args={[0.0042, 0.0048, 0.184, 8]} />
              <meshStandardMaterial color="#334155" roughness={0.52} metalness={0.65} />
            </mesh>
          );
        })}
      </group>
    </group>
  );
}
