import { useEffect, useMemo } from 'react';
import { ContactShadows, Environment, Grid, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import type { LabLightingMode } from '@/engine/types';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';

interface LabEnvironmentProps {
  lightingMode: LabLightingMode;
  showGrid: boolean;
  mobileMode?: boolean;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates glazed ceramic subway tile albedo texture with natural per-tile
 * tone variation (±4%) and subtle recessed bevel shading along tile edges.
 */
function createTileTexture(mode: LabLightingMode): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const isDay = mode === 'daylight';
    const isUv = mode === 'uv_darkroom';
    const groutCol = isDay ? '#8d98a5' : isUv ? '#0e0b1a' : '#111824';
    ctx.fillStyle = groutCol;
    ctx.fillRect(0, 0, size, size);

    const cols = 4;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;
    const grout = 3;
    const rand = seededRand(41203);

    const baseR = isDay ? 214 : isUv ? 34 : 52;
    const baseG = isDay ? 221 : isUv ? 29 : 60;
    const baseB = isDay ? 227 : isUv ? 48 : 74;

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + offset + grout * 0.5;
        const y = r * rh + grout * 0.5;
        const w = cw - grout;
        const h = rh - grout;
        // Subtle per-tile ceramic firing shade variation (±4%)
        const v = 0.96 + rand() * 0.08;
        const tr = Math.min(255, Math.round(baseR * v));
        const tg = Math.min(255, Math.round(baseG * v));
        const tb = Math.min(255, Math.round(baseB * v));
        ctx.fillStyle = `rgb(${tr},${tg},${tb})`;
        ctx.fillRect(x, y, w, h);

        // Subtle bevel highlight (top/left) & soft shade (bottom/right)
        ctx.fillStyle = isDay ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)';
        ctx.fillRect(x, y, w, 3);
        ctx.fillRect(x, y, 2, h);
        ctx.fillStyle = isDay ? 'rgba(30,41,59,0.12)' : 'rgba(0,0,0,0.24)';
        ctx.fillRect(x, y + h - 3, w, 3);
        ctx.fillRect(x + w - 2, y, 2, h);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5.5, 2.5);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Matching roughnessMap for ceramic subway tile:
 * glazed tile face ≈ 0.22 (smooth ceramic sheen), recessed grout lines ≈ 0.94 (completely matte).
 */
function createTileRoughnessTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Grout = 0.94 roughness -> ~240
    ctx.fillStyle = 'rgb(240,240,240)';
    ctx.fillRect(0, 0, size, size);

    const cols = 4;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;
    const grout = 4;
    const rand = seededRand(41203);

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + offset + grout * 0.5;
        const y = r * rh + grout * 0.5;
        const w = cw - grout;
        const h = rh - grout;
        // Glazed tile roughness ≈ 0.20..0.26 -> 51..66
        const rv = Math.round(51 + rand() * 15);
        ctx.fillStyle = `rgb(${rv},${rv},${rv})`;
        ctx.fillRect(x, y, w, h);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5.5, 2.5);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createEpoxyGrainRoughnessTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const rand = seededRand(88421);
    for (let i = 0; i < img.data.length; i += 4) {
      // Realistic satin-matte epoxy benchtop micro-grain (~0.56..0.72)
      const val = Math.round(142 + rand() * 42);
      img.data[i] = val;
      img.data[i + 1] = val;
      img.data[i + 2] = val;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 3.5);
  tex.needsUpdate = true;
  return tex;
}

const DECOR_BOTTLES = [
  { x: -0.32, color: '#78350f', h: 0.145, cap: '#0f172a' },
  { x: -0.18, color: '#1e3a8a', h: 0.16, cap: '#1e293b' },
  { x: -0.04, color: '#92400e', h: 0.135, cap: '#991b1b' },
  { x: 0.12, color: '#115e59', h: 0.15, cap: '#334155' },
  { x: 0.28, color: '#5c2410', h: 0.14, cap: '#0f172a' },
];

