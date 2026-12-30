import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { getVesselSnapshotOrLive } from './sceneBridge';

const NEEDLES_PER_VESSEL = 26;
const MAX_TOTAL_NEEDLES = 130;

interface NeedleSpec {
  angle: number;
  tilt: number;
  radiusFrac: number;
  heightScale: number;
  widthScale: number;
  twist: number;
}

export function CrystalGrowth3D() {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const needles = useMemo<NeedleSpec[]>(() => {
    let seed = 9001;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    return Array.from({ length: NEEDLES_PER_VESSEL }, (_, idx) => ({
      angle: (idx / NEEDLES_PER_VESSEL) * Math.PI * 2 + (rand() - 0.5) * 0.4,
      tilt: 0.18 + rand() * 0.72,
      radiusFrac: 0.08 + rand() * 0.42,
      heightScale: 0.45 + rand() * 0.85,
      widthScale: 0.5 + rand() * 0.65,
      twist: rand() * Math.PI,
    }));
  }, []);

  const crystalGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(0.0042, 0.068, 5);
    g.translate(0, 0.034, 0);
    return g;
  }, []);

  const crystalMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#e5ebf0',
        roughness: 0.28, // crisp faceted translucent crystal needles
        metalness: 0.08,
        transparent: true,
        opacity: 0.88,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const smoothProgRef = useRef<Record<string, number>>({});

  useEffect(
    () => () => {
      crystalGeo.dispose();
      crystalMat.dispose();
    },
    [crystalGeo, crystalMat]
  );

  useFrame((_, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const vessels = useLabStore.getState().vessels;

    let count = 0;
    for (let vi = 0; vi < vessels.length; vi++) {
      const v = getVesselSnapshotOrLive(vessels[vi]!.id) ?? vessels[vi]!;
      const targetProg = THREE.MathUtils.clamp(v.crystalProgress, 0, 1);
      const prev = smoothProgRef.current[v.id] ?? 0;
      const prog = THREE.MathUtils.lerp(prev, targetProg, Math.min(1, dt * 2.2));
      smoothProgRef.current[v.id] = prog;
      if (prog < 0.015 || v.shattered) continue;

      const isSilver = Boolean(v.contents['agno3']);
      const isCopper = Boolean(v.contents['cuso4']) && !isSilver;
      tmpColor.set(isSilver ? '#aeb5be' : isCopper ? '#2b7ea1' : '#e6ecf2');
      crystalMat.metalness = isSilver ? 0.45 : 0.04;
      crystalMat.roughness = isSilver ? 0.42 : 0.52;

      for (let ni = 0; ni < NEEDLES_PER_VESSEL; ni++) {
        if (count >= MAX_TOTAL_NEEDLES) break;
        const spec = needles[ni]!;
        const localProg = THREE.MathUtils.clamp((prog - ni * 0.018) * 1.45, 0, 1);
        if (localProg <= 0.01) continue;

        const r = 0.042 * spec.radiusFrac;
        dummy.position.set(
          v.position[0] + Math.cos(spec.angle) * r,
          v.position[1] + 0.012,
          v.position[2] + Math.sin(spec.angle) * r
        );
        dummy.rotation.set(
          Math.sin(spec.angle) * spec.tilt,
          spec.twist,
          Math.cos(spec.angle) * spec.tilt
        );
        const h = spec.heightScale * localProg;
        const w = spec.widthScale * (0.35 + localProg * 0.65);
        dummy.scale.set(w, h, w);
        dummy.updateMatrix();
        inst.setMatrixAt(count, dummy.matrix);
        inst.setColorAt(count, tmpColor);
        count++;
      }
    }

    inst.count = count;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[crystalGeo, crystalMat, MAX_TOTAL_NEEDLES]}
      frustumCulled={false}
      renderOrder={5}
    />
  );
}
