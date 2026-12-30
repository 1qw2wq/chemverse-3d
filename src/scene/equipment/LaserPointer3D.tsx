import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import {
  getEffectiveLaserPointer,
  getEffectiveSmokeGenerator,
  getExtendedStore,
  safeFocusCameraOnPoint,
} from '../vfx/sceneBridge';

export function LaserPointer3D() {
  const beamGroupRef = useRef<THREE.Group>(null);
  const coreBeamRef = useRef<THREE.Mesh>(null);
  const scatterBeamRef = useRef<THREE.Mesh>(null);
  const hitDotRef = useRef<THREE.Mesh>(null);
  const mountRef = useRef<THREE.Group>(null);
  const localEnabledRef = useRef<boolean | null>(null);

  const dirVec = useMemo(() => new THREE.Vector3(), []);
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const startVec = useMemo(() => new THREE.Vector3(), []);
  const endVec = useMemo(() => new THREE.Vector3(), []);
  const midVec = useMemo(() => new THREE.Vector3(), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const laserColor = useMemo(() => new THREE.Color('#22c55e'), []);

  useFrame((state) => {
    const lp = getEffectiveLaserPointer();
    const enabled = localEnabledRef.current ?? lp.enabled;
    const smoke = getEffectiveSmokeGenerator();
    const store = useLabStore.getState();

    // Estimate Tyndall scattering density along the beam (boosted by smoke, fog, colloids, precipitate)
    const hasPrecipOrColloid = store.vessels.some(
      (v) => v.sedimentHeight > 0.02 || v.plumes.some((p) => p.kind === 'precipitate_cloud')
    );
    const hasSmoke = smoke.enabled || store.vessels.some((v) => v.smokeEmissions.length > 0);
    const scatterStrength = hasSmoke ? 0.42 : hasPrecipOrColloid ? 0.28 : 0.09;

    startVec.set(...lp.origin);
    endVec.set(...lp.target);
    dirVec.subVectors(endVec, startVec);
    const beamLen = Math.max(0.05, dirVec.length());
    dirVec.normalize();
    midVec.addVectors(startVec, endVec).multiplyScalar(0.5);
    quat.setFromUnitVectors(upVec, dirVec);

    if (mountRef.current) {
      mountRef.current.position.copy(startVec);
      mountRef.current.quaternion.copy(quat);
    }

    if (beamGroupRef.current) {
      beamGroupRef.current.visible = enabled;
    }
    if (!enabled) return;

    laserColor.set(lp.colorHex || '#22c55e');
    const flicker = 0.94 + Math.sin(state.clock.elapsedTime * 35.0) * 0.06;

    if (coreBeamRef.current) {
      coreBeamRef.current.position.copy(midVec);
      coreBeamRef.current.quaternion.copy(quat);
      coreBeamRef.current.scale.set(1, beamLen, 1);
      const mat = coreBeamRef.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(laserColor).multiplyScalar(2.6 * flicker);
      mat.opacity = 0.88;
    }

    if (scatterBeamRef.current) {
      scatterBeamRef.current.position.copy(midVec);
      scatterBeamRef.current.quaternion.copy(quat);
      scatterBeamRef.current.scale.set(1 + scatterStrength * 2.2, beamLen, 1 + scatterStrength * 2.2);
      const mat = scatterBeamRef.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(laserColor).multiplyScalar(1.35 * flicker);
      const modeBoost = store.lightingMode === 'daylight' ? 0.45 : store.lightingMode === 'uv_darkroom' ? 1.5 : 1.0;
      mat.opacity = Math.min(0.65, scatterStrength * modeBoost);
    }

    if (hitDotRef.current) {
      hitDotRef.current.position.copy(endVec);
      const mat = hitDotRef.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(laserColor).multiplyScalar(3.2 * flicker);
    }
  });

  const handleToggle = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    const next = !(localEnabledRef.current ?? getEffectiveLaserPointer().enabled);
    localEnabledRef.current = next;
    getExtendedStore().setLaserPointer?.({ enabled: next });
  };

  return (
    <group>
      {/* Optical stand base near front-left bench */}
      <mesh position={[-0.92, 0.788, 0.34]} castShadow receiveShadow onClick={handleToggle}>
        <cylinderGeometry args={[0.028, 0.032, 0.016, 20]} />
        <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.75} />
      </mesh>
      <mesh position={[-0.92, 0.84, 0.34]}>
        <cylinderGeometry args={[0.006, 0.006, 0.1, 12]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.3} metalness={0.88} />
      </mesh>

      {/* Oriented laser housing barrel */}
      <group
        ref={mountRef}
        position={[-0.92, 0.89, 0.34]}
        onClick={handleToggle}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const lp = getEffectiveLaserPointer();
          safeFocusCameraOnPoint(lp.origin, 'Laser Pointer', 0.44);
        }}
      >
        <mesh castShadow>
          <cylinderGeometry args={[0.011, 0.012, 0.082, 16]} />
          <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.75} />
        </mesh>
        <mesh position={[0, 0.042, 0]}>
          <cylinderGeometry args={[0.006, 0.008, 0.008, 12]} />
          <meshStandardMaterial color="#d4a017" roughness={0.25} metalness={0.9} />
        </mesh>
      </group>

      {/* Visible HDR laser core + Tyndall scattering halo */}
      <group ref={beamGroupRef} visible={false}>
        <mesh ref={coreBeamRef}>
          <cylinderGeometry args={[0.0016, 0.0016, 1, 8, 1, true]} />
          <meshBasicMaterial
            color="#22c55e"
            transparent
            opacity={0.9}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh ref={scatterBeamRef}>
          <cylinderGeometry args={[0.0065, 0.0065, 1, 10, 1, true]} />
          <meshBasicMaterial
            color="#4ade80"
            transparent
            opacity={0.18}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh ref={hitDotRef}>
          <sphereGeometry args={[0.006, 10, 10]} />
          <meshBasicMaterial
            color="#4ade80"
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    </group>
  );
}
