import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  getEffectiveLaserPointer,
  getEffectiveSmokeGenerator,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

export function LaserPointer3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore((s) => s.selectedEquipment === 'laser');
  const lpState = useLabStore((s) => s.laserPointer);
  const standBaseRef = useRef<THREE.Mesh>(null);
  const standPostRef = useRef<THREE.Mesh>(null);
  const beamGroupRef = useRef<THREE.Group>(null);
  const coreBeamRef = useRef<THREE.Mesh>(null);
  const scatterBeamRef = useRef<THREE.Mesh>(null);
  const hitDotRef = useRef<THREE.Mesh>(null);
  const mountRef = useRef<THREE.Group>(null);

  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localOriginRef = useRef(new THREE.Vector3(-0.92, BENCH_TOP_Y + 0.11, 0.34));

  const dirVec = useMemo(() => new THREE.Vector3(), []);
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const startVec = useMemo(() => new THREE.Vector3(), []);
  const endVec = useMemo(() => new THREE.Vector3(), []);
  const midVec = useMemo(() => new THREE.Vector3(), []);
  const quat = useMemo(() => new THREE.Quaternion(), []);
  const laserColor = useMemo(() => new THREE.Color('#22c55e'), []);

  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) {
        if (wasDown && commit && !movedRef.current) {
          useLabStore.getState().handleObjectClick({
            kind: 'laser',
            id: 'laser',
            label: 'Laser Pointer',
          });
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (commit && movedRef.current) {
        const p = localOriginRef.current;
        const ext = getExtendedStore();
        if (typeof ext.moveLaserPointer === 'function') {
          ext.moveLaserPointer([p.x, p.y, p.z]);
        } else {
          ext.setLaserPointer?.({ origin: [p.x, p.y, p.z] });
        }
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (!pointerDownRef.current) return;
      if (
        !movedRef.current &&
        Math.hypot(ev.clientX - dragStartRef.current.x, ev.clientY - dragStartRef.current.y) <
          GRAB_DEADZONE_PX
      ) {
        return;
      }
      if (!draggingRef.current) {
        movedRef.current = true;
        draggingRef.current = true;
        transientSceneState.orbitLockedByDrag = true;
        dom.style.cursor = 'grabbing';
      }
      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const x = THREE.MathUtils.clamp(hitPointRef.current.x + dragOffsetRef.current.x, -1.24, 1.2);
        const z = THREE.MathUtils.clamp(hitPointRef.current.z + dragOffsetRef.current.z, -0.44, 0.44);
        localOriginRef.current.set(x, BENCH_TOP_Y + 0.11, z);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      finish(false);
    };
  }, [camera, gl, raycaster]);

  useFrame((state) => {
    const lp = getEffectiveLaserPointer();
    const enabled = lp.enabled;
    const smoke = getEffectiveSmokeGenerator();
    const store = useLabStore.getState();

    // Estimate Tyndall scattering density along the beam
    const hasPrecipOrColloid = store.vessels.some(
      (v) => v.sedimentHeight > 0.02 || v.plumes.some((p) => p.kind === 'precipitate_cloud')
    );
    const hasSmoke = smoke.enabled || store.vessels.some((v) => v.smokeEmissions.length > 0);
    const scatterStrength = hasSmoke ? 0.42 : hasPrecipOrColloid ? 0.28 : 0.09;

    if (!draggingRef.current) {
      localOriginRef.current.set(...lp.origin);
    }
    startVec.copy(localOriginRef.current);
    endVec.set(...lp.target);
    dirVec.subVectors(endVec, startVec);
    const beamLen = Math.max(0.05, dirVec.length());
    dirVec.normalize();
    midVec.addVectors(startVec, endVec).multiplyScalar(0.5);
    quat.setFromUnitVectors(upVec, dirVec);

    // Anchor optical stand base & post dynamically to live laser origin
    if (standBaseRef.current) {
      standBaseRef.current.position.set(startVec.x, BENCH_TOP_Y + 0.008, startVec.z);
    }
    if (standPostRef.current) {
      const postH = Math.max(0.04, startVec.y - BENCH_TOP_Y - 0.01);
      standPostRef.current.position.set(startVec.x, BENCH_TOP_Y + 0.008 + postH * 0.5, startVec.z);
      standPostRef.current.scale.set(1, postH / 0.1, 1);
    }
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
      mat.color.copy(laserColor).multiplyScalar(2.4 * flicker);
      mat.opacity = 0.88;
    }

    if (scatterBeamRef.current) {
      scatterBeamRef.current.position.copy(midVec);
      scatterBeamRef.current.quaternion.copy(quat);
      scatterBeamRef.current.scale.set(1 + scatterStrength * 2.2, beamLen, 1 + scatterStrength * 2.2);
      const mat = scatterBeamRef.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(laserColor).multiplyScalar(1.3 * flicker);
      const modeBoost =
        store.lightingMode === 'daylight' ? 0.45 : store.lightingMode === 'uv_darkroom' ? 1.5 : 1.0;
      mat.opacity = Math.min(0.65, scatterStrength * modeBoost);
    }

    if (hitDotRef.current) {
      hitDotRef.current.position.copy(endVec);
      const mat = hitDotRef.current.material as THREE.MeshBasicMaterial;
      mat.color.copy(laserColor).multiplyScalar(2.8 * flicker);
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragOffsetRef.current.set(localOriginRef.current.x - hit.x, 0, localOriginRef.current.z - hit.z);
    }
  };

  return (
    <group>
      {/* Dynamic optical stand base anchored to lp.origin */}
      <mesh
        ref={standBaseRef}
        position={[-0.92, BENCH_TOP_Y + 0.008, 0.34]}
        castShadow
        receiveShadow
        onPointerDown={handlePointerDown}
        onClick={(e) => e.stopPropagation()}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <cylinderGeometry args={[0.028, 0.032, 0.016, 20]} />
        <meshStandardMaterial color="#1e293b" roughness={0.48} metalness={0.72} />
      </mesh>
      <mesh ref={standPostRef} position={[-0.92, BENCH_TOP_Y + 0.058, 0.34]}>
        <cylinderGeometry args={[0.006, 0.006, 0.1, 12]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.34} metalness={0.82} />
      </mesh>

      {/* Oriented laser housing barrel */}
      <group
        ref={mountRef}
        position={[-0.92, BENCH_TOP_Y + 0.11, 0.34]}
        onPointerDown={handlePointerDown}
        onClick={(e) => e.stopPropagation()}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const lp = getEffectiveLaserPointer();
          safeFocusCameraOnPoint(lp.origin, 'Laser Pointer', 0.44);
        }}
      >
        <mesh castShadow>
          <cylinderGeometry args={[0.011, 0.012, 0.082, 16]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.042, 0]}>
          <cylinderGeometry args={[0.006, 0.008, 0.008, 12]} />
          <meshStandardMaterial color="#b58d34" roughness={0.32} metalness={0.84} />
        </mesh>
        {(hovered || isSelected) && (
          <Html position={[0, 0.095, 0]} center zIndexRange={[isSelected ? 9 : 2, 0]} style={{ pointerEvents: 'none' }}>
            {!isSelected ? (
              <div className="whitespace-nowrap rounded border border-emerald-400/45 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-emerald-100 backdrop-blur-sm">
                Laser Pointer · {lpState.enabled ? 'ON' : 'Off'} · Click for controls
              </div>
            ) : (
              <div
                role="toolbar"
                aria-label="Laser Pointer controls"
                style={{ pointerEvents: 'auto' }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-400/50 bg-slate-950/92 px-2 py-1 text-[9px] font-medium text-emerald-100 shadow-lg backdrop-blur-md"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().setLaserPointer({ enabled: !lpState.enabled });
                  }}
                  className={`rounded px-1.5 py-0.5 font-bold ${
                    lpState.enabled ? 'bg-rose-500/35 text-rose-100' : 'bg-emerald-500/30 text-emerald-100'
                  }`}
                >
                  {lpState.enabled ? 'Beam OFF' : 'Beam ON'}
                </button>
                {([
                  ['532nm', '#22c55e'],
                  ['650nm', '#ef4444'],
                  ['405nm', '#8b5cf6'],
                ] as const).map(([lbl, hex]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().setLaserPointer({ enabled: true, colorHex: hex });
                    }}
                    className={`rounded px-1 py-0.5 ${
                      lpState.colorHex === hex
                        ? 'bg-emerald-500/35 text-emerald-100'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const s = useLabStore.getState();
                    const v =
                      s.vessels.find(
                        (x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered
                      ) ?? s.vessels.find((x) => !x.shattered);
                    if (v) {
                      s.setLaserPointer({
                        enabled: true,
                        target: [v.position[0], v.position[1] + 0.08, v.position[2]],
                      });
                    }
                  }}
                  className="rounded bg-cyan-500/25 px-1.5 py-0.5 text-cyan-200 hover:bg-cyan-500/40"
                >
                  Aim Vessel
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().selectEquipment(null);
                  }}
                  className="rounded px-1 text-[10px] text-slate-400 hover:text-slate-100"
                >
                  ✕
                </button>
              </div>
            )}
          </Html>
        )}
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
