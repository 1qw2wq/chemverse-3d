import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive } from './sceneBridge';

const MAX_BUBBLES = 220;
const MOBILE_MAX_BUBBLES = 64;

const BUBBLE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const BUBBLE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float rim = pow(max(1.0 - ndotv, 0.0), 2.2);

    vec3 lightDir = normalize(vec3(0.45, 0.85, 0.55));
    vec3 H = normalize(lightDir + V);
    float spec = pow(max(dot(N, H), 0.0), 28.0);

    vec3 col = mix(vec3(0.76, 0.84, 0.89), vec3(0.95, 0.98, 1.0), rim * 0.7 + spec * 0.5);
    float alpha = clamp(0.08 + rim * 0.58 + spec * 0.42, 0.05, 0.78);
    gl_FragColor = vec4(col, alpha);
  }
`;

interface BubbleItem {
  alive: boolean;
  vesselId: string;
  localOffset: THREE.Vector3;
  speed: number;
  radius: number;
  phase: number;
}

const SPEC_CACHE: Record<string, { baseY: number; maxY: number; radius: number }> = {};

function getBounds(kind: string) {
  if (!SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    SPEC_CACHE[kind] = {
      baseY: s.liquidBaseY + 0.008,
      maxY: s.liquidMaxY,
      radius: Math.max(0.014, s.innerRadiusAtY(s.liquidBaseY + 0.03) * 0.72),
    };
  }
  return SPEC_CACHE[kind]!;
}

export function BubblesSystem() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const spawnAccumRef = useRef(0);
  const cursorRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const bubbles = useMemo<BubbleItem[]>(
    () =>
      Array.from({ length: MAX_BUBBLES }, () => ({
        alive: false,
        vesselId: '',
        localOffset: new THREE.Vector3(),
        speed: 0.1,
        radius: 0.0025,
        phase: 0,
      })),
    []
  );

  const sphereGeo = useMemo(() => new THREE.SphereGeometry(1, 10, 8), []);
  const bubbleMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BUBBLE_VERTEX_SHADER,
        fragmentShader: BUBBLE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(
    () => () => {
      sphereGeo.dispose();
      bubbleMat.dispose();
    },
    [sphereGeo, bubbleMat]
  );

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useLabStore.getState();

    const clearNonce = (store as unknown as { clearVfxNonce?: number }).clearVfxNonce ?? 0;
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      for (let i = 0; i < MAX_BUBBLES; i++) {
        bubbles[i]!.alive = false;
      }
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      return;
    }

    const isMobile = Boolean((store as unknown as { mobileMode?: boolean }).mobileMode);
    const maxActive = isMobile ? MOBILE_MAX_BUBBLES : MAX_BUBBLES;
    const vessels = store.vessels;

    spawnAccumRef.current += dt;
    if (spawnAccumRef.current > 0.032) {
      spawnAccumRef.current = 0;

      // Dense effervescent micro-bubble streams rising from submerged reacting solidParticles
      const solids = (store as unknown as {
        solidParticles?: Array<{
          vesselId: string;
          localPos: [number, number, number];
          remainingFrac: number;
          effervescent: boolean;
        }>;
      }).solidParticles;
      if (solids && solids.length > 0) {
        for (let si = 0; si < solids.length; si++) {
          const sp = solids[si]!;
          if (!sp.effervescent || sp.remainingFrac <= 0.04) continue;
          const sv = getVesselSnapshotOrLive(sp.vesselId);
          if (!sv || sv.shattered || sv.volumeMl < 2) continue;
          const sb = getBounds(sv.kind);
          const svScale = getVesselScale(sv.capacityMl);
          const fillF = THREE.MathUtils.clamp(sv.volumeMl / Math.max(sv.capacityMl, 1), 0.04, 0.96);
          const sTopY = THREE.MathUtils.lerp(sb.baseY, sb.maxY, fillF);
          const sSpanY = Math.max(0.02, sTopY - sb.baseY);
          const b = bubbles[cursorRef.current % MAX_BUBBLES]!;
          cursorRef.current = (cursorRef.current + 1) % MAX_BUBBLES;
          b.alive = true;
          b.vesselId = sv.id;
          b.localOffset.set(
            (sp.localPos[0] + (Math.random() - 0.5) * 0.09) * sb.radius * svScale,
            (sb.baseY + Math.max(0.02, sp.localPos[1]) * sSpanY) * svScale,
            (sp.localPos[2] + (Math.random() - 0.5) * 0.09) * sb.radius * svScale
          );
          b.speed = 0.14 + Math.random() * 0.16;
          b.radius = 0.0014 + Math.random() * 0.0019;
          b.phase = Math.random() * 6.28;
        }
      }

      for (let i = 0; i < vessels.length; i++) {
        const v = getVesselSnapshotOrLive(vessels[i]!.id) ?? vessels[i]!;
        if (v.shattered || v.volumeMl < 2) continue;
        const isBoiling = v.temperatureK > 362;
        const hasGasRxn = v.smokeEmissions.length > 0 || v.foamExpansion > 0.02;
        const rateSum = Object.values(v.activeReactionRates).reduce((a, b) => a + b, 0);
        const intensity = isBoiling ? 1.0 : hasGasRxn ? 0.72 : rateSum > 0.003 ? 0.36 : 0;
        if (intensity <= 0) continue;

        const bounds = getBounds(v.kind);
        const vScale = getVesselScale(v.capacityMl);
        const count = Math.ceil(intensity * 2);
        for (let c = 0; c < count; c++) {
          const b = bubbles[cursorRef.current % MAX_BUBBLES]!;
          cursorRef.current = (cursorRef.current + 1) % MAX_BUBBLES;
          b.alive = true;
          b.vesselId = v.id;
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * bounds.radius * vScale;
          b.localOffset.set(Math.cos(a) * r, bounds.baseY * vScale, Math.sin(a) * r);
          b.speed = (0.12 + Math.random() * 0.18) * (isBoiling ? 1.55 : 1.0);
          b.radius = (0.0018 + Math.random() * 0.0026) * (isBoiling ? 1.3 : 1.0);
          b.phase = Math.random() * 6.28;
        }
      }
    }

    let visible = 0;
    for (let i = 0; i < MAX_BUBBLES; i++) {
      if (visible >= maxActive) break;
      const b = bubbles[i]!;
      if (!b.alive) continue;
      const v = getVesselSnapshotOrLive(b.vesselId);
      if (!v || v.shattered || v.volumeMl < 1) {
        b.alive = false;
        continue;
      }
      const bounds = getBounds(v.kind);
      const vScale = getVesselScale(v.capacityMl);
      const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
      const topY = THREE.MathUtils.lerp(bounds.baseY, bounds.maxY, fillFrac) * vScale;

      b.localOffset.y += b.speed * dt;
      if (b.localOffset.y >= topY) {
        b.alive = false;
        continue;
      }

      // Helical wobble + slight meniscus expansion right before popping
      const heightFrac = b.localOffset.y / Math.max(topY, 0.01);
      const popScale = heightFrac > 0.88 ? 1.0 + (heightFrac - 0.88) * 3.8 : 1.0;
      const wobbleX = Math.sin(t * 7.8 + b.phase + b.localOffset.y * 28.0) * 0.0026;
      const wobbleZ = Math.cos(t * 6.9 + b.phase + b.localOffset.y * 25.0) * 0.0026;
      dummy.position.set(
        v.position[0] + b.localOffset.x + wobbleX,
        v.position[1] + b.localOffset.y,
        v.position[2] + b.localOffset.z + wobbleZ
      );
      dummy.scale.setScalar(b.radius * popScale);
      dummy.updateMatrix();
      inst.setMatrixAt(visible++, dummy.matrix);
    }

    inst.count = visible;
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[sphereGeo, bubbleMat, MAX_BUBBLES]}
      frustumCulled={false}
      renderOrder={7}
    />
  );
}
