import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getEffectiveHotplate } from '../vfx/sceneBridge';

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
  const heatRingRef = useRef<THREE.Mesh>(null);
  const tempKnobRef = useRef<THREE.Mesh>(null);
  const stirKnobRef = useRef<THREE.Mesh>(null);
  const lastDrawRef = useRef(0);

  const display = useMemo(() => createHotplateDisplayCanvas(), []);
  useEffect(() => () => display.tex.dispose(), [display]);

  useFrame((state) => {
    const hp = getEffectiveHotplate();
    if (groupRef.current) {
      groupRef.current.position.set(hp.position[0], hp.position[1] - 0.001, hp.position[2]);
    }
    const heatNorm = hp.enabled
      ? THREE.MathUtils.clamp((hp.targetTempK - 295) / 220, 0.08, 1.0)
      : 0;

    if (heatRingRef.current) {
      heatRingRef.current.visible = heatNorm > 0.02;
      const mat = heatRingRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.25 + heatNorm * 0.65 + Math.sin(state.clock.elapsedTime * 3.5) * 0.06;
    }

    if (tempKnobRef.current) {
      tempKnobRef.current.rotation.z = -heatNorm * Math.PI * 1.4;
    }
    if (stirKnobRef.current) {
      stirKnobRef.current.rotation.z = -THREE.MathUtils.clamp(hp.stirRpm / 1200, 0, 1) * Math.PI * 1.4;
    }

    // Throttle LCD redraw to ~4 Hz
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

        ctx.font = '700 30px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = hp.enabled ? '#fb923c' : '#475569';
        const tempC = (hp.targetTempK - 273.15).toFixed(0);
        ctx.fillText(`${tempC}°C`, 16, 46);

        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'right';
        ctx.fillText(`${Math.round(hp.stirRpm)}`, 238, 46);

        ctx.font = '600 13px system-ui, sans-serif';
        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'left';
        ctx.fillText('HEAT', 18, 76);
        ctx.textAlign = 'right';
        ctx.fillText('RPM', 236, 76);
      }
      display.tex.needsUpdate = true;
    }
  });

  return (
    <group ref={groupRef} position={[-0.36, 0.779, 0.14]}>
      {/* Low-profile brushed chassis (sits flush beneath the flask without clipping) */}
      <mesh position={[0, -0.022, 0.015]} castShadow receiveShadow>
        <boxGeometry args={[0.21, 0.036, 0.24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.62} />
      </mesh>
      {/* Matte ceramic top plate */}
      <mesh position={[0, -0.001, 0]} receiveShadow>
        <boxGeometry args={[0.19, 0.006, 0.19]} />
        <meshStandardMaterial color="#d4dbe2" roughness={0.48} metalness={0.04} />
      </mesh>
      {/* Understated matte dark-cherry thermal ring */}
      <mesh
        ref={heatRingRef}
        position={[0, 0.0024, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[0.048, 0.072, 40]} />
        <meshBasicMaterial
          color="#991b1b"
          transparent
          opacity={0.45}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Slanted front control fascia */}
      <group position={[0, -0.018, 0.132]} rotation={[-0.38, 0, 0]}>
        <mesh>
          <boxGeometry args={[0.206, 0.036, 0.014]} />
          <meshStandardMaterial color="#0f172a" roughness={0.45} metalness={0.4} />
        </mesh>
        {/* Digital LCD panel */}
        <mesh position={[0, 0.002, 0.0076]}>
          <planeGeometry args={[0.092, 0.026]} />
          <meshBasicMaterial map={display.tex} toneMapped={false} />
        </mesh>
        {/* Left heat rotary knob */}
        <mesh ref={tempKnobRef} position={[-0.074, 0, 0.014]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.013, 0.014, 18]} />
          <meshStandardMaterial color="#ea580c" roughness={0.35} metalness={0.35} />
        </mesh>
        {/* Right stir rotary knob */}
        <mesh ref={stirKnobRef} position={[0.074, 0, 0.014]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.012, 0.013, 0.014, 18]} />
          <meshStandardMaterial color="#0284c7" roughness={0.35} metalness={0.35} />
        </mesh>
      </group>
    </group>
  );
}
