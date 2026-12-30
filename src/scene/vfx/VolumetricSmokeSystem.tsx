import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, FUME_HOOD_FLOOR_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import {
  createSmokePuffTexture,
  getEffectiveSmokeGenerator,
  getVesselSnapshotOrLive,
  type SmokeMode,
} from './sceneBridge';

const MAX_PARTICLES = 240;

interface SmokeParticle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  grow: number;
  rot: number;
  rotVel: number;
  buoyancy: number; // + rises, - sinks & cascades over rim
  baseOpacity: number;
  color: THREE.Color;
  inHood: boolean;
  vesselCenter: THREE.Vector3;
  rimRadius: number;
  rimY: number;
  cascading: boolean;
}

const MODE_PRESETS: Record<
  SmokeMode,
  { color: string; molarMass: number; buoyancy: number; opacity: number; size: number }
> = {
  white_fog: { color: '#d4d8dd', molarMass: 36, buoyancy: 0.25, opacity: 0.34, size: 0.08 },
  dry_ice: { color: '#cbd5e1', molarMass: 44.01, buoyancy: -0.95, opacity: 0.42, size: 0.095 },
  no2: { color: '#78381b', molarMass: 46.01, buoyancy: -0.68, opacity: 0.44, size: 0.085 },
  br2: { color: '#642212', molarMass: 159.8, buoyancy: -1.15, opacity: 0.5, size: 0.08 },
  i2: { color: '#592669', molarMass: 253.8, buoyancy: -1.25, opacity: 0.46, size: 0.075 },
  steam: { color: '#dce3ea', molarMass: 18.02, buoyancy: 0.92, opacity: 0.26, size: 0.072 },
  tyndall_mist: { color: '#c4ccd4', molarMass: 28.97, buoyancy: 0.06, opacity: 0.22, size: 0.11 },
};

const VESSEL_SPEC_CACHE: Record<string, { height: number; rimRadius: number }> = {};

function getVesselRimInfo(kind: string): { height: number; rimRadius: number } {
  if (!VESSEL_SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    VESSEL_SPEC_CACHE[kind] = { height: s.height, rimRadius: s.rimRadius };
  }
  return VESSEL_SPEC_CACHE[kind]!;
}

const MOBILE_MAX_PARTICLES = 72;

