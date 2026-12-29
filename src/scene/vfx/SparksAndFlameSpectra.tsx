import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  createGlowSpriteTexture,
  transientSceneState,
} from './sceneBridge';

const MAX_SPARKS = 140;

interface SparkParticle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  color: THREE.Color;
}

const ELEMENT_EMISSION_COLORS: Record<string, string> = {
  na: '#fbbf24', // sodium golden yellow
  k: '#c084fc',  // potassium lilac
  cu: '#10b981', // copper emerald
  sr: '#ef4444', // strontium crimson
  ba: '#a3e635', // barium apple green
  mg: '#ffffff', // magnesium blinding HDR white
  li: '#f43f5e',
};

export function SparksAndFlameSpectra() {
  const { camera } = useThree();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const cursorRef = useRef(0);
  const autoAccumRef = useRef(0);

  const glowTex = useMemo(() => createGlowSpriteTexture(64), []);
  const planeGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    [glowTex]
  );

  const sparks = useMemo<SparkParticle[]>(
    () =>
      Array.from({ length: MAX_SPARKS }, () => ({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.8,
        size: 0.02,
        color: new THREE.Color('#fbbf24'),
      })),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      sparkMat.dispose();
      glowTex.dispose();
    },
    [planeGeo, sparkMat, glowTex]
  );

  const spawnBurst = (
    origin: [number, number, number],
    colorHex: string,
    count: number,
    intensity: number
  ) => {
    for (let i = 0; i < count; i++) {
      const sp = sparks[cursorRef.current % MAX_SPARKS]!;
      cursorRef.current = (cursorRef.current + 1) % MAX_SPARKS;
      sp.alive = true;
      sp.pos.set(origin[0], origin[1], origin[2]);
      const theta = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.95) * intensity;
      sp.vel.set(
        Math.cos(theta) * spd * 0.55,
        0.55 + Math.random() * 1.15 * intensity,
        Math.sin(theta) * spd * 0.55
      );
      sp.age = 0;
      sp.life = 0.45 + Math.random() * 0.55;
      sp.size = (0.014 + Math.random() * 0.018) * (colorHex === '#ffffff' ? 1.45 : 1.0);
      sp.color.set(colorHex);
    }
  };

  useFrame((_, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);

    // Drain any queued bursts (from burner ignition, alkali metals, over-pressure shatter)
    while (transientSceneState.sparkBurstQueue.length > 0) {
      const b = transientSceneState.sparkBurstQueue.shift()!;
      spawnBurst(b.position, b.colorHex, b.kind === 'pop' ? 28 : 16, b.intensity);
    }

    // Periodic alkali-metal / combustion sparks for vessels containing Na, K, or Mg with high heat
    autoAccumRef.current += dt;
    if (autoAccumRef.current > 0.14) {
      autoAccumRef.current = 0;
      const vessels = useLabStore.getState().vessels;
      for (let i = 0; i < vessels.length; i++) {
        const v = vessels[i]!;
        if (v.shattered) continue;
        for (const el of ['na', 'k', 'mg', 'cu', 'sr', 'ba', 'li']) {
          if ((v.contents[el] ?? 0) > 0.0005 && (v.temperatureK > 315 || el === 'na' || el === 'k')) {
            const colorHex = ELEMENT_EMISSION_COLORS[el] ?? '#fbbf24';
            spawnBurst(
              [v.position[0], v.position[1] + 0.13, v.position[2]],
              colorHex,
              el === 'mg' ? 8 : 4,
              el === 'mg' ? 1.35 : 0.85
            );
            break;
          }
        }
      }
    }

    let visible = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = sparks[i]!;
      if (!sp.alive) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.alive = false;
        continue;
      }

      // Gravity + drag
      sp.vel.y -= 2.4 * dt;
      sp.pos.addScaledVector(sp.vel, dt);
      if (sp.pos.y < BENCH_TOP_Y + 0.008) {
        sp.pos.y = BENCH_TOP_Y + 0.008;
        sp.vel.y *= -0.35;
        sp.vel.x *= 0.7;
        sp.vel.z *= 0.7;
      }

      const fade = 1 - sp.age / sp.life;
      dummy.position.copy(sp.pos);
      dummy.quaternion.copy(camera.quaternion);
      dummy.scale.setScalar(sp.size * (0.4 + fade * 0.9));
      dummy.updateMatrix();
      inst.setMatrixAt(visible, dummy.matrix);

      // Natural spark brightness (no blown-out neon blobs)
      tmpColor.copy(sp.color).multiplyScalar(1.35 * fade);
      inst.setColorAt(visible, tmpColor);
      visible++;
    }

    inst.count = visible;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[planeGeo, sparkMat, MAX_SPARKS]}
      frustumCulled={false}
      renderOrder={11}
    />
  );
}
