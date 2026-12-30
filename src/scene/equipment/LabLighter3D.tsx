import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { createLabFlameMaterial } from './flameShader';

interface ExtendedLighterSlice {
  lighter?: {
    enabled?: boolean;
    targetVesselId?: string | null;
    flamePower?: number;
  };
}

const FLAME_PLANE_ANGLES = [0, Math.PI / 3, (Math.PI * 2) / 3];
const LIGHTER_FLAME_H = 0.056;

/**
 * Portable 3D Lab Piezo Lighter / Pocket Torch positioned beneath the
 * target vessel's base when `lighter.enabled` is true.
 * Renders a volumetric 3-plane crossed GLSL turbulent flame (zero solid cones).
 */
export function LabLighter3D() {
  const enabled = useLabStore((s) =>
    Boolean(
      (s as unknown as ExtendedLighterSlice).lighter?.enabled ||
        s.retortStand.underStandHeat === 'lighter'
    )
  );
  const targetVesselId = useLabStore(
    (s) => (s as unknown as ExtendedLighterSlice).lighter?.targetVesselId ?? null
  );

  const rootRef = useRef<THREE.Group>(null);
  const flameRigRef = useRef<THREE.Group>(null);
  const flameWrapRef = useRef<THREE.Group>(null);
  const lightRef = useRef<THREE.PointLight>(null);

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

  useFrame((state) => {
    if (!rootRef.current) return;
    const store = useLabStore.getState();
    const l = (store as unknown as ExtendedLighterSlice).lighter;
    const stand = store.retortStand;
    const underStandLighter = stand.visible && stand.underStandHeat === 'lighter';
    if (!l?.enabled && !underStandLighter) {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    const vId = l?.targetVesselId ?? stand.mountedVesselId ?? store.selectedVesselId;
    const v = vId ? store.vessels.find((item) => item.id === vId) : undefined;
    const targetOnStand = Boolean(
      underStandLighter || (stand.visible && v && v.id === stand.mountedVesselId)
    );

    if (!targetOnStand && (!v || v.shattered)) {
      rootRef.current.visible = false;
      if (lightRef.current) lightRef.current.intensity = 0;
      return;
    }

    rootRef.current.visible = true;
    const t = state.clock.elapsedTime;
    const power = THREE.MathUtils.clamp(l?.flamePower ?? 0.7, 0.2, 1.0);
    if (targetOnStand) {
      // Upright directly centered underneath the Retort Stand ring/gauze!
      rootRef.current.position.set(stand.position[0], stand.position[1] + 0.088, stand.position[2]);
      rootRef.current.rotation.set(0, 0, 0);
      if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, 0);
    } else if (v) {
      // Handheld lighter angled neatly right beside/under the bench vessel's right lower edge
      rootRef.current.position.set(v.position[0] + 0.075, v.position[1] + 0.018, v.position[2] + 0.03);
      rootRef.current.rotation.set(0, -0.35, 0.92);
      if (flameWrapRef.current) flameWrapRef.current.rotation.set(0, 0, -0.92);
    }

    const flicker = 1 + Math.sin(t * 27.0) * 0.06 + Math.cos(t * 19.0) * 0.035;
    if (flameRigRef.current) {
      flameRigRef.current.scale.set(
        0.82 + power * 0.3,
        (0.75 + power * 0.65) * flicker,
        0.82 + power * 0.3
      );
    }

    const fu = flameMat.uniforms;
    fu.uTime!.value = t;
    // Balanced piezo torch flame: crisp blue base + incandescent yellow/orange turbulent tip
    fu.uAirCollar!.value = 0.26;
    fu.uGasFlow!.value = power;
    fu.uClamped!.value = 0.0;
    fu.uSaltMix!.value = 0.0;
    fu.uOpacityScale!.value = 1.15;

    if (lightRef.current) {
      const modeMult =
        store.lightingMode === 'daylight' ? 0.32 : store.lightingMode === 'uv_darkroom' ? 1.1 : 0.78;
      lightRef.current.intensity = (0.36 + power * 0.38) * modeMult * flicker;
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
    </group>
  );
}
