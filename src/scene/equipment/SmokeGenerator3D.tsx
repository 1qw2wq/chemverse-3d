import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getEffectiveSmokeGenerator,
  getExtendedStore,
  safeFocusCameraOnPoint,
} from '../vfx/sceneBridge';

export function SmokeGenerator3D() {
  const groupRef = useRef<THREE.Group>(null);
  const ledRef = useRef<THREE.Mesh>(null);
  const fluidRef = useRef<THREE.Mesh>(null);
  const localEnabledRef = useRef<boolean | null>(null);

  useFrame((state) => {
    const sg = getEffectiveSmokeGenerator();
    const active = localEnabledRef.current ?? sg.enabled;

    if (groupRef.current) {
      groupRef.current.position.set(...sg.position);
    }
    if (ledRef.current) {
      const mat = ledRef.current.material as THREE.MeshStandardMaterial;
      const pulse = active ? 1.8 + Math.sin(state.clock.elapsedTime * 6) * 0.6 : 0.3;
      const color = active ? '#22d3ee' : '#475569';
      mat.color.set(color);
      mat.emissive.set(color);
      mat.emissiveIntensity = pulse;
    }
    if (fluidRef.current) {
      const tint =
        sg.mode === 'no2'
          ? '#9a3412'
          : sg.mode === 'br2'
            ? '#7c2d12'
            : sg.mode === 'i2'
              ? '#7e22ce'
              : sg.mode === 'dry_ice'
                ? '#bae6fd'
                : '#e2e8f0';
      (fluidRef.current.material as THREE.MeshStandardMaterial).color.set(tint);
    }
  });

  const handleToggle = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const curr = localEnabledRef.current ?? getEffectiveSmokeGenerator().enabled;
    const next = !curr;
    localEnabledRef.current = next;
    getExtendedStore().setSmokeGenerator?.({ enabled: next });
  };

  return (
    <group
      ref={groupRef}
      position={[0.64, 0.805, -0.18]}
      onClick={handleToggle}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const sg = getEffectiveSmokeGenerator();
        safeFocusCameraOnPoint([sg.position[0], sg.position[1] + 0.06, sg.position[2]], 'Smoke Generator', 0.52);
      }}
    >
      {/* Main anodized emitter box */}
      <mesh position={[0, 0.048, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.105, 0.096, 0.088]} />
        <meshStandardMaterial color="#1f2937" roughness={0.42} metalness={0.62} />
      </mesh>
      {/* Sight-glass fluid chamber */}
      <mesh ref={fluidRef} position={[-0.018, 0.052, 0.0445]}>
        <boxGeometry args={[0.036, 0.054, 0.004]} />
        <meshStandardMaterial color="#bae6fd" roughness={0.22} transparent opacity={0.8} />
      </mesh>
      {/* Brass vapor nozzle aimed horizontally across hood */}
      <mesh position={[0.068, 0.072, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.01, 0.014, 0.042, 16]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.25} metalness={0.9} />
      </mesh>
      {/* Status LED */}
      <mesh ref={ledRef} position={[0.03, 0.076, 0.045]}>
        <sphereGeometry args={[0.0055, 10, 10]} />
        <meshStandardMaterial
          color="#475569"
          emissive="#475569"
          emissiveIntensity={0.3}
          toneMapped={false}
        />
      </mesh>
      {/* Top carrying vent grille */}
      <mesh position={[0, 0.097, 0]}>
        <boxGeometry args={[0.075, 0.004, 0.052]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
    </group>
  );
}
