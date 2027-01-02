import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import { CuboidCollider, Physics, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from 'three-mesh-bvh';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  BENCH_TOP_Y,
  CAMERA_PRESETS,
  FUME_HOOD_FLOOR_Y,
  isBurnerVisible,
  isHotplateVisible,
  useLabStore,
} from '@/store/labStore';
import { useReplayStore } from '@/store/replayStore';
import { LabEnvironment } from './LabEnvironment';
import { BorosilicateVessel } from './glassware/BorosilicateVessel';
import { BunsenBurner3D } from './equipment/BunsenBurner3D';
import { LabLighter3D } from './equipment/LabLighter3D';
import { MagneticHotplate3D } from './equipment/MagneticHotplate3D';
import { BuretteStand3D } from './equipment/BuretteStand3D';
import { SmokeGenerator3D } from './equipment/SmokeGenerator3D';
import { LaserPointer3D } from './equipment/LaserPointer3D';
import { AnalyticalBalance3D } from './equipment/AnalyticalBalance3D';
import { AttachableProbes3D } from './equipment/AttachableProbes3D';
import { SpawnableItems3D } from './equipment/SpawnableItems3D';
import { ReagentDispenser3D } from './equipment/ReagentDispenser3D';
import { VolumetricSmokeSystem } from './vfx/VolumetricSmokeSystem';
import { BubblesSystem } from './vfx/BubblesSystem';
import { SolidsInSolution3D } from './vfx/SolidsInSolution3D';
import { CrystalGrowth3D } from './vfx/CrystalGrowth3D';
import { FoamEruption3D } from './vfx/FoamEruption3D';
import { SparksAndFlameSpectra } from './vfx/SparksAndFlameSpectra';
import { HeatShimmerAndPop } from './vfx/HeatShimmerAndPop';
import { safeFocusCameraOnPoint, transientSceneState } from './vfx/sceneBridge';
import {
  ElectroBioSandbox3D,
  type ElectroBioFocusModule,
  type ElectroBioLiveMetrics,
  type ElectroBioSandboxState,
} from './electro-sandbox/ElectroBioSandbox3D';
import type { ElectrodeId, SaltBridgeId } from '@/engine/electrochem/electrochemSolver';
import { createDefaultGelConfig } from '@/engine/biochem/biochemSolver';

// Enable fast BVH raycasting across Three.js geometries once
let bvhInitialized = false;
function initMeshBvh() {
  if (bvhInitialized) return;
  bvhInitialized = true;
  (
    THREE.BufferGeometry.prototype as unknown as {
      computeBoundsTree: typeof computeBoundsTree;
    }
  ).computeBoundsTree = computeBoundsTree;
  (
    THREE.BufferGeometry.prototype as unknown as {
      disposeBoundsTree: typeof disposeBoundsTree;
    }
  ).disposeBoundsTree = disposeBoundsTree;
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
}
initMeshBvh();

