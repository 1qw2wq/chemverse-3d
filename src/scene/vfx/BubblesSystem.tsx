import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive } from './sceneBridge';

const MAX_BUBBLES = 220;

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

const MOBILE_MAX_BUBBLES = 64;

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

  const sphereGeo = useMemo(() => new THREE.SphereGeometry(1, 8, 8), []);
  const bubbleMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#cbd5e1',
        transparent: true,
        opacity: 0.36,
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
    if (spawnAccumRef.current > 0.035) {
      spawnAccumRef.current = 0;

      // Dense effervescent micro-bubble streams rising directly from submerged reacting solidParticles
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
            (sp.localPos[0] + (Math.random() - 0.5) * 0.08) * sb.radius * svScale,
            (sb.baseY + Math.max(0.02, sp.localPos[1]) * sSpanY) * svScale,
            (sp.localPos[2] + (Math.random() - 0.5) * 0.08) * sb.radius * svScale
          );
          b.speed = 0.14 + Math.random() * 0.16;
          b.radius = 0.0014 + Math.random() * 0.0018;
          b.phase = Math.random() * 6.28;
        }
      }

      for (let i = 0; i < vessels.length; i++) {
        const v = getVesselSnapshotOrLive(vessels[i]!.id) ?? vessels[i]!;
        if (v.shattered || v.volumeMl < 2) continue;
        const isBoiling = v.temperatureK > 362;
        const hasGasRxn = v.smokeEmissions.length > 0 || v.foamExpansion > 0.02;
        const rateSum = Object.values(v.activeReactionRates).reduce((a, b) => a + b, 0);
        const intensity = isBoiling ? 1.0 : hasGasRxn ? 0.7 : rateSum > 0.003 ? 0.35 : 0;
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

      const wobbleX = Math.sin(t * 7.5 + b.phase) * 0.0024;
      const wobbleZ = Math.cos(t * 6.8 + b.phase) * 0.0024;
      dummy.position.set(
        v.position[0] + b.localOffset.x + wobbleX,
        v.position[1] + b.localOffset.y,
        v.position[2] + b.localOffset.z + wobbleZ
      );
      dummy.scale.setScalar(b.radius);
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
