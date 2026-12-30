import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { LabLightingMode } from '@/engine/types';
import { getResistorColorBands, type CircuitPowerMode } from './ElectroBioTypes';

export interface BreadboardCircuit3DProps {
  position?: [number, number, number];
  lightingMode: LabLightingMode;
  powerMode: CircuitPowerMode;
  dcSupplyVoltageV: number;
  seriesResistorOhm: number;
  potentiometerOhm: number;
  switchClosed: boolean;
  ledColorHex: string;
  ledBrightness: number;
  ledBurnedOut: boolean;
  ledCurrentMa: number;
  multimeterVoltageV: number;
  multimeterCurrentMa: number;
  /** Optional jumper endpoint connecting directly to the galvanic cell station */
  galvanicAnchorLocal?: [number, number, number];
  onToggleSwitch?: (closed: boolean) => void;
  onPotentiometerChange?: (resistanceOhm: number) => void;
}

const SMOKE_COUNT = 18;
const WIRE_ELECTRON_COUNT = 24;

function createGlowHaloTexture(colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = 64;
    const cy = 64;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 62);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.18, colorHex);
    grad.addColorStop(0.45, colorHex + 'aa');
    grad.addColorStop(0.75, colorHex + '33');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBreadboardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Classic warm off-white ABS solderless breadboard
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top red/blue power rails
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(16, 16, canvas.width - 32, 4);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(16, 44, canvas.width - 32, 4);

    // Bottom red/blue power rails
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(16, canvas.height - 48, canvas.width - 32, 4);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(16, canvas.height - 20, canvas.width - 32, 4);

    // Center DIP ravine channel
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, canvas.height / 2 - 8, canvas.width, 16);

    // Pin socket holes
    ctx.fillStyle = '#334155';
    const cols = 30;
    const dx = (canvas.width - 48) / (cols - 1);
    const rows = [28, 36, 68, 82, 96, 110, 146, 160, 174, 188, 220, 228];
    for (let c = 0; c < cols; c++) {
      const x = 24 + c * dx;
      for (const y of rows) {
        ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLcdTexture(
  title: string,
  line1: string,
  line2: string,
  accent: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c1424';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(title, 16, 28);
    ctx.fillStyle = accent;
    ctx.font = 'bold 38px monospace';
    ctx.fillText(line1, 16, 74);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 24px monospace';
    ctx.fillText(line2, 16, 110);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function BreadboardCircuit3D({
  position = [0, 0, 0],
  lightingMode,
  powerMode,
  dcSupplyVoltageV,
  seriesResistorOhm,
  potentiometerOhm,
  switchClosed,
  ledColorHex,
  ledBrightness,
  ledBurnedOut,
  ledCurrentMa,
  multimeterVoltageV,
  multimeterCurrentMa,
  onToggleSwitch,
  onPotentiometerChange,
}: BreadboardCircuit3DProps) {
  const isUv = lightingMode === 'uv_darkroom';
  const boardTex = useMemo(() => createBreadboardTexture(), []);
  const bandColors = useMemo(() => getResistorColorBands(seriesResistorOhm), [seriesResistorOhm]);

  const psuTex = useMemo(
    () =>
      createLcdTexture(
        powerMode === 'galvanic' ? 'DC PSU (STANDBY)' : 'DC POWER SUPPLY',
        `${dcSupplyVoltageV.toFixed(2)} V`,
        powerMode === 'galvanic' ? 'EXT: GALV CELL' : `${Math.max(0, ledCurrentMa).toFixed(1)} mA`,
        powerMode === 'galvanic' ? '#64748b' : '#38bdf8'
      ),
    [powerMode, dcSupplyVoltageV, ledCurrentMa]
  );

  const dmmTex = useMemo(
    () =>
      createLcdTexture(
        'DIGITAL MULTIMETER',
        `${multimeterVoltageV.toFixed(2)} V`,
        `${multimeterCurrentMa.toFixed(1)} mA`,
        ledBurnedOut ? '#f43f5e' : '#34d399'
      ),
    [multimeterVoltageV, multimeterCurrentMa, ledBurnedOut]
  );

  const haloTex = useMemo(() => createGlowHaloTexture(ledColorHex), [ledColorHex]);

  // Curved jumper wires connecting DC supply, breadboard, multimeter, and galvanic rail
  const { wireGeos, wireCurves } = useMemo(() => {
    const mkWire = (pts: [number, number, number][], r = 0.0022) => {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
      const geo = new THREE.TubeGeometry(curve, 28, r, 8, false);
      return { curve, geo };
    };
    const psuPos = mkWire([
      [-0.105, 0.036, -0.055],
      [-0.125, 0.048, -0.015],
      [-0.105, 0.022, 0.038],
    ]);
    const psuNeg = mkWire([
      [-0.068, 0.036, -0.055],
      [-0.075, 0.044, -0.018],
      [-0.095, 0.022, 0.098],
    ]);
    const dmmPos = mkWire([
      [0.062, 0.034, -0.052],
      [0.078, 0.052, -0.005],
      [0.065, 0.024, 0.062],
    ]);
    const dmmNeg = mkWire([
      [0.105, 0.034, -0.052],
      [0.122, 0.046, 0.012],
      [0.098, 0.024, 0.098],
    ]);
    const galvFeedPos = mkWire([
      [-0.195, 0.045, 0.02],
      [-0.165, 0.06, 0.03],
      [-0.118, 0.024, 0.042],
    ]);
    const galvFeedNeg = mkWire([
      [-0.195, 0.032, 0.088],
      [-0.16, 0.042, 0.098],
      [-0.118, 0.024, 0.098],
    ]);
    const ledLoop = mkWire([
      [-0.022, 0.026, 0.066],
      [0.012, 0.034, 0.066],
      [0.048, 0.026, 0.066],
    ], 0.0018);

    return {
      wireGeos: {
        psuPos: psuPos.geo,
        psuNeg: psuNeg.geo,
        dmmPos: dmmPos.geo,
        dmmNeg: dmmNeg.geo,
        galvFeedPos: galvFeedPos.geo,
        galvFeedNeg: galvFeedNeg.geo,
        ledLoop: ledLoop.geo,
      },
      wireCurves: {
        psuPos: psuPos.curve,
        psuNeg: psuNeg.curve,
        dmmPos: dmmPos.curve,
        dmmNeg: dmmNeg.curve,
        galvFeedPos: galvFeedPos.curve,
        galvFeedNeg: galvFeedNeg.curve,
        ledLoop: ledLoop.curve,
      },
    };
  }, []);

  useEffect(() => () => boardTex.dispose(), [boardTex]);
  useEffect(() => () => psuTex.dispose(), [psuTex]);
  useEffect(() => () => dmmTex.dispose(), [dmmTex]);
  useEffect(() => () => haloTex.dispose(), [haloTex]);
  useEffect(() => {
    return () => {
      Object.values(wireGeos).forEach((g) => g.dispose());
    };
  }, [wireGeos]);

  // Mutable refs for zero-re-render useFrame animation
  const currentMaRef = useRef(multimeterCurrentMa);
  currentMaRef.current = multimeterCurrentMa;
  const electronMeshRef = useRef<THREE.InstancedMesh>(null);
  const electronPhaseRef = useRef(0);
  const haloSpriteRef = useRef<THREE.Sprite>(null);
  const glowPulseRef = useRef(0);

  // Burnout smoke puff particle animation
  const smokeRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const smokeAgeRef = useRef(0);
  const smokeSeeds = useMemo(
    () =>
      Array.from({ length: SMOKE_COUNT }, (_, i) => ({
        phase: (i / SMOKE_COUNT) % 1,
        angle: i * 2.39996,
        radius: 0.004 + (i % 5) * 0.0032,
        speed: 0.55 + (i % 4) * 0.14,
      })),
    []
  );

  // Perceptual LED glow curve so 3.5–12 mA reads unmistakably in Daylight Lab & UV Darkroom
  const ledLit = !ledBurnedOut && ledBrightness > 0.02;
  const visualGlow = ledLit ? Math.min(1, Math.pow(ledBrightness, 0.5)) : 0;

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    // 1. Subtle living glow halo pulse when LED is lit
    if (haloSpriteRef.current && ledLit) {
      glowPulseRef.current += dt * 4.5;
      const baseScale = visualGlow * (isUv ? 0.145 : 0.105);
      const pulse = 1 + Math.sin(glowPulseRef.current) * 0.055;
      haloSpriteRef.current.scale.set(baseScale * pulse, baseScale * pulse, 1);
    }

    // 2. Animated electron beads along active breadboard jumper wires proportional to MNA current
    if (electronMeshRef.current) {
      const iMa = Math.abs(currentMaRef.current);
      const active = !ledBurnedOut && switchClosed && iMa > 0.05;
      if (active) {
        const flowSpeed = Math.min(1.6, Math.max(0.16, iMa * 0.045));
        electronPhaseRef.current = (electronPhaseRef.current + dt * flowSpeed) % 1;
      }

      const activeCurves =
        powerMode === 'galvanic'
          ? [wireCurves.galvFeedPos, wireCurves.ledLoop, wireCurves.dmmPos, wireCurves.galvFeedNeg]
          : [wireCurves.psuPos, wireCurves.ledLoop, wireCurves.dmmPos, wireCurves.psuNeg];

      const perWire = Math.floor(WIRE_ELECTRON_COUNT / activeCurves.length);
      for (let i = 0; i < WIRE_ELECTRON_COUNT; i++) {
        if (!active) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          electronMeshRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const curveIdx = Math.min(activeCurves.length - 1, Math.floor(i / perWire));
        const localIdx = i % perWire;
        const rawT = (localIdx / perWire + electronPhaseRef.current) % 1;
        // Return leg flows backward toward source to complete the closed loop
        const t = curveIdx === activeCurves.length - 1 ? 1 - rawT : rawT;
        const pt = activeCurves[curveIdx]!.getPointAt(t);
        dummy.position.copy(pt);
        dummy.scale.setScalar(0.0038);
        dummy.updateMatrix();
        electronMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      electronMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3. Burnout smoke puff particles
    if (!smokeRef.current) return;
    if (!ledBurnedOut) {
      smokeAgeRef.current = 0;
      for (let i = 0; i < SMOKE_COUNT; i++) {
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        smokeRef.current.setMatrixAt(i, dummy.matrix);
      }
      smokeRef.current.instanceMatrix.needsUpdate = true;
      return;
    }

    smokeAgeRef.current += dt;
    const lingerFade = Math.max(0.18, Math.exp(-smokeAgeRef.current * 0.25));
    for (let i = 0; i < SMOKE_COUNT; i++) {
      const s = smokeSeeds[i]!;
      s.phase = (s.phase + dt * s.speed) % 1;
      const spread = s.radius * (0.4 + s.phase * 2.2);
      const y = 0.044 + s.phase * 0.11;
      dummy.position.set(
        0.072 + Math.cos(s.angle + s.phase * 2.0) * spread,
        y,
        0.068 + Math.sin(s.angle + s.phase * 2.0) * spread
      );
      dummy.scale.setScalar((0.004 + s.phase * 0.011) * lingerFade);
      dummy.updateMatrix();
      smokeRef.current.setMatrixAt(i, dummy.matrix);
    }
    smokeRef.current.instanceMatrix.needsUpdate = true;
  });

  // Potentiometer dial angle (0..1000 Ohm -> -2.2..+2.2 rad)
  const potNorm = Math.max(0, Math.min(1, potentiometerOhm / 1000));
  const potAngle = (potNorm - 0.5) * 4.2;

  // LED optical response
  const effectiveLedColor = ledBurnedOut ? '#27272a' : ledColorHex;
  const ledEmissiveIntensity = ledBurnedOut
    ? 0
    : ledLit
      ? visualGlow * (isUv ? 4.8 : 3.4)
      : 0;

  return (
    <group position={position} name="breadboard-circuit-station">
      {/* Rear-Left: Benchtop DC Power Supply */}
      <group position={[-0.088, 0.046, -0.098]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.142, 0.092, 0.082]} />
          <meshStandardMaterial color="#1f2937" roughness={0.44} metalness={0.35} />
        </mesh>
        {/* Front panel bezel */}
        <mesh position={[0, 0.008, 0.0418]}>
          <planeGeometry args={[0.122, 0.056]} />
          <meshBasicMaterial map={psuTex} />
        </mesh>
        {/* Red (+) & Black (−) banana jack binding posts */}
        <mesh position={[-0.02, -0.028, 0.045]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.006, 0.006, 0.012, 12]} />
          <meshStandardMaterial color="#dc2626" roughness={0.35} />
        </mesh>
        <mesh position={[0.018, -0.028, 0.045]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.006, 0.006, 0.012, 12]} />
          <meshStandardMaterial color="#0f172a" roughness={0.35} />
        </mesh>
        {/* Active status LED */}
        <mesh position={[0.05, -0.028, 0.044]}>
          <sphereGeometry args={[0.004, 10, 10]} />
          <meshStandardMaterial
            color={powerMode === 'dc_supply' ? '#22c55e' : '#f59e0b'}
            emissive={powerMode === 'dc_supply' ? '#22c55e' : '#f59e0b'}
            emissiveIntensity={2.0}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Rear-Right: Digital Multimeter (tilted upright slightly for legibility) */}
      <group position={[0.084, 0.046, -0.098]} rotation={[-0.18, -0.08, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.118, 0.094, 0.048]} />
          <meshStandardMaterial color="#eab308" roughness={0.48} metalness={0.12} />
        </mesh>
        {/* Dark rubber protective holster border */}
        <mesh position={[0, 0.012, 0.0245]}>
          <planeGeometry args={[0.098, 0.05]} />
          <meshBasicMaterial map={dmmTex} />
        </mesh>
        {/* Rotary range dial */}
        <mesh position={[0, -0.024, 0.026]} rotation={[Math.PI / 2, 0, 0.4]}>
          <cylinderGeometry args={[0.015, 0.016, 0.008, 20]} />
          <meshStandardMaterial color="#1e293b" roughness={0.45} />
        </mesh>
      </group>

      {/* Front: White Half-Size Solderless Breadboard */}
      <group position={[0, 0.009, 0.068]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.256, 0.016, 0.112]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.55} />
        </mesh>
        {/* Top silkscreen + socket grid texture */}
        <mesh position={[0, 0.0082, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.25, 0.106]} />
          <meshStandardMaterial map={boardTex} roughness={0.62} />
        </mesh>
      </group>

      {/* Clickable SPST Toggle Switch on Breadboard */}
      <group
        position={[-0.082, 0.024, 0.068]}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSwitch?.(!switchClosed);
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'default';
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.028, 0.014, 0.02]} />
          <meshStandardMaterial color="#1e293b" roughness={0.4} />
        </mesh>
        {/* Toggle lever tilts left when open, right when closed */}
        <mesh
          position={[switchClosed ? 0.004 : -0.004, 0.015, 0]}
          rotation={[0, 0, switchClosed ? -0.45 : 0.45]}
        >
          <cylinderGeometry args={[0.0032, 0.0032, 0.022, 10]} />
          <meshStandardMaterial
            color={switchClosed ? '#22c55e' : '#ef4444'}
            metalness={0.5}
            roughness={0.3}
          />
        </mesh>
      </group>

      {/* Color-Banded Axial Resistor */}
      <group position={[-0.028, 0.025, 0.068]} rotation={[0, 0, Math.PI / 2]}>
        {/* Metal leads */}
        <mesh>
          <cylinderGeometry args={[0.0014, 0.0014, 0.056, 8]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.2} />
        </mesh>
        {/* Ceramic tan resistor body */}
        <mesh castShadow>
          <cylinderGeometry args={[0.0062, 0.0062, 0.032, 16]} />
          <meshStandardMaterial color="#d6b384" roughness={0.52} />
        </mesh>
        {/* 4 Accurate Color Code Bands */}
        {[-0.01, -0.004, 0.002, 0.01].map((offset, idx) => (
          <mesh key={idx} position={[0, offset, 0]}>
            <cylinderGeometry args={[0.0065, 0.0065, 0.0028, 16]} />
            <meshStandardMaterial color={bandColors[idx] ?? '#111827'} roughness={0.42} />
          </mesh>
        ))}
      </group>

      {/* Clickable Rotary Potentiometer (cycles resistance steps on click) */}
      <group
        position={[0.022, 0.024, 0.068]}
        onClick={(e) => {
          e.stopPropagation();
          const steps = [0, 40, 120, 250, 500, 1000];
          const currIdx = steps.findIndex((s) => s >= potentiometerOhm - 5);
          const next = steps[(currIdx + 1) % steps.length] ?? 0;
          onPotentiometerChange?.(next);
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'default';
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.026, 0.014, 0.026]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.45} />
        </mesh>
        <group position={[0, 0.014, 0]} rotation={[0, -potAngle, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.0095, 0.0105, 0.016, 18]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.35} />
          </mesh>
          {/* White indicator tick */}
          <mesh position={[0, 0.0082, -0.005]}>
            <boxGeometry args={[0.0024, 0.002, 0.007]} />
            <meshStandardMaterial color="#f8fafc" />
          </mesh>
        </group>
      </group>

      {/* 3D Dome LED with HDR Bloom & Burnout Smoke Puff */}
      <group position={[0.072, 0.018, 0.068]}>
        {/* Anode & Cathode metal leads */}
        <mesh position={[-0.004, 0.007, 0]}>
          <cylinderGeometry args={[0.0012, 0.0012, 0.016, 8]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0.004, 0.007, 0]}>
          <cylinderGeometry args={[0.0012, 0.0012, 0.016, 8]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
        </mesh>
        {/* LED Base Rim */}
        <mesh position={[0, 0.016, 0]}>
          <cylinderGeometry args={[0.0115, 0.012, 0.004, 18]} />
          <meshStandardMaterial
            color={effectiveLedColor}
            emissive={effectiveLedColor}
            emissiveIntensity={ledEmissiveIntensity * 0.55}
            transparent={!ledBurnedOut}
            opacity={ledBurnedOut ? 0.96 : 0.78}
          />
        </mesh>
        {/* Bright Inner Diode Die Core (clearly visible inside translucent dome even in Daylight Lab) */}
        {ledLit && (
          <group position={[0, 0.025, 0]}>
            <mesh>
              <sphereGeometry args={[0.0052, 16, 12]} />
              <meshBasicMaterial color="#ffffff" toneMapped={false} />
            </mesh>
            <mesh>
              <sphereGeometry args={[0.0074, 16, 12]} />
              <meshStandardMaterial
                color={ledColorHex}
                emissive={ledColorHex}
                emissiveIntensity={visualGlow * (isUv ? 6.0 : 4.2)}
                transparent
                opacity={0.92}
                toneMapped={false}
              />
            </mesh>
          </group>
        )}
        {/* LED Capsule Body + Dome */}
        <mesh position={[0, 0.025, 0]}>
          <cylinderGeometry args={[0.0102, 0.0102, 0.016, 20]} />
          <meshStandardMaterial
            color={effectiveLedColor}
            emissive={effectiveLedColor}
            emissiveIntensity={ledEmissiveIntensity}
            transparent={!ledBurnedOut}
            opacity={ledBurnedOut ? 0.95 : ledLit ? 0.58 : 0.78}
            roughness={ledBurnedOut ? 0.85 : 0.12}
            toneMapped={false}
            depthWrite={ledBurnedOut}
          />
        </mesh>
        <mesh position={[0, 0.033, 0]}>
          <sphereGeometry args={[0.0102, 20, 14]} />
          <meshStandardMaterial
            color={effectiveLedColor}
            emissive={effectiveLedColor}
            emissiveIntensity={ledEmissiveIntensity}
            transparent={!ledBurnedOut}
            opacity={ledBurnedOut ? 0.95 : ledLit ? 0.62 : 0.82}
            roughness={ledBurnedOut ? 0.85 : 0.12}
            toneMapped={false}
            depthWrite={ledBurnedOut}
          />
        </mesh>
        {/* Soft Additive Radial Glow Halo Billboard Sprite (shines unmistakably without Bloom!) */}
        {ledLit && (
          <sprite
            ref={haloSpriteRef}
            position={[0, 0.03, 0]}
            scale={[visualGlow * (isUv ? 0.145 : 0.105), visualGlow * (isUv ? 0.145 : 0.105), 1]}
          >
            <spriteMaterial
              map={haloTex}
              color="#ffffff"
              transparent
              opacity={visualGlow * (isUv ? 0.95 : 0.82)}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </sprite>
        )}
        {/* Stronger local dynamic glow light illuminating white breadboard beneath LED */}
        {ledLit && (
          <pointLight
            position={[0, 0.042, 0]}
            color={ledColorHex}
            intensity={visualGlow * (isUv ? 2.4 : 1.35)}
            distance={0.55}
            decay={2}
          />
        )}
      </group>

      {/* Instanced Animated Electron Flow Beads on Breadboard Jumper Wires */}
      <instancedMesh ref={electronMeshRef} args={[undefined, undefined, WIRE_ELECTRON_COUNT]}>
        <sphereGeometry args={[1, 10, 10]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#22d3ee"
          emissiveIntensity={isUv ? 3.2 : 2.1}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Instanced LED Burnout Smoke Puff */}
      <instancedMesh ref={smokeRef} args={[undefined, undefined, SMOKE_COUNT]}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial color="#94a3b8" transparent opacity={0.48} depthWrite={false} />
      </instancedMesh>

      {/* Jumper Wires connecting DC PSU, Multimeter, Breadboard, and Galvanic Cell */}
      <mesh geometry={wireGeos.psuPos}>
        <meshStandardMaterial
          color={powerMode === 'dc_supply' ? '#ef4444' : '#7f1d1d'}
          roughness={0.5}
        />
      </mesh>
      <mesh geometry={wireGeos.psuNeg}>
        <meshStandardMaterial color="#111827" roughness={0.55} />
      </mesh>
      <mesh geometry={wireGeos.dmmPos}>
        <meshStandardMaterial color="#f59e0b" roughness={0.5} />
      </mesh>
      <mesh geometry={wireGeos.dmmNeg}>
        <meshStandardMaterial color="#0f172a" roughness={0.55} />
      </mesh>
      <mesh geometry={wireGeos.galvFeedPos}>
        <meshStandardMaterial
          color={powerMode === 'galvanic' ? '#ef4444' : '#475569'}
          emissive={powerMode === 'galvanic' && switchClosed ? '#ef4444' : '#000000'}
          emissiveIntensity={powerMode === 'galvanic' ? 0.25 : 0}
          roughness={0.48}
        />
      </mesh>
      <mesh geometry={wireGeos.galvFeedNeg}>
        <meshStandardMaterial color="#1e293b" roughness={0.55} />
      </mesh>
      <mesh geometry={wireGeos.ledLoop}>
        <meshStandardMaterial color="#22c55e" roughness={0.45} />
      </mesh>
    </group>
  );
}
