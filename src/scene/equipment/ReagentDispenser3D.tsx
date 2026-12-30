import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { Phase } from '@/engine/types';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';

export type DispenseToolMode = 'pour' | 'pipette' | 'spoon';

export interface StagedReagentState {
  reagentId: string;
  name: string;
  formula: string;
  phase: Phase;
  category: string;
  colorHex: string;
  opacity: number;
  position: [number, number, number];
  toolMode: DispenseToolMode;
  isDispensing: boolean;
  totalAddedMol: number;
  totalAddedMl: number;
  scoopCount: number;
  targetVesselId: string | null;
}

interface ExtendedDispenserStore {
  stagedReagent?: StagedReagentState | null;
  setStagedDispensing?: (active: boolean) => void;
  dispenseFromStaged?: (amountMol?: number) => void;
}

const FALLING_GRAINS = 8;
const PIPETTE_DROPS = 4;

function createBottleLabelTexture(formula: string, name: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ece8de';
    ctx.fillRect(0, 0, 256, 144);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, 246, 134);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 34px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const shortFormula = formula.length > 10 ? formula.slice(0, 10) : formula;
    ctx.fillText(shortFormula, 128, 54);
    ctx.fillStyle = '#334155';
    ctx.font = '600 18px system-ui, sans-serif';
    const shortName = name.length > 20 ? `${name.slice(0, 19)}…` : name;
    ctx.fillText(shortName, 128, 96);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px ui-monospace, monospace';
    ctx.fillText('CHEMVERSE REAGENT', 128, 124);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const HEIGHT_CACHE: Record<string, { height: number; rimRadius: number }> = {};
function getTargetRimDims(kind: string) {
  if (!HEIGHT_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    HEIGHT_CACHE[kind] = { height: s.height, rimRadius: s.rimRadius };
  }
  return HEIGHT_CACHE[kind]!;
}

