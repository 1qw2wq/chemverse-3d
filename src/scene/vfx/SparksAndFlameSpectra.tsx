import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { transientSceneState } from './sceneBridge';

const MAX_SPARKS = 180;
const MAX_FLAME_WISPS = 12;

const FLAME_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aFlameColor;
  attribute float aFlameSeed;
  attribute float aFlameAlpha;

  varying vec2 vUv;
  varying vec3 vFlameColor;
  varying float vFlameSeed;
  varying float vFlameAlpha;

  void main() {
    vUv = uv;
    vFlameColor = aFlameColor;
    vFlameSeed = aFlameSeed;
    vFlameAlpha = aFlameAlpha;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FLAME_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vFlameColor;
  varying float vFlameSeed;
  varying float vFlameAlpha;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.15 + vec2(1.3, 4.7);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    // Organic upward-advected turbulent flame tongues (ZERO rigid geometric cone!)
    vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
    float speed = 5.5;
    float n = fbm3(vec2(p.x * 2.2 + vFlameSeed * 9.0, p.y * 2.8 - uTime * speed + vFlameSeed * 4.0));
    float sway = (n - 0.5) * 0.65 * pow(p.y, 1.2);
    float dx = abs(p.x + sway);
    float envelope = smoothstep(0.88, 0.05, p.y) * smoothstep(0.0, 0.14, p.y);
    float width = mix(0.68, 0.12, pow(p.y, 0.72));
    float tongue = smoothstep(width, width * 0.08, dx - (n - 0.42) * 0.42);
    float alpha = tongue * envelope * vFlameAlpha;
    if (alpha < 0.015) discard;

    // Physical flame temperature gradient: hot blue-white base -> element emission core -> translucent amber/element tip
    vec3 baseHot = vec3(0.88, 0.95, 1.0);
    vec3 midCore = mix(baseHot, vFlameColor, smoothstep(0.08, 0.42, p.y));
    vec3 col = mix(midCore, vFlameColor * 0.78, smoothstep(0.5, 0.92, p.y));
    gl_FragColor = vec4(col * 1.15, clamp(alpha * 0.85, 0.0, 0.9));
  }
