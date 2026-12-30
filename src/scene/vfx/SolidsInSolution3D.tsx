import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import {
  buildVesselSpec,
  getVesselScale,
  type VesselGeometrySpec,
} from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive, transientSceneState } from './sceneBridge';

export type SolidParticleKind = 'metal' | 'crystal' | 'powder' | 'floc';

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
  kind?: SolidParticleKind;
}

interface ExtendedSolidsStore {
  solidParticles?: VesselSolidChunk[];
}

const MAX_METALS = 64;
const MAX_CRYSTALS = 120;
const MAX_PLATELETS = 160;
const MAX_FLOCS = 260;

const ALKALI_METALS = new Set(['na', 'k', 'li']);
const CRYSTAL_IDS = new Set([
  'cuso4',
  'kmno4',
  'k2cr2o7',
  'k2cro4',
  'nacl',
  'ki',
  'fecl3',
  'cocl2',
  'niso4',
  'na_acetate',
  'sucrose',
  'glucose',
  'crcl3',
  'k3fe_cn_6',
  'k4fe_cn_6',
]);
const METAL_IDS = new Set(['na', 'k', 'li', 'ca', 'mg', 'al', 'zn', 'fe', 'cu', 'ag', 'pb', 'sn', 'ni']);
const GOLD_PLATELET_HEXES = new Set(['#d19b12', '#eab308', '#facc15', '#ca8a04', '#d4a017', '#c89614']);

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

function inferKind(p: VesselSolidChunk): SolidParticleKind {
  if (p.kind) return p.kind;
  const id = p.reagentId.toLowerCase();
  if (METAL_IDS.has(id)) return 'metal';
  if (CRYSTAL_IDS.has(id)) return 'crystal';
  return 'powder';
}

function isGoldPlatelet(p: VesselSolidChunk): boolean {
  const id = p.reagentId.toLowerCase();
  if (id === 'pbi2') return true;
  return GOLD_PLATELET_HEXES.has((p.colorHex || '').toLowerCase());
}

/**
 * 4 physically distinct InstancedMesh layers for in-water particles:
 *  1) Metallic / molten globules (high metalness, low roughness; alkali metals publish live origins)
 *  2) Translucent faceted crystal shards (octahedral prisms dissolving in solution)
 *  3) Shimmering hexagonal PbI2 Golden Rain platelets (fluttering spangles w/ metallic glint)
 *  4) Delicate matte precipitate micro-flocs & powders (AgCl, Prussian Blue, etc.)
 * Zero React re-renders inside useFrame and zero per-frame allocations.
 */
