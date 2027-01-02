import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import {
  getEffectiveBurner,
  getEffectiveRingHeight,
  getExtendedStore,
  GRAB_DEADZONE_PX,
  safeFocusCameraOnPoint,
  transientSceneState,
  triggerTransientBurst,
} from '../vfx/sceneBridge';
import {
  createGauzeSpreadFlameMaterial,
  createLabFlameMaterial,
} from './flameShader';

const FLAME_SALT_COLORS: Record<string, string> = {
  na: '#f59e0b',
  k: '#c084fc',
  cu: '#10b981',
  sr: '#ef4444',
  ba: '#84cc16',
  ca: '#f97316',
  li: '#f43f5e',
  mg: '#f8fafc',
};

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);
const TRIPOD_TOP_Y = 0.185;
const NOZZLE_TOP_Y = 0.138;
const BASE_FLAME_HEIGHT = 0.125;
const FLAME_PLANE_ANGLES = [0, Math.PI / 3, (Math.PI * 2) / 3];

export function BunsenBurner3D() {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore((s) => s.selectedEquipment === 'burner');
  const burnerState = useLabStore((s) => s.burner);
  const groupRef = useRef<THREE.Group>(null);
  const collarRef = useRef<THREE.Mesh>(null);
  const flameRigRef = useRef<THREE.Group>(null);
  const undersideHaloRef = useRef<THREE.Mesh>(null);
  const flameLightRef = useRef<THREE.PointLight>(null);
  const tripodRef = useRef<THREE.Group>(null);
  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const movedRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const localPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-0.98, BENCH_TOP_Y, 0.18));
  const lastAutoElevateRef = useRef<number>(-10);

  // Pivot plane bottom right at y = 0 so scaling Y always anchors cleanly to nozzle top
  const flamePlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.052, BASE_FLAME_HEIGHT, 1, 10);
    g.translate(0, BASE_FLAME_HEIGHT * 0.5, 0);
    return g;
  }, []);
  const flameMat = useMemo(() => createLabFlameMaterial(), []);
  const spreadMat = useMemo(() => createGauzeSpreadFlameMaterial(), []);

  const lightColor = useMemo(() => new THREE.Color('#4f86f7'), []);
  const safetyYellow = useMemo(() => new THREE.Color('#f59e0b'), []);
  const roaringBlue = useMemo(() => new THREE.Color('#4f86f7'), []);
  const saltTint = useMemo(() => new THREE.Color('#ffffff'), []);

  useEffect(
    () => () => {
      flamePlaneGeo.dispose();
      flameMat.dispose();
      spreadMat.dispose();
    },
    [flamePlaneGeo, flameMat, spreadMat]
  );

  // Global drag listeners with 6px deadzone, pointercancel & blur
  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDragging) {
        if (wasDown && commit && !movedRef.current) {
          const s = useLabStore.getState();
          const wasEnabled = s.burner.enabled;
          s.handleObjectClick({
            kind: 'burner',
            id: 'burner',
            label: 'Bunsen Burner',
          });
          const nowEnabled = useLabStore.getState().burner.enabled;
          if (!wasEnabled && nowEnabled) {
            triggerTransientBurst(
              [
                getEffectiveBurner().position[0],
                getEffectiveBurner().position[1] + 0.145,
                getEffectiveBurner().position[2],
              ],
              '#fbbf24',
              'sparks',
              0.55
            );
          }
        }
        return;
      }
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (groupRef.current) {
        groupRef.current.position.set(localPosRef.current.x, BENCH_TOP_Y, localPosRef.current.z);
      }
      if (commit && movedRef.current) {
        const p = localPosRef.current;
        getExtendedStore().setBurner?.({ position: [p.x, BENCH_TOP_Y, p.z] });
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
        localPosRef.current.set(x, BENCH_TOP_Y, z);
        if (groupRef.current) groupRef.current.position.set(x, BENCH_TOP_Y + 0.02, z);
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
    const burner = getEffectiveBurner();
    const on = burner.enabled;
    const collar = burner.airCollarOpen;
    const gas = THREE.MathUtils.clamp(burner.gasFlow, 0.1, 1.0);
    const t = state.clock.elapsedTime;

    if (groupRef.current && !draggingRef.current) {
      groupRef.current.position.set(...burner.position);
      localPosRef.current.set(...burner.position);
    }
    const vessels = useLabStore.getState().vessels;
    const lowCollidingVessel = vessels.find(
      (v) =>
        !v.shattered &&
        Math.hypot(v.position[0] - burner.position[0], v.position[2] - burner.position[2]) < 0.135 &&
        v.position[1] < BENCH_TOP_Y + 0.14
    );
    // Safety auto-elevate: NEVER allow the burner barrel or flame to pierce through a bench-level vessel!
    if (lowCollidingVessel && !draggingRef.current && t - lastAutoElevateRef.current > 0.35) {
      lastAutoElevateRef.current = t;
      useLabStore.getState().moveVessel(lowCollidingVessel.id, [
        burner.position[0],
        BENCH_TOP_Y + TRIPOD_TOP_Y,
        burner.position[2],
      ]);
    }
    const aboveVessel = vessels.find(
      (v) =>
        !v.shattered &&
        Math.hypot(v.position[0] - burner.position[0], v.position[2] - burner.position[2]) < 0.145 &&
        v.position[1] > BENCH_TOP_Y + 0.09
    );
    const hasVesselAbove = Boolean(aboveVessel);
    const retortStand = useLabStore.getState().retortStand;
    const underRetortStand =
      retortStand.visible &&
      Math.hypot(
        retortStand.position[0] - burner.position[0],
        retortStand.position[2] - burner.position[2]
      ) < 0.12;
    const standSupportsObject =
      underRetortStand &&
      Boolean(
        retortStand.mountedVesselId ||
          retortStand.mountedBottleId ||
          retortStand.mountedBenchItemIds.length > 0
      );
    const vesselBottomLocalY = aboveVessel
      ? Math.max(0.145, aboveVessel.position[1] - BENCH_TOP_Y)
      : standSupportsObject
        ? getEffectiveRingHeight()
        : TRIPOD_TOP_Y;
    const hideFlameInsideVessel = Boolean(lowCollidingVessel);
    const clampFlameForGauze = hasVesselAbove || standSupportsObject;
    if (tripodRef.current) {
      // Hide redundant 3-leg tripod when sitting cleanly under the Retort Stand ring
      tripodRef.current.visible =
        !standSupportsObject && (hasVesselAbove || hideFlameInsideVessel);
    }
    if (collarRef.current) {
      collarRef.current.rotation.y = collar * Math.PI * 0.65;
    }

    const showFlame = on && !hideFlameInsideVessel;
    if (flameRigRef.current) {
      flameRigRef.current.visible = showFlame;

      if (showFlame) {
        const flicker = 1 + Math.sin(t * 24.0) * 0.035 + Math.cos(t * 17.0) * 0.02;
        const rawHeightScale = (0.44 + gas * 0.92) * (1.16 - collar * 0.22) * flicker;
        const maxScaleUnderGauze = Math.max(
          0.1,
          (vesselBottomLocalY - 0.002 - NOZZLE_TOP_Y) / BASE_FLAME_HEIGHT
        );
        // Clamp flame & show underside radial glow ONLY when natural flame actually hits the gauze!
        const flameHitsGauze = clampFlameForGauze && rawHeightScale > maxScaleUnderGauze;
        const heightScale = flameHitsGauze ? maxScaleUnderGauze : rawHeightScale;
        const baseWidth = (0.78 + gas * 0.42) * (1.06 - collar * 0.14);
        const widthScale = flameHitsGauze ? baseWidth * 1.32 : baseWidth;

        flameRigRef.current.scale.set(widthScale, heightScale, widthScale);

        const saltHex = burner.flameSaltId ? FLAME_SALT_COLORS[burner.flameSaltId] : undefined;
        if (saltHex) {
          saltTint.set(saltHex);
        }

        const fu = flameMat.uniforms;
        fu.uTime!.value = t;
        fu.uAirCollar!.value = collar;
        fu.uGasFlow!.value = gas;
        fu.uClamped!.value = flameHitsGauze ? 1.0 : 0.0;
        fu.uSaltMix!.value = saltHex ? 0.9 : 0.0;
        if (saltHex) (fu.uSaltColor!.value as THREE.Color).copy(saltTint);
        fu.uOpacityScale!.value = burner.flameSaltId === 'mg' ? 1.45 : 1.08;

        if (undersideHaloRef.current) {
          undersideHaloRef.current.visible = flameHitsGauze;
          if (flameHitsGauze) {
            undersideHaloRef.current.position.y = vesselBottomLocalY - 0.003;
            const spread = 0.072 + gas * 0.055;
            undersideHaloRef.current.scale.set(spread, spread, 1);
            const su = spreadMat.uniforms;
            su.uTime!.value = t;
            su.uAirCollar!.value = collar;
            su.uGasFlow!.value = gas;
            su.uSaltMix!.value = saltHex ? 0.9 : 0.0;
            if (saltHex) (su.uSaltColor!.value as THREE.Color).copy(saltTint);
          }
        }

        if (flameLightRef.current) {
          lightColor.copy(safetyYellow).lerp(roaringBlue, collar);
          if (saltHex) lightColor.lerp(saltTint, 0.85);
          flameLightRef.current.intensity = (0.18 + gas * 0.2) * flicker;
          flameLightRef.current.color.copy(lightColor);
        }
      } else {
        if (undersideHaloRef.current) undersideHaloRef.current.visible = false;
        if (flameLightRef.current) flameLightRef.current.intensity = 0;
      }
    }
  });

  const handleBasePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -BENCH_TOP_Y;
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      const cur = groupRef.current?.position ?? localPosRef.current;
      dragOffsetRef.current.set(cur.x - hit.x, 0, cur.z - hit.z);
    }
  };

  const handleCollarClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const curr = getEffectiveBurner().airCollarOpen;
    const next = curr > 0.5 ? 0.08 : 0.92;
    getExtendedStore().setBurner?.({ airCollarOpen: next });
  };

  return (
    <group
      ref={groupRef}
      position={[-0.98, 0.78, 0.18]}
      onPointerDown={handleBasePointerDown}
      onClick={(e) => e.stopPropagation()}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const p = groupRef.current?.position ?? localPosRef.current;
        safeFocusCameraOnPoint([p.x, p.y + 0.1, p.z], 'Bunsen Burner', 0.46);
      }}
    >
      <mesh position={[0, 0.01, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.044, 0.052, 0.02, 24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.72} />
      </mesh>
      <mesh position={[0.036, 0.018, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.0055, 0.0065, 0.046, 12]} />
        <meshStandardMaterial color="#9c7e3b" roughness={0.44} metalness={0.62} />
      </mesh>
      <mesh position={[0.068, 0.012, -0.025]} rotation={[0, 0.72, Math.PI / 2]}>
        <cylinderGeometry args={[0.005, 0.005, 0.072, 10]} />
        <meshStandardMaterial color="#92400e" roughness={0.85} />
      </mesh>
      <mesh
        ref={collarRef}
        position={[0, 0.038, 0]}
        castShadow
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleCollarClick}
      >
        <cylinderGeometry args={[0.014, 0.0145, 0.024, 18]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.62} />
      </mesh>
      <mesh position={[0, 0.038, 0.0142]}>
        <circleGeometry args={[0.0052, 10]} />
        <meshBasicMaterial color="#0f172a" />
      </mesh>
      <mesh position={[0, 0.092, 0]} castShadow>
        <cylinderGeometry args={[0.011, 0.012, 0.092, 18]} />
        <meshStandardMaterial color="#9aa4b0" roughness={0.4} metalness={0.65} />
      </mesh>

      {/* Volumetric 3-plane crossed GLSL turbulent Bunsen flame */}
      <group ref={flameRigRef} position={[0, NOZZLE_TOP_Y - 0.002, 0]} visible={false}>
        {FLAME_PLANE_ANGLES.map((ang, i) => (
          <mesh
            key={i}
            geometry={flamePlaneGeo}
            material={flameMat}
            rotation={[0, ang, 0]}
            renderOrder={8}
          />
        ))}
      </group>

      {/* Turbulent GLSL radial underside flame sheet beneath wire gauze */}
      <mesh
        ref={undersideHaloRef}
        position={[0, TRIPOD_TOP_Y - 0.003, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        material={spreadMat}
        visible={false}
        renderOrder={7}
      >
        <planeGeometry args={[1, 1]} />
      </mesh>

      <pointLight
        ref={flameLightRef}
        position={[0, 0.165, 0]}
        intensity={0}
        distance={0.42}
        decay={2}
        color="#4f86f7"
      />

      {/* Steel Tripod & Wire Gauze Support shown automatically whenever a vessel sits above the flame */}
      <group ref={tripodRef} visible={false}>
        <mesh position={[0, TRIPOD_TOP_Y - 0.005, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.068, 0.0042, 8, 24]} />
          <meshStandardMaterial color="#475569" roughness={0.5} metalness={0.68} />
        </mesh>
        {/* Ceramic-center wire gauze pad */}
        <mesh position={[0, TRIPOD_TOP_Y - 0.0015, 0]}>
          <boxGeometry args={[0.132, 0.003, 0.132]} />
          <meshStandardMaterial color="#64748b" roughness={0.72} metalness={0.45} />
        </mesh>
        <mesh position={[0, TRIPOD_TOP_Y + 0.0002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.045, 20]} />
          <meshStandardMaterial color="#d6d3cb" roughness={0.92} />
        </mesh>
        {/* Three splayed tripod legs reaching benchtop */}
        {[0, 1, 2].map((i) => {
          const a = (i / 3) * Math.PI * 2 + 0.35;
          return (
            <mesh
              key={i}
              position={[Math.cos(a) * 0.074, 0.091, Math.sin(a) * 0.074]}
              rotation={[Math.sin(a) * 0.095, 0, -Math.cos(a) * 0.095]}
              castShadow
            >
              <cylinderGeometry args={[0.0042, 0.0048, 0.184, 8]} />
              <meshStandardMaterial color="#334155" roughness={0.52} metalness={0.65} />
            </mesh>
          );
        })}
      </group>

      {(hovered || isSelected) && (
        <Html
          position={[
            0,
            burnerState.enabled
              ? 0.28 + burnerState.gasFlow * 0.1 + (burnerState.airCollarOpen < 0.5 ? 0.03 : 0)
              : 0.18,
            0,
          ]}
          zIndexRange={[isSelected ? 9 : 2, 0]}
          style={{ pointerEvents: 'none', transform: 'translate(-50%, -100%)' }}
        >
          {!isSelected ? (
            <div className="whitespace-nowrap rounded border border-amber-400/45 bg-slate-950/88 px-2 py-0.5 text-[9px] font-medium text-amber-100 backdrop-blur-sm">
              Bunsen Burner · {burnerState.enabled ? 'Lit' : 'Off'} · Click for controls
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="Bunsen Burner controls"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex min-w-[215px] flex-col gap-1 rounded-lg border border-amber-400/55 bg-slate-950/92 px-2.5 py-1.5 text-[10px] text-slate-100 shadow-xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                <span className="font-semibold text-amber-200">
                  Bunsen Burner · {burnerState.enabled ? (burnerState.airCollarOpen > 0.5 ? 'Roaring Blue' : 'Safety Flame') : 'Off'}
                </span>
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
              <div className="flex items-center gap-1 whitespace-nowrap">
                <button
                  type="button"
                  aria-pressed={burnerState.enabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().setBurner({ enabled: !burnerState.enabled });
                  }}
                  className={`rounded px-2 py-0.5 text-[9px] font-bold ${
                    burnerState.enabled
                      ? 'bg-rose-500/35 text-rose-100'
                      : 'bg-amber-500/35 text-amber-100'
                  }`}
                >
                  {burnerState.enabled ? 'Extinguish' : '🔥 Ignite'}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().setBurner({
                      airCollarOpen: burnerState.airCollarOpen > 0.5 ? 0.08 : 0.92,
                    });
                  }}
                  className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-sky-200 hover:bg-sky-500/40"
                >
                  {burnerState.airCollarOpen > 0.5 ? 'Blue Air' : 'Yellow Air'}
                </button>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  aria-label="Gas flow"
                  value={burnerState.gasFlow}
                  onChange={(e) =>
                    useLabStore.getState().setBurner({ gasFlow: Number(e.target.value) })
                  }
                  className="h-1.5 w-14 accent-amber-400"
                />
              </div>
              {/* Flame Test Metal Salts directly on the 3D Burner */}
              <div className="flex flex-wrap items-center gap-0.5 whitespace-nowrap">
                {([
                  ['None', null],
                  ['Na', 'na'],
                  ['K', 'k'],
                  ['Cu', 'cu'],
                  ['Sr', 'sr'],
                  ['Ba', 'ba'],
                  ['Li', 'li'],
                  ['Ca', 'ca'],
                ] as const).map(([lbl, sid]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useLabStore.getState().setBurner({
                        enabled: sid ? true : burnerState.enabled,
                        airCollarOpen: sid ? 0.92 : burnerState.airCollarOpen,
                        flameSaltId: sid,
                      });
                    }}
                    className={`rounded px-1 py-0.5 text-[8.5px] font-semibold ${
                      (burnerState.flameSaltId ?? null) === sid
                        ? 'bg-amber-500/40 text-amber-100'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 whitespace-nowrap">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const s = useLabStore.getState();
                    const v =
                      s.vessels.find((x) => x.id === (s.selectedVesselId ?? s.lastVesselId) && !x.shattered) ??
                      s.vessels.find((x) => !x.shattered);
                    if (v) s.placeVesselOverBurner(v.id);
                  }}
                  className="flex-1 rounded bg-cyan-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 hover:bg-cyan-500/40"
                >
                  Heat Vessel
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    useLabStore.getState().placeBurnerUnderStand();
                  }}
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-200 hover:bg-slate-700"
                >
                  Under Stand
                </button>
              </div>
            </div>
          )}
        </Html>
      )}
    </group>
  );
}
