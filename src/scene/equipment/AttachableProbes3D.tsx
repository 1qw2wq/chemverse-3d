import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getEffectiveProbes, getVesselSnapshotOrLive } from '../vfx/sceneBridge';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';

const SPEC_HEIGHT_CACHE: Record<string, number> = {};

function getVesselHeight(kind: string): number {
  if (!SPEC_HEIGHT_CACHE[kind]) {
    SPEC_HEIGHT_CACHE[kind] = buildVesselSpec(kind as 'beaker').height;
  }
  return SPEC_HEIGHT_CACHE[kind]!;
}

export function AttachableProbes3D() {
  const rootRef = useRef<THREE.Group>(null);
  const thermGroupRef = useRef<THREE.Group>(null);
  const thermColumnRef = useRef<THREE.Mesh>(null);
  const phGroupRef = useRef<THREE.Group>(null);
  const pressGroupRef = useRef<THREE.Group>(null);
  const pressNeedleRef = useRef<THREE.Mesh>(null);
  const condGroupRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const probes = getEffectiveProbes();
    const vesselId = probes.vesselId;
    const v = vesselId ? getVesselSnapshotOrLive(vesselId) : undefined;
    if (!rootRef.current || !v || v.shattered) {
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }

    rootRef.current.visible = true;
    const h = getVesselHeight(v.kind) * getVesselScale(v.capacityMl);
    rootRef.current.position.set(v.position[0], v.position[1], v.position[2]);

    // Thermometer probe
    if (thermGroupRef.current) {
      thermGroupRef.current.visible = probes.thermometer;
      thermGroupRef.current.position.set(-0.012, h - 0.04, 0.008);
      if (thermColumnRef.current) {
        const tempNorm = THREE.MathUtils.clamp((v.temperatureK - 260) / 140, 0.08, 1.0);
        thermColumnRef.current.scale.y = tempNorm;
        thermColumnRef.current.position.y = -0.02 + tempNorm * 0.068;
      }
    }

    // pH glass electrode probe
    if (phGroupRef.current) {
      phGroupRef.current.visible = probes.ph;
      phGroupRef.current.position.set(0.014, h - 0.035, -0.008);
    }

    // Bourdon dial pressure gauge
    if (pressGroupRef.current) {
      pressGroupRef.current.visible = probes.pressure || v.pressurePa > 130000;
      pressGroupRef.current.position.set(0.0, h + 0.036, 0.0);
      if (pressNeedleRef.current) {
        const atm = v.pressurePa / 101325;
        const angle = THREE.MathUtils.clamp((atm - 1.0) * 1.1, -0.8, 2.1);
        pressNeedleRef.current.rotation.z = -angle;
      }
    }

    // Dual-platinum conductivity probe
    if (condGroupRef.current) {
      condGroupRef.current.visible = probes.conductivity;
      condGroupRef.current.position.set(0.0, h - 0.03, 0.016);
    }
  });

  return (
    <group ref={rootRef} visible={false}>
      {/* Glass Alcohol Thermometer */}
      <group ref={thermGroupRef}>
        <mesh position={[0, 0.045, 0]}>
          <cylinderGeometry args={[0.0032, 0.0032, 0.165, 10]} />
          <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.42} roughness={0.08} />
        </mesh>
        {/* Red bulb */}
        <mesh position={[0, -0.038, 0]}>
          <sphereGeometry args={[0.0052, 10, 10]} />
          <meshStandardMaterial color="#dc2626" roughness={0.2} />
        </mesh>
        {/* Rising red alcohol column */}
        <mesh ref={thermColumnRef} position={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.0014, 0.0014, 0.13, 8]} />
          <meshBasicMaterial color="#ef4444" toneMapped={false} />
        </mesh>
      </group>

      {/* pH Glass Electrode */}
      <group ref={phGroupRef}>
        <mesh position={[0, 0.045, 0]}>
          <cylinderGeometry args={[0.0046, 0.0046, 0.16, 12]} />
          <meshStandardMaterial color="#1e40af" roughness={0.35} metalness={0.35} />
        </mesh>
        <mesh position={[0, 0.128, 0]}>
          <cylinderGeometry args={[0.006, 0.0052, 0.024, 12]} />
          <meshStandardMaterial color="#38bdf8" roughness={0.3} />
        </mesh>
        <mesh position={[0, -0.038, 0]}>
          <sphereGeometry args={[0.0048, 10, 10]} />
          <meshPhysicalMaterial color="#93c5fd" transparent opacity={0.65} roughness={0.06} />
        </mesh>
      </group>

      {/* Bourdon Dial Pressure Gauge */}
      <group ref={pressGroupRef} visible={false}>
        <mesh position={[0, -0.022, 0]}>
          <cylinderGeometry args={[0.004, 0.004, 0.045, 10]} />
          <meshStandardMaterial color="#d4a017" roughness={0.28} metalness={0.85} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.024, 0.024, 0.012, 24]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.25} metalness={0.85} />
        </mesh>
        <mesh position={[0, 0, 0.0065]}>
          <circleGeometry args={[0.02, 24]} />
          <meshBasicMaterial color="#f8fafc" />
        </mesh>
        <mesh ref={pressNeedleRef} position={[0, 0, 0.0072]}>
          <boxGeometry args={[0.0022, 0.016, 0.001]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
      </group>

      {/* Conductivity Probe */}
      <group ref={condGroupRef} visible={false}>
        <mesh position={[0, 0.04, 0]}>
          <cylinderGeometry args={[0.0042, 0.0042, 0.145, 10]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0, 0.114, 0]}>
          <cylinderGeometry args={[0.0056, 0.0056, 0.018, 10]} />
          <meshStandardMaterial color="#10b981" roughness={0.3} />
        </mesh>
      </group>
    </group>
  );
}