`;

interface SparkParticle {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  width: number;
  elementColor: THREE.Color;
  canFork: boolean;
  forked: boolean;
  vesselCenterX: number;
  vesselCenterZ: number;
  vesselInnerR: number;
}

const ELEMENT_EMISSION_COLORS: Record<string, string> = {
  na: '#ff9e1b',
  k: '#c084fc',
  cu: '#10b981',
  sr: '#ef4444',
  ba: '#a3e635',
  mg: '#f8fafc',
  li: '#fb7185',
};

const REACTIVE_MEDIA_KEYS = ['h2o', 'hcl', 'h2so4', 'hno3', 'acetic_acid', 'h3po4'];

const LIQUID_SPEC_CACHE: Record<string, { baseY: number; maxY: number; innerR: number }> = {};
function getVesselMetrics(kind: string, capacityMl: number, volumeMl: number, baseYWorld: number) {
  if (!LIQUID_SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    LIQUID_SPEC_CACHE[kind] = {
      baseY: s.liquidBaseY,
      maxY: s.liquidMaxY,
      innerR: s.innerRadiusAtY(s.liquidMaxY * 0.65),
    };
  }
  const spec = LIQUID_SPEC_CACHE[kind]!;
  const vScale = getVesselScale(capacityMl);
  const frac = THREE.MathUtils.clamp(volumeMl / Math.max(capacityMl, 1), 0.04, 0.96);
  return {
    surfaceY: baseYWorld + THREE.MathUtils.lerp(spec.baseY, spec.maxY, frac) * vScale,
    innerR: spec.innerR * vScale,
  };
}

function createPhotographicStreakTexture(w = 32, h = 96): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.08, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.24, 'rgba(255,255,255,0.68)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.3, Math.max(1.0, w * 0.075), h * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    const head = ctx.createRadialGradient(w * 0.5, h * 0.14, 0, w * 0.5, h * 0.14, w * 0.16);
    head.addColorStop(0, 'rgba(255,255,255,1.0)');
    head.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = head;
    ctx.fillRect(0, 0, w, h * 0.4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function SparksAndFlameSpectra() {
  const { camera } = useThree();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const flameInstRef = useRef<THREE.InstancedMesh>(null);
  const emberLightRef = useRef<THREE.PointLight>(null);
  const cursorRef = useRef(0);
  const autoAccumRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const streakTex = useMemo(() => createPhotographicStreakTexture(32, 96), []);
  const planeGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: streakTex,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [streakTex]
  );

  // Instanced GLSL turbulent flame wisps (no stiff geometric cone!)
  const flameColors = useMemo(() => new Float32Array(MAX_FLAME_WISPS * 3), []);
  const flameSeeds = useMemo(() => new Float32Array(MAX_FLAME_WISPS), []);
  const flameAlphas = useMemo(() => new Float32Array(MAX_FLAME_WISPS), []);

  const flameGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0, 0.5, 0);
    g.setAttribute('aFlameColor', new THREE.InstancedBufferAttribute(flameColors, 3));
    g.setAttribute('aFlameSeed', new THREE.InstancedBufferAttribute(flameSeeds, 1));
    g.setAttribute('aFlameAlpha', new THREE.InstancedBufferAttribute(flameAlphas, 1));
    return g;
  }, [flameColors, flameSeeds, flameAlphas]);

  const flameMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: FLAME_VERTEX_SHADER,
        fragmentShader: FLAME_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
        },
      }),
    []
  );

  const sparks = useMemo<SparkParticle[]>(
    () =>
      Array.from({ length: MAX_SPARKS }, () => ({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.4,
        width: 0.0012,
        elementColor: new THREE.Color('#ff9e1b'),
        canFork: false,
        forked: false,
        vesselCenterX: 0,
        vesselCenterZ: 0,
        vesselInnerR: 0.06,
      })),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const hotHead = useMemo(() => new THREE.Color('#fffdf5'), []);
  const coolEmber = useMemo(() => new THREE.Color('#9a3412'), []);
  const camRight = useMemo(() => new THREE.Vector3(), []);
  const camUp = useMemo(() => new THREE.Vector3(), []);
  const rollQ = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      flameGeo.dispose();
      sparkMat.dispose();
      flameMat.dispose();
      streakTex.dispose();
    },
    [planeGeo, flameGeo, sparkMat, flameMat, streakTex]
  );

  const spawnSingle = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: string,
    width: number,
    life: number,
    canFork: boolean,
    cx: number,
    cz: number,
    innerR: number
  ) => {
    const sp = sparks[cursorRef.current % MAX_SPARKS]!;
    cursorRef.current = (cursorRef.current + 1) % MAX_SPARKS;
    sp.alive = true;
    sp.pos.set(x, y, z);
    sp.vel.set(vx, vy, vz);
    sp.age = 0;
    sp.life = life;
    sp.width = width;
    sp.elementColor.set(colorHex);
    sp.canFork = canFork;
    sp.forked = false;
    sp.vesselCenterX = cx;
    sp.vesselCenterZ = cz;
    sp.vesselInnerR = innerR;
  };

  const spawnBurst = (
    origin: [number, number, number],
    colorHex: string,
    count: number,
    intensity: number,
    canFork: boolean,
    cx: number,
    cz: number,
    innerR: number
  ) => {
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = (0.28 + Math.random() * 0.72) * intensity;
      spawnSingle(
        origin[0],
        origin[1],
        origin[2],
        Math.cos(theta) * spd * 0.45,
        0.45 + Math.random() * 0.95 * intensity,
        Math.sin(theta) * spd * 0.45,
        colorHex,
        0.0009 + Math.random() * 0.0008,
        0.22 + Math.random() * 0.26,
        canFork && Math.random() > 0.65,
        cx,
        cz,
        innerR
      );
    }
  };

  useFrame((state, delta) => {
    const inst = meshRef.current;
    const fInst = flameInstRef.current;
    if (!inst || !fInst) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useLabStore.getState();

    flameMat.uniforms.uTime!.value = t;

    const clearNonce = (store as unknown as { clearVfxNonce?: number }).clearVfxNonce ?? 0;
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      for (let i = 0; i < MAX_SPARKS; i++) {
        sparks[i]!.alive = false;
      }
      transientSceneState.sparkBurstQueue.length = 0;
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      fInst.count = 0;
      fInst.instanceMatrix.needsUpdate = true;
      if (emberLightRef.current) emberLightRef.current.intensity = 0;
      return;
    }

    // Billboarded turbulent flame wisps dancing across MULTIPLE skittering alkali-metal globules
    const liveOrigins = transientSceneState.activeReactiveOrigins;
    let fCount = 0;
    let avgX = 0;
    let avgY = 0;
    let avgZ = 0;
    let lightCol = '#ff9e1b';

    for (let oi = 0; oi < liveOrigins.length && fCount < MAX_FLAME_WISPS; oi++) {
      const ro = liveOrigins[oi]!;
      if (ro.element !== 'na' && ro.element !== 'k' && ro.element !== 'li') continue;
      const rv = store.vessels.find((it) => it.id === ro.vesselId);
      if (!rv || rv.shattered || rv.volumeMl < 1) continue;
      if (!REACTIVE_MEDIA_KEYS.some((k) => (rv.contents[k] ?? 0) > 0.0005)) continue;

      const fColHex = ELEMENT_EMISSION_COLORS[ro.element] ?? '#ff9e1b';
      lightCol = fColHex;
      tmpColor.set(fColHex);
      avgX += ro.x;
      avgY += ro.y;
      avgZ += ro.z;

      // 2 overlapping dancing noise tongues per skittering globule
      for (let w = 0; w < 2 && fCount < MAX_FLAME_WISPS; w++) {
        const pulse = 0.78 + Math.sin(t * 21.0 + oi * 3.1 + w * 1.9) * 0.24;
        const sizeW = (0.015 + ro.radius * 1.9) * (w === 0 ? 1.0 : 0.76);
        const sizeH = (0.028 + ro.radius * 3.2) * pulse * (w === 0 ? 1.0 : 1.22);
        dummy.position.set(
          ro.x + Math.sin(t * 14 + oi + w) * 0.0025,
          ro.y - 0.001,
          ro.z + Math.cos(t * 12 + oi + w) * 0.0025
        );
        dummy.quaternion.copy(camera.quaternion);
        dummy.scale.set(sizeW, sizeH, 1);
        dummy.updateMatrix();
        fInst.setMatrixAt(fCount, dummy.matrix);
        flameColors[fCount * 3] = tmpColor.r;
        flameColors[fCount * 3 + 1] = tmpColor.g;
        flameColors[fCount * 3 + 2] = tmpColor.b;
        flameSeeds[fCount] = (oi * 0.37 + w * 0.53) % 1.0;
        flameAlphas[fCount] = w === 0 ? 0.82 : 0.55;
        fCount++;
      }
    }

    fInst.count = fCount;
    fInst.instanceMatrix.needsUpdate = true;
    (flameGeo.getAttribute('aFlameColor') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (flameGeo.getAttribute('aFlameSeed') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (flameGeo.getAttribute('aFlameAlpha') as THREE.InstancedBufferAttribute).needsUpdate = true;

    if (emberLightRef.current) {
      if (fCount > 0) {
        const globCount = fCount * 0.5;
        const flicker = 0.82 + Math.sin(t * 29.0) * 0.18 + Math.cos(t * 19.0) * 0.12;
        emberLightRef.current.position.set(avgX / globCount, avgY / globCount + 0.026, avgZ / globCount);
        emberLightRef.current.color.set(lightCol);
        emberLightRef.current.intensity = (store.lightingMode === 'daylight' ? 0.48 : 1.05) * flicker;
      } else {
        emberLightRef.current.intensity = 0;
      }
    }

    while (transientSceneState.sparkBurstQueue.length > 0) {
      const b = transientSceneState.sparkBurstQueue.shift()!;
      spawnBurst(b.position, b.colorHex, b.kind === 'pop' ? 24 : 12, b.intensity, false, b.position[0], b.position[2], 0.06);
    }

    autoAccumRef.current += dt;
    if (autoAccumRef.current > 0.11) {
      autoAccumRef.current = 0;

      const seenVessels = new Set<string>();
      for (let oi = 0; oi < liveOrigins.length; oi++) {
        const ro = liveOrigins[oi]!;
        const v = store.vessels.find((item) => item.id === ro.vesselId);
        if (!v || v.shattered || v.volumeMl < 1) continue;
        const hasMedium = REACTIVE_MEDIA_KEYS.some((k) => (v.contents[k] ?? 0) > 0.0005);
        if (!hasMedium && v.temperatureK <= 350) continue;

        seenVessels.add(v.id);
        const col = ELEMENT_EMISSION_COLORS[ro.element];
        if (!col) continue;
        const metrics = getVesselMetrics(v.kind, v.capacityMl, v.volumeMl, v.position[1]);
        const isHotAlkali = ro.element === 'na' || ro.element === 'k' || ro.element === 'mg';
        spawnBurst(
          [ro.x, ro.y + 0.004, ro.z],
          col,
          isHotAlkali ? 3 : 2,
          ro.element === 'mg' ? 1.15 : 0.78,
          isHotAlkali,
          v.position[0],
          v.position[2],
          metrics.innerR
        );
      }

      const vessels = store.vessels;
      for (let i = 0; i < vessels.length; i++) {
        const v = vessels[i]!;
        if (seenVessels.has(v.id) || v.shattered || v.volumeMl < 1) continue;
        const hasMedium = REACTIVE_MEDIA_KEYS.some((k) => (v.contents[k] ?? 0) > 0.0005);
        if (!hasMedium && v.temperatureK <= 350) continue;
        const metrics = getVesselMetrics(v.kind, v.capacityMl, v.volumeMl, v.position[1]);
        for (const el of ['na', 'k', 'mg', 'cu', 'sr', 'ba', 'li']) {
          if ((v.contents[el] ?? 0) > 0.0005) {
            spawnBurst(
              [v.position[0], metrics.surfaceY + 0.004, v.position[2]],
              ELEMENT_EMISSION_COLORS[el] ?? '#ff9e1b',
              el === 'mg' ? 6 : 3,
              el === 'mg' ? 1.1 : 0.72,
              el === 'na' || el === 'k' || el === 'mg',
              v.position[0],
              v.position[2],
              metrics.innerR
            );
            break;
          }
        }
      }
    }

    camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const dragFactor = Math.exp(-2.8 * dt);

    let visible = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = sparks[i]!;
      if (!sp.alive) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.alive = false;
        continue;
      }

      const lifeFrac = sp.age / sp.life;

      if (sp.canFork && !sp.forked && lifeFrac > 0.34) {
        sp.forked = true;
        for (let f = 0; f < 2; f++) {
          const a = Math.random() * Math.PI * 2;
          spawnSingle(
            sp.pos.x,
            sp.pos.y,
            sp.pos.z,
            sp.vel.x * 0.45 + Math.cos(a) * 0.24,
            sp.vel.y * 0.35 + 0.14 + Math.random() * 0.18,
            sp.vel.z * 0.45 + Math.sin(a) * 0.24,
            `#${sp.elementColor.getHexString()}`,
            sp.width * 0.72,
            0.14 + Math.random() * 0.1,
            false,
            sp.vesselCenterX,
            sp.vesselCenterZ,
            sp.vesselInnerR
          );
        }
      }

      sp.vel.y -= 2.9 * dt;
      sp.vel.x += Math.sin(t * 9.0 + i) * 0.08 * dt;
      sp.vel.z += Math.cos(t * 8.2 + i) * 0.08 * dt;
      sp.vel.multiplyScalar(dragFactor);
      sp.pos.addScaledVector(sp.vel, dt);

      const dx = sp.pos.x - sp.vesselCenterX;
      const dz = sp.pos.z - sp.vesselCenterZ;
      const rDist = Math.hypot(dx, dz);
      if (rDist > sp.vesselInnerR && sp.pos.y < BENCH_TOP_Y + 0.16 && sp.pos.y > BENCH_TOP_Y + 0.04) {
        const nx = dx / rDist;
        const nz = dz / rDist;
        const dot = sp.vel.x * nx + sp.vel.z * nz;
        if (dot > 0) {
          sp.vel.x -= 1.45 * dot * nx;
          sp.vel.z -= 1.45 * dot * nz;
          sp.pos.x = sp.vesselCenterX + nx * sp.vesselInnerR;
          sp.pos.z = sp.vesselCenterZ + nz * sp.vesselInnerR;
        }
      }

      if (sp.pos.y < BENCH_TOP_Y + 0.004) {
        sp.pos.y = BENCH_TOP_Y + 0.004;
        sp.vel.y *= -0.32;
        sp.vel.x *= 0.68;
        sp.vel.z *= 0.68;
      }

      const fade = 1 - lifeFrac;
      const vx = sp.vel.dot(camRight);
      const vy = sp.vel.dot(camUp);
      const angle = Math.atan2(vy, vx) - Math.PI * 0.5;
      const speedMag = Math.hypot(vx, vy);
      const streakLen = Math.max(sp.width * 2.2, speedMag * 0.018);

      dummy.position.copy(sp.pos);
      dummy.quaternion.copy(camera.quaternion);
      rollQ.setFromAxisAngle(zAxis, angle);
      dummy.quaternion.multiply(rollQ);
      dummy.scale.set(sp.width * (0.55 + fade * 0.45), streakLen, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(visible, dummy.matrix);

      if (lifeFrac < 0.18) {
        tmpColor.copy(hotHead).lerp(sp.elementColor, lifeFrac / 0.18);
      } else {
        tmpColor.copy(sp.elementColor).lerp(coolEmber, Math.min(1, ((lifeFrac - 0.18) / 0.82) * 0.85));
      }
      tmpColor.multiplyScalar(1.45 * fade);
      inst.setColorAt(visible, tmpColor);
      visible++;
    }

    inst.count = visible;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh
        ref={meshRef}
        args={[planeGeo, sparkMat, MAX_SPARKS]}
        frustumCulled={false}
        renderOrder={11}
      />
      <instancedMesh
        ref={flameInstRef}
        args={[flameGeo, flameMat, MAX_FLAME_WISPS]}
        frustumCulled={false}
        renderOrder={11}
      />
      <pointLight ref={emberLightRef} intensity={0} distance={0.75} decay={2} color="#ff9e1b" />
    </group>
  );
}
