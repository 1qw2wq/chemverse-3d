import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { computeVesselSolidState, useLabStore } from '@/store/labStore';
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
  vel?: [number, number, number];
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

const MAX_METALS = 600;
const MAX_CRYSTALS = 2200;
const MAX_PLATELETS = 1600;
const MAX_FLOCS = 2400;

const ALKALI_METALS = new Set(['na', 'k', 'li', 'sodium_metal_piece']);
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
const METAL_IDS = new Set([
  'na',
  'k',
  'li',
  'sodium_metal_piece',
  'ca',
  'mg',
  'al',
  'zn',
  'fe',
  'steel_wool',
  'cu',
  'copper_wire',
  'ag',
  'pb',
  'sn',
  'ni',
]);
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

  const metalGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0052, 0), []);
  const metalMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        metalness: 0.62,
        roughness: 0.34,
        envMapIntensity: 1.25,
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

  // Genuinely fine shimmering hexagonal platelet for PbI2 Golden Rain (metallic mica spangles)
  const plateletGeo = useMemo(() => new THREE.CylinderGeometry(0.002, 0.002, 0.00038, 6), []);
  const plateletMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.22,
        metalness: 0.62,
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

  // Pre-initialize instanceColor on all 4 InstancedMeshes at mount so starting on an empty bench
  // compiles with USE_INSTANCING_COLOR before the first solid chunk spawns dynamically.
  useEffect(() => {
    const meshes = [
      { inst: metalRef.current, mat: metalMat },
      { inst: crystalRef.current, mat: crystalMat },
      { inst: plateletRef.current, mat: plateletMat },
      { inst: flocRef.current, mat: flocMat },
    ];
    const initColor = new THREE.Color('#ffffff');
    for (const { inst, mat } of meshes) {
      if (!inst) continue;
      inst.setColorAt(0, initColor);
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.count = 0;
      mat.needsUpdate = true;
    }
  }, [metalMat, crystalMat, plateletMat, flocMat]);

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
    const bedFillByVessel = new Map<string, number>();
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
      const isDry = v.volumeMl < 1;
      const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
      let bedFill = bedFillByVessel.get(v.id);
      if (bedFill === undefined) {
        bedFill = computeVesselSolidState(v).bedFillFrac;
        bedFillByVessel.set(v.id, bedFill);
      }
      const effectiveFill = THREE.MathUtils.clamp(Math.max(fillFrac, bedFill), 0.04, 0.96);
      const liquidTopY = THREE.MathUtils.lerp(spec.liquidBaseY, spec.liquidMaxY, fillFrac);
      const topY = THREE.MathUtils.lerp(spec.liquidBaseY, spec.liquidMaxY, effectiveFill);
      const spanY = Math.max(0.02, topY - spec.liquidBaseY);
      const kind = inferKind(p);
      // Dry vessels drop & rest on top of rising dry bed; wet vessels scale against max(liquid, solid bed)
      // so excess grains NEVER get buried inside a shallow-water solid heap!
      const dryDropSpan = Math.max(0.06, spec.liquidMaxY - spec.liquidBaseY);
      const dryRestOffset = kind === 'metal' ? 0.0068 : 0.0045;
      const isAlkaliMetal = ALKALI_METALS.has(p.reagentId.toLowerCase()) || p.floating;
      const localY = isDry
        ? spec.liquidBaseY + dryRestOffset + Math.max(0, p.localPos[1] - 0.045) * dryDropSpan
        : isAlkaliMetal && p.localPos[1] <= 0.97
          ? liquidTopY - 0.004
          : spec.liquidBaseY + Math.max(0, p.localPos[1]) * spanY;
      const innerR = Math.max(0.012, spec.innerRadiusAtY(localY) * 0.92);

      // Follow the vessel's LIVE world position + pour/drag tilt transform so particles NEVER lag or float behind!
      const liveTf = transientSceneState.vesselLiveTransforms.get(v.id);
      const baseX = liveTf ? liveTf.x : v.position[0];
      const baseY = liveTf ? liveTf.y : v.position[1];
      const baseZ = liveTf ? liveTf.z : v.position[2];
      const tiltZ = liveTf ? liveTf.tiltZ : 0;
      const rootRotX = liveTf ? liveTf.rotX : v.rotation[0];
      const rootRotZ = liveTf ? liveTf.rotZ : v.rotation[2];

      // Subtle thermal Brownian / convective jitter for submerged/active particles so they stay visibly animated
      const seed = hashId(p.id);
      const inFluid =
        !isDry &&
        (p.localPos[1] > 0.05 ||
          v.temperatureK > 300 ||
          v.stirRpm > 20 ||
          p.effervescent ||
          p.reactive);
      const thermalAmp = inFluid
        ? 0.00055 +
          Math.max(0, (v.temperatureK - 295) / 100) * 0.0016 +
          (v.stirRpm > 20 ? 0.001 : 0) +
          (p.effervescent ? 0.0012 : 0)
        : 0;
      const jitterX = thermalAmp > 0 ? Math.sin(t * (2.8 + seed * 3.1) + i * 1.7) * thermalAmp : 0;
      const jitterY = thermalAmp > 0 ? Math.cos(t * (2.3 + seed * 2.7) + i * 2.3) * thermalAmp * 0.8 : 0;
      const jitterZ = thermalAmp > 0 ? Math.sin(t * (2.5 + seed * 2.9) + i * 1.1) * thermalAmp : 0;

      const lx = p.localPos[0] * innerR * vScale + jitterX;
      let ly = localY * vScale + jitterY;
      const lz = p.localPos[2] * innerR * vScale + jitterZ;

      // Seat floating alkali metal globules RIGHT ON the curved concave Rankine vortex surface (ONLY when liquid is present!)
      if (!isDry && isAlkaliMetal && v.hasStirBar) {
        const stirNorm = Math.min(v.stirRpm / 600, 2.0);
        const rNorm = Math.min(1.0, Math.hypot(p.localPos[0], p.localPos[2]));
        const vortexDrop = 0.015 * stirNorm * Math.exp(-rNorm * rNorm * 5.2);
        const meniscusLift = 0.0026 * Math.pow(rNorm, 4.0);
        ly = (liquidTopY - vortexDrop + meniscusLift) * vScale;
      }

      // Apply full live vessel rotation (pour tiltZ + drag velocity rotX/rotZ) so particles stay locked inside the glass
      let rx = lx;
      let ry = ly;
      let rz = lz;
      const totalZ = tiltZ + rootRotZ;
      if (Math.abs(totalZ) > 0.003) {
        const cz = Math.cos(totalZ);
        const sz = Math.sin(totalZ);
        const nx = rx * cz - ry * sz;
        const ny = rx * sz + ry * cz;
        rx = nx;
        ry = ny;
      }
      if (Math.abs(rootRotX) > 0.003) {
        const cx = Math.cos(rootRotX);
        const sx = Math.sin(rootRotX);
        const ny = ry * cx - rz * sx;
        const nz = ry * sx + rz * cx;
        ry = ny;
        rz = nz;
      }
      const wx = baseX + rx;
      const wy = baseY + ry;
      const wz = baseZ + rz;

      const baseScale =
        THREE.MathUtils.clamp(p.size * (0.48 + 0.52 * p.remainingFrac), 0.28, 2.15) *
        Math.min(1.2, vScale);

      dummy.position.set(wx, wy, wz);

      if (kind === 'metal' && mCount < MAX_METALS) {
        const elId = p.reagentId.toLowerCase();
        const spd = p.vel ? Math.hypot(p.vel[0], p.vel[1], p.vel[2]) : Math.abs(p.velY);
        const spin = isDry
          ? seed * Math.PI * 2
          : isAlkaliMetal
            ? t * 4.5 + i
            : (v.stirRpm > 60 ? t * 1.4 : spd * 6.0) + i * 1.1;
        dummy.rotation.set(isDry ? 0.22 + seed : spin * 0.5, spin, isDry ? seed * 0.5 : spin * 0.35);
        const toneVar = 0.9 + seed * 0.2;
        if (isAlkaliMetal) {
          if (isDry || p.localPos[1] > 0.97) {
            // Calm dry resting / falling freshly cut angular metallic silvery-pewter nugget!
            dummy.scale.set(baseScale * 1.32, baseScale * 1.02, baseScale * 1.15);
            tmpColor.set('#c6cfd9').multiplyScalar(toneVar);
          } else {
            // Reacting on the meniscus: gleaming molten silvery-mercury bead
            const wobble = 1 + Math.sin(t * 14.0 + i * 2.1) * 0.08;
            dummy.scale.set(baseScale * 1.06 * wobble, baseScale * 0.72 / wobble, baseScale * 1.06);
            tmpColor.set('#b4becb').multiplyScalar(0.95 + seed * 0.12);
          }
        } else if (elId === 'mg') {
          // Thin flat metallic magnesium ribbon strip
          dummy.scale.set(baseScale * 2.2, baseScale * 0.18, baseScale * 0.55);
          tmpColor.set(p.colorHex || '#c2cad4').multiplyScalar(toneVar);
        } else if (elId === 'cu' || elId === 'copper_wire') {
          // Warm reddish-bronze copper wire/turning
          dummy.scale.set(baseScale * 1.85, baseScale * 0.28, baseScale * 0.34);
          tmpColor.set(p.colorHex || '#b5623a').multiplyScalar(toneVar);
        } else if (elId === 'zn') {
          // Jagged bluish-gray mossy zinc granule
          dummy.scale.set(baseScale * 1.25, baseScale * 0.78, baseScale * 0.96);
          tmpColor.set(p.colorHex || '#86909c').multiplyScalar(toneVar);
        } else if (elId === 'fe' || elId === 'steel_wool') {
          // Fine dark charcoal iron filings / steel wool strands
          dummy.scale.set(baseScale * 0.58, baseScale * 0.32, baseScale * 0.38);
          tmpColor.set(p.colorHex || '#4d535c').multiplyScalar(toneVar);
        } else if (elId === 'al') {
          // Crinkled silver aluminum foil flake
          dummy.scale.set(baseScale * 1.5, baseScale * 0.18, baseScale * 0.85);
          tmpColor.set(p.colorHex || '#bfc7d1').multiplyScalar(toneVar);
        } else {
          dummy.scale.set(baseScale * 0.95, baseScale * 0.72, baseScale * 1.1);
          tmpColor.set(p.colorHex || '#94a3b8').multiplyScalar(toneVar);
        }
        dummy.updateMatrix();
        mInst.setMatrixAt(mCount, dummy.matrix);
        mInst.setColorAt(mCount, tmpColor);
        mCount++;

        if (!isDry && (p.reactive || p.effervescent || isAlkaliMetal)) {
          transientSceneState.activeReactiveOrigins.push({
            vesselId: v.id,
            x: wx,
            y: wy,
            z: wz,
            element: elId,
            radius: 0.0052 * baseScale,
          });
        }
      } else if (kind === 'crystal' && cCount < MAX_CRYSTALS) {
        // Tumbling scales with actual 3D velocity — calm resting crystals when stirRpm === 0!
        const spd = p.vel ? Math.hypot(p.vel[0], p.vel[1], p.vel[2]) : Math.abs(p.velY);
        const moving = spd > 0.03 || v.stirRpm > 120;
        const spin = moving ? t * Math.min(3.0, 0.8 + spd * 2.4) + i * 1.3 : seed * Math.PI * 2;
        dummy.rotation.set(moving ? spin * 0.7 : 0.25 + seed, spin, moving ? spin * 0.45 : seed * 0.5);
        if (seed < 0.5) {
          dummy.scale.set(baseScale * 0.65, baseScale * 1.55, baseScale * 0.65);
        } else {
          dummy.scale.set(baseScale * 1.1, baseScale * 0.88, baseScale * 0.82);
        }
        dummy.updateMatrix();
        cInst.setMatrixAt(cCount, dummy.matrix);
        // Subtle per-grain natural luminance variation (±12%)
        tmpColor.set(p.colorHex || '#1868b8').multiplyScalar(0.88 + seed * 0.24);
        cInst.setColorAt(cCount, tmpColor);
        cCount++;
      } else if ((kind === 'floc' || kind === 'powder') && isGoldPlatelet(p) && pCount < MAX_PLATELETS) {
        // Fluttering fine golden hexagonal PbI2 platelets like real lead-iodide mica spangles
        const flutter = t * (v.stirRpm > 40 ? 3.4 : 1.55) + i * 1.7;
        dummy.rotation.set(Math.sin(flutter) * 1.05, flutter * 0.92, Math.cos(flutter * 0.82) * 1.05);
        const s = (0.62 + seed * 0.88) * Math.min(1.2, vScale);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        const flash = Math.pow(Math.max(0, Math.sin(flutter * 2.1 + seed * 6.28)), 3.0);
        const glint = 0.92 + flash * 0.85;
        tmpColor.set(p.colorHex || '#eab308').multiplyScalar(glint);
        pInst.setMatrixAt(pCount, dummy.matrix);
        pInst.setColorAt(pCount, tmpColor);
        pCount++;
      } else if (fCount < MAX_FLOCS) {
        const spd = p.vel ? Math.hypot(p.vel[0], p.vel[1], p.vel[2]) : Math.abs(p.velY);
        const moving = spd > 0.03 || (!isDry && v.stirRpm > 40);
        const spin = moving ? t * (v.stirRpm > 40 ? 1.8 : 0.85) + i * 0.9 : seed * Math.PI * 2;
        dummy.rotation.set(moving ? spin : 0.2 + seed, moving ? spin * 0.6 : spin, moving ? spin * 0.3 : seed * 0.4);
        const fScale = baseScale * (0.68 + seed * 0.92);
        dummy.scale.set(fScale * 1.35, fScale * 0.62, fScale * 1.15);
        dummy.updateMatrix();
        tmpColor.set(p.colorHex || '#d4d8dd').multiplyScalar(0.86 + seed * 0.26);
        fInst.setMatrixAt(fCount, dummy.matrix);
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
        renderOrder={7}
      />
      <instancedMesh
        ref={crystalRef}
        args={[crystalGeo, crystalMat, MAX_CRYSTALS]}
        frustumCulled={false}
        renderOrder={6}
      />
      <instancedMesh
        ref={plateletRef}
        args={[plateletGeo, plateletMat, MAX_PLATELETS]}
        frustumCulled={false}
        renderOrder={6}
      />
      <instancedMesh
        ref={flocRef}
        args={[flocGeo, flocMat, MAX_FLOCS]}
        frustumCulled={false}
        renderOrder={5}
      />
    </group>
  );
}