function CameraRig({ mobileMode }: { mobileMode: boolean }) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const preset = useLabStore((s) => s.cameraPreset);
  const nonce = useLabStore((s) => s.cameraTransitionNonce);
  const focusTarget = useLabStore(
    (s) =>
      (
        s as unknown as {
          cameraFocusTarget?: {
            position: [number, number, number];
            target: [number, number, number];
            label: string;
          } | null;
        }
      ).cameraFocusTarget ?? null
  );
  const targetPos = useRef(new THREE.Vector3(...CAMERA_PRESETS.overview.position));
  const targetLook = useRef(new THREE.Vector3(...CAMERA_PRESETS.overview.target));
  const transitioning = useRef(false);
  const camForwardRef = useRef(new THREE.Vector3());
  const camRightRef = useRef(new THREE.Vector3());
  const camOffsetRef = useRef(new THREE.Vector3());
  const camSphericalRef = useRef(new THREE.Spherical());
  const worldUpRef = useRef(new THREE.Vector3(0, 1, 0));

  useEffect(() => {
    if (focusTarget) {
      targetPos.current.set(...focusTarget.position);
      targetLook.current.set(...focusTarget.target);
    } else {
      const cfg = CAMERA_PRESETS[preset];
      targetPos.current.set(...cfg.position);
      targetLook.current.set(...cfg.target);
    }
    transitioning.current = true;
  }, [preset, nonce, focusTarget]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    // Disable OrbitControls ONLY while dragging a vessel.
    // Free camera orbiting MUST stay active even when paused or scrubbing in Replay Studio!
    controls.enabled = !transientSceneState.orbitLockedByDrag;

    const dt = Math.min(0.05, delta);
    const keyInput = transientSceneState.cameraKeyInput;
    const hasKeyNav =
      !transientSceneState.orbitLockedByDrag &&
      (keyInput.forward ||
        keyInput.backward ||
        keyInput.panLeft ||
        keyInput.panRight ||
        keyInput.orbitLeft ||
        keyInput.orbitRight ||
        keyInput.pitchUp ||
        keyInput.pitchDown ||
        keyInput.zoomIn ||
        keyInput.zoomOut);

    let didTransition = false;
    if (hasKeyNav) {
      transitioning.current = false;
      didTransition = true;

      // 1. Horizontal pan along camera-facing XZ plane (W/S/A/D)
      const moveForward = (keyInput.forward ? 1 : 0) - (keyInput.backward ? 1 : 0);
      const moveRight = (keyInput.panRight ? 1 : 0) - (keyInput.panLeft ? 1 : 0);
      if (moveForward !== 0 || moveRight !== 0) {
        const fwd = camForwardRef.current;
        camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() > 1e-6) fwd.normalize();
        else fwd.set(0, 0, -1);

        const right = camRightRef.current;
        right.crossVectors(fwd, worldUpRef.current).normalize();

        const moveLen = Math.hypot(moveForward, moveRight);
        const nf = moveForward / moveLen;
        const nr = moveRight / moveLen;

        const panSpeed = 1.15 * dt;
        let dx = (fwd.x * nf + right.x * nr) * panSpeed;
        let dz = (fwd.z * nf + right.z * nr) * panSpeed;

        // Jointly clamp pan delta against both target and camera bounds so wall edges
        // stop panning cleanly without pulling the camera into target or twisting yaw.
        const minDx = Math.max(-1.25 - controls.target.x, -2.15 - camera.position.x);
        const maxDx = Math.min(1.25 - controls.target.x, 2.15 - camera.position.x);
        dx = minDx <= maxDx ? THREE.MathUtils.clamp(dx, minDx, maxDx) : 0;

        const minDz = Math.max(-0.45 - controls.target.z, -0.38 - camera.position.z);
        const maxDz = Math.min(0.55 - controls.target.z, 3.45 - camera.position.z);
        dz = minDz <= maxDz ? THREE.MathUtils.clamp(dz, minDz, maxDz) : 0;

        const nextCamX = camera.position.x + dx;
        const nextCamZ = camera.position.z + dz;
        if (nextCamZ < 0.24 && camera.position.y < 1.85 && nextCamX > 0.36 && nextCamX < 0.47) {
          dx = 0;
        }

        camera.position.x += dx;
        camera.position.z += dz;
        controls.target.x += dx;
        controls.target.z += dz;
      }

      // 2. Spherical orbit (Q/E, fallback Arrows), pitch (Arrows/PageUp/Down), and zoom (+/-)
      const orbitDir = (keyInput.orbitRight ? 1 : 0) - (keyInput.orbitLeft ? 1 : 0);
      const pitchDir = (keyInput.pitchDown ? 1 : 0) - (keyInput.pitchUp ? 1 : 0);
      const zoomDir = (keyInput.zoomOut ? 1 : 0) - (keyInput.zoomIn ? 1 : 0);
      if (orbitDir !== 0 || pitchDir !== 0 || zoomDir !== 0) {
        const offset = camOffsetRef.current.copy(camera.position).sub(controls.target);
        const spherical = camSphericalRef.current.setFromVector3(offset);
        if (orbitDir !== 0) {
          spherical.theta = THREE.MathUtils.clamp(
            spherical.theta + orbitDir * 1.35 * dt,
            -Math.PI * 0.46,
            Math.PI * 0.46
          );
        }
        if (pitchDir !== 0) {
          spherical.phi = THREE.MathUtils.clamp(
            spherical.phi + pitchDir * 1.05 * dt,
            0.14,
            Math.PI * 0.475
          );
        }
        if (zoomDir !== 0) {
          const factor = zoomDir > 0 ? 1 + 1.25 * dt : Math.max(0.5, 1 - 1.25 * dt);
          spherical.radius = THREE.MathUtils.clamp(spherical.radius * factor, 0.28, 3.9);
        }
        offset.setFromSpherical(spherical);
        camera.position.copy(controls.target).add(offset);
      }
    } else if (transitioning.current) {
      didTransition = true;
      const t = Math.min(1, delta * 5.2);
      camera.position.lerp(targetPos.current, t);
      controls.target.lerp(targetLook.current, t);
      if (
        camera.position.distanceTo(targetPos.current) < 0.008 &&
        controls.target.distanceTo(targetLook.current) < 0.008
      ) {
        transitioning.current = false;
      }
    }

    // Rock-solid room & wall bounds so the camera NEVER clips behind walls, hood divider, or benchtop
    let clamped = false;
    const tx = THREE.MathUtils.clamp(controls.target.x, -1.25, 1.25);
    const ty = THREE.MathUtils.clamp(controls.target.y, BENCH_TOP_Y - 0.05, 1.55);
    const tz = THREE.MathUtils.clamp(controls.target.z, -0.45, 0.55);
    if (tx !== controls.target.x || ty !== controls.target.y || tz !== controls.target.z) {
      controls.target.set(tx, ty, tz);
      clamped = true;
    }

    let cx = THREE.MathUtils.clamp(camera.position.x, -2.15, 2.15);
    const cy = THREE.MathUtils.clamp(camera.position.y, BENCH_TOP_Y + 0.07, 2.65);
    // Rear tiled backsplash wall sits at z = -0.68 -> maintain 30 cm clearance
    const cz = THREE.MathUtils.clamp(camera.position.z, -0.38, 3.45);
    // Fume hood left divider wall guard (x in [0.36, 0.47], z < 0.24, y < 1.85)
    if (cz < 0.24 && cy < 1.85 && cx > 0.36 && cx < 0.47) {
      cx = cx < 0.415 ? 0.34 : 0.49;
    }
    if (cx !== camera.position.x || cy !== camera.position.y || cz !== camera.position.z) {
      camera.position.set(cx, cy, cz);
      clamped = true;
    }

    if (didTransition || clamped) {
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={mobileMode ? 0.1 : 0.06}
      rotateSpeed={mobileMode ? 0.85 : 1.0}
      zoomSpeed={mobileMode ? 0.9 : 1.0}
      touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }}
      minAzimuthAngle={-Math.PI * 0.46}
      maxAzimuthAngle={Math.PI * 0.46}
      minPolarAngle={0.14}
      maxPolarAngle={Math.PI * 0.475}
      minDistance={0.28}
      maxDistance={3.9}
      target={CAMERA_PRESETS.overview.target}
      onStart={() => {
        transitioning.current = false;
      }}
    />
  );
}