export function SolidsInSolution3D() {
  const metalRef = useRef<THREE.InstancedMesh>(null);
  const crystalRef = useRef<THREE.InstancedMesh>(null);
  const plateletRef = useRef<THREE.InstancedMesh>(null);
  const flocRef = useRef<THREE.InstancedMesh>(null);

  const metalGeo = useMemo(() => new THREE.IcosahedronGeometry(0.0052, 1), []);
  const metalMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.86,
        roughness: 0.22,
      }),
    []
  );

  const crystalGeo = useMemo(() => new THREE.OctahedronGeometry(0.0046, 0), []);
  const crystalMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.24,
        metalness: 0.04,
        transparent: true,
        opacity: 0.86,
      }),
    []
  );

  // Shimmering flat hexagonal platelet for PbI2 Golden Rain precipitate
  const plateletGeo = useMemo(() => new THREE.CylinderGeometry(0.0034, 0.0034, 0.0007, 6), []);
  const plateletMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.34,
        metalness: 0.38,
      }),
    []
  );

  const flocGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0022, 0), []);
  const flocMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.9,
        metalness: 0.0,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useEffect(
    () => () => {
      metalGeo.dispose();
      metalMat.dispose();
      crystalGeo.dispose();
      crystalMat.dispose();
      plateletGeo.dispose();
      plateletMat.dispose();
      flocGeo.dispose();
      flocMat.dispose();
    },
    [metalGeo, metalMat, crystalGeo, crystalMat, plateletGeo, plateletMat, flocGeo, flocMat]
  );

  useFrame((state) => {
    const mInst = metalRef.current;
    const cInst = crystalRef.current;
    const pInst = plateletRef.current;
    const fInst = flocRef.current;
    if (!mInst || !cInst || !pInst || !fInst) return;

    transientSceneState.activeReactiveOrigins.length = 0;

    const solids = (useLabStore.getState() as unknown as ExtendedSolidsStore).solidParticles;
    if (!solids || solids.length === 0) {
      mInst.count = 0;
      cInst.count = 0;
      pInst.count = 0;
      fInst.count = 0;
      return;
    }

    const t = state.clock.elapsedTime;
    let mCount = 0;
    let cCount = 0;
    let pCount = 0;
    let fCount = 0;

    for (let i = 0; i < solids.length; i++) {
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
      const innerR = Math.max(0.012, spec.innerRadiusAtY(localY) * 0.78);

      const wx = v.position[0] + p.localPos[0] * innerR * vScale;
      const wy = v.position[1] + localY * vScale;
      const wz = v.position[2] + p.localPos[2] * innerR * vScale;

      const seed = hashId(p.id);
      const kind = inferKind(p);
      const baseScale =
        THREE.MathUtils.clamp(p.size * (0.45 + 0.55 * p.remainingFrac), 0.35, 2.2) *
        Math.min(1.2, vScale);

      dummy.position.set(wx, wy, wz);

      if (kind === 'metal' && mCount < MAX_METALS) {
        const isAlkali = ALKALI_METALS.has(p.reagentId.toLowerCase()) || p.floating;
        const spin = isAlkali ? t * 5.2 + i : t * (v.stirRpm > 40 ? 2.2 : 0.3) + i * 1.1;
        dummy.rotation.set(spin * 0.6, spin, spin * 0.4);
        if (isAlkali) {
          dummy.scale.set(baseScale * 1.05, baseScale * 0.78, baseScale * 1.05);
          tmpColor.set('#cbd5e1');
        } else {
          dummy.scale.set(baseScale * 0.95, baseScale * 0.72, baseScale * 1.1);
          tmpColor.set(p.colorHex || '#94a3b8');
        }
        dummy.updateMatrix();
        mInst.setMatrixAt(mCount, dummy.matrix);
        mInst.setColorAt(mCount, tmpColor);
        mCount++;

        if (p.reactive || p.effervescent || isAlkali) {
          transientSceneState.activeReactiveOrigins.push({
            vesselId: v.id,
            x: wx,
            y: wy,
            z: wz,
            element: p.reagentId.toLowerCase(),
            radius: 0.0052 * baseScale,
          });
        }
      } else if (kind === 'crystal' && cCount < MAX_CRYSTALS) {
        const spin = t * (v.stirRpm > 40 ? 2.6 : 0.4) + i * 1.3;
        dummy.rotation.set(spin * 0.7, spin, spin * 0.5);
        if (seed < 0.5) {
          dummy.scale.set(baseScale * 0.65, baseScale * 1.65, baseScale * 0.65);
        } else {
          dummy.scale.set(baseScale * 1.15, baseScale * 0.92, baseScale * 0.85);
        }
        dummy.updateMatrix();
        cInst.setMatrixAt(cCount, dummy.matrix);
        tmpColor.set(p.colorHex || '#1c7ca6');
        cInst.setColorAt(cCount, tmpColor);
        cCount++;
      } else if ((kind === 'floc' || kind === 'powder') && isGoldPlatelet(p) && pCount < MAX_PLATELETS) {
        // Fluttering golden hexagonal PbI2 platelets that glint as they drift & settle
        const flutter = t * (v.stirRpm > 40 ? 3.8 : 1.5) + i * 1.7;
        dummy.rotation.set(Math.sin(flutter) * 1.15, flutter * 0.9, Math.cos(flutter * 0.8) * 1.05);
        const s = baseScale * (0.7 + seed * 0.65);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        // Subtle live glint brightness modulation
        const glint = 0.88 + Math.max(0, Math.sin(flutter * 2.1)) * 0.42;
        tmpColor.set(p.colorHex || '#eab308').multiplyScalar(glint);
        pInst.setMatrixAt(pCount, dummy.matrix);
        pInst.setColorAt(pCount, tmpColor);
        pCount++;
      } else if (fCount < MAX_FLOCS) {
        const spin = t * (v.stirRpm > 40 ? 1.8 : 0.25) + i * 0.9;
        dummy.rotation.set(spin, spin * 0.6, spin * 0.3);
        const fScale = baseScale * (0.65 + seed * 0.85);
        dummy.scale.set(fScale * 1.35, fScale * 0.52, fScale * 1.15);
        dummy.updateMatrix();
        fInst.setMatrixAt(fCount, dummy.matrix);
        tmpColor.set(p.colorHex || '#d4d8dd');
        fInst.setColorAt(fCount, tmpColor);
        fCount++;
      }
    }

    mInst.count = mCount;
    mInst.instanceMatrix.needsUpdate = true;
    if (mInst.instanceColor) mInst.instanceColor.needsUpdate = true;

    cInst.count = cCount;
    cInst.instanceMatrix.needsUpdate = true;
    if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;

    pInst.count = pCount;
    pInst.instanceMatrix.needsUpdate = true;
    if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;

    fInst.count = fCount;
    fInst.instanceMatrix.needsUpdate = true;
    if (fInst.instanceColor) fInst.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh
        ref={metalRef}
        args={[metalGeo, metalMat, MAX_METALS]}
        frustumCulled={false}
        renderOrder={6}
      />
      <instancedMesh
        ref={crystalRef}
        args={[crystalGeo, crystalMat, MAX_CRYSTALS]}
        frustumCulled={false}
        renderOrder={5}
      />
      <instancedMesh
        ref={plateletRef}
        args={[plateletGeo, plateletMat, MAX_PLATELETS]}
        frustumCulled={false}
        renderOrder={5}
      />
      <instancedMesh
        ref={flocRef}
        args={[flocGeo, flocMat, MAX_FLOCS]}
        frustumCulled={false}
        renderOrder={4}
      />
    </group>
  );
}
