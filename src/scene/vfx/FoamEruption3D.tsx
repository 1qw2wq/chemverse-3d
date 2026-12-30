import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive } from './sceneBridge';

const LOBES_PER_VESSEL = 22;
const MAX_LOBES = 88;
const MAX_TRAYS = 4;

interface FoamLobeSpec {
  angle: number;
  ring: number; // 0 = crown, 1 = overflowing cascade, 2 = spill tray pool
  radiusScale: number;
  phase: number;
}

const HEIGHT_CACHE: Record<string, { height: number; outerR: number }> = {};

function getDims(kind: string) {
  if (!HEIGHT_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    HEIGHT_CACHE[kind] = { height: s.height, outerR: s.outerRadius };
  }
  return HEIGHT_CACHE[kind]!;
}

function createPorousFoamBumpTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(0, 0, size, size);
    let seed = 31337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 240; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.5 + rand() * 4.5;
      const shade = Math.round(90 + rand() * 90);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

export function FoamEruption3D() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const trayRef = useRef<THREE.InstancedMesh>(null);

  const lobes = useMemo<FoamLobeSpec[]>(() => {
    let seed = 7711;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    return Array.from({ length: LOBES_PER_VESSEL }, (_, i) => ({
      angle: (i / 7) * Math.PI * 2 + rand() * 0.4,
      ring: i < 8 ? 0 : i < 15 ? 1 : 2,
      radiusScale: 0.72 + rand() * 0.65,
      phase: rand() * Math.PI * 2,
    }));
  }, []);

  const foamBumpTex = useMemo(() => createPorousFoamBumpTexture(128), []);
  const lobeGeo = useMemo(() => new THREE.SphereGeometry(0.032, 12, 10), []);
  const foamMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#e3d6b4',
        bumpMap: foamBumpTex,
        bumpScale: 0.0052,
        roughness: 0.78, // delicate micro-cell wet-foam sheen
        metalness: 0.0,
      }),
    [foamBumpTex]
  );

  const trayGeo = useMemo(() => new THREE.CylinderGeometry(0.145, 0.132, 0.012, 32), []);
  const trayMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#334155',
        roughness: 0.45,
        metalness: 0.4,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const foamTint = useMemo(() => new THREE.Color('#e3d6b4'), []);
  const smoothExpRef = useRef<Record<string, number>>({});

  useEffect(
    () => () => {
      lobeGeo.dispose();
      foamMat.dispose();
      foamBumpTex.dispose();
      trayGeo.dispose();
      trayMat.dispose();
    },
    [lobeGeo, foamMat, foamBumpTex, trayGeo, trayMat]
  );

  useFrame((state, delta) => {
    const inst = meshRef.current;
    const trays = trayRef.current;
    if (!inst || !trays) return;
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.05);
    const vessels = useLabStore.getState().vessels;

    let count = 0;
    let trayCount = 0;

    for (let vi = 0; vi < vessels.length; vi++) {
      const v = getVesselSnapshotOrLive(vessels[vi]!.id) ?? vessels[vi]!;
      const targetExp = THREE.MathUtils.clamp(v.foamExpansion, 0, 1.5);
      const prev = smoothExpRef.current[v.id] ?? 0;
      const exp = THREE.MathUtils.lerp(prev, targetExp, Math.min(1, dt * 2.4));
      smoothExpRef.current[v.id] = exp;
      if (exp < 0.02 || v.shattered) continue;

      const dims = getDims(v.kind);
      const vScale = getVesselScale(v.capacityMl);
      const scaledH = dims.height * vScale;
      const scaledR = dims.outerR * vScale;
      // Place spill tray under erupting vessel (guarded against MAX_TRAYS overflow)
      if (trayCount < MAX_TRAYS) {
        dummy.position.set(v.position[0], v.position[1] + 0.005, v.position[2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        trays.setMatrixAt(trayCount++, dummy.matrix);
      }

      // Natural creamy iodine-ochre porous foam tint for Elephant Toothpaste
      tmpColor.set(v.baseColorHex).lerp(foamTint, 0.78);

      for (let li = 0; li < LOBES_PER_VESSEL; li++) {
        if (count >= MAX_LOBES) break;
        const l = lobes[li]!;
        const ringDelay = l.ring === 0 ? 0.0 : l.ring === 1 ? 0.25 : 0.52;
        const localExp = THREE.MathUtils.clamp((exp - ringDelay) * 1.15, 0, 1.25);
        if (localExp <= 0.01) continue;

        const wobble = 1 + Math.sin(t * 2.6 + l.phase) * 0.045;
        let x = v.position[0];
        let y = v.position[1];
        let z = v.position[2];

        if (l.ring === 0) {
          // Billowing erupting crown out the flask neck
          const r = 0.018 * vScale + localExp * 0.032;
          x += Math.cos(l.angle) * r;
          z += Math.sin(l.angle) * r;
          y += scaledH + localExp * 0.095 + Math.sin(l.phase) * 0.018;
        } else if (l.ring === 1) {
          // Cascading down vessel exterior wall
          const r = scaledR * (0.78 + localExp * 0.22);
          x += Math.cos(l.angle) * r;
          z += Math.sin(l.angle) * r;
          y += scaledH * (0.85 - localExp * 0.58);
        } else {
          // Overflowing onto spill tray floor
          const r = scaledR * 0.9 + localExp * 0.055;
          x += Math.cos(l.angle) * r;
          z += Math.sin(l.angle) * r;
          y += 0.022 + localExp * 0.012;
        }

        dummy.position.set(x, y, z);
        const s = l.radiusScale * (0.35 + localExp * 1.05) * wobble;
        dummy.scale.set(s * 1.15, s * 0.92, s * 1.15);
        dummy.updateMatrix();
        inst.setMatrixAt(count, dummy.matrix);
        inst.setColorAt(count, tmpColor);
        count++;
      }
    }

    inst.count = count;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

    trays.count = trayCount;
    trays.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh
        ref={trayRef}
        args={[trayGeo, trayMat, MAX_TRAYS]}
        frustumCulled={false}
        receiveShadow
      />
      <instancedMesh
        ref={meshRef}
        args={[lobeGeo, foamMat, MAX_LOBES]}
        frustumCulled={false}
        castShadow
        renderOrder={6}
      />
    </group>
  );
}
