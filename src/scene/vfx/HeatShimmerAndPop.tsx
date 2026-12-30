import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { transientSceneState } from './sceneBridge';

/**
 * Handles pressure-shatter shockwave pop & spark burst trigger.
 * Rising thermal vapor/steam is rendered exclusively by VolumetricSmokeSystem's
 * soft procedural FBM shader (no hard torus rings).
 */
export function HeatShimmerAndPop() {
  const popRingRef = useRef<THREE.Mesh>(null);
  const popAgeRef = useRef(99);
  const popOriginRef = useRef(new THREE.Vector3());
  const prevShatteredRef = useRef<Set<string>>(new Set());

  const popGeo = useMemo(() => new THREE.SphereGeometry(0.08, 24, 18), []);

  useEffect(
    () => () => {
      popGeo.dispose();
    },
    [popGeo]
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const vessels = useLabStore.getState().vessels;

    // Detect newly shattered vessel to fire a crisp shockwave pop + spark burst
    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i]!;
      if (v.shattered && !prevShatteredRef.current.has(v.id)) {
        prevShatteredRef.current.add(v.id);
        popOriginRef.current.set(v.position[0], v.position[1] + 0.12, v.position[2]);
        popAgeRef.current = 0;
        transientSceneState.sparkBurstQueue.push({
          id: transientSceneState.nextBurstId++,
          position: [v.position[0], v.position[1] + 0.12, v.position[2]],
          colorHex: '#e0f2fe',
          intensity: 1.4,
          kind: 'pop',
        });
      }
    }

    // Expanding pop shockwave sphere
    if (popRingRef.current) {
      if (popAgeRef.current < 0.45) {
        popAgeRef.current += dt;
        const frac = popAgeRef.current / 0.45;
        popRingRef.current.visible = true;
        popRingRef.current.position.copy(popOriginRef.current);
        popRingRef.current.scale.setScalar(1 + frac * 5.2);
        const mat = popRingRef.current.material as THREE.MeshBasicMaterial;
        mat.opacity = (1 - frac) * 0.58;
      } else {
        popRingRef.current.visible = false;
      }
    }
  });

  return (
    <group>
      <mesh ref={popRingRef} geometry={popGeo} visible={false} renderOrder={12}>
        <meshBasicMaterial
          color="#f0f9ff"
          transparent
          opacity={0.5}
          wireframe={false}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
