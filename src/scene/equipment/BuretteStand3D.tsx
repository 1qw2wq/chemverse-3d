import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { getEffectiveBurette, getExtendedStore, transientSceneState } from '../vfx/sceneBridge';

const DROP_COUNT = 5;

export function BuretteStand3D() {
  const stopcockRef = useRef<THREE.Group>(null);
  const liquidColRef = useRef<THREE.Mesh>(null);
  const dropRefs = useRef<Array<THREE.Mesh | null>>([]);
  const dropPhaseRef = useRef<number[]>([0, 0.2, 0.4, 0.6, 0.8]);
  const localOpenRef = useRef<boolean | null>(null);
  const lastEmitRef = useRef(0);

  useFrame((state, delta) => {
    const burette = getEffectiveBurette();
    const isOpen = localOpenRef.current ?? (burette.dropping || burette.stopcockOpen > 0.05);

    if (stopcockRef.current) {
      const targetRot = isOpen ? Math.PI * 0.48 * Math.max(0.45, burette.stopcockOpen) : 0;
      stopcockRef.current.rotation.z = THREE.MathUtils.lerp(
        stopcockRef.current.rotation.z,
        targetRot,
        Math.min(1, delta * 9)
      );
    }

    if (liquidColRef.current) {
      const frac = THREE.MathUtils.clamp(burette.volumeMl / Math.max(burette.capacityMl, 1), 0.06, 0.96);
      liquidColRef.current.scale.y = frac;
      liquidColRef.current.position.y = 0.28 + frac * 0.165;
    }

    // Animate 0.05 mL falling droplets from burette tip (y=0.238) down to target flask liquid (y=0.115)
    const speed = isOpen ? 1.8 + burette.stopcockOpen * 2.2 : 0;
    const pulseActive = transientSceneState.buretteDropPulse > 0;
    if (pulseActive) {
      transientSceneState.buretteDropPulse = Math.max(0, transientSceneState.buretteDropPulse - delta);
    }

    for (let i = 0; i < DROP_COUNT; i++) {
      const mesh = dropRefs.current[i];
      if (!mesh) continue;
      if (isOpen || (i === 0 && pulseActive)) {
        dropPhaseRef.current[i] = (dropPhaseRef.current[i]! + delta * Math.max(speed, 2.2)) % 1.0;
        const p = dropPhaseRef.current[i]!;
        const y = 0.238 - p * p * 0.135;
        mesh.position.y = y;
        mesh.scale.set(0.85 + p * 0.15, 1.15 + p * 0.45, 0.85 + p * 0.15);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    // Trigger subtle diffusion plume in target flask periodically when burette drips
    if (isOpen && state.clock.elapsedTime - lastEmitRef.current > 0.65) {
      lastEmitRef.current = state.clock.elapsedTime;
      const targetId = burette.targetVesselId ?? useLabStore.getState().selectedVesselId ?? 'vessel-erlenmeyer-1';
      useLabStore.getState().spawnPlume(targetId, 'diffusion', '#c41e68', [0.02, 0.88, 0.0]);
    }
  });

  const toggleStopcock = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const burette = getEffectiveBurette();
    const next = !(localOpenRef.current ?? (burette.dropping || burette.stopcockOpen > 0.05));
    localOpenRef.current = next;
    transientSceneState.buretteDropPulse = 0.45;
    getExtendedStore().setBurette?.({ dropping: next, stopcockOpen: next ? 0.65 : 0 });
  };

  return (
    <group position={[-0.36, 0.78, 0.14]}>
      {/* Retort stand heavy base tucked behind hotplate */}
      <mesh position={[0, 0.008, -0.175]} castShadow receiveShadow>
        <boxGeometry args={[0.16, 0.016, 0.11]} />
        <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.55} />
      </mesh>
      {/* Vertical brushed stainless steel rod */}
      <mesh position={[0, 0.36, -0.205]} castShadow>
        <cylinderGeometry args={[0.007, 0.007, 0.71, 16]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.45} metalness={0.55} />
      </mesh>
      {/* Upper bosshead clamp arm reaching over flask */}
      <mesh position={[0, 0.48, -0.102]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.0055, 0.0055, 0.21, 12]} />
        <meshStandardMaterial color="#8090a3" roughness={0.48} metalness={0.52} />
      </mesh>
      <mesh position={[0, 0.48, -0.205]}>
        <boxGeometry args={[0.028, 0.032, 0.028]} />
        <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.7} />
      </mesh>
      {/* Burette clamp jaws */}
      <mesh position={[0, 0.48, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.013, 0.0032, 8, 20]} />
        <meshStandardMaterial color="#0ea5e9" roughness={0.4} metalness={0.2} />
      </mesh>

      {/* Borosilicate 50 mL Burette Tube */}
      <mesh position={[0, 0.455, 0]} castShadow>
        <cylinderGeometry args={[0.011, 0.011, 0.36, 20]} />
        <meshPhysicalMaterial
          color="#f4f7fa"
          transparent
          opacity={0.16}
          roughness={0.12}
          ior={1.47}
          clearcoat={0.15}
          clearcoatRoughness={0.18}
          envMapIntensity={0.35}
          depthWrite={false}
        />
      </mesh>
      {/* Liquid titrant column inside burette */}
      <mesh ref={liquidColRef} position={[0, 0.44, 0]}>
        <cylinderGeometry args={[0.0085, 0.0085, 0.33, 16]} />
        <meshPhysicalMaterial
          color="#dce7ee"
          transparent
          opacity={0.3}
          roughness={0.18}
          depthWrite={false}
        />
      </mesh>

      {/* Glass taper nozzle tip */}
      <mesh position={[0, 0.256, 0]}>
        <cylinderGeometry args={[0.009, 0.0024, 0.036, 16]} />
        <meshPhysicalMaterial color="#f4f7fa" transparent opacity={0.24} roughness={0.14} />
      </mesh>

      {/* Rotatable PTFE Stopcock (click to open/close & dispense drops) */}
      <group ref={stopcockRef} position={[0, 0.268, 0]} onClick={toggleStopcock}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.006, 0.006, 0.038, 12]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.35} />
        </mesh>
        <mesh position={[0.022, 0, 0]}>
          <boxGeometry args={[0.006, 0.036, 0.012]} />
          <meshStandardMaterial color="#38bdf8" roughness={0.35} metalness={0.25} />
        </mesh>
      </group>

      {/* Animated falling 0.05 mL droplets */}
      {Array.from({ length: DROP_COUNT }).map((_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            dropRefs.current[i] = el;
          }}
          position={[0, 0.23, 0]}
          visible={false}
        >
          <sphereGeometry args={[0.0036, 10, 10]} />
          <meshPhysicalMaterial
            color="#e2ebf1"
            transparent
            opacity={0.68}
            roughness={0.18}
            clearcoat={0.15}
          />
        </mesh>
      ))}
    </group>
  );
}