/**
 * Advances GLSL plume swirl/diffusion timers & tracks smoothed FPS
 * plus forwards Replay Studio snapshot playback via transient Zustand reads
 * (zero React re-renders per frame).
 */
function SimulationTicker() {
  const frameAccum = useRef(0);
  const timeAccum = useRef(0);

  useFrame((_, delta) => {
    const store = useLabStore.getState();
    const replay = useReplayStore.getState();

    // Update transient replay override so glassware & VFX scrub seamlessly
    const isPlaybackActive =
      replay.mode === 'playback' && replay.currentSnapshot !== null;
    transientSceneState.replayOverride = isPlaybackActive
      ? {
          isActive: true,
          isPlaying: replay.isPlaying,
          isScrubbing: replay.isScrubbing,
          t: replay.currentTime,
          vessels: replay.currentSnapshot?.vessels ?? [],
        }
      : null;

    if (!isPlaybackActive) {
      store.advancePlumes(delta);
    }

    frameAccum.current += 1;
    timeAccum.current += delta;
    if (timeAccum.current >= 1.2) {
      const fps = Math.round(frameAccum.current / timeAccum.current);
      store.setFpsEstimate(fps);
      frameAccum.current = 0;
      timeAccum.current = 0;
    }
  });

  return null;
}

function LabBenchColliders() {
  return (
    <>
      {/* Main Epoxy-Resin Benchtop fixed collider */}
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[1.425, 0.024, 0.59]} position={[0, BENCH_TOP_Y - 0.024, -0.08]} />
        {/* Fume Hood raised spill floor */}
        <CuboidCollider args={[0.46, 0.0125, 0.34]} position={[0.85, FUME_HOOD_FLOOR_Y - 0.0125, -0.12]} />
        {/* Rear tiled backsplash wall */}
        <CuboidCollider args={[1.7, 1.15, 0.03]} position={[0, 1.55, -0.7]} />
      </RigidBody>
    </>
  );
}

