import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BENCH_TOP_Y, useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { transientSceneState } from './sceneBridge';

const MAX_SPARKS = 180;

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
  na: '#ffb703', // golden-amber sodium D-line
  k: '#d8b4fe',  // lilac potassium emission
  cu: '#10b981', // emerald copper
  sr: '#ef4444', // crimson strontium
  ba: '#a3e635', // apple green barium
  mg: '#f8fafc', // blinding magnesium white
  li: '#f43f5e', // carmine lithium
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
    // Pinpoint blinding head with razor-thin exponential motion-shutter tail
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
    // Bright pinpoint head core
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
  const wispRef = useRef<THREE.Mesh>(null);
  const emberLightRef = useRef<THREE.PointLight>(null);
  const cursorRef = useRef(0);
  const autoAccumRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const streakTex = useMemo(() => createPhotographicStreakTexture(32, 96), []);
  const planeGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const wispGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(0.0004, 0),
      new THREE.Vector2(0.0085, 0.006),
      new THREE.Vector2(0.0065, 0.022),
      new THREE.Vector2(0.0003, 0.042),
    ];
    return new THREE.LatheGeometry(pts, 12);
  }, []);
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

  const sparks = useMemo<SparkParticle[]>(
    () =>
      Array.from({ length: MAX_SPARKS }, () => ({
        alive: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.4,
        width: 0.0012,
        elementColor: new THREE.Color('#ffb703'),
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
  const hotHead = useMemo(() => new THREE.Color('#fffdf5'), []); // ~3200 K white-hot head
  const coolEmber = useMemo(() => new THREE.Color('#9a3412'), []); // deep orange-red ember
  const camRight = useMemo(() => new THREE.Vector3(), []);
  const camUp = useMemo(() => new THREE.Vector3(), []);
  const rollQ = useMemo(() => new THREE.Quaternion(), []);
  const zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useEffect(
    () => () => {
      planeGeo.dispose();
      wispGeo.dispose();
      sparkMat.dispose();
      streakTex.dispose();
    },
    [planeGeo, wispGeo, sparkMat, streakTex]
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
        0.0009 + Math.random() * 0.0009, // razor-thin 0.9-1.8 mm core width
        0.22 + Math.random() * 0.28,
        canFork && Math.random() > 0.65,
        cx,
        cz,
        innerR
      );
    }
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
      for (let i = 0; i < MAX_SPARKS; i++) {
        sparks[i]!.alive = false;
      }
      transientSceneState.sparkBurstQueue.length = 0;
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      if (wispRef.current) wispRef.current.visible = false;
      if (emberLightRef.current) emberLightRef.current.intensity = 0;
      return;
    }

    // Flickering alkali-metal ignition flame wisp + dynamic amber/lilac ember light
    const liveOrigins = transientSceneState.activeReactiveOrigins;
    let flameOrigin: (typeof liveOrigins)[number] | null = null;
    for (let oi = 0; oi < liveOrigins.length; oi++) {
      const ro = liveOrigins[oi]!;
      if (ro.element === 'na' || ro.element === 'k' || ro.element === 'li') {
        const rv = store.vessels.find((it) => it.id === ro.vesselId);
        if (rv && !rv.shattered && rv.volumeMl >= 1 && REACTIVE_MEDIA_KEYS.some((k) => (rv.contents[k] ?? 0) > 0.0005)) {
          flameOrigin = ro;
          break;
        }
      }
    }
    if (wispRef.current && emberLightRef.current) {
      if (flameOrigin) {
        const flicker = 0.86 + Math.sin(t * 31.0) * 0.16 + Math.cos(t * 19.0) * 0.1;
        const fCol = flameOrigin.element === 'k' ? '#d8b4fe' : flameOrigin.element === 'li' ? '#fb7185' : '#fb923c';
        wispRef.current.visible = true;
        wispRef.current.position.set(flameOrigin.x, flameOrigin.y + 0.002, flameOrigin.z);
        wispRef.current.scale.set(0.85 * flicker, 0.95 * flicker, 0.85 * flicker);
        const wMat = wispRef.current.material as THREE.MeshBasicMaterial;
        wMat.color.set(fCol);
        wMat.opacity = 0.58 * flicker;
        emberLightRef.current.position.set(flameOrigin.x, flameOrigin.y + 0.028, flameOrigin.z);
        emberLightRef.current.color.set(fCol);
        emberLightRef.current.intensity = (store.lightingMode === 'daylight' ? 0.55 : 1.15) * flicker;
      } else {
        wispRef.current.visible = false;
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

      // 1. Launch sparks directly from exact live skittering metallic chunk origins!
      const origins = transientSceneState.activeReactiveOrigins;
      const seenVessels = new Set<string>();
      for (let oi = 0; oi < origins.length; oi++) {
        const ro = origins[oi]!;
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
          isHotAlkali ? 4 : 2,
          ro.element === 'mg' ? 1.15 : 0.78,
          isHotAlkali,
          v.position[0],
          v.position[2],
          metrics.innerR
        );
      }

      // 2. Fallback to live liquid surface if no chunk origin published for a reacting vessel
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
              ELEMENT_EMISSION_COLORS[el] ?? '#ffb703',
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

      // Secondary micro-starburst fork mid-flight for hot Na / K / Mg embers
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

      // Real gravity + aerodynamic drag + subtle thermal updraft curl
      sp.vel.y -= 2.9 * dt;
      sp.vel.x += Math.sin(t * 9.0 + i) * 0.08 * dt;
      sp.vel.z += Math.cos(t * 8.2 + i) * 0.08 * dt;
      sp.vel.multiplyScalar(dragFactor);
      sp.pos.addScaledVector(sp.vel, dt);

      // Gentle inner-glass wall ricochet if still below vessel top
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

      // Bench bounce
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
      // Photographic shutter streak proportional to velocity
      const streakLen = Math.max(sp.width * 2.2, speedMag * 0.018);

      dummy.position.copy(sp.pos);
      dummy.quaternion.copy(camera.quaternion);
      rollQ.setFromAxisAngle(zAxis, angle);
      dummy.quaternion.multiply(rollQ);
      dummy.scale.set(sp.width * (0.55 + fade * 0.45), streakLen, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(visible, dummy.matrix);

      // Blackbody Planckian cooling ramp: 3200K white-hot -> element hue -> deep ember -> fade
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
      <mesh ref={wispRef} geometry={wispGeo} visible={false} renderOrder={11}>
        <meshBasicMaterial
          color="#fb923c"
          transparent
          opacity={0.55}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <pointLight ref={emberLightRef} intensity={0} distance={0.75} decay={2} color="#fb923c" />
    </group>
  );
}
