import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { getEffectiveBurner, transientSceneState } from './sceneBridge';

const MAX_SHIMMER_RINGS = 16;

export function HeatShimmerAndPop() {
  const shimmerRef = useRef<THREE.InstancedMesh>(null);
  const popRingRef = useRef<THREE.Mesh>(null);
  const popAgeRef = useRef(99);
  const popOriginRef = useRef(new THREE.Vector3());
  const prevShatteredRef = useRef<Set<string>>(new Set());

  const ringGeo = useMemo(() => new THREE.TorusGeometry(0.048, 0.0022, 6, 24), []);
  const shimmerMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
    []
  );

  const popGeo = useMemo(() => new THREE.SphereGeometry(0.08, 24, 18), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(
    () => () => {
      ringGeo.dispose();
      shimmerMat.dispose();
      popGeo.dispose();
    },
    [ringGeo, shimmerMat, popGeo]
  );

  useFrame((state, delta) => {
    const inst = shimmerRef.current;
    if (!inst) return;
    const t = state.clock.elapsedTime;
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

    // Animate rising convective heat shimmer rings above hot vessels & burner
    let count = 0;
    const burner = getEffectiveBurner();
    if (burner.enabled) {
      for (let r = 0; r < 3; r++) {
        if (count >= MAX_SHIMMER_RINGS) break;
        const p = (t * 0.95 + r * 0.33) % 1.0;
        dummy.position.set(
          burner.position[0] + Math.sin(t * 5 + r) * 0.008,
          burner.position[1] + 0.25 + p * 0.28,
          burner.position[2]
        );
        dummy.rotation.set(Math.PI / 2, 0, t * 2 + r);
        const s = 0.55 + p * 0.85;
        dummy.scale.set(s, s, 0.4);
        dummy.updateMatrix();
        inst.setMatrixAt(count++, dummy.matrix);
      }
    }

    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i]!;
      if (v.shattered) continue;
      if (v.temperatureK < 338 && v.heatPower < 0.5) continue;
      for (let r = 0; r < 3; r++) {
        if (count >= MAX_SHIMMER_RINGS) break;
        const p = (t * 0.72 + r * 0.33 + i * 0.19) % 1.0;
        dummy.position.set(
          v.position[0] + Math.sin(t * 3.8 + r + i) * 0.01,
          v.position[1] + 0.2 + p * 0.24,
          v.position[2] + Math.cos(t * 3.1 + r) * 0.01
        );
        dummy.rotation.set(Math.PI / 2, 0, 0);
        const s = 0.65 + p * 0.65;
        dummy.scale.set(s, s, 0.35);
        dummy.updateMatrix();
        inst.setMatrixAt(count++, dummy.matrix);
      }
    }

    inst.count = count;
    inst.instanceMatrix.needsUpdate = true;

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
      <instancedMesh
        ref={shimmerRef}
        args={[ringGeo, shimmerMat, MAX_SHIMMER_RINGS]}
        frustumCulled={false}
        renderOrder={9}
      />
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