export function VolumetricSmokeSystem() {
  const { camera } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const emitAccumRef = useRef(0);
  const cursorRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const puffTex = useMemo(() => createSmokePuffTexture(128), []);

  const particles = useMemo<SmokeParticle[]>(
    () =>
      Array.from({ length: MAX_PARTICLES }, () => ({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 3,
        size: 0.08,
        grow: 0.05,
        rot: 0,
        rotVel: 0,
        buoyancy: 0,
        baseOpacity: 0.35,
        color: new THREE.Color('#ffffff'),
        inHood: false,
        vesselCenter: new THREE.Vector3(),
        rimRadius: 0.06,
        rimY: 0.95,
        cascading: false,
      })),
    []
  );

  const planeGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const smokeMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: puffTex,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [puffTex]
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const qRot = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      smokeMat.dispose();
      puffTex.dispose();
    },
    [planeGeo, smokeMat, puffTex]
  );

  const spawnParticle = (
    originX: number,
    originY: number,
    originZ: number,
    colorHex: string,
    buoyancy: number,
    opacity: number,
    size: number,
    inHood: boolean,
    vxInit: number,
    vyInit: number,
    vzInit: number,
    rimRadius: number,
    rimY: number,
    lifeSec: number
  ) => {
    const p = particles[cursorRef.current % MAX_PARTICLES]!;
    cursorRef.current = (cursorRef.current + 1) % MAX_PARTICLES;
    p.alive = true;
    p.pos.set(originX, originY, originZ);
    p.vel.set(vxInit, vyInit, vzInit);
    p.age = 0;
    p.life = lifeSec;
    p.size = size;
    p.grow = size * 0.65;
    p.rot = Math.random() * Math.PI * 2;
    p.rotVel = (Math.random() - 0.5) * 0.85;
    p.buoyancy = buoyancy;
    p.baseOpacity = opacity;
    p.color.set(colorHex);
    p.inHood = inHood;
    p.vesselCenter.set(originX, originY, originZ);
    p.rimRadius = rimRadius;
    p.rimY = rimY;
    p.cascading = false;
  };

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useLabStore.getState();
    const clearNonce = (store as unknown as { clearVfxNonce?: number }).clearVfxNonce ?? 0;
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        particles[i]!.alive = false;
      }
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      return;
    }

    const isMobile = Boolean((store as unknown as { mobileMode?: boolean }).mobileMode);
    const maxActive = isMobile ? MOBILE_MAX_PARTICLES : MAX_PARTICLES;
    const emitInterval = isMobile ? 0.14 : 0.055;

    // 1. Emit from active SmokeGenerator3D
    emitAccumRef.current += dt;
    const sg = getEffectiveSmokeGenerator();
    if (sg.enabled && emitAccumRef.current > emitInterval) {
      const preset = MODE_PRESETS[sg.mode];
      spawnParticle(
        sg.position[0] + 0.088,
        sg.position[1] + 0.072,
        sg.position[2] + (Math.random() - 0.5) * 0.015,
        preset.color,
        preset.buoyancy,
        preset.opacity * (0.65 + sg.rate * 0.45),
        preset.size * (0.8 + sg.rate * 0.45),
        sg.position[0] > 0.42,
        0.14 + Math.random() * 0.08,
        preset.buoyancy * 0.06,
        (Math.random() - 0.5) * 0.04,
        0.03,
        sg.position[1] + 0.072,
        4.2
      );
    }

    // 2. Emit from vessels with smokeEmissions or vigorous boiling
    if (emitAccumRef.current > 0.07) {
      emitAccumRef.current = 0;
      for (let i = 0; i < store.vessels.length; i++) {
        const live = store.vessels[i]!;
        const v = getVesselSnapshotOrLive(live.id) ?? live;
        if (v.shattered) continue;
        const rim = getVesselRimInfo(v.kind);
        const vScale = getVesselScale(v.capacityMl);
        const topY = v.position[1] + rim.height * vScale;
        const scaledRimR = rim.rimRadius * vScale;

        // Boiling steam
        if (v.temperatureK > 366 && !v.sealed) {
          const boilAmt = THREE.MathUtils.clamp((v.temperatureK - 366) / 15, 0.2, 1.0);
          spawnParticle(
            v.position[0] + (Math.random() - 0.5) * scaledRimR * 0.9,
            topY + 0.005,
            v.position[2] + (Math.random() - 0.5) * scaledRimR * 0.9,
            '#dce3ea',
            0.85,
            0.22 * boilAmt,
            0.055 + boilAmt * 0.03,
            v.inFumeHood,
            (Math.random() - 0.5) * 0.025,
            0.12 + boilAmt * 0.08,
            (Math.random() - 0.5) * 0.025,
            scaledRimR,
            topY,
            2.8
          );
        }

        // Chemical gas/smoke emissions (real molar-mass buoyancy)
        for (let eIdx = 0; eIdx < v.smokeEmissions.length; eIdx++) {
          const em = v.smokeEmissions[eIdx]!;
          if (em.rateMolPerSec <= 0.0001) continue;
          const bFactor =
            Number.isFinite(em.buoyancyFactor)
              ? em.buoyancyFactor
              : (28.97 - (em.molarMass * 298.15) / Math.max(em.temperatureK, 120)) / 28.97;
          const isHeavy = bFactor < -0.05;
          const angle = Math.random() * Math.PI * 2;
          const rOff = isHeavy ? scaledRimR * (0.65 + Math.random() * 0.35) : Math.random() * scaledRimR * 0.6;
          spawnParticle(
            v.position[0] + Math.cos(angle) * rOff,
            topY - (isHeavy ? 0.006 : 0.0),
            v.position[2] + Math.sin(angle) * rOff,
            em.colorHex || '#d4d8dd',
            THREE.MathUtils.clamp(bFactor, -1.4, 1.4),
            THREE.MathUtils.clamp(em.opacity, 0.16, 0.65),
            isHeavy ? 0.072 : 0.068,
            v.inFumeHood,
            isHeavy ? Math.cos(angle) * 0.055 : (Math.random() - 0.5) * 0.03,
            isHeavy ? -0.02 : 0.09 + Math.max(0, bFactor) * 0.14,
            isHeavy ? Math.sin(angle) * 0.055 : (Math.random() - 0.5) * 0.03,
            scaledRimR,
            topY,
            isHeavy ? 5.2 : 3.4
          );
        }
      }
    }

    // 3. Simulate buoyancy, rim cascading, fume hood suction, & bench creep
    let visibleCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (visibleCount >= maxActive) break;
      const p = particles[i]!;
      if (!p.alive) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        continue;
      }

      const lifeFrac = p.age / p.life;
      const inHoodRegion = p.pos.x > 0.4 && p.pos.z < 0.24;
      const floorY = inHoodRegion ? FUME_HOOD_FLOOR_Y + 0.018 : BENCH_TOP_Y + 0.016;

      // Buoyant acceleration: positive rises, negative sinks
      p.vel.y += p.buoyancy * 0.22 * dt;

      // Gentle layered curl turbulence so plumes billow and cascade smoothly
      p.vel.x += (Math.sin(t * 1.4 + p.pos.y * 8.0 + i) * 0.048 + Math.cos(t * 0.7 + p.pos.z * 11.0) * 0.02) * dt;
      p.vel.z += (Math.cos(t * 1.2 + p.pos.x * 7.5 + i * 0.7) * 0.048 + Math.sin(t * 0.65 + p.pos.x * 9.5) * 0.02) * dt;

      // Fume hood exhaust suction pulls smoke up & toward rear baffle louvers (x=0.85, y=1.35, z=-0.38)
      if (inHoodRegion) {
        p.vel.x += (0.85 - p.pos.x) * 0.35 * dt;
        p.vel.z += (-0.36 - p.pos.z) * 0.55 * dt;
        if (p.buoyancy >= -0.25) {
          p.vel.y += 0.24 * dt;
        }
      }

      // Heavy fog cascades over the beaker rim and creeps horizontally across benchtop
      if (p.buoyancy < -0.1) {
        const dx = p.pos.x - p.vesselCenter.x;
        const dz = p.pos.z - p.vesselCenter.z;
        const dist = Math.hypot(dx, dz);
        if (dist < p.rimRadius * 1.15 && p.pos.y > p.rimY - 0.04) {
          // Spilling over rim outward
          const nx = dist > 0.002 ? dx / dist : 1;
          const nz = dist > 0.002 ? dz / dist : 0;
          p.vel.x += nx * 0.14 * dt;
          p.vel.z += nz * 0.14 * dt;
          p.cascading = true;
        }
      }

      // Drag
      const drag = Math.exp(-dt * 1.45);
      p.vel.multiplyScalar(drag);
      p.pos.addScaledVector(p.vel, dt);

      // Floor collision for heavy/cold gas creeping sheet
      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        if (p.vel.y < 0) p.vel.y *= -0.08;
        // Spread radially outward slowly along the benchtop
        const dx = p.pos.x - p.vesselCenter.x;
        const dz = p.pos.z - p.vesselCenter.z;
        const d = Math.hypot(dx, dz) + 0.001;
        p.vel.x += (dx / d) * 0.055 * dt;
        p.vel.z += (dz / d) * 0.055 * dt;
      }

      // Fade in quickly, fade out smoothly
      const fadeIn = THREE.MathUtils.clamp(lifeFrac / 0.14, 0, 1);
      const fadeOut = 1 - THREE.MathUtils.clamp((lifeFrac - 0.35) / 0.65, 0, 1);
      const alpha = fadeIn * fadeOut * p.baseOpacity;

      const scale = p.size + lifeFrac * p.grow;
      p.rot += p.rotVel * dt;

      // Billboard toward camera with per-particle roll
      dummy.position.copy(p.pos);
      dummy.quaternion.copy(camera.quaternion);
      qRot.setFromAxisAngle(zAxis, p.rot);
      dummy.quaternion.multiply(qRot);
      // Flatten slightly when pooling along benchtop for realistic ground-hugging fog
      const flattenY = p.pos.y <= floorY + 0.03 ? 0.58 : 1.0;
      dummy.scale.set(scale, scale * flattenY, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(visibleCount, dummy.matrix);

      // Ambient-lit muted smoke/fog (no overbright glowing sprites)
      const lightScale =
        store.lightingMode === 'daylight'
          ? 0.92
          : store.lightingMode === 'dim'
            ? 0.62
            : 0.35;
      tmpColor.copy(p.color).multiplyScalar(lightScale * (0.45 + alpha * 0.55));
      inst.setColorAt(visibleCount, tmpColor);
      visibleCount++;
    }

    inst.count = visibleCount;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  return (
    <group ref={groupRef}>
      <instancedMesh
        ref={meshRef}
        args={[planeGeo, smokeMat, MAX_PARTICLES]}
        frustumCulled={false}
        renderOrder={10}
      />
    </group>
  );
}