function VesselGroup() {
  const joinedIds = useLabStore((s) => s.vessels.map((v) => v.id).join('|'));
  const stableIds = joinedIds ? joinedIds.split('|') : [];
  return (
    <group>
      {stableIds.map((id) => (
        <BorosilicateVessel key={id} vesselId={id} />
      ))}
    </group>
  );
}

function EquipmentGroup() {
  const showHotplate = useLabStore((s) => isHotplateVisible(s));
  const showBurette = useLabStore((s) => {
    const ext = s as unknown as {
      retortStand?: { visible?: boolean };
      burette?: {
        visible?: boolean;
        dropping?: boolean;
        stopcockOpen?: number;
        targetVesselId?: string | null;
        mountedOnStand?: boolean;
      };
      standMountedVesselId?: string | null;
      equipment?: { buretteOpen?: boolean };
    };
    return Boolean(
      ext.retortStand?.visible ||
        ext.burette?.visible ||
        ext.burette?.dropping ||
        (ext.burette?.stopcockOpen ?? 0) > 0 ||
        (ext.burette?.targetVesselId ?? null) !== null ||
        (ext.standMountedVesselId ?? null) !== null ||
        ext.equipment?.buretteOpen ||
        s.selectedEquipment === 'burette' ||
        s.selectedEquipment === 'stand'
    );
  });
  const showBurner = useLabStore((s) => isBurnerVisible(s));
  const showSmokeGen = useLabStore((s) => {
    const ext = s as unknown as {
      smokeGenerator?: { enabled?: boolean };
      equipment?: { smokeGeneratorOn?: boolean };
    };
    return Boolean(
      ext.smokeGenerator?.enabled ||
        ext.equipment?.smokeGeneratorOn ||
        s.selectedEquipment === 'smoke_gen'
    );
  });
  const showLaser = useLabStore((s) => {
    const ext = s as unknown as {
      laserPointer?: { enabled?: boolean };
      equipment?: { laserOn?: boolean };
    };
    return Boolean(
      ext.laserPointer?.enabled ||
        ext.equipment?.laserOn ||
        s.selectedEquipment === 'laser'
    );
  });
  const showBalance = useLabStore((s) => {
    const ext = s as unknown as {
      balance?: { enabled?: boolean; vesselId?: string | null };
    };
    return Boolean(ext.balance?.enabled || ext.balance?.vesselId || s.selectedEquipment === 'balance');
  });

  return (
    <group>
      {showHotplate && <MagneticHotplate3D />}
      {showBurette && <BuretteStand3D />}
      {showBurner && <BunsenBurner3D />}
      <LabLighter3D />
      {showSmokeGen && <SmokeGenerator3D />}
      {showLaser && <LaserPointer3D />}
      {showBalance && <AnalyticalBalance3D />}
      <AttachableProbes3D />
      <SpawnableItems3D />
      <ReagentDispenser3D />
    </group>
  );
}

function VfxGroup() {
  return (
    <group>
      <VolumetricSmokeSystem />
      <BubblesSystem />
      <SolidsInSolution3D />
      <CrystalGrowth3D />
      <FoamEruption3D />
      <SparksAndFlameSpectra />
      <HeatShimmerAndPop />
    </group>
  );
}

const VALID_ELECTRODES = new Set<ElectrodeId>(['Zn', 'Cu', 'Ag', 'Fe', 'Mg', 'Pt', 'C']);
const VALID_BRIDGES = new Set<SaltBridgeId>(['KCl', 'KNO3', 'NaCl', 'NH4NO3', 'agar_kcl', 'none']);

interface ExtendedSandboxFields {
  seriesCellCount?: number;
  saltBridge?: SaltBridgeId;
  powerMode?: 'galvanic' | 'dc_supply';
  potentiometerOhm?: number;
  ledForwardVoltageV?: number;
  temperatureK?: number;
  platedMassMg?: number;
  corrodedMassMg?: number;
}