export function ReagentDispenser3D() {
  // Primitive Zustand selectors only — prevents React #185 loops!
  const reagentId = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.reagentId ?? null);
  const formula = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.formula ?? '');
  const name = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.name ?? '');
  const phase = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.phase ?? 'aqueous');
  const category = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.category ?? '');
  const colorHex = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.colorHex ?? '#d4dbe2');
  const opacity = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.opacity ?? 0.5);
  const toolMode = useLabStore((s) => (s as unknown as ExtendedDispenserStore).stagedReagent?.toolMode ?? 'pour');

  const bottleGroupRef = useRef<THREE.Group>(null);
  const pourStreamRef = useRef<THREE.Mesh>(null);
  const pipetteGroupRef = useRef<THREE.Group>(null);
  const pipetteBulbRef = useRef<THREE.Mesh>(null);
  const pipetteDropRefs = useRef<Array<THREE.Mesh | null>>([]);
  const spoonGroupRef = useRef<THREE.Group>(null);
  const spoonMoundRef = useRef<THREE.Mesh>(null);
  const grainRefs = useRef<Array<THREE.Mesh | null>>([]);

  const pointerHeldRef = useRef(false);
  const animProgressRef = useRef(0);
  const dispenseAccumRef = useRef(0);
  const dropPhasesRef = useRef<number[]>([0, 0.25, 0.5, 0.75]);
  const grainPhasesRef = useRef<number[]>([0, 0.12, 0.25, 0.37, 0.5, 0.62, 0.75, 0.87]);

  const isSolid = phase === 'solid';
  const isAmber = category === 'oxidizer' || category === 'indicator' || category === 'fluorophore';

  const labelTex = useMemo(
    () => (reagentId ? createBottleLabelTexture(formula || reagentId, name || reagentId) : null),
    [reagentId, formula, name]
  );

  const pourGeo = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.025, -0.022, 0),
      new THREE.Vector3(-0.044, -0.085, 0),
      new THREE.Vector3(-0.052, -0.175, 0),
    ]);
    return new THREE.TubeGeometry(curve, 16, 0.0038, 8, false);
  }, []);

  const grainGeo = useMemo(() => new THREE.DodecahedronGeometry(0.0034, 0), []);
  const dropGeo = useMemo(() => new THREE.SphereGeometry(0.0032, 8, 8), []);

  const mats = useMemo(
    () => ({
      bottleAmber: new THREE.MeshPhysicalMaterial({
        color: '#6b421f',
        transparent: true,
        opacity: 0.72,
        roughness: 0.18,
        metalness: 0.0,
        clearcoat: 0.12,
        depthWrite: false,
      }),
      bottleClear: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.18,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.12,
        depthWrite: false,
      }),
      capMat: new THREE.MeshStandardMaterial({ color: '#262d36', roughness: 0.82, metalness: 0.05 }),
      steelMat: new THREE.MeshStandardMaterial({ color: '#9aa4b0', roughness: 0.42, metalness: 0.62 }),
      rubberMat: new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.88, metalness: 0.0 }),
      pipetteGlass: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.24,
        roughness: 0.14,
        depthWrite: false,
      }),
    }),
    []
  );

  useEffect(() => () => labelTex?.dispose(), [labelTex]);
  useEffect(() => {
    return () => {
      pourGeo.dispose();
      grainGeo.dispose();
      dropGeo.dispose();
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [pourGeo, grainGeo, dropGeo, mats]);

  // Global pointerup to release held bottle
  useEffect(() => {
    const onUp = () => {
      if (!pointerHeldRef.current) return;
      pointerHeldRef.current = false;
      (useLabStore.getState() as unknown as ExtendedDispenserStore).setStagedDispensing?.(false);
    };
    window.addEventListener('pointerup', onUp);
    return () => window.removeEventListener('pointerup', onUp);
  }, []);

  useFrame((state, delta) => {
    const ext = useLabStore.getState() as unknown as ExtendedDispenserStore;
    const staged = ext.stagedReagent;
    if (!staged) return;

    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const active = staged.isDispensing || pointerHeldRef.current;

    // Locate target vessel rim coordinates
    const store = useLabStore.getState();
    const targetId = staged.targetVesselId ?? store.selectedVesselId;
    const target = store.vessels.find((v) => v.id === targetId) ?? store.vessels[0];
    const targetPos: [number, number, number] = target ? target.position : [0, BENCH_TOP_Y, 0.08];
    const targetDims = target ? getTargetRimDims(target.kind) : { height: 0.168, rimRadius: 0.068 };
    const targetScale = target ? getVesselScale(target.capacityMl) : 1.0;
    const rimY = targetPos[1] + targetDims.height * targetScale;

    // Resting bottle position beside the right side of the target vessel
    const basePosX = target ? Math.min(1.18, targetPos[0] + 0.165) : staged.position[0];
    const basePosY = target ? targetPos[1] : staged.position[1];
    const basePosZ = target ? targetPos[2] + 0.02 : staged.position[2];

    const goal = active ? 1 : 0;
    animProgressRef.current = THREE.MathUtils.lerp(
      animProgressRef.current,
      goal,
      Math.min(1, dt * 7.5)
    );
    const p = animProgressRef.current;

    // 1. Bottle / Jar transform (lifts & tilts in 'pour' mode; rests open in pipette/spoon modes)
    if (bottleGroupRef.current) {
      if (staged.toolMode === 'pour') {
        const liftX = THREE.MathUtils.lerp(basePosX, targetPos[0] + 0.075, p);
        const liftY = THREE.MathUtils.lerp(basePosY, rimY + 0.068, p);
        const liftZ = THREE.MathUtils.lerp(basePosZ, targetPos[2], p);
        bottleGroupRef.current.position.set(liftX, liftY, liftZ);
        bottleGroupRef.current.rotation.z = p * 1.28; // ~73° tilt toward vessel mouth
      } else {
        bottleGroupRef.current.position.set(basePosX, basePosY, basePosZ);
        bottleGroupRef.current.rotation.z = 0;
      }
    }

    // 2. Pouring curved liquid stream
    if (pourStreamRef.current) {
      pourStreamRef.current.visible = staged.toolMode === 'pour' && p > 0.55;
      if (pourStreamRef.current.visible) {
        const m = pourStreamRef.current.material as THREE.MeshPhysicalMaterial;
        m.color.set(staged.colorHex || '#cbd5e1');
        m.opacity = THREE.MathUtils.clamp((p - 0.5) * 1.4, 0.25, 0.78);
      }
    }

    // 3. Glass Pasteur Pipette animation
    if (pipetteGroupRef.current) {
      pipetteGroupRef.current.visible = staged.toolMode === 'pipette';
      if (pipetteGroupRef.current.visible) {
        const px = THREE.MathUtils.lerp(basePosX, targetPos[0] + 0.008, p);
        const py = THREE.MathUtils.lerp(basePosY + 0.14, rimY + 0.055, p);
        const pz = THREE.MathUtils.lerp(basePosZ, targetPos[2], p);
        pipetteGroupRef.current.position.set(px, py, pz);
        pipetteGroupRef.current.rotation.z = THREE.MathUtils.lerp(0.18, 0.02, p);

        if (pipetteBulbRef.current) {
          const squeeze = active ? 0.78 + Math.sin(t * 9.0) * 0.14 : 1.0;
          pipetteBulbRef.current.scale.set(squeeze, 1.0, squeeze);
        }

        for (let i = 0; i < PIPETTE_DROPS; i++) {
          const dMesh = pipetteDropRefs.current[i];
          if (!dMesh) continue;
          if (active && p > 0.5) {
            dropPhasesRef.current[i] = (dropPhasesRef.current[i]! + dt * 2.1) % 1.0;
            const dp = dropPhasesRef.current[i]!;
            dMesh.position.set(0, -0.05 - dp * dp * 0.135, 0);
            dMesh.scale.set(0.9, 1.15 + dp * 0.35, 0.9);
            (dMesh.material as THREE.MeshStandardMaterial).color.set(staged.colorHex || '#c41e68');
            dMesh.visible = true;
          } else {
            dMesh.visible = false;
          }
        }
      }
    }

    // 4. Stainless-Steel Lab Spoon / Spatula animation carrying solid mound
    if (spoonGroupRef.current) {
      spoonGroupRef.current.visible = staged.toolMode === 'spoon';
      if (spoonGroupRef.current.visible) {
        const sx = THREE.MathUtils.lerp(basePosX - 0.03, targetPos[0] + 0.02, p);
        const sy = THREE.MathUtils.lerp(basePosY + 0.135, rimY + 0.048, p);
        const sz = THREE.MathUtils.lerp(basePosZ, targetPos[2], p);
        spoonGroupRef.current.position.set(sx, sy, sz);
        // Tip downward to dump solid crystals/powder
        spoonGroupRef.current.rotation.z = active && p > 0.5 ? 0.58 + Math.sin(t * 8.0) * 0.08 : -0.06;

        if (spoonMoundRef.current) {
          const moundScale = active && p > 0.55 ? 0.45 + 0.55 * Math.max(0, 1 - (t % 1.2)) : 1.0;
          spoonMoundRef.current.scale.set(1, moundScale, 1);
          (spoonMoundRef.current.material as THREE.MeshStandardMaterial).color.set(
            staged.colorHex || '#d8d4c8'
          );
        }

        for (let i = 0; i < FALLING_GRAINS; i++) {
          const gMesh = grainRefs.current[i];
          if (!gMesh) continue;
          if (active && p > 0.55) {
            grainPhasesRef.current[i] = (grainPhasesRef.current[i]! + dt * 1.9) % 1.0;
            const gp = grainPhasesRef.current[i]!;
            const spreadX = Math.sin(i * 2.1 + t) * 0.012 * gp;
            const spreadZ = Math.cos(i * 1.7 + t) * 0.012 * gp;
            gMesh.position.set(
              targetPos[0] + spreadX,
              rimY + 0.032 - gp * gp * 0.125,
              targetPos[2] + spreadZ
            );
            gMesh.rotation.set(t * 3 + i, t * 2, i);
            (gMesh.material as THREE.MeshStandardMaterial).color.set(staged.colorHex || '#d8d4c8');
            gMesh.visible = true;
          } else {
            gMesh.visible = false;
          }
        }
      }
    }

    // Smooth continuous dispense tick while user holds bottle/pipette/spoon
    if (active && target && typeof ext.dispenseFromStaged === 'function') {
      dispenseAccumRef.current += dt;
      const tickInterval = staged.toolMode === 'pour' ? 0.18 : 0.42;
      if (dispenseAccumRef.current >= tickInterval) {
        dispenseAccumRef.current = 0;
        const amount =
          staged.toolMode === 'pour' ? 0.015 : staged.toolMode === 'spoon' ? 0.012 : 0.0025;
        ext.dispenseFromStaged(amount);
      }
    } else {
      dispenseAccumRef.current = 0;
    }
  });

  if (!reagentId) return null;

  const bottleMat = isAmber ? mats.bottleAmber : mats.bottleClear;
  const bottleR = isSolid ? 0.042 : 0.036;
  const neckR = isSolid ? 0.031 : 0.015;

  const handleHoldStart = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    pointerHeldRef.current = true;
    (useLabStore.getState() as unknown as ExtendedDispenserStore).setStagedDispensing?.(true);
  };

  const baseFallbackPos: [number, number, number] = [0.22, BENCH_TOP_Y, 0.16];

  return (
    <group>
      {/* Physical 3D Reagent Bottle / Wide-Mouth Solid Jar */}
      <group
        ref={bottleGroupRef}
        position={baseFallbackPos}
        onPointerDown={handleHoldStart}
      >
        {/* Outer glass bottle / jar */}
        <mesh position={[0, 0.056, 0]} material={bottleMat} receiveShadow>
          <cylinderGeometry args={[bottleR, bottleR, 0.112, 22]} />
        </mesh>
        {/* Shoulder & open neck */}
        <mesh position={[0, 0.122, 0]} material={bottleMat}>
          <cylinderGeometry args={[neckR, bottleR * 0.96, 0.022, 20]} />
        </mesh>
        <mesh position={[0, 0.142, 0]} material={bottleMat}>
          <cylinderGeometry args={[neckR, neckR, 0.022, 18]} />
        </mesh>
        {/* Internal chemical fill matching reagent.colorHex & opacity */}
        <mesh position={[0, 0.042, 0]}>
          <cylinderGeometry args={[bottleR - 0.004, bottleR - 0.004, isSolid ? 0.068 : 0.076, 18]} />
          <meshStandardMaterial
            color={colorHex}
            transparent={!isSolid}
            opacity={isSolid ? 0.95 : Math.max(0.28, opacity)}
            roughness={isSolid ? 0.86 : 0.34}
            metalness={0.02}
          />
        </mesh>
        {/* Matte paper label */}
        {labelTex && (
          <mesh position={[0, 0.056, bottleR + 0.0008]}>
            <planeGeometry args={[bottleR * 1.4, 0.042]} />
            <meshStandardMaterial map={labelTex} roughness={0.9} />
          </mesh>
        )}
        {/* Open screw cap resting on the benchtop beside the bottle */}
        <mesh position={[bottleR + 0.022, 0.011, 0.018]} material={mats.capMat} castShadow>
          <cylinderGeometry args={[neckR + 0.003, neckR + 0.003, 0.022, 16]} />
        </mesh>

        {/* Curved translucent 3D liquid stream while pouring */}
        <mesh
          ref={pourStreamRef}
          geometry={pourGeo}
          position={[0, 0.15, 0]}
          rotation={[0, 0, -1.28]}
          visible={false}
          renderOrder={7}
        >
          <meshPhysicalMaterial
            color={colorHex}
            transparent
            opacity={0.72}
            roughness={0.22}
            depthWrite={false}
          />
        </mesh>

        <Html position={[0, 0.185, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap rounded border border-slate-500/40 bg-slate-950/82 px-1.5 py-0.5 text-[9px] font-medium text-slate-100 backdrop-blur-sm">
            {formula} · Hold to {toolMode}
          </div>
        </Html>
      </group>

      {/* Glass Pasteur Pipette with matte rubber bulb */}
      <group
        ref={pipetteGroupRef}
        visible={false}
        onPointerDown={handleHoldStart}
      >
        {/* Narrow tapered glass stem */}
        <mesh position={[0, 0.008, 0]} material={mats.pipetteGlass}>
          <cylinderGeometry args={[0.0052, 0.0018, 0.11, 12]} />
        </mesh>
        {/* Loaded liquid inside pipette tip */}
        <mesh position={[0, -0.022, 0]}>
          <cylinderGeometry args={[0.0036, 0.0014, 0.044, 10]} />
          <meshStandardMaterial color={colorHex} transparent opacity={0.78} roughness={0.3} />
        </mesh>
        {/* Matte rubber bulb */}
        <mesh ref={pipetteBulbRef} position={[0, 0.072, 0]} material={mats.rubberMat}>
          <capsuleGeometry args={[0.0088, 0.022, 6, 12]} />
        </mesh>
        {/* Falling pipette droplets */}
        {Array.from({ length: PIPETTE_DROPS }).map((_, i) => (
          <mesh
            key={i}
            ref={(el) => {
              pipetteDropRefs.current[i] = el;
            }}
            geometry={dropGeo}
            visible={false}
          >
            <meshStandardMaterial color={colorHex} transparent opacity={0.78} roughness={0.28} />
          </mesh>
        ))}
      </group>

      {/* Stainless-Steel Lab Spoon / Spatula carrying a visible 3D solid mound */}
      <group
        ref={spoonGroupRef}
        visible={false}
        onPointerDown={handleHoldStart}
      >
        {/* Flat handle shaft */}
        <mesh position={[0.068, 0, 0]} material={mats.steelMat} castShadow>
          <boxGeometry args={[0.135, 0.0032, 0.009]} />
        </mesh>
        {/* Concave spoon bowl */}
        <mesh position={[-0.006, -0.002, 0]} material={mats.steelMat} castShadow>
          <cylinderGeometry args={[0.015, 0.011, 0.006, 14]} />
        </mesh>
        {/* Mound of solid crystals/powder tinted to reagent.colorHex */}
        <mesh ref={spoonMoundRef} position={[-0.006, 0.005, 0]}>
          <sphereGeometry args={[0.012, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
          <meshStandardMaterial color={colorHex} roughness={0.9} metalness={0.02} />
        </mesh>
      </group>

      {/* Falling solid grains tipped from spoon */}
      {Array.from({ length: FALLING_GRAINS }).map((_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            grainRefs.current[i] = el;
          }}
          geometry={grainGeo}
          visible={false}
        >
          <meshStandardMaterial color={colorHex} roughness={0.86} metalness={0.04} />
        </mesh>
      ))}
    </group>
  );
}
