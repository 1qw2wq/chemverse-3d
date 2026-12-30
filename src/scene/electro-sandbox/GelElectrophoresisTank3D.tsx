import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { LabLightingMode } from '@/engine/types';
import type { GelElectrophoresisResult } from '@/engine/biochem/biochemSolver';

export interface GelElectrophoresisTank3DProps {
  position?: [number, number, number];
  lightingMode: LabLightingMode;
  gelResult: GelElectrophoresisResult;
  laneCount: number;
  voltageV: number;
  running: boolean;
}

const TANK_W = 0.21;
const TANK_D = 0.21;
const TANK_H = 0.068;
const GEL_W = 0.148;
const GEL_D = 0.142;
const GEL_H = 0.014;
const BUBBLE_COUNT = 22;
const FIELD_ARROW_COUNT = 15;

function createPolarityBadgeTexture(text: string, bg: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = accent;
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBpRulerTexture(
  ladderBands: Array<{ bp: number; normalizedDistance: number }>,
  isUv: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isUv ? 'rgba(15, 10, 38, 0.85)' : 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = isUv ? '#a78bfa' : '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);

    // Target bp callouts requested + fallback to closest bands
    const targetBps = new Set([1000, 500, 250, 100]);
    const labelMap = new Map<number, number>();
    for (const b of ladderBands) {
      if (targetBps.has(b.bp)) {
        labelMap.set(b.bp, b.normalizedDistance);
      }
    }

    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const wellTopFrac = 0.018 / GEL_D;
    const travelFrac = (GEL_D - 0.032) / GEL_D;
    for (const [bp, norm] of labelMap.entries()) {
      const y = (wellTopFrac + norm * travelFrac) * canvas.height;
      ctx.strokeStyle = isUv ? '#38bdf8' : '#7dd3fc';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(4, y);
      ctx.lineTo(18, y);
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${bp}bp`, 22, y);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPowerPackTexture(voltageV: number, currentMa: number, running: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = running ? '#38bdf8' : '#475569';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText('GEL POWER PACK', 16, 30);
    ctx.fillStyle = running ? '#22d3ee' : '#64748b';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(`${Math.round(voltageV)} V`, 16, 78);
    ctx.fillStyle = '#a78bfa';
    ctx.font = 'bold 28px monospace';
    ctx.fillText(`${currentMa.toFixed(0)} mA`, 132, 78);
    ctx.fillStyle = running ? '#34d399' : '#f59e0b';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(running ? '● ELECTROPHORESIS ACTIVE' : '○ STANDBY', 16, 110);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function GelElectrophoresisTank3D({
  position = [0, 0, 0],
  lightingMode,
  gelResult,
  laneCount,
  voltageV,
  running,
}: GelElectrophoresisTank3DProps) {
  const isUv = lightingMode === 'uv_darkroom';
  const bubbleRef = useRef<THREE.InstancedMesh>(null);
  const arrowRef = useRef<THREE.InstancedMesh>(null);
  const arrowPhaseRef = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const seeds = useMemo(
    () =>
      Array.from({ length: BUBBLE_COUNT }, (_, i) => ({
        phase: (i / BUBBLE_COUNT) % 1,
        x: ((i % 11) / 10 - 0.5) * 0.16,
        isCathode: i < BUBBLE_COUNT * 0.65,
        speed: 0.4 + (i % 4) * 0.11,
      })),
    []
  );

  const screenTex = useMemo(
    () => createPowerPackTexture(voltageV, gelResult.estimatedCurrentMa, running),
    [voltageV, gelResult.estimatedCurrentMa, running]
  );

  const cathodeTex = useMemo(
    () => createPolarityBadgeTexture('− CATHODE', '#0f172a', '#cbd5e1'),
    []
  );
  const anodeTex = useMemo(
    () => createPolarityBadgeTexture('+ ANODE', '#450a0a', '#fca5a5'),
    []
  );

  const ladderBands = useMemo(
    () =>
      gelResult.bands
        .filter((b) => b.laneId === 'lane-ladder')
        .map((b) => ({ bp: b.bp, normalizedDistance: b.normalizedDistance })),
    [gelResult.bands]
  );
  const bpRulerTex = useMemo(
    () => createBpRulerTexture(ladderBands, isUv),
    [ladderBands, isUv]
  );

  useEffect(() => () => screenTex.dispose(), [screenTex]);
  useEffect(() => () => cathodeTex.dispose(), [cathodeTex]);
  useEffect(() => () => anodeTex.dispose(), [anodeTex]);
  useEffect(() => () => bpRulerTex.dispose(), [bpRulerTex]);

  // Pre-compute unique lane order so bands line up with sample wells
  const laneOrder = useMemo(() => {
    const map = new Map<string, number>();
    for (const band of gelResult.bands) {
      if (!map.has(band.laneId)) {
        map.set(band.laneId, map.size);
      }
    }
    return map;
  }, [gelResult.bands]);

  const effectiveLanes = Math.max(laneCount, laneOrder.size, 1);
  const laneSpacing = (GEL_W - 0.028) / Math.max(1, effectiveLanes - 1);
  const laneX = (idx: number) =>
    effectiveLanes === 1 ? 0 : -(GEL_W - 0.028) * 0.5 + idx * laneSpacing;

  const wellZ = -GEL_D * 0.5 + 0.018;
  const maxTravelZ = GEL_D - 0.032;

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const active = running && voltageV > 5;

    // 1. Subtle electric-field migration arrows drifting from − Cathode toward + Anode
    if (arrowRef.current) {
      if (active) {
        arrowPhaseRef.current = (arrowPhaseRef.current + dt * Math.min(0.9, 0.18 + voltageV * 0.0025)) % 1;
      }
      const lanesToShow = Math.min(effectiveLanes, 5);
      for (let i = 0; i < FIELD_ARROW_COUNT; i++) {
        if (!active) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          arrowRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const laneIdx = i % lanesToShow;
        const stepIdx = Math.floor(i / lanesToShow);
        const totalSteps = Math.max(1, Math.floor(FIELD_ARROW_COUNT / lanesToShow));
        const frac = (stepIdx / totalSteps + arrowPhaseRef.current) % 1;
        const z = wellZ + frac * maxTravelZ;
        dummy.position.set(laneX(laneIdx), 0.0245, z);
        dummy.rotation.set(Math.PI / 2, 0, 0);
        dummy.scale.set(0.0038, 0.0072, 0.0018);
        dummy.updateMatrix();
        arrowRef.current.setMatrixAt(i, dummy.matrix);
      }
      arrowRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2. Electrode electrolysis bubbles
    if (!bubbleRef.current) return;
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const s = seeds[i]!;
      if (!active) {
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        bubbleRef.current.setMatrixAt(i, dummy.matrix);
        continue;
      }
      s.phase = (s.phase + dt * s.speed) % 1;
      const z = s.isCathode ? -TANK_D * 0.43 : TANK_D * 0.43;
      const y = 0.01 + s.phase * 0.032;
      dummy.position.set(s.x, y, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(0.0018 + s.phase * 0.0012);
      dummy.updateMatrix();
      bubbleRef.current.setMatrixAt(i, dummy.matrix);
    }
    bubbleRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group position={position} name="gel-electrophoresis-tank">
      {/* UV Transilluminator Base Pad */}
      <mesh position={[0, 0.006, 0.01]} castShadow receiveShadow>
        <boxGeometry args={[TANK_W + 0.016, 0.012, TANK_D + 0.016]} />
        <meshStandardMaterial
          color={isUv ? '#1e1b4b' : '#1e293b'}
          emissive={isUv ? '#4c1d95' : '#000000'}
          emissiveIntensity={isUv ? 0.55 : 0}
          roughness={0.32}
          metalness={0.45}
        />
      </mesh>

      {/* Clear Acrylic Tank Floor & Walls */}
      <group position={[0, 0.012, 0.01]}>
        {/* TAE Buffer liquid slab */}
        <mesh position={[0, 0.018, 0]}>
          <boxGeometry args={[TANK_W - 0.012, 0.034, TANK_D - 0.012]} />
          <meshPhysicalMaterial
            color={isUv ? '#312e81' : '#bae6fd'}
            transparent
            opacity={isUv ? 0.34 : 0.24}
            roughness={0.08}
            depthWrite={false}
          />
        </mesh>

        {/* Acrylic Perimeter Walls */}
        {[
          { pos: [0, TANK_H * 0.5, TANK_D * 0.5] as [number, number, number], size: [TANK_W, TANK_H, 0.006] as [number, number, number] },
          { pos: [0, TANK_H * 0.5, -TANK_D * 0.5] as [number, number, number], size: [TANK_W, TANK_H, 0.006] as [number, number, number] },
          { pos: [-TANK_W * 0.5, TANK_H * 0.5, 0] as [number, number, number], size: [0.006, TANK_H, TANK_D] as [number, number, number] },
          { pos: [TANK_W * 0.5, TANK_H * 0.5, 0] as [number, number, number], size: [0.006, TANK_H, TANK_D] as [number, number, number] },
        ].map((w, idx) => (
          <mesh key={idx} position={w.pos}>
            <boxGeometry args={w.size} />
            <meshPhysicalMaterial
              color="#e0f2fe"
              transparent
              opacity={0.19}
              roughness={0.06}
              clearcoat={1.0}
              depthWrite={false}
            />
          </mesh>
        ))}

        {/* Cathode (−) Black Bar & Platinum Wire */}
        <mesh position={[0, 0.01, -TANK_D * 0.43]}>
          <boxGeometry args={[TANK_W - 0.025, 0.003, 0.004]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[-TANK_W * 0.44, TANK_H + 0.005, -TANK_D * 0.43]}>
          <cylinderGeometry args={[0.008, 0.008, 0.018, 12]} />
          <meshStandardMaterial color="#111827" roughness={0.45} />
        </mesh>

        {/* Anode (+) Red Bar & Platinum Wire */}
        <mesh position={[0, 0.01, TANK_D * 0.43]}>
          <boxGeometry args={[TANK_W - 0.025, 0.003, 0.004]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[TANK_W * 0.44, TANK_H + 0.005, TANK_D * 0.43]}>
          <cylinderGeometry args={[0.008, 0.008, 0.018, 12]} />
          <meshStandardMaterial color="#dc2626" roughness={0.45} />
        </mesh>

        {/* Agarose Gel Slab */}
        <mesh position={[0, 0.016, 0]}>
          <boxGeometry args={[GEL_W, GEL_H, GEL_D]} />
          <meshPhysicalMaterial
            color={isUv ? '#2e1065' : '#e2e8f0'}
            transparent
            opacity={isUv ? 0.46 : 0.42}
            roughness={0.14}
            emissive={isUv ? '#3b0764' : '#000000'}
            emissiveIntensity={isUv ? 0.35 : 0}
            depthWrite={false}
          />
        </mesh>

        {/* Sample Wells */}
        {Array.from({ length: effectiveLanes }, (_, idx) => (
          <mesh key={idx} position={[laneX(idx), 0.0225, wellZ]}>
            <boxGeometry args={[0.018, 0.004, 0.005]} />
            <meshStandardMaterial color={isUv ? '#090418' : '#334155'} roughness={0.7} />
          </mesh>
        ))}

        {/* Cathode (−) Polarity Marker Plate (compact, flush between gel edge & − electrode bar) */}
        <mesh position={[0, 0.0248, -GEL_D * 0.5 - 0.01]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.092, 0.016]} />
          <meshBasicMaterial map={cathodeTex} transparent />
        </mesh>

        {/* Anode (+) Polarity Marker Plate (compact, flush between gel edge & + electrode bar) */}
        <mesh position={[0, 0.0248, GEL_D * 0.5 + 0.01]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.092, 0.016]} />
          <meshBasicMaterial map={anodeTex} transparent />
        </mesh>

        {/* Crisp bp Size Ruler Strip along Ladder Lane */}
        <mesh position={[-GEL_W * 0.5 - 0.013, 0.0245, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.026, GEL_D]} />
          <meshBasicMaterial map={bpRulerTex} transparent />
        </mesh>

        {/* Fluorescent Migrating DNA Bands (crisp in BOTH Daylight Lab & UV Darkroom!) */}
        {gelResult.bands.map((band, idx) => {
          const lIdx = laneOrder.get(band.laneId) ?? 0;
          const z = wellZ + band.normalizedDistance * maxTravelZ;
          const glowBoost = isUv ? 3.2 * band.intensity : 1.35 * band.intensity;
          return (
            <group key={`${band.laneId}-${band.bp}-${idx}`} position={[laneX(lIdx), 0.024, z]}>
              {/* Dark backing plate in Daylight Lab for razor-sharp contrast */}
              {!isUv && (
                <mesh position={[0, -0.0016, 0]}>
                  <boxGeometry args={[0.0195, 0.0014, 0.0056]} />
                  <meshBasicMaterial color="#0f172a" transparent opacity={0.72} />
                </mesh>
              )}
              <mesh>
                <boxGeometry args={[0.0178, 0.0034, 0.0042]} />
                <meshStandardMaterial
                  color={band.dyeColorHex}
                  emissive={band.dyeColorHex}
                  emissiveIntensity={glowBoost}
                  toneMapped={false}
                />
              </mesh>
            </group>
          );
        })}

        {/* Animated Electric-Field Migration Arrows (− Cathode → + Anode) */}
        <instancedMesh ref={arrowRef} args={[undefined, undefined, FIELD_ARROW_COUNT]}>
          <coneGeometry args={[1, 2, 3]} />
          <meshBasicMaterial
            color={isUv ? '#38bdf8' : '#0284c7'}
            transparent
            opacity={isUv ? 0.58 : 0.42}
            depthWrite={false}
          />
        </instancedMesh>

        {/* Instanced Electrode Electrolysis Bubbles */}
        <instancedMesh ref={bubbleRef} args={[undefined, undefined, BUBBLE_COUNT]}>
          <sphereGeometry args={[1, 8, 8]} />
          <meshBasicMaterial color="#e0f2fe" transparent opacity={0.75} />
        </instancedMesh>
      </group>

      {/* Rear Mini Electrophoresis Power Pack */}
      <group position={[0, 0.044, -0.145]}>
        <mesh castShadow>
          <boxGeometry args={[0.16, 0.088, 0.075]} />
          <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.004, 0.0385]}>
          <planeGeometry args={[0.132, 0.064]} />
          <meshBasicMaterial map={screenTex} />
        </mesh>
      </group>
    </group>
  );
}
