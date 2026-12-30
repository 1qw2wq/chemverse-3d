import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, FUME_HOOD_FLOOR_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import {
  getEffectiveSmokeGenerator,
  getVesselSnapshotOrLive,
  transientSceneState,
  type SmokeMode,
} from './sceneBridge';

const MAX_PARTICLES = 240;
const MOBILE_MAX_PARTICLES = 72;

const SMOKE_VERTEX_SHADER = /* glsl */ `
  attribute float aAlpha;
  attribute vec3 aColor;
  attribute float aSeed;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vSeed;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    vColor = aColor;
    vSeed = aSeed;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SMOKE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uLightScale;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vSeed;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.56;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.08 + vec2(1.7, 9.2);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = length(centered);
    if (r >= 0.98) discard;

    // Soft feathered procedural FBM cloud mask with richer rim-lit depth contrast
    vec2 nCoord = centered * 2.05 + vec2(vSeed * 7.3, uTime * 0.09 + vSeed * 3.1);
    float cloud = fbm2(nCoord);
    float radial = smoothstep(0.96, 0.12, r);
    float wisp = smoothstep(0.14, 0.82, cloud + radial * 0.52);
    float density = radial * wisp * vAlpha;
    if (density < 0.008) discard;

    // Volumetric top-lit / bottom-shadowed + subtle rim scattering for thick cascading fog & silky steam
    float verticalShade = mix(0.62, 1.12, clamp(vUv.y * 0.8 + cloud * 0.3, 0.0, 1.0));
    float rimScatter = smoothstep(0.35, 0.85, r) * 0.12 * vUv.y;
    vec3 col = vColor * (verticalShade + rimScatter) * uLightScale;

    gl_FragColor = vec4(col, clamp(density, 0.0, 0.78));
  }
`;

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
  buoyancy: number;
  baseOpacity: number;
  color: THREE.Color;
  inHood: boolean;
  vesselCenter: THREE.Vector3;
  rimRadius: number;
  rimY: number;
  seed: number;
}

const MODE_PRESETS: Record<
  SmokeMode,
  { color: string; molarMass: number; buoyancy: number; opacity: number; size: number }
> = {
  white_fog: { color: '#d4d8dd', molarMass: 36, buoyancy: 0.25, opacity: 0.4, size: 0.086 },
  dry_ice: { color: '#cbd5e1', molarMass: 44.01, buoyancy: -0.95, opacity: 0.48, size: 0.105 },
  no2: { color: '#78381b', molarMass: 46.01, buoyancy: -0.68, opacity: 0.48, size: 0.09 },
  br2: { color: '#642212', molarMass: 159.8, buoyancy: -1.15, opacity: 0.54, size: 0.085 },
  i2: { color: '#592669', molarMass: 253.8, buoyancy: -1.25, opacity: 0.48, size: 0.08 },
  steam: { color: '#dce3ea', molarMass: 18.02, buoyancy: 0.92, opacity: 0.3, size: 0.078 },
  tyndall_mist: { color: '#c4ccd4', molarMass: 28.97, buoyancy: 0.06, opacity: 0.26, size: 0.115 },
};

const VESSEL_SPEC_CACHE: Record<string, { height: number; rimRadius: number }> = {};

function getVesselRimInfo(kind: string): { height: number; rimRadius: number } {
  if (!VESSEL_SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    VESSEL_SPEC_CACHE[kind] = { height: s.height, rimRadius: s.rimRadius };
  }
  return VESSEL_SPEC_CACHE[kind]!;
}

