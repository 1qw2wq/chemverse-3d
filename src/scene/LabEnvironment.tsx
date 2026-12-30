import { useEffect, useMemo } from 'react';
import { ContactShadows, Environment, Grid, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import type { LabLightingMode } from '@/engine/types';
import { BENCH_TOP_Y } from '@/store/labStore';

interface LabEnvironmentProps {
  lightingMode: LabLightingMode;
  showGrid: boolean;
  mobileMode?: boolean;
}

function createTileTexture(dark: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = dark ? '#111827' : '#d5dde6';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = dark ? 'rgba(148,163,184,0.14)' : 'rgba(71,85,105,0.28)';
    ctx.lineWidth = 2;
    const cols = 4;
    const rows = 8;
    const cw = size / cols;
    const rh = size / rows;
    for (let r = 0; r <= rows; r++) {
      const y = r * rh;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      const offset = r % 2 === 0 ? 0 : cw * 0.5;
      for (let c = 0; c <= cols; c++) {
        const x = c * cw + offset;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rh);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2.6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createEpoxyGrainRoughnessTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    let seed = 88421;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < img.data.length; i += 4) {
      // Subtle matte epoxy roughness micro-grain (~0.52..0.68)
      const val = Math.round(134 + rand() * 38);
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

export function LabEnvironment({ lightingMode, showGrid, mobileMode = false }: LabEnvironmentProps) {
  const shadowSize = mobileMode ? 512 : 1024;
  const isDay = lightingMode === 'daylight';
  const isUv = lightingMode === 'uv_darkroom';

  const bgHex = isDay ? '#dbe6f2' : isUv ? '#070312' : '#090f1d';
  const fogHex = isDay ? '#cfdeee' : isUv ? '#090418' : '#0a1224';

  const tileTex = useMemo(() => createTileTexture(!isDay), [isDay]);
  const epoxyRoughTex = useMemo(() => createEpoxyGrainRoughnessTexture(256), []);
  useEffect(() => () => tileTex.dispose(), [tileTex]);
  useEffect(() => () => epoxyRoughTex.dispose(), [epoxyRoughTex]);

  const benchColor = isDay ? '#26303d' : isUv ? '#121221' : '#18212f';
  const accentLedColor = isUv ? '#6d28d9' : isDay ? '#e2e8f0' : '#cbd5e1';
  const accentLedIntensity = isUv ? 1.15 : isDay ? 0.25 : 0.45;

  return (
    <group>
      <color attach="background" args={[bgHex]} />
      <fog attach="fog" args={[fogHex, 4.2, 11]} />

      {/* Soft restrained HDR Environment reflections for neutral borosilicate glass */}
      <Environment resolution={256} frames={1} environmentIntensity={isDay ? 0.45 : isUv ? 0.15 : 0.25}>
        <Lightformer
          form="rect"
          intensity={isDay ? 1.15 : isUv ? 0.55 : 0.85}
          color={isUv ? '#8b5cf6' : '#f1f5f9'}
          scale={[6, 2, 1]}
          position={[0, 4, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <Lightformer
          form="rect"
          intensity={isDay ? 0.85 : 0.55}
          color={isUv ? '#38bdf8' : '#e2e8f0'}
          scale={[2, 4, 1]}
          position={[-4, 2, 2]}
          rotation={[0, Math.PI / 3, 0]}
        />
        <Lightformer
          form="rect"
          intensity={isDay ? 0.8 : isUv ? 0.6 : 0.5}
          color={isUv ? '#a78bfa' : '#e2e8f0'}
          scale={[2.5, 3, 1]}
          position={[4, 2.2, 1.5]}
          rotation={[0, -Math.PI / 3, 0]}
        />
      </Environment>

      {/* Lighting Rig per Lab Mode */}
      <ambientLight
        intensity={isDay ? 0.65 : isUv ? 0.14 : 0.24}
        color={isUv ? '#6d28d9' : '#e2e8f0'}
      />
      <hemisphereLight
        intensity={isDay ? 0.85 : isUv ? 0.2 : 0.32}
        color={isUv ? '#8b5cf6' : '#f8fafc'}
        groundColor={isDay ? '#475569' : '#0f172a'}
      />
      <directionalLight
        position={[2.6, 4.4, 2.8]}
        intensity={isDay ? 1.95 : isUv ? 0.38 : 0.88}
        color={isUv ? '#a78bfa' : isDay ? '#fffaf0' : '#dbeafe'}
        castShadow
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-camera-near={0.5}
        shadow-camera-far={10}
        shadow-camera-left={-2.2}
        shadow-camera-right={2.2}
        shadow-camera-top={2.2}
        shadow-camera-bottom={-1.6}
        shadow-bias={-0.0004}
      />
      {/* Offset soft task light away from the burette vertical axis */}
      <pointLight
        position={[-0.78, 1.42, 0.52]}
        intensity={isDay ? 0.32 : isUv ? 0.95 : 0.48}
        distance={3.2}
        decay={2}
        color={isUv ? '#8b5cf6' : '#f1f5f9'}
      />
      {/* Fume Hood Overhead Task Light */}
      <pointLight
        position={[0.85, 1.52, -0.2]}
        intensity={isUv ? 1.6 : isDay ? 0.85 : 1.3}
        distance={2.2}
        decay={2}
        color={accentLedColor}
      />

      {/* Lab Floor */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[16, 16]} />
        <meshStandardMaterial
          color={isDay ? '#b8c4d2' : isUv ? '#090612' : '#0f1623'}
          roughness={0.78}
          metalness={0.08}
        />
      </mesh>

      {/* Main Epoxy-Resin Chemical Lab Bench */}
      <group position={[0, 0, -0.08]}>
        {/* Countertop Slab (top surface at y = BENCH_TOP_Y = 0.78) */}
        <mesh
          position={[0, BENCH_TOP_Y - 0.024, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[2.85, 0.048, 1.18]} />
          <meshStandardMaterial
            color={benchColor}
            roughness={0.95}
            roughnessMap={epoxyRoughTex}
            metalness={0.04}
          />
        </mesh>

        {/* Brushed aluminum front drip lip edge */}
        <mesh position={[0, BENCH_TOP_Y - 0.024, 0.594]}>
          <boxGeometry args={[2.86, 0.012, 0.01]} />
          <meshStandardMaterial color="#64748b" roughness={0.28} metalness={0.82} />
        </mesh>

        {/* Subtle Snap Grid overlay projected flush on benchtop */}
        {showGrid && (
          <Grid
            position={[0, BENCH_TOP_Y + 0.0008, 0.04]}
            args={[2.7, 1.05]}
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

        {/* Steel Under-Bench Cabinet Drawers & Frame */}
        <mesh position={[-0.78, 0.365, -0.02]} castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.68, 0.96]} />
          <meshStandardMaterial
            color={isDay ? '#475569' : '#162032'}
            roughness={0.52}
            metalness={0.45}
          />
        </mesh>
        <mesh position={[0.78, 0.365, -0.02]} castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.68, 0.96]} />
          <meshStandardMaterial
            color={isDay ? '#475569' : '#162032'}
            roughness={0.52}
            metalness={0.45}
          />
        </mesh>
        {/* Drawer pulls */}
        {[-0.78, 0.78].map((x) =>
          [0.58, 0.4, 0.22].map((y) => (
            <mesh key={`${x}-${y}`} position={[x, y, 0.468]}>
              <boxGeometry args={[0.32, 0.014, 0.018]} />
              <meshStandardMaterial color="#94a3b8" roughness={0.25} metalness={0.85} />
            </mesh>
          ))
        )}

        {/* Rear Ceramic Tiled Backsplash Wall */}
        <mesh position={[0, 1.55, -0.62]} receiveShadow>
          <boxGeometry args={[3.4, 2.3, 0.06]} />
          <meshStandardMaterial
            map={tileTex}
            roughness={isDay ? 0.38 : 0.62}
            metalness={0.04}
          />
        </mesh>

        {/* Left-Side Reagent Riser Shelf & Decorative Amber Bottles */}
        <group position={[-0.78, BENCH_TOP_Y, -0.36]}>
          {/* Uprights */}
          <mesh position={[-0.42, 0.22, -0.08]} castShadow>
            <boxGeometry args={[0.026, 0.44, 0.026]} />
            <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.8} />
          </mesh>
          <mesh position={[0.42, 0.22, -0.08]} castShadow>
            <boxGeometry args={[0.026, 0.44, 0.026]} />
            <meshStandardMaterial color="#475569" roughness={0.3} metalness={0.8} />
          </mesh>
          {/* Shelf board */}
          <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.92, 0.022, 0.22]} />
            <meshStandardMaterial color={benchColor} roughness={0.35} metalness={0.2} />
          </mesh>
          {/* Lip rail */}
          <mesh position={[0, 0.39, 0.105]}>
            <boxGeometry args={[0.92, 0.008, 0.008]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.25} metalness={0.85} />
          </mesh>
          {/* Decorative reagent bottles (amber, cobalt, clear) */}
          {[
            { x: -0.32, color: '#92400e', h: 0.145, cap: '#0284c7' },
            { x: -0.18, color: '#1d4ed8', h: 0.16, cap: '#1e293b' },
            { x: -0.04, color: '#b45309', h: 0.135, cap: '#dc2626' },
            { x: 0.12, color: '#0f766e', h: 0.15, cap: '#f59e0b' },
            { x: 0.28, color: '#7c2d12', h: 0.14, cap: '#0f172a' },
          ].map((b, i) => (
            <group key={i} position={[b.x, 0.372, 0]}>
              <mesh position={[0, b.h * 0.42, 0]}>
                <cylinderGeometry args={[0.036, 0.036, b.h * 0.84, 14]} />
                <meshPhysicalMaterial
                  color={b.color}
                  roughness={0.14}
                  metalness={0.05}
                  transparent
                  opacity={0.78}
                  clearcoat={0.9}
                />
              </mesh>
              <mesh position={[0, b.h * 0.9, 0]}>
                <cylinderGeometry args={[0.017, 0.025, b.h * 0.18, 16]} />
                <meshPhysicalMaterial color={b.color} roughness={0.15} transparent opacity={0.8} />
              </mesh>
              <mesh position={[0, b.h * 1.03, 0]}>
                <cylinderGeometry args={[0.019, 0.019, 0.026, 16]} />
                <meshStandardMaterial color={b.cap} roughness={0.45} />
              </mesh>
              <mesh position={[0, b.h * 0.44, 0.0368]}>
                <planeGeometry args={[0.042, 0.048]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.8} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Utility Fixture Deck (DI Water Faucet + Gas Turret) */}
        <group position={[-0.08, BENCH_TOP_Y, -0.44]}>
          <mesh position={[0, 0.012, 0]}>
            <cylinderGeometry args={[0.026, 0.03, 0.024, 20]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.22} metalness={0.88} />
          </mesh>
          <mesh position={[0, 0.14, 0]} castShadow>
            <cylinderGeometry args={[0.011, 0.013, 0.24, 16]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.2} metalness={0.9} />
          </mesh>
          <mesh position={[0, 0.26, 0.055]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.055, 0.01, 10, 20, Math.PI]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.2} metalness={0.9} />
          </mesh>
          {/* Brass gas valve turret */}
          <group position={[0.14, 0, 0]}>
            <mesh position={[0, 0.014, 0]}>
              <cylinderGeometry args={[0.022, 0.026, 0.028, 16]} />
              <meshStandardMaterial color="#d4a017" roughness={0.28} metalness={0.88} />
            </mesh>
            <mesh position={[0, 0.045, 0.025]} rotation={[Math.PI / 3, 0, 0]}>
              <cylinderGeometry args={[0.006, 0.008, 0.05, 12]} />
              <meshStandardMaterial color="#d4a017" roughness={0.28} metalness={0.88} />
            </mesh>
          </group>
        </group>

        {/* Recessed Laboratory Fume Hood (right side of bench) */}
        <group position={[0.85, BENCH_TOP_Y, -0.1]}>
          {/* Raised chemical-resistant spill floor (top = BENCH_TOP_Y + 0.025 = 0.805) */}
          <mesh position={[0, 0.0125, -0.02]} receiveShadow castShadow>
            <boxGeometry args={[0.92, 0.025, 0.68]} />
            <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.2} />
          </mesh>
          {/* Left & Right structural walls */}
          <mesh position={[-0.445, 0.44, -0.02]} castShadow receiveShadow>
            <boxGeometry args={[0.036, 0.88, 0.68]} />
            <meshStandardMaterial color={isDay ? '#cbd5e1' : '#243044'} roughness={0.45} metalness={0.25} />
          </mesh>
          <mesh position={[0.445, 0.44, -0.02]} castShadow receiveShadow>
            <boxGeometry args={[0.036, 0.88, 0.68]} />
            <meshStandardMaterial color={isDay ? '#cbd5e1' : '#243044'} roughness={0.45} metalness={0.25} />
          </mesh>
          {/* Rear phenolic baffle wall with exhaust louver slots */}
          <mesh position={[0, 0.44, -0.34]} receiveShadow>
            <boxGeometry args={[0.86, 0.86, 0.03]} />
            <meshStandardMaterial color={isDay ? '#e2e8f0' : '#1b2638'} roughness={0.55} />
          </mesh>
          {[0.2, 0.48, 0.72].map((y, idx) => (
            <mesh key={idx} position={[0, y, -0.322]}>
              <boxGeometry args={[0.68, 0.024, 0.01]} />
              <meshStandardMaterial color="#0f172a" roughness={0.8} />
            </mesh>
          ))}
          {/* Top header housing & exhaust duct */}
          <mesh position={[0, 0.88, -0.02]} castShadow>
            <boxGeometry args={[0.93, 0.14, 0.7]} />
            <meshStandardMaterial color={isDay ? '#94a3b8' : '#1e293b'} roughness={0.4} metalness={0.35} />
          </mesh>
          <mesh position={[0, 1.18, -0.14]}>
            <cylinderGeometry args={[0.13, 0.13, 0.5, 24]} />
            <meshStandardMaterial color="#64748b" roughness={0.35} metalness={0.78} />
          </mesh>
          {/* Overhead interior LED / UV tube (restrained, no blown-out bloom) */}
          <mesh position={[0, 0.806, 0.04]}>
            <boxGeometry args={[0.68, 0.014, 0.06]} />
            <meshStandardMaterial
              color={accentLedColor}
              emissive={accentLedColor}
              emissiveIntensity={accentLedIntensity}
              roughness={0.6}
            />
          </mesh>
          {/* Half-open sliding borosilicate safety sash */}
          <group position={[0, 0.62, 0.31]}>
            <mesh>
              <boxGeometry args={[0.84, 0.34, 0.008]} />
              <meshPhysicalMaterial
                color="#f1f5f9"
                transparent
                opacity={0.09}
                roughness={0.16}
                clearcoat={0.12}
                depthWrite={false}
              />
            </mesh>
            {/* Aluminum sash handle bar */}
            <mesh position={[0, -0.175, 0.01]}>
              <boxGeometry args={[0.86, 0.022, 0.024]} />
              <meshStandardMaterial color="#38bdf8" roughness={0.28} metalness={0.7} />
            </mesh>
          </group>
          {/* Status airflow indicator light */}
          <mesh position={[-0.36, 0.88, 0.335]}>
            <sphereGeometry args={[0.01, 12, 12]} />
            <meshStandardMaterial
              color="#10b981"
              emissive="#10b981"
              emissiveIntensity={2.2}
              toneMapped={false}
            />
          </mesh>
        </group>
      </group>

      {/* Baked grounding contact shadows on bench (renders ONCE instead of every frame!) */}
      {!mobileMode && (
        <ContactShadows
          position={[0, BENCH_TOP_Y + 0.001, 0.05]}
          opacity={isDay ? 0.38 : 0.62}
          scale={2.8}
          blur={1.8}
          far={0.75}
          frames={1}
          resolution={256}
        />
      )}
    </group>
  );
}
