import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import {
  buildVesselSpec,
  getVesselScale,
  type VesselGeometrySpec,
} from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive } from './sceneBridge';

export interface VesselSolidChunk {
  id: string;
  vesselId: string;
  reagentId: string;
  colorHex: string;
  localPos: [number, number, number];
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
const SPEC_CACHE: Record<string, VesselGeometrySpec> = {};

function getSpec(kind: string): VesselGeometrySpec {
  if (!SPEC_CACHE[kind]) {
    SPEC_CACHE[kind] = buildVesselSpec(kind as 'beaker');
  }
  return SPEC_CACHE[kind]!;
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Renders falling, sinking, swirling, dissolving, and surface-skittering
 * solid reagent chunks/crystals with per-particle crystalline shape variation
 * (prism / granule / flake) via a single matte InstancedMesh.
 */
export function SolidsInSolution3D() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => new THREE.DodecahedronGeometry(0.0046, 0), []);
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

      const spec = getSpec(v.kind);
      const vScale = getVesselScale(v.capacityMl);
      const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
      const topY = THREE.MathUtils.lerp(spec.liquidBaseY, spec.liquidMaxY, fillFrac);
      const spanY = Math.max(0.02, topY - spec.liquidBaseY);
      const localY = spec.liquidBaseY + Math.max(0, p.localPos[1]) * spanY;
      // Exact wall containment for tapered flasks (Erlenmeyer, round-bottom, etc.)
      const innerR = Math.max(0.012, spec.innerRadiusAtY(localY) * 0.78);

      const lx = p.localPos[0] * innerR * vScale;
      const lz = p.localPos[2] * innerR * vScale;
      const ly = localY * vScale;

      dummy.position.set(v.position[0] + lx, v.position[1] + ly, v.position[2] + lz);
      const spin = p.floating ? t * 4.5 + i : t * (v.stirRpm > 40 ? 2.4 : 0.38) + i * 1.1;
      dummy.rotation.set(spin * 0.7, spin, spin * 0.4);

      // Realistic per-particle crystalline shape variation: prism, granule, or flake
      const seed = hashId(p.id);
      const baseScale = THREE.MathUtils.clamp(p.size * (0.45 + 0.55 * p.remainingFrac), 0.35, 2.2) * Math.min(1.2, vScale);
      const shapeKind = Math.floor(seed * 3);
      if (shapeKind === 0) {
        dummy.scale.set(baseScale * 0.65, baseScale * 1.65, baseScale * 0.65); // prism crystal
      } else if (shapeKind === 1) {
        dummy.scale.set(baseScale * 1.45, baseScale * 0.48, baseScale * 1.2); // flake
      } else {
        dummy.scale.set(baseScale * 1.05, baseScale * 0.92, baseScale * 0.98); // chunky granule
      }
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