export function VolumetricSmokeSystem() {
  const { camera } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const emitAccumRef = useRef(0);
  const cursorRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const particles = useMemo<SmokeParticle[]>(
    () =>
      Array.from({ length: MAX_PARTICLES }, (_, i) => ({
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
        color: new THREE.Color('#d4d8dd'),
        inHood: false,
        vesselCenter: new THREE.Vector3(),
        rimRadius: 0.06,
        rimY: 0.95,
        seed: (i * 0.6180339) % 1.0,
      })),
    []
  );

  const alphaArray = useMemo(() => new Float32Array(MAX_PARTICLES), []);
  const colorArray = useMemo(() => new Float32Array(MAX_PARTICLES * 3), []);
  const seedArray = useMemo(() => new Float32Array(MAX_PARTICLES), []);

  const planeGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphaArray, 1));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(colorArray, 3));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seedArray, 1));
    return g;
  }, [alphaArray, colorArray, seedArray]);

  const smokeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SMOKE_VERTEX_SHADER,
        fragmentShader: SMOKE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uLightScale: { value: 0.92 },
        },
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const qRot = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      smokeMat.dispose();
    },
    [planeGeo, smokeMat]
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
    p.grow = size * 0.7;
    p.rot = Math.random() * Math.PI * 2;
    p.rotVel = (Math.random() - 0.5) * 0.72;
    p.buoyancy = buoyancy;
    p.baseOpacity = opacity;
    p.color.set(colorHex);
    p.inHood = inHood;
    p.vesselCenter.set(originX, originY, originZ);
    p.rimRadius = rimRadius;
    p.rimY = rimY;
    p.seed = Math.random();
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

    smokeMat.uniforms.uTime!.value = t;
    smokeMat.uniforms.uLightScale!.value =
      store.lightingMode === 'daylight'
        ? 0.92
        : store.lightingMode === 'dim'
          ? 0.62
          : 0.35;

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
        4.4
      );
    }

    // 2. Emit delicate wispy wake steam directly off skittering alkali-metal origins + vessels
    if (emitAccumRef.current > 0.07) {
      emitAccumRef.current = 0;

      const wakeOrigins = transientSceneState.activeReactiveOrigins;
      for (let oi = 0; oi < wakeOrigins.length; oi++) {
        const ro = wakeOrigins[oi]!;
        if (ro.element !== 'na' && ro.element !== 'k' && ro.element !== 'li') continue;
        spawnParticle(
          ro.x + (Math.random() - 0.5) * 0.008,
          ro.y + 0.006,
          ro.z + (Math.random() - 0.5) * 0.008,
          '#e2e8f0',
          0.72,
          0.2,
          0.032 + Math.random() * 0.016,
          ro.x > 0.42,
          (Math.random() - 0.5) * 0.025,
          0.08 + Math.random() * 0.06,
          (Math.random() - 0.5) * 0.025,
          0.02,
          ro.y,
          1.8
        );
      }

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
            0.26 * boilAmt,
            0.062 + boilAmt * 0.034,
            v.inFumeHood,
            (Math.random() - 0.5) * 0.025,
            0.12 + boilAmt * 0.08,
            (Math.random() - 0.5) * 0.025,
            scaledRimR,
            topY,
            3.0
          );
        }

        // Chemical gas/smoke emissions (real molar-mass buoyancy)
        for (let eIdx = 0; eIdx < v.smokeEmissions.length; eIdx++) {
          const em = v.smokeEmissions[eIdx]!;
          if (em.rateMolPerSec <= 0.0001) continue;
          const bFactor = Number.isFinite(em.buoyancyFactor)
            ? em.buoyancyFactor
            : (28.97 - (em.molarMass * 298.15) / Math.max(em.temperatureK, 120)) / 28.97;
          const isHeavy = bFactor < -0.05;
          const angle = Math.random() * Math.PI * 2;
          const rOff = isHeavy
            ? scaledRimR * (0.65 + Math.random() * 0.35)
            : Math.random() * scaledRimR * 0.6;
          spawnParticle(
            v.position[0] + Math.cos(angle) * rOff,
            topY - (isHeavy ? 0.006 : 0.0),
            v.position[2] + Math.sin(angle) * rOff,
            em.colorHex || '#d4d8dd',
            THREE.MathUtils.clamp(bFactor, -1.4, 1.4),
            THREE.MathUtils.clamp(em.opacity, 0.2, 0.68),
            isHeavy ? 0.08 : 0.074,
            v.inFumeHood,
            isHeavy ? Math.cos(angle) * 0.058 : (Math.random() - 0.5) * 0.03,
            isHeavy ? -0.02 : 0.09 + Math.max(0, bFactor) * 0.14,
            isHeavy ? Math.sin(angle) * 0.058 : (Math.random() - 0.5) * 0.03,
            scaledRimR,
            topY,
            isHeavy ? 5.4 : 3.6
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

      p.vel.y += p.buoyancy * 0.22 * dt;
      p.vel.x += (Math.sin(t * 1.4 + p.pos.y * 8.0 + i) * 0.048 + Math.cos(t * 0.7 + p.pos.z * 11.0) * 0.02) * dt;
      p.vel.z += (Math.cos(t * 1.2 + p.pos.x * 7.5 + i * 0.7) * 0.048 + Math.sin(t * 0.65 + p.pos.x * 9.5) * 0.02) * dt;

      if (inHoodRegion) {
        p.vel.x += (0.85 - p.pos.x) * 0.35 * dt;
        p.vel.z += (-0.36 - p.pos.z) * 0.55 * dt;
        if (p.buoyancy >= -0.25) {
          p.vel.y += 0.24 * dt;
        }
      }

      if (p.buoyancy < -0.1) {
        const dx = p.pos.x - p.vesselCenter.x;
        const dz = p.pos.z - p.vesselCenter.z;
        const dist = Math.hypot(dx, dz);
        if (dist < p.rimRadius * 1.15 && p.pos.y > p.rimY - 0.04) {
          const nx = dist > 0.002 ? dx / dist : 1;
          const nz = dist > 0.002 ? dz / dist : 0;
          p.vel.x += nx * 0.14 * dt;
          p.vel.z += nz * 0.14 * dt;
        }
      }

      const drag = Math.exp(-dt * 1.45);
      p.vel.multiplyScalar(drag);
      p.pos.addScaledVector(p.vel, dt);

      if (p.pos.y < floorY) {
        p.pos.y = floorY;
        if (p.vel.y < 0) p.vel.y *= -0.08;
        const dx = p.pos.x - p.vesselCenter.x;
        const dz = p.pos.z - p.vesselCenter.z;
        const d = Math.hypot(dx, dz) + 0.001;
        p.vel.x += (dx / d) * 0.055 * dt;
        p.vel.z += (dz / d) * 0.055 * dt;
      }

      const fadeIn = THREE.MathUtils.clamp(lifeFrac / 0.16, 0, 1);
      const fadeOut = 1 - THREE.MathUtils.clamp((lifeFrac - 0.36) / 0.64, 0, 1);
      const alpha = fadeIn * fadeOut * p.baseOpacity;

      const scale = p.size + lifeFrac * p.grow;
      p.rot += p.rotVel * dt;

      dummy.position.copy(p.pos);
      dummy.quaternion.copy(camera.quaternion);
      qRot.setFromAxisAngle(zAxis, p.rot);
      dummy.quaternion.multiply(qRot);
      const flattenY = p.pos.y <= floorY + 0.03 ? 0.56 : 1.0;
      dummy.scale.set(scale, scale * flattenY, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(visibleCount, dummy.matrix);

      alphaArray[visibleCount] = alpha;
      colorArray[visibleCount * 3] = p.color.r;
      colorArray[visibleCount * 3 + 1] = p.color.g;
      colorArray[visibleCount * 3 + 2] = p.color.b;
      seedArray[visibleCount] = p.seed;
      visibleCount++;
    }

    inst.count = visibleCount;
    inst.instanceMatrix.needsUpdate = true;
    (planeGeo.getAttribute('aAlpha') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (planeGeo.getAttribute('aColor') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (planeGeo.getAttribute('aSeed') as THREE.InstancedBufferAttribute).needsUpdate = true;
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
