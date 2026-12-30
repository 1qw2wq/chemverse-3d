import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { getEffectiveBalance, safeFocusCameraOnPoint } from '../vfx/sceneBridge';

function createBalanceDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 80;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

export function AnalyticalBalance3D() {
  const groupRef = useRef<THREE.Group>(null);
  const lastDrawRef = useRef(0);
  const display = useMemo(() => createBalanceDisplay(), []);
  useEffect(() => () => display.tex.dispose(), [display]);

  useFrame((state) => {
    const bal = getEffectiveBalance();
    if (groupRef.current) {
      groupRef.current.position.set(...bal.position);
    }

    const now = state.clock.elapsedTime;
    if (now - lastDrawRef.current < 0.25) return;
    lastDrawRef.current = now;

    // Measure any vessel seated near the pan center
    const vessels = useLabStore.getState().vessels;
    let totalMassG = 0;
    for (let i = 0; i < vessels.length; i++) {
      const v = vessels[i]!;
      const dx = v.position[0] - bal.position[0];
      const dz = v.position[2] - bal.position[2];
      if (Math.hypot(dx, dz) < 0.095) {
        // Tare glass mass estimate + liquid volume (approx 1.0 g/mL aqueous)
        const glassMass = v.capacityMl * 0.42;
        totalMassG += glassMass + v.volumeMl * 1.02;
      }
    }
    const netMass = totalMassG - bal.taredOffsetG;

    const ctx = display.canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#071c16';
      ctx.fillRect(0, 0, 256, 80);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, 252, 76);
      ctx.font = '700 34px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = '#34d399';
      ctx.textAlign = 'right';
      ctx.fillText(`${netMass.toFixed(2)} g`, 238, 52);
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillStyle = '#6ee7b7';
      ctx.textAlign = 'left';
      ctx.fillText('0.01 mg', 14, 24);
    }
    display.tex.needsUpdate = true;
  });

  return (
    <group
      ref={groupRef}
      position={[-1.14, 0.78, -0.08]}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const bal = getEffectiveBalance();
        safeFocusCameraOnPoint([bal.position[0], bal.position[1] + 0.08, bal.position[2]], 'Analytical Balance', 0.48);
      }}
    >
      {/* Main white/slate precision balance body */}
      <mesh position={[0, 0.024, 0.015]} castShadow receiveShadow>
        <boxGeometry args={[0.175, 0.048, 0.21]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.38} metalness={0.25} />
      </mesh>
      {/* Stainless steel weighing pan */}
      <mesh position={[0, 0.054, -0.01]} castShadow receiveShadow>
        <cylinderGeometry args={[0.058, 0.054, 0.006, 28]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.2} metalness={0.92} />
      </mesh>
      {/* Glass draft shield enclosure (back, left, right) */}
      <mesh position={[0, 0.135, -0.082]}>
        <boxGeometry args={[0.165, 0.17, 0.005]} />
        <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.18} roughness={0.05} depthWrite={false} />
      </mesh>
      <mesh position={[-0.082, 0.135, -0.005]}>
        <boxGeometry args={[0.005, 0.17, 0.155]} />
        <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.15} roughness={0.05} depthWrite={false} />
      </mesh>
      <mesh position={[0.082, 0.135, -0.005]}>
        <boxGeometry args={[0.005, 0.17, 0.155]} />
        <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.15} roughness={0.05} depthWrite={false} />
      </mesh>
      {/* Top draft shield aluminum frame */}
      <mesh position={[0, 0.222, -0.005]}>
        <boxGeometry args={[0.17, 0.008, 0.16]} />
        <meshStandardMaterial color="#475569" roughness={0.4} metalness={0.65} />
      </mesh>
      {/* Slanted front LCD readout */}
      <group position={[0, 0.022, 0.122]} rotation={[-0.42, 0, 0]}>
        <mesh>
          <boxGeometry args={[0.148, 0.036, 0.008]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0, 0.0046]}>
          <planeGeometry args={[0.118, 0.028]} />
          <meshBasicMaterial map={display.tex} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}