export function LabEnvironment({ lightingMode, showGrid, mobileMode = false }: LabEnvironmentProps) {
  const shadowSize = mobileMode ? 512 : 1024;
  const isDay = lightingMode === 'daylight';
  const isUv = lightingMode === 'uv_darkroom';

  const bgHex = isDay ? '#cfd8e3' : isUv ? '#05030c' : '#080c16';
  const fogHex = isDay ? '#c7d2de' : isUv ? '#06030f' : '#090f1c';

  const tileTex = useMemo(() => createTileTexture(lightingMode), [lightingMode]);
  const tileRoughTex = useMemo(() => createTileRoughnessTexture(), []);
  const epoxyRoughTex = useMemo(() => createEpoxyGrainRoughnessTexture(256), []);

  useEffect(() => () => tileTex.dispose(), [tileTex]);
  useEffect(() => () => tileRoughTex.dispose(), [tileRoughTex]);
  useEffect(() => () => epoxyRoughTex.dispose(), [epoxyRoughTex]);

  const benchColor = isDay ? '#222a34' : isUv ? '#0f0e1c' : '#161d28';
  const wallColor = isDay ? '#d4dae1' : isUv ? '#0c0918' : '#18202c';
  const ceilingColor = isDay ? '#e2e6eb' : isUv ? '#090612' : '#131924';
  const hoodLedColor = isUv ? '#5b21b6' : isDay ? '#f8fafc' : '#e0f2fe';
  const hoodLedEmissive = isUv ? 0.95 : isDay ? 0.42 : 0.72;
  const trofferColor = isUv ? '#3b0764' : isDay ? '#fffdf8' : '#cbd5e1';
  const trofferEmissive = isUv ? 0.14 : isDay ? 1.05 : 0.16;

  return (
    <group>
      <color attach="background" args={[bgHex]} />
      <fog attach="fog" args={[fogHex, 4.4, 10.5]} />

      {/* Photorealistic Studio HDRI Reflections: linear troffers, cool window, warm bounce & dark contrast strips */}
      <Environment resolution={256} frames={1} environmentIntensity={isDay ? 0.58 : isUv ? 0.16 : 0.34}>
        {/* Two overhead linear LED laboratory troffer panels */}
        <Lightformer
          form="rect"
          intensity={isDay ? 2.4 : isUv ? 0.25 : 0.72}
          color={isUv ? '#6d28d9' : '#fffdf8'}
          scale={[3.2, 0.55, 1]}
          position={[-1.4, 3.2, 0.2]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <Lightformer
          form="rect"
          intensity={isDay ? 2.1 : isUv ? 0.2 : 0.65}
          color={isUv ? '#5b21b6' : '#f8fafc'}
          scale={[3.2, 0.55, 1]}
          position={[1.4, 3.2, 0.2]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        {/* Cool natural daylight window on the right */}
        <Lightformer
          form="rect"
          intensity={isDay ? 1.65 : isUv ? 0.22 : 0.35}
          color={isUv ? '#4c1d95' : '#dbeafe'}
          scale={[3.0, 2.4, 1]}
          position={[4.5, 2.2, 1.2]}
          rotation={[0, -Math.PI / 2.2, 0]}
        />
        {/* Subtle dark contrast strips for crisp glass/steel edge reflections */}
        <Lightformer
          form="rect"
          intensity={0.08}
          color="#0f172a"
          scale={[4.5, 3.0, 1]}
          position={[-4.5, 1.8, -0.5]}
          rotation={[0, Math.PI / 2, 0]}
        />
        <Lightformer
          form="rect"
          intensity={0.06}
          color="#0b1120"
          scale={[8.0, 3.0, 1]}
          position={[0, 1.6, -4.0]}
          rotation={[0, 0, 0]}
        />
        {/* Subtle warm floor bounce */}
        <Lightformer
          form="rect"
          intensity={isDay ? 0.32 : 0.1}
          color="#524a42"
          scale={[8, 6, 1]}
          position={[0, -2.5, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        />
      </Environment>

      {/* Physically Calibrated Multi-Light Architectural Rig (no flat CG ambient wash!) */}
      <ambientLight
        intensity={isDay ? 0.14 : isUv ? 0.025 : 0.05}
        color={isUv ? '#5b21b6' : '#e2e8f0'}
      />
      <hemisphereLight
        intensity={isDay ? 0.34 : isUv ? 0.05 : 0.1}
        color={isUv ? '#6d28d9' : isDay ? '#eef4fa' : '#cbd5e1'}
        groundColor={isDay ? '#374151' : isUv ? '#05030c' : '#0f172a'}
      />

      {/* Primary Soft Overhead Daylight Key (sculpts natural soft shadows, zero jagged slash) */}
      <directionalLight
        position={[-1.4, 4.6, 2.4]}
        intensity={isDay ? 1.55 : isUv ? 0.08 : 0.28}
        color={isUv ? '#a78bfa' : isDay ? '#fffdf8' : '#e2e8f0'}
        castShadow
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-camera-near={0.5}
        shadow-camera-far={9.5}
        shadow-camera-left={-2.0}
        shadow-camera-right={2.0}
        shadow-camera-top={2.0}
        shadow-camera-bottom={-1.4}
        shadow-normalBias={0.02}
        shadow-bias={-0.0002}
        shadow-radius={4.0}
      />

      {/* Cool Natural Window Fill (front-right, no shadow) */}
      <directionalLight
        position={[3.2, 2.4, 2.2]}
        intensity={isDay ? 0.42 : isUv ? 0.04 : 0.12}
        color={isUv ? '#6366f1' : '#dbeafe'}
      />

      {/* Subtle Back-Top Rim Light for crisp glassware, steel forceps & burette separation */}
      <directionalLight
        position={[0.2, 3.0, -1.8]}
        intensity={isDay ? 0.28 : isUv ? 0.15 : 0.22}
        color={isUv ? '#8b5cf6' : '#f1f5f9'}
      />

      {/* Focused Bench Task Light (warm moody desk pool in Dim Lab; clean overhead pool in Daylight) */}
      <pointLight
        position={isDay ? [0.0, 1.85, 0.25] : [-0.25, 1.62, 0.25]}
        intensity={isDay ? 0.35 : isUv ? 0.55 : 1.15}
        distance={isDay ? 3.4 : 2.8}
        decay={2}
        color={isUv ? '#5b21b6' : isDay ? '#fffaf2' : '#ffedd5'}
      />

      {/* Fume Hood Interior LED / UV Tube */}
      <pointLight
        position={[0.85, 1.54, -0.15]}
        intensity={isDay ? 0.65 : isUv ? 0.95 : 1.05}
        distance={2.3}
        decay={2}
        color={hoodLedColor}
      />

      {/* Subtle Architectural Lab Room Enclosure */}
      <group>
        {/* Matte painted drywall left & right side walls */}
        <mesh position={[-2.6, 1.45, 0.7]} receiveShadow>
          <boxGeometry args={[0.08, 3.0, 3.4]} />
          <meshStandardMaterial color={wallColor} roughness={0.92} metalness={0.0} />
        </mesh>
        <mesh position={[2.6, 1.45, 0.7]} receiveShadow>
          <boxGeometry args={[0.08, 3.0, 3.4]} />
          <meshStandardMaterial color={wallColor} roughness={0.92} metalness={0.0} />
        </mesh>
        {/* Subtle ceiling plane at y = 2.85 */}
        <mesh position={[0, 2.85, 0.6]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[5.4, 3.8]} />
          <meshStandardMaterial color={ceilingColor} roughness={0.94} metalness={0.0} />
        </mesh>
        {/* Two recessed brushed-aluminum overhead LED light troffer fixtures */}
        {[-0.85, 0.85].map((tx, i) => (
          <group key={i} position={[tx, 2.835, 0.15]}>
            <mesh>
              <boxGeometry args={[1.18, 0.025, 0.34]} />
              <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.7} />
            </mesh>
            <mesh position={[0, -0.014, 0]}>
              <planeGeometry args={[1.08, 0.26]} />
              <meshStandardMaterial
                color={trofferColor}
                emissive={trofferColor}
                emissiveIntensity={trofferEmissive}
                roughness={0.4}
              />
            </mesh>
          </group>
        ))}
      </group>

      {/* Lab Floor */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[14, 14]} />
        <meshStandardMaterial
          color={isDay ? '#aeb8c4' : isUv ? '#06040d' : '#0d121d'}
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>

      {/* Main Epoxy-Resin Chemical Lab Bench */}
      <group position={[0, 0, -0.08]}>
        {/* Countertop Slab (top surface at y = BENCH_TOP_Y = 0.78) */}
        <mesh position={[0, BENCH_TOP_Y - 0.024, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.85, 0.048, 1.18]} />
          <meshStandardMaterial
            color={benchColor}
            roughness={0.95}
            roughnessMap={epoxyRoughTex}
            metalness={0.04}
          />
        </mesh>

        {/* Brushed aluminum front drip lip edge (clear of bench front face) */}
        <mesh position={[0, BENCH_TOP_Y - 0.024, 0.596]}>
          <boxGeometry args={[2.86, 0.012, 0.01]} />
          <meshStandardMaterial color="#6b7684" roughness={0.34} metalness={0.78} />
        </mesh>

        {/* Subtle Snap Grid overlay confined strictly to open left benchtop (1.6 mm clear) */}
        {showGrid && (
          <Grid
            position={[-0.48, BENCH_TOP_Y + 0.0016, 0.04]}
            args={[1.72, 1.05]}
            cellSize={0.12}
            cellThickness={0.5}
            cellColor={isDay ? '#64748b' : isUv ? '#6d28d9' : '#334155'}
            sectionSize={0.48}
            sectionThickness={0.95}
            sectionColor={isDay ? '#0284c7' : isUv ? '#a855f7' : '#0ea5e9'}
            fadeDistance={3.6}
            fadeStrength={1.2}
          />
        )}

        {/* Matte powder-coated steel under-bench cabinets */}
        <mesh position={[-0.78, 0.365, -0.02]} castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.68, 0.96]} />
          <meshStandardMaterial
            color={isDay ? '#4b5563' : '#18202c'}
            roughness={0.62}
            metalness={0.32}
          />
        </mesh>
        <mesh position={[0.78, 0.365, -0.02]} castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.68, 0.96]} />
          <meshStandardMaterial
            color={isDay ? '#4b5563' : '#18202c'}
            roughness={0.62}
            metalness={0.32}
          />
        </mesh>
        {/* Brushed stainless drawer pulls */}
        {[-0.78, 0.78].map((x) =>
          [0.58, 0.4, 0.22].map((y) => (
            <mesh key={`${x}-${y}`} position={[x, y, 0.468]}>
              <boxGeometry args={[0.32, 0.014, 0.018]} />
              <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.78} />
            </mesh>
          ))
        )}

        {/* Glazed Ceramic Subway Tile Backsplash Wall (strictly inside side walls at ±2.56) */}
        <mesh position={[0, 1.55, -0.62]} receiveShadow>
          <boxGeometry args={[5.11, 2.5, 0.06]} />
          <meshStandardMaterial
            map={tileTex}
            roughness={1.0}
            roughnessMap={tileRoughTex}
            metalness={0.02}
          />
        </mesh>

        {/* Left-Side Reagent Riser Shelf & Satin Glass Decorative Bottles */}
        <group position={[-0.78, BENCH_TOP_Y, -0.36]}>
          {/* Uprights */}
          <mesh position={[-0.42, 0.22, -0.08]} castShadow>
            <boxGeometry args={[0.026, 0.44, 0.026]} />
            <meshStandardMaterial color="#4b5563" roughness={0.42} metalness={0.7} />
          </mesh>
          <mesh position={[0.42, 0.22, -0.08]} castShadow>
            <boxGeometry args={[0.026, 0.44, 0.026]} />
            <meshStandardMaterial color="#4b5563" roughness={0.42} metalness={0.7} />
          </mesh>
          {/* Shelf board */}
          <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.92, 0.022, 0.22]} />
            <meshStandardMaterial
              color={benchColor}
              roughness={0.95}
              roughnessMap={epoxyRoughTex}
              metalness={0.04}
            />
          </mesh>
          {/* Lip rail */}
          <mesh position={[0, 0.39, 0.105]}>
            <boxGeometry args={[0.92, 0.008, 0.008]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.34} metalness={0.78} />
          </mesh>
          {/* Satin glass decorative reagent bottles with curved arc labels */}
          {DECOR_BOTTLES.map((b, i) => (
            <group key={i} position={[b.x, 0.372, 0]}>
              <mesh position={[0, b.h * 0.42, 0]}>
                <cylinderGeometry args={[0.036, 0.036, b.h * 0.84, 16]} />
                <meshPhysicalMaterial
                  color={b.color}
                  roughness={0.22}
                  metalness={0.02}
                  transparent
                  opacity={0.78}
                  clearcoat={0.25}
                  clearcoatRoughness={0.28}
                />
              </mesh>
              <mesh position={[0, b.h * 0.9, 0]}>
                <cylinderGeometry args={[0.017, 0.025, b.h * 0.18, 16]} />
                <meshPhysicalMaterial
                  color={b.color}
                  roughness={0.24}
                  transparent
                  opacity={0.8}
                  clearcoat={0.25}
                />
              </mesh>
              <mesh position={[0, b.h * 1.03, 0]}>
                <cylinderGeometry args={[0.019, 0.019, 0.026, 16]} />
                <meshStandardMaterial color={b.cap} roughness={0.68} />
              </mesh>
              {/* Curved label hugging cylindrical glass wall */}
              <mesh position={[0, b.h * 0.44, 0]}>
                <cylinderGeometry args={[0.0368, 0.0368, 0.044, 16, 1, true, -0.68, 1.36]} />
                <meshStandardMaterial color="#e5e2d9" roughness={0.9} side={THREE.FrontSide} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Utility Fixture Deck (DI Water Faucet + Brass Gas Turret) */}
        <group position={[-0.08, BENCH_TOP_Y, -0.44]}>
          {/* Clickable DI Water Gooseneck Faucet (adds 25 mL H2O to selected vessel) */}
          <group
            onClick={(e) => {
              e.stopPropagation();
              const s = useLabStore.getState();
              const vid = s.selectedVesselId ?? s.vessels[0]?.id;
              if (vid) {
                s.addReagent(vid, 'h2o', 1.388, [0, 0.9, 0], 25);
              }
            }}
          >
            {/* Escutcheon flange base */}
            <mesh position={[0, 0.012, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.026, 0.03, 0.024, 20]} />
              <meshStandardMaterial color="#b4bec9" roughness={0.3} metalness={0.82} />
            </mesh>
            {/* Valve body collar */}
            <mesh position={[0, 0.038, 0]} castShadow>
              <cylinderGeometry args={[0.018, 0.02, 0.032, 16]} />
              <meshStandardMaterial color="#bcc5cf" roughness={0.28} metalness={0.84} />
            </mesh>
            {/* Side cross-valve handle */}
            <mesh position={[-0.026, 0.044, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.0055, 0.0055, 0.028, 12]} />
              <meshStandardMaterial color="#9aa4b0" roughness={0.32} metalness={0.8} />
            </mesh>
            <mesh position={[-0.04, 0.044, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.004, 0.004, 0.036, 10]} />
              <meshStandardMaterial color="#2563eb" roughness={0.45} metalness={0.15} />
            </mesh>
            {/* Vertical riser pipe (top exactly at y = 0.26) */}
            <mesh position={[0, 0.148, 0]} castShadow>
              <cylinderGeometry args={[0.01, 0.012, 0.224, 16]} />
              <meshStandardMaterial color="#c4cdd6" roughness={0.26} metalness={0.86} />
            </mesh>
            {/* Vertical gooseneck arch connecting [0, 0.26, 0] over [0, 0.315, 0.055] down to [0, 0.26, 0.11] */}
            <mesh position={[0, 0.26, 0.055]} rotation={[0, -Math.PI / 2, 0]} castShadow>
              <torusGeometry args={[0.055, 0.01, 12, 24, Math.PI]} />
              <meshStandardMaterial color="#c4cdd6" roughness={0.26} metalness={0.86} />
            </mesh>
            {/* Downward serrated DI water aerator spout tip */}
            <mesh position={[0, 0.248, 0.11]} castShadow>
              <cylinderGeometry args={[0.0095, 0.007, 0.024, 14]} />
              <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.8} />
            </mesh>
          </group>
          {/* Brass gas valve turret (stem cleanly joined to hose barb and shutoff wing knob) */}
          <group position={[0.14, 0, 0]}>
            <mesh position={[0, 0.014, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.022, 0.026, 0.028, 16]} />
              <meshStandardMaterial color="#b58d34" roughness={0.36} metalness={0.8} />
            </mesh>
            {/* Lengthened vertical brass stem (bottom 0.024 -> top 0.054) */}
            <mesh position={[0, 0.039, 0]} castShadow>
              <cylinderGeometry args={[0.011, 0.014, 0.03, 14]} />
              <meshStandardMaterial color="#b58d34" roughness={0.36} metalness={0.8} />
            </mesh>
            {/* Angled serrated hose barb connected directly into turret stem */}
            <mesh position={[0, 0.042, 0.022]} rotation={[Math.PI * 0.36, 0, 0]} castShadow>
              <cylinderGeometry args={[0.0055, 0.0078, 0.048, 12]} />
              <meshStandardMaterial color="#b58d34" roughness={0.36} metalness={0.8} />
            </mesh>
            {/* Brass spindle pin joining stem solidly to shutoff wing knob */}
            <mesh position={[0, 0.051, -0.001]} castShadow>
              <cylinderGeometry args={[0.0055, 0.0055, 0.01, 12]} />
              <meshStandardMaterial color="#b58d34" roughness={0.34} metalness={0.82} />
            </mesh>
            {/* Gas shutoff wing knob seated solidly on spindle (zero floating gap) */}
            <mesh position={[0, 0.053, -0.003]} castShadow>
              <boxGeometry args={[0.032, 0.008, 0.012]} />
              <meshStandardMaterial color="#92400e" roughness={0.55} metalness={0.2} />
            </mesh>
          </group>
        </group>

        {/* Recessed Laboratory Fume Hood (zero coplanar/overlapping seams) */}
        <group position={[0.85, BENCH_TOP_Y, -0.1]}>
          {/* Raised chemical-resistant spill floor (strictly inside side walls & 1 mm above benchtop) */}
          <mesh position={[0, 0.0135, -0.01]} receiveShadow castShadow>
            <boxGeometry args={[0.852, 0.025, 0.648]} />
            <meshStandardMaterial
              color="#1c232d"
              roughness={0.95}
              roughnessMap={epoxyRoughTex}
              metalness={0.05}
            />
          </mesh>
          {/* Left & Right matte structural walls (2 mm clear above benchtop) */}
          <mesh position={[-0.445, 0.442, -0.02]} castShadow receiveShadow>
            <boxGeometry args={[0.036, 0.88, 0.68]} />
            <meshStandardMaterial
              color={isDay ? '#c7cfd8' : '#212b3a'}
              roughness={0.62}
              metalness={0.18}
            />
          </mesh>
          <mesh position={[0.445, 0.442, -0.02]} castShadow receiveShadow>
            <boxGeometry args={[0.036, 0.88, 0.68]} />
            <meshStandardMaterial
              color={isDay ? '#c7cfd8' : '#212b3a'}
              roughness={0.62}
              metalness={0.18}
            />
          </mesh>
          {/* Rear phenolic baffle wall strictly behind & above spill floor */}
          <mesh position={[0, 0.455, -0.348]} receiveShadow>
            <boxGeometry args={[0.852, 0.85, 0.024]} />
            <meshStandardMaterial color={isDay ? '#d8dee6' : '#1b2433'} roughness={0.72} />
          </mesh>
          {[0.2, 0.48, 0.72].map((y, idx) => (
            <mesh key={idx} position={[0, y, -0.33]}>
              <boxGeometry args={[0.68, 0.024, 0.01]} />
              <meshStandardMaterial color="#0f172a" roughness={0.85} />
            </mesh>
          ))}
          {/* Top header housing cleanly above walls (bottom = 0.883 > wall top 0.882) */}
          <mesh position={[0, 0.953, -0.02]} castShadow>
            <boxGeometry args={[0.93, 0.14, 0.7]} />
            <meshStandardMaterial
              color={isDay ? '#8a96a6' : '#1d2635'}
              roughness={0.52}
              metalness={0.28}
            />
          </mesh>
          {/* Exhaust duct cleanly above header top (bottom = 1.024 > header top 1.023) */}
          <mesh position={[0, 1.274, -0.14]}>
            <cylinderGeometry args={[0.13, 0.13, 0.5, 24]} />
            <meshStandardMaterial color="#687484" roughness={0.42} metalness={0.72} />
          </mesh>
          {/* Overhead interior LED / UV tube mounted cleanly below header ceiling */}
          <mesh position={[0, 0.875, 0.04]}>
            <boxGeometry args={[0.68, 0.014, 0.06]} />
            <meshStandardMaterial
              color={hoodLedColor}
              emissive={hoodLedColor}
              emissiveIntensity={hoodLedEmissive}
              roughness={0.5}
            />
          </mesh>
          {/* Half-open sliding borosilicate safety sash */}
          <group position={[0, 0.62, 0.31]}>
            <mesh>
              <boxGeometry args={[0.84, 0.34, 0.008]} />
              <meshPhysicalMaterial
                color="#f1f5f9"
                transparent
                opacity={0.08}
                roughness={0.14}
                clearcoat={0.18}
                depthWrite={false}
              />
            </mesh>
            {/* Aluminum sash handle bar (clear of side walls) */}
            <mesh position={[0, -0.175, 0.01]}>
              <boxGeometry args={[0.85, 0.022, 0.024]} />
              <meshStandardMaterial color="#38bdf8" roughness={0.34} metalness={0.62} />
            </mesh>
          </group>
          {/* Status airflow indicator light mounted on header front face */}
          <mesh position={[-0.36, 0.953, 0.335]}>
            <sphereGeometry args={[0.01, 12, 12]} />
            <meshStandardMaterial
              color="#10b981"
              emissive="#10b981"
              emissiveIntensity={1.6}
              toneMapped={false}
            />
          </mesh>
        </group>
      </group>

      {/* Baked grounding contact shadows cleanly separated from Grid (3.2 mm above benchtop) */}
      {!mobileMode && (
        <ContactShadows
          position={[0, BENCH_TOP_Y + 0.0032, 0.05]}
          opacity={isDay ? 0.44 : 0.65}
          scale={2.8}
          blur={2.3}
          far={0.75}
          frames={1}
          resolution={256}
        />
      )}
    </group>
  );
}