function ElectroBioMount() {
  const lightingMode = useLabStore((s) => s.lightingMode);
  const sandbox = useLabStore((s) => s.sandbox);
  const lastMetricsPushRef = useRef(0);
  const activeTab = sandbox.activeTab;

  const isVisible = activeTab !== 'none';
  const focusModule: ElectroBioFocusModule =
    activeTab === 'biolab' ? 'gel' : 'all';

  const ext = sandbox as unknown as ExtendedSandboxFields;
  const seriesCellCount = ext.seriesCellCount ?? 2;
  const saltBridge: SaltBridgeId =
    ext.saltBridge && VALID_BRIDGES.has(ext.saltBridge) ? ext.saltBridge : 'KCl';
  const powerMode =
    ext.powerMode ?? (sandbox.cellMode === 'galvanic' ? 'galvanic' : 'dc_supply');
  const potentiometerOhm = ext.potentiometerOhm ?? 0;
  const ledForwardVoltageV = ext.ledForwardVoltageV ?? 1.85;
  const temperatureK = ext.temperatureK ?? 298.15;

  const gelConfig = useMemo(() => {
    const base = createDefaultGelConfig();
    return { ...base, voltageV: sandbox.gelVoltageV };
  }, [sandbox.gelVoltageV]);

  const stateOverrides: Partial<ElectroBioSandboxState> = useMemo(() => {
    const left = VALID_ELECTRODES.has(sandbox.anodeMetal)
      ? sandbox.anodeMetal
      : 'Zn';
    const right = VALID_ELECTRODES.has(sandbox.cathodeMetal)
      ? sandbox.cathodeMetal
      : 'Cu';
    return {
      cellMode: sandbox.cellMode,
      leftElectrode: left,
      rightElectrode: right,
      leftConcentrationM: sandbox.electrolyteConcM,
      rightConcentrationM: sandbox.electrolyteConcM,
      seriesCellCount,
      saltBridge,
      temperatureK,
      powerMode,
      dcSupplyVoltageV: sandbox.supplyVoltageV,
      seriesResistorOhm: sandbox.resistorOhm,
      potentiometerOhm,
      switchClosed: sandbox.switchClosed,
      ledForwardVoltageV,
      ledColorHex: sandbox.ledColorHex,
      burnedOutLedIds: sandbox.ledBurnedOut ? ['led_1'] : [],
      gelConfig,
      gelRunning: sandbox.gelRunning,
    };
  }, [
    sandbox.anodeMetal,
    sandbox.cathodeMetal,
    sandbox.cellMode,
    sandbox.electrolyteConcM,
    sandbox.supplyVoltageV,
    sandbox.resistorOhm,
    sandbox.switchClosed,
    sandbox.ledColorHex,
    sandbox.ledBurnedOut,
    sandbox.gelRunning,
    seriesCellCount,
    saltBridge,
    temperatureK,
    powerMode,
    potentiometerOhm,
    ledForwardVoltageV,
    gelConfig,
  ]);

  if (!isVisible) return null;

  const handleMetrics = (metrics: ElectroBioLiveMetrics) => {
    const now = performance.now();
    if (now - lastMetricsPushRef.current < 260) return;
    lastMetricsPushRef.current = now;
    const patch = {
      cellVoltageV: Number(metrics.cellVoltageV.toFixed(3)),
      cellCurrentMa: Number(metrics.cellCurrentMa.toFixed(2)),
      ledBrightness: Number(metrics.ledBrightness.toFixed(2)),
      ledBurnedOut: metrics.ledBurnedOut,
      platedMassMg: Number((metrics.cathodePlatedMassG * 1000).toFixed(2)),
      corrodedMassMg: Number((metrics.anodeCorrodedMassG * 1000).toFixed(2)),
    };
    useLabStore.getState().updateSandbox(patch as Partial<typeof sandbox>);
  };

  return (
    <group
      onDoubleClick={(e) => {
        e.stopPropagation();
        safeFocusCameraOnPoint([-0.22, BENCH_TOP_Y + 0.12, 0.24], 'Electro / Bio Rig', 0.85);
      }}
    >
      <ElectroBioSandbox3D
        position={[-0.22, BENCH_TOP_Y + 0.002, 0.24]}
        scale={0.95}
        visible={isVisible}
        lightingMode={lightingMode}
        focusModule={focusModule}
        stateOverrides={stateOverrides}
        onToggleSwitch={(closed) => {
          useLabStore.getState().updateSandbox({ switchClosed: closed });
        }}
        onPotentiometerChange={(ohm) => {
          useLabStore.getState().updateSandbox({ potentiometerOhm: ohm } as Partial<typeof sandbox>);
        }}
        onLedBurnout={() => {
          useLabStore.getState().updateSandbox({ ledBurnedOut: true });
        }}
        onMetricsUpdate={handleMetrics}
      />
    </group>
  );
}

