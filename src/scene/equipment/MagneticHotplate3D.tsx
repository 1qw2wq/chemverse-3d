import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import {
  getEffectiveHotplate,
  getExtendedStore,
  safeFocusCameraOnPoint,
} from '../vfx/sceneBridge';

const STIR_STEPS = [0, 300, 600, 900, 1200];

function createHotplateDisplayCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

export function MagneticHotplate3D() {
  const groupRef = useRef<THREE.Group>(null);
  const topPlateRef = useRef<THREE.Mesh>(null);
  const heatRingRef = useRef<THREE.Mesh>(null);
  const hotLedRef = useRef<THREE.Mesh>(null);
  const tempKnobRef = useRef<THREE.Mesh>(null);
  const stirKnobRef = useRef<THREE.Mesh>(null);
  const lastDrawRef = useRef(0);
  const coolCeramic = useMemo(() => new THREE.Color('#d4dbe2'), []);
  const warmCeramic = useMemo(() => new THREE.Color('#d8b8ad'), []);

  const display = useMemo(() => createHotplateDisplayCanvas(), []);
  useEffect(() => () => display.tex.dispose(), [display]);

  const handleHeatKnobClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const hp = getEffectiveHotplate();
    const currC = Math.round(hp.targetTempK - 273.15);
    const nextC = currC >= 340 ? 25 : Math.min(350, currC + 40);
    getExtendedStore().setHotplate?.({ enabled: true, targetTempK: nextC + 273.15 });
  };

  const handleStirKnobClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const hp = getEffectiveHotplate();
    const currIdx = STIR_STEPS.findIndex((s) => s >= hp.stirRpm - 40);
    const nextRpm = STIR_STEPS[(currIdx + 1) % STIR_STEPS.length] ?? 0;
    getExtendedStore().setHotplate?.({ enabled: true, stirRpm: nextRpm });
  };

  useFrame((state) => {
    const hp = getEffectiveHotplate();
    const rawCurrentK = (
      useLabStore.getState() as unknown as { hotplate?: { currentTempK?: number } }
    ).hotplate?.currentTempK;
    const currentTempK = rawCurrentK ?? (hp.enabled ? hp.targetTempK : 295.15);

    if (groupRef.current) {
      groupRef.current.position.set(hp.position[0], hp.position[1] - 0.001, hp.position[2]);
    }
    // Residual heat glow based on REAL surface temperature (stays glowing even after turned OFF while > 60°C!)
    const surfaceHeatNorm = THREE.MathUtils.clamp((currentTempK - 333) / 260, 0, 1.0);
    const dialHeatNorm = hp.enabled
      ? THREE.MathUtils.clamp((hp.targetTempK - 295) / 320, 0.04, 1.0)
      : 0;

    if (topPlateRef.current) {
      const mat = topPlateRef.current.material as THREE.MeshStandardMaterial;
      mat.color.copy(coolCeramic).lerp(warmCeramic, surfaceHeatNorm * 0.65);
    }

    if (heatRingRef.current) {
      heatRingRef.current.visible = surfaceHeatNorm > 0.015;
      if (heatRingRef.current.visible) {
        const mat = heatRingRef.current.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.14 + surfaceHeatNorm * 0.56 + Math.sin(state.clock.elapsedTime * 2.8) * 0.03;
      }
    }

    if (hotLedRef.current) {
      const mat = hotLedRef.current.material as THREE.MeshStandardMaterial;
      const isHot = currentTempK > 333;
      mat.color.set(isHot ? '#dc2626' : '#334155');
      mat.emissive.set(isHot ? '#b91c1c' : '#000000');
      mat.emissiveIntensity = isHot ? 0.9 + Math.sin(state.clock.elapsedTime * 5) * 0.2 : 0;
    }

    if (tempKnobRef.current) {
      tempKnobRef.current.rotation.z = -dialHeatNorm * Math.PI * 1.4;
    }
    if (stirKnobRef.current) {
      stirKnobRef.current.rotation.z = -THREE.MathUtils.clamp(hp.stirRpm / 1200, 0, 1) * Math.PI * 1.4;
    }

    const now = state.clock.elapsedTime;
    if (now - lastDrawRef.current > 0.25) {
      lastDrawRef.current = now;
      const ctx = display.canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#07111e';
        ctx.fillRect(0, 0, 256, 96);
        ctx.strokeStyle = '#1e3a5f';
        ctx.lineWidth = 3;
        ctx.strokeRect(2, 2, 252, 92);

        ctx.font = '700 28px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = currentTempK > 333 ? '#f97316' : hp.enabled ? '#fb923c' : '#64748b';
        const surfC = (currentTempK - 273.15).toFixed(0);
        ctx.fillText(`${surfC}°C`, 14, 44);

        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(hp.stirRpm)}`, 238, 44);

        ctx.font = '600 12px system-ui, sans-serif';
        ctx.fillStyle = currentTempK > 333 ? '#ef4444' : '#94a3b8';
        ctx.textAlign = 'left';
        const setC = (hp.targetTempK - 273.15).toFixed(0);
        ctx.fillText(hp.enabled ? `SET ${setC}°` : currentTempK > 333 ? 'HOT!' : 'OFF', 14, 76);
        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'right';
        ctx.fillText('RPM', 236, 76);
      }
      display.tex.needsUpdate = true;
    }
  });

  return (
    <group
      ref={groupRef}
      position={[-0.36, 0.779, 0.14]}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const hp = getEffectiveHotplate();
        safeFocusCameraOnPoint([hp.position[0], hp.position[1] + 0.04, hp.position[2]], 'Magnetic Hotplate', 0.48);
      }}
    >
      <mesh position={[0, -0.022, 0.015]} castShadow receiveShadow>
        <boxGeometry args={[0.21, 0.036, 0.24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.62} />
      </mesh>
      <mesh ref={topPlateRef} position={[0, -0.001, 0]} receiveShadow>
        <boxGeometry args={[0.19, 0.006, 0.19]} />
        <meshStandardMaterial color="#d4dbe2" roughness={0.48} metalness={0.04} />
      </mesh>
      <mesh
        ref={heatRingRef}
        position={[0, 0.0024, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[0.048, 0.072, 36]} />
        <meshBasicMaterial color="#991b1b" transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>
      {/* Front HOT residual-heat warning LED */}
      <mesh ref={hotLedRef} position={[-0.056, -0.006, 0.138]}>
        <sphereGeometry args={[0.0038, 8, 8]} />
        <meshStandardMaterial color="#334155" roughness={0.35} />
      </mesh>
      <group position={[0, -0.018, 0.132]} rotation={[-0.38, 0, 0]}>
        <mesh>
          <boxGeometry args={[0.206, 0.036, 0.014]} />
          <meshStandardMaterial color="#0f172a" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[0, 0.002, 0.0076]}>
          <planeGeometry args={[0.092, 0.026]} />
          <meshBasicMaterial map={display.tex} />
        </mesh>
        {/* Clickable Heat Knob (+40°C wrapping to 25°C) */}
        <mesh
          ref={tempKnobRef}
          position={[-0.074, 0, 0.014]}
          rotation={[Math.PI / 2, 0, 0]}
          onClick={handleHeatKnobClick}
        >
          <cylinderGeometry args={[0.013, 0.014, 0.016, 16]} />
          <meshStandardMaterial color="#c2410c" roughness={0.45} metalness={0.25} />
        </mesh>
        {/* Clickable Stir Knob (0→300→600→900→1200→0 RPM) */}
        <mesh
          ref={stirKnobRef}
          position={[0.074, 0, 0.014]}
          rotation={[Math.PI / 2, 0, 0]}
          onClick={handleStirKnobClick}
        >
          <cylinderGeometry args={[0.013, 0.014, 0.016, 16]} />
          <meshStandardMaterial color="#0369a1" roughness={0.45} metalness={0.25} />
        </mesh>
      </group>
    </group>
  );
}
