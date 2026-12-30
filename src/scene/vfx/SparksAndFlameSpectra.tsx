import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { transientSceneState } from './sceneBridge';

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
  na: '#fbbf24',
  k: '#c084fc',
  cu: '#10b981',
  sr: '#ef4444',
  ba: '#a3e635',
  mg: '#f8fafc',
  li: '#f43f5e',
};

const REACTIVE_MEDIA_KEYS = ['h2o', 'hcl', 'h2so4', 'hno3', 'acetic_acid', 'h3po4'];

const LIQUID_SPEC_CACHE: Record<string, { baseY: number; maxY: number }> = {};
function getSurfaceY(kind: string, capacityMl: number, volumeMl: number, baseYWorld: number): number {
  if (!LIQUID_SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    LIQUID_SPEC_CACHE[kind] = { baseY: s.liquidBaseY, maxY: s.liquidMaxY };
  }
  const spec = LIQUID_SPEC_CACHE[kind]!;
  const frac = THREE.MathUtils.clamp(volumeMl / Math.max(capacityMl, 1), 0.04, 0.96);
  const localTopY = THREE.MathUtils.lerp(spec.baseY, spec.maxY, frac);
  return baseYWorld + localTopY * getVesselScale(capacityMl);
}

function createStreakTexture(w = 32, h = 96): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Crisp razor-thin glowing ember filament (not a fat oval banana!)
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.14, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.48)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.36, Math.max(1.2, w * 0.09), h * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function SparksAndFlameSpectra() {
  const { camera } = useThree();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const cursorRef = useRef(0);
  const autoAccumRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const streakTex = useMemo(() => createStreakTexture(32, 96), []);
  const planeGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: streakTex,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [streakTex]
  );

  const sparks = useMemo<SparkParticle[]>(
    () =>
      Array.from({ length: MAX_SPARKS }, () => ({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.8,
        size: 0.015,
        color: new THREE.Color('#fbbf24'),
      })),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const hotCore = useMemo(() => new THREE.Color('#fff7ed'), []);
  const coolEmber = useMemo(() => new THREE.Color('#c2410c'), []);
  const screenVel = useMemo(() => new THREE.Vector3(), []);
  const camRight = useMemo(() => new THREE.Vector3(), []);
  const camUp = useMemo(() => new THREE.Vector3(), []);
  const rollQ = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      sparkMat.dispose();
      streakTex.dispose();
    },
    [planeGeo, sparkMat, streakTex]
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
      sp.life = 0.28 + Math.random() * 0.32;
      // Tiny crisp 1.8 - 3.2 mm incandescent ember needles
      sp.size = (0.0018 + Math.random() * 0.0014) * (colorHex === '#f8fafc' ? 1.25 : 1.0);
      sp.color.set(colorHex);
    }
  };

  useFrame((_, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const store = useLabStore.getState();

    const clearNonce = (store as unknown as { clearVfxNonce?: number }).clearVfxNonce ?? 0;
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      for (let i = 0; i < MAX_SPARKS; i++) {
        sparks[i]!.alive = false;
      }
      transientSceneState.sparkBurstQueue.length = 0;
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      return;
    }

    while (transientSceneState.sparkBurstQueue.length > 0) {
      const b = transientSceneState.sparkBurstQueue.shift()!;
      spawnBurst(b.position, b.colorHex, b.kind === 'pop' ? 28 : 16, b.intensity);
    }

    autoAccumRef.current += dt;
    if (autoAccumRef.current > 0.14) {
      autoAccumRef.current = 0;
      const vessels = store.vessels;
      for (let i = 0; i < vessels.length; i++) {
        const v = vessels[i]!;
        if (v.shattered || v.volumeMl < 1) continue;
        const hasReactiveMedium = REACTIVE_MEDIA_KEYS.some((k) => (v.contents[k] ?? 0) > 0.0005);
        if (!hasReactiveMedium && v.temperatureK <= 350) continue;

        const surfY = getSurfaceY(v.kind, v.capacityMl, v.volumeMl, v.position[1]);
        for (const el of ['na', 'k', 'mg', 'cu', 'sr', 'ba', 'li']) {
          if ((v.contents[el] ?? 0) > 0.0005 && (hasReactiveMedium || v.temperatureK > 350)) {
            const colorHex = ELEMENT_EMISSION_COLORS[el] ?? '#fbbf24';
            spawnBurst(
              [v.position[0], surfY + 0.004, v.position[2]],
              colorHex,
              el === 'mg' ? 6 : 3,
              el === 'mg' ? 1.1 : 0.72
            );
            break;
          }
        }
      }
    }

    camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

    let visible = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = sparks[i]!;
      if (!sp.alive) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.alive = false;
        continue;
      }

      sp.vel.y -= 2.4 * dt;
      sp.pos.addScaledVector(sp.vel, dt);
      if (sp.pos.y < BENCH_TOP_Y + 0.008) {
        sp.pos.y = BENCH_TOP_Y + 0.008;
        sp.vel.y *= -0.35;
        sp.vel.x *= 0.7;
        sp.vel.z *= 0.7;
      }

      const lifeFrac = sp.age / sp.life;
      const fade = 1 - lifeFrac;

      // Velocity-aligned streaked orientation in screen space
      screenVel.copy(sp.vel);
      const vx = screenVel.dot(camRight);
      const vy = screenVel.dot(camUp);
      const angle = Math.atan2(vy, vx) - Math.PI * 0.5;
      const speedMag = Math.hypot(vx, vy);
      const stretch = THREE.MathUtils.clamp(1.3 + speedMag * 2.2, 1.3, 3.0);

      dummy.position.copy(sp.pos);
      dummy.quaternion.copy(camera.quaternion);
      rollQ.setFromAxisAngle(zAxis, angle);
      dummy.quaternion.multiply(rollQ);
      dummy.scale.set(sp.size * (0.45 + fade * 0.65), sp.size * stretch * (0.45 + fade * 0.65), 1);
      dummy.updateMatrix();
      inst.setMatrixAt(visible, dummy.matrix);

      // Realistic thermal cooling shift: white-hot core -> element emission color -> deep orange ember
      if (lifeFrac < 0.22) {
        tmpColor.copy(hotCore).lerp(sp.color, lifeFrac / 0.22);
      } else {
        tmpColor.copy(sp.color).lerp(coolEmber, (lifeFrac - 0.22) / 0.78 * 0.65);
      }
      tmpColor.multiplyScalar(1.35 * fade);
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
