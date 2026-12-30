import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive } from './sceneBridge';

export interface VesselSolidChunk {
  id: string;
  vesselId: string;
  reagentId: string;
  colorHex: string;
  localPos: [number, number, number]; // x, z normalized in -1..1, y in 0..1.15
  velY: number;
  size: number;
  remainingFrac: number;
  reactive: boolean;
  effervescent: boolean;
  floating: boolean;
}

interface ExtendedSolidsStore {
  solidParticles?: VesselSolidChunk[];
}

const MAX_SOLIDS = 180;
const BOUNDS_CACHE: Record<string, { baseY: number; maxY: number; radius: number }> = {};

function getBounds(kind: string) {
  if (!BOUNDS_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    BOUNDS_CACHE[kind] = {
      baseY: s.liquidBaseY + 0.006,
      maxY: s.liquidMaxY,
      radius: Math.max(0.015, s.innerRadiusAtY(s.liquidBaseY + 0.025) * 0.72),
    };
  }
  return BOUNDS_CACHE[kind]!;
}

/**
 * Renders falling, sinking, swirling, dissolving, and surface-skittering
 * solid reagent chunks/crystals inside vessels via a single matte InstancedMesh
 * (zero React re-renders inside useFrame).
 */
export function SolidsInSolution3D() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.DodecahedronGeometry(0.0048, 0), []);
  const mat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.78,
        metalness: 0.08,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat]
  );

  useFrame((state) => {
    const inst = meshRef.current;
    if (!inst) return;
    const solids = (useLabStore.getState() as unknown as ExtendedSolidsStore).solidParticles;
    if (!solids || solids.length === 0) {
      inst.count = 0;
      return;
    }

    const t = state.clock.elapsedTime;
    let visible = 0;

    for (let i = 0; i < solids.length && visible < MAX_SOLIDS; i++) {
      const p = solids[i]!;
      if (p.remainingFrac <= 0.03) continue;
      const v = getVesselSnapshotOrLive(p.vesselId);
      if (!v || v.shattered) continue;

      const bounds = getBounds(v.kind);
      const vScale = getVesselScale(v.capacityMl);
      const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
      const topY = THREE.MathUtils.lerp(bounds.baseY, bounds.maxY, fillFrac);
      const spanY = Math.max(0.02, topY - bounds.baseY);

      const lx = p.localPos[0] * bounds.radius * vScale;
      const lz = p.localPos[2] * bounds.radius * vScale;
      const ly = (bounds.baseY + Math.max(0, p.localPos[1]) * spanY) * vScale;

      dummy.position.set(v.position[0] + lx, v.position[1] + ly, v.position[2] + lz);
      // Gentle tumbling when falling or floating alkali metal skittering
      const spin = p.floating ? t * 4.5 + i : t * (v.stirRpm > 40 ? 2.4 : 0.4) + i * 1.1;
      dummy.rotation.set(spin * 0.7, spin, spin * 0.4);
      const sc = THREE.MathUtils.clamp(p.size * (0.45 + 0.55 * p.remainingFrac), 0.35, 2.4) * Math.min(1.25, vScale);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      inst.setMatrixAt(visible, dummy.matrix);

      tmpColor.set(p.colorHex || '#d4d8dd');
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
      args={[geo, mat, MAX_SOLIDS]}
      frustumCulled={false}
      renderOrder={5}
    />
  );
}
