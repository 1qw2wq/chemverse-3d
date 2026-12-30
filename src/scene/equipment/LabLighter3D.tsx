import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';

interface ExtendedLighterSlice {
  lighter?: {
    enabled?: boolean;
    targetVesselId?: string | null;
    flamePower?: number;
  };
}

/**
 * Portable 3D Lab Piezo Lighter / Pocket Torch positioned beneath the
 * target vessel's base when `lighter.enabled` is true.
 * Uses strictly primitive selectors and zero React re-renders inside useFrame.
 */
export function LabLighter3D() {
  const enabled = useLabStore((s) =>
    Boolean((s as unknown as ExtendedLighterSlice).lighter?.enabled)
  );
  const targetVesselId = useLabStore(
    (s) => (s as unknown as ExtendedLighterSlice).lighter?.targetVesselId ?? null
  );

  const rootRef = useRef<THREE.Group>(null);
  const outerFlameRef = useRef<THREE.Mesh>(null);
  const innerFlameRef = useRef<THREE.Mesh>(null);
  const lightRef = useRef<THREE.PointLight>(null);

  const outerGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.0005, 0),
      new THREE.Vector2(0.007, 0.005),
      new THREE.Vector2(0.0085, 0.016),
      new THREE.Vector2(0.0048, 0.036),
      new THREE.Vector2(0.0004, 0.052),
    ];
    return new THREE.LatheGeometry(pts, 14);
  }, []);

  const innerGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.0004, 0),
      new THREE.Vector2(0.0042, 0.005),
      new THREE.Vector2(0.0028, 0.018),
      new THREE.Vector2(0.0002, 0.026),
    ];
    return new THREE.LatheGeometry(pts, 12);
  }, []);

  useEffect(
    () => () => {
      outerGeo.dispose();
      innerGeo.dispose();
    },
    [outerGeo, innerGeo]
  );

  useFrame((state) => {
    if (!rootRef.current) return;
    const store = useLabStore.getState();
    const l = (store as unknown as ExtendedLighterSlice).lighter;
    if (!l?.enabled) {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    const vId = l.targetVesselId ?? store.selectedVesselId;
    const v = store.vessels.find((item) => item.id === vId);
    if (!v || v.shattered) {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    rootRef.current.visible = true;
    const t = state.clock.elapsedTime;
    const power = THREE.MathUtils.clamp(l.flamePower ?? 0.7, 0.2, 1.0);
    // Position handheld lighter angled neatly right beside/under the vessel's right lower edge
    rootRef.current.position.set(v.position[0] + 0.075, v.position[1] + 0.018, v.position[2] + 0.03);
    rootRef.current.rotation.set(0, -0.35, 0.92);

    const flicker = 1 + Math.sin(t * 29.0) * 0.08 + Math.cos(t * 17.0) * 0.05;
    if (outerFlameRef.current) {
      outerFlameRef.current.scale.set(
        0.78 + power * 0.3,
        (0.68 + power * 0.75) * flicker,
        0.78 + power * 0.3
      );
    }
    if (innerFlameRef.current) {
      innerFlameRef.current.scale.set(
        0.75 + power * 0.25,
        (0.62 + power * 0.65) * flicker,
        0.75 + power * 0.25
      );
    }
    if (lightRef.current) {
      const modeMult =
        store.lightingMode === 'daylight' ? 0.35 : store.lightingMode === 'uv_darkroom' ? 1.15 : 0.85;
      lightRef.current.intensity = (0.55 + power * 0.55) * modeMult * flicker;
    }
  });

  if (!enabled && !targetVesselId) return null;

  return (
    <group ref={rootRef} visible={false}>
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
      {/* Orange outer flame */}
      <mesh ref={outerFlameRef} geometry={outerGeo} position={[0, 0.005, 0]} rotation={[0, 0, -0.92]}>
        <meshBasicMaterial
          color="#f97316"
          transparent
          opacity={0.78}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Blue inner cone */}
      <mesh ref={innerFlameRef} geometry={innerGeo} position={[0, 0.005, 0]} rotation={[0, 0, -0.92]}>
        <meshBasicMaterial
          color="#38bdf8"
          transparent
          opacity={0.88}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <pointLight ref={lightRef} position={[0, 0.028, 0]} intensity={0} distance={0.9} decay={2} color="#fb923c" />
    </group>
  );
}