function ExposureSync({ lightingMode }: { lightingMode: 'daylight' | 'dim' | 'uv_darkroom' }) {
  const { gl } = useThree();
  useEffect(() => {
    gl.toneMappingExposure =
      lightingMode === 'daylight' ? 0.96 : lightingMode === 'uv_darkroom' ? 0.9 : 0.92;
  }, [gl, lightingMode]);
  return null;
}

class SceneErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#060911] p-8 text-center">
          <div className="lab-glass-strong max-w-md rounded-2xl p-6">
            <h2 className="text-sm font-semibold text-rose-300">
              WebGL Viewport Fallback
            </h2>
            <p className="mt-2 text-xs text-slate-300">
              The 3D renderer encountered an error: {this.state.message}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface LabSceneProps {
  /** Optional explicit override to show the Electro/Bio/Circuits sandbox rig */
  electroSandboxVisible?: boolean;
}

export function LabScene({ electroSandboxVisible }: LabSceneProps = {}) {
  const lightingMode = useLabStore((s) => s.lightingMode);
  const showGrid = useLabStore((s) => s.showGrid);
  const clearSelection = useLabStore((s) => s.clearSelection);
  const activeTab = useLabStore((s) => s.sandbox.activeTab);
  const mobileMode = useLabStore((s) => Boolean((s as unknown as { mobileMode?: boolean }).mobileMode));
  const [contextLost, setContextLost] = useState(false);

  const showSandbox = electroSandboxVisible ?? activeTab !== 'none';

  const bloomIntensity =
    lightingMode === 'uv_darkroom'
      ? 0.42
      : lightingMode === 'dim'
        ? 0.22
        : 0.08;

  const bloomThreshold =
    lightingMode === 'uv_darkroom'
      ? 1.1
      : lightingMode === 'dim'
        ? 1.25
        : 1.45;

  if (contextLost) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#060911]">
        <div className="lab-glass-strong rounded-2xl p-6 text-center">
          <p className="text-sm font-medium text-amber-300">
            WebGL context was lost.
          </p>
          <button
            className="mt-3 rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950"
            onClick={() => setContextLost(false)}
          >
            Restore 3D Viewport
          </button>
        </div>
      </div>
    );
  }

  return (
    <SceneErrorBoundary>
      <div className="relative h-full w-full">
        <Canvas
          shadows={!mobileMode ? 'soft' : 'percentage'}
          dpr={mobileMode ? [1, 1.15] : [1, 1.5]}
          camera={{
            position: CAMERA_PRESETS.overview.position,
            fov: 38,
            near: 0.05,
            far: 40,
          }}
          gl={{
            antialias: true,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure:
              lightingMode === 'daylight' ? 0.96 : lightingMode === 'uv_darkroom' ? 0.9 : 0.92,
            powerPreference: 'high-performance',
          }}
          onPointerMissed={() => clearSelection()}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener(
              'webglcontextlost',
              (event) => {
                event.preventDefault();
                setContextLost(true);
              },
              false
            );
          }}
        >
          <Suspense fallback={null}>
            <ExposureSync lightingMode={lightingMode} />
            <LabEnvironment lightingMode={lightingMode} showGrid={showGrid} mobileMode={mobileMode} />
            <Physics gravity={[0, -9.81, 0]} paused={true}>
              <LabBenchColliders />
              {!showSandbox && <VesselGroup />}
              {!showSandbox && <EquipmentGroup />}
            </Physics>
            {showSandbox && <ElectroBioMount />}
            {!showSandbox && <VfxGroup />}
            <SimulationTicker />
            <CameraRig mobileMode={mobileMode} />
            {!mobileMode && lightingMode !== 'daylight' && (
              <EffectComposer multisampling={0}>
                <Bloom
                  mipmapBlur
                  luminanceThreshold={bloomThreshold}
                  intensity={bloomIntensity}
                  radius={0.38}
                />
                <Vignette
                  eskil={false}
                  offset={0.28}
                  darkness={0.42}
                />
              </EffectComposer>
            )}
          </Suspense>
        </Canvas>
      </div>
    </SceneErrorBoundary>
  );
}
