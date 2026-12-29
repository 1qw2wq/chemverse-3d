import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getEffectiveBurner,
  getExtendedStore,
  triggerTransientBurst,
} from '../vfx/sceneBridge';
import { useLabStore } from '@/store/labStore';

const FLAME_SALT_COLORS: Record<string, string> = {
  na: '#f59e0b', // golden yellow
  k: '#c084fc', // lilac violet
  cu: '#10b981', // emerald green
  sr: '#ef4444', // crimson red
  ba: '#84cc16', // apple green
  ca: '#f97316', // brick orange
  li: '#f43f5e', // carmine red
  mg: '#f8fafc', // blinding HDR white
};

export function BunsenBurner3D() {
  const groupRef = useRef<THREE.Group>(null);
  const collarRef = useRef<THREE.Mesh>(null);
  const outerFlameRef = useRef<THREE.Mesh>(null);
  const innerFlameRef = useRef<THREE.Mesh>(null);
  const flameLightRef = useRef<THREE.PointLight>(null);
  const localEnabledRef = useRef<boolean | null>(null);
  const localCollarRef = useRef<number | null>(null);

  const flameGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(0.011, 0.008),
      new THREE.Vector2(0.014, 0.028),
      new THREE.Vector2(0.009, 0.068),
      new THREE.Vector2(0.002, 0.115),
      new THREE.Vector2(0.0002, 0.125),
    ];
    return new THREE.LatheGeometry(pts, 20);
  }, []);

  const innerGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(0.007, 0.008),
      new THREE.Vector2(0.005, 0.036),
      new THREE.Vector2(0.0002, 0.056),
    ];
    return new THREE.LatheGeometry(pts, 16);
  }, []);

  const outerColor = useMemo(() => new THREE.Color('#2563eb'), []);
  const safetyYellow = useMemo(() => new THREE.Color('#f59e0b'), []);
  const roaringBlue = useMemo(() => new THREE.Color('#1d4ed8'), []);
  const innerCyan = useMemo(() => new THREE.Color('#38bdf8'), []);
  const saltTint = useMemo(() => new THREE.Color('#ffffff'), []);

  useEffect(() => () => flameGeo.dispose(), [flameGeo]);
  useEffect(() => () => innerGeo.dispose(), [innerGeo]);

  useFrame((state) => {
    const burner = getEffectiveBurner();
    const on = localEnabledRef.current ?? burner.enabled;
    const collar = localCollarRef.current ?? burner.airCollarOpen;
    const t = state.clock.elapsedTime;

    if (groupRef.current) {
      groupRef.current.position.set(...burner.position);
    }
    if (collarRef.current) {
      collarRef.current.rotation.y = collar * Math.PI * 0.65;
    }

    if (outerFlameRef.current && innerFlameRef.current) {
      outerFlameRef.current.visible = on;
      innerFlameRef.current.visible = on && collar > 0.18;

      if (on) {
        const flicker = 1 + Math.sin(t * 27.0) * 0.06 + Math.cos(t * 19.0) * 0.04;
        const heightScale = (0.72 + burner.gasFlow * 0.55) * (1.25 - collar * 0.3) * flicker;
        const widthScale = (0.85 + burner.gasFlow * 0.35) * (1.1 - collar * 0.25);

        outerFlameRef.current.scale.set(widthScale, heightScale, widthScale);
        innerFlameRef.current.scale.set(widthScale * 0.9, heightScale * 0.72, widthScale * 0.9);

        outerColor.copy(safetyYellow).lerp(roaringBlue, collar);
        if (burner.flameSaltId && FLAME_SALT_COLORS[burner.flameSaltId]) {
          saltTint.set(FLAME_SALT_COLORS[burner.flameSaltId]!);
          outerColor.lerp(saltTint, 0.85);
        }

        const oMat = outerFlameRef.current.material as THREE.MeshBasicMaterial;
        oMat.color.copy(outerColor).multiplyScalar(burner.flameSaltId === 'mg' ? 3.4 : 2.1);
        oMat.opacity = 0.62 + collar * 0.18;

        const iMat = innerFlameRef.current.material as THREE.MeshBasicMaterial;
        iMat.color.copy(innerCyan).multiplyScalar(2.6);
        iMat.opacity = THREE.MathUtils.clamp((collar - 0.15) * 1.15, 0, 0.92);

        if (flameLightRef.current) {
          flameLightRef.current.intensity = (burner.flameSaltId === 'mg' ? 2.8 : 1.15) * flicker;
          flameLightRef.current.color.copy(outerColor);
        }
      } else if (flameLightRef.current) {
        flameLightRef.current.intensity = 0;
      }
    }
  });

  const handleToggle = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const current = localEnabledRef.current ?? getEffectiveBurner().enabled;
    const next = !current;
    localEnabledRef.current = next;
    const ext = getExtendedStore();
    if (ext.setBurner) ext.setBurner({ enabled: next });
    if (next) {
      triggerTransientBurst(
        [getEffectiveBurner().position[0], getEffectiveBurner().position[1] + 0.145, getEffectiveBurner().position[2]],
        '#fbbf24',
        'sparks',
        0.65
      );
    }
    // Keep store lighting warm flicker hint if needed
    useLabStore.getState();
  };

  const handleCollarClick = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const curr = localCollarRef.current ?? getEffectiveBurner().airCollarOpen;
    const next = curr > 0.5 ? 0.08 : 0.92;
    localCollarRef.current = next;
    getExtendedStore().setBurner?.({ airCollarOpen: next });
  };

  return (
    <group ref={groupRef} position={[-0.98, 0.78, 0.18]}>
      {/* Weighted cast-iron circular base */}
      <mesh position={[0, 0.01, 0]} castShadow receiveShadow onClick={handleToggle}>
        <cylinderGeometry args={[0.044, 0.052, 0.02, 28]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.78} />
      </mesh>
      {/* Brass gas inlet barb + needle valve */}
      <mesh position={[0.036, 0.018, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.0055, 0.0065, 0.046, 12]} />
        <meshStandardMaterial color="#d4a017" roughness={0.28} metalness={0.88} />
      </mesh>
      {/* Flexible rubber gas hose stub curving toward rear turret */}
      <mesh position={[0.068, 0.012, -0.025]} rotation={[0, 0.72, Math.PI / 2]}>
        <cylinderGeometry args={[0.005, 0.005, 0.072, 10]} />
        <meshStandardMaterial color="#b45309" roughness={0.82} />
      </mesh>
      {/* Air intake collar (click to switch yellow safety vs roaring blue) */}
      <mesh
        ref={collarRef}
        position={[0, 0.038, 0]}
        castShadow
        onClick={handleCollarClick}
      >
        <cylinderGeometry args={[0.014, 0.0145, 0.024, 20]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.85} />
      </mesh>
      {/* Air intake hole indicator */}
      <mesh position={[0, 0.038, 0.0142]}>
        <circleGeometry args={[0.0052, 12]} />
        <meshBasicMaterial color="#0f172a" />
      </mesh>
      {/* Barrel chimney */}
      <mesh position={[0, 0.092, 0]} castShadow onClick={handleToggle}>
        <cylinderGeometry args={[0.011, 0.012, 0.092, 20]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.25} metalness={0.9} />
      </mesh>
      {/* Outer Flame Cone (HDR emissive bloom) */}
      <mesh
        ref={outerFlameRef}
        geometry={flameGeo}
        position={[0, 0.138, 0]}
        visible={false}
      >
        <meshBasicMaterial
          color="#1d4ed8"
          transparent
          opacity={0.78}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Inner Roaring Blue Cone */}
      <mesh
        ref={innerFlameRef}
        geometry={innerGeo}
        position={[0, 0.138, 0]}
        visible={false}
      >
        <meshBasicMaterial
          color="#38bdf8"
          transparent
          opacity={0.92}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <pointLight
        ref={flameLightRef}
        position={[0, 0.19, 0]}
        intensity={0}
        distance={1.6}
        decay={2}
        color="#60a5fa"
      />
    </group>
  );
}
