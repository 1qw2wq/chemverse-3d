import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLabStore } from '@/store/labStore';
import { buildVesselSpec, getVesselScale } from '../glassware/glassGeometries';
import { getVesselSnapshotOrLive, transientSceneState } from './sceneBridge';

const MAX_BUBBLES = 380;
const MOBILE_MAX_BUBBLES = 100;
const MAX_FOAM_COLLAR = 150;
const MOBILE_MAX_FOAM_COLLAR = 48;

const BUBBLE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const BUBBLE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    // Crisp refractive glass-clear bubble: delicate dark outer ring + pinpoint white specular highlight
    float rim = pow(max(1.0 - ndotv, 0.0), 2.8);
    float outerRing = smoothstep(0.62, 0.96, 1.0 - ndotv);

    vec3 lightDir = normalize(vec3(0.45, 0.85, 0.55));
    vec3 H = normalize(lightDir + V);
    float spec = pow(max(dot(N, H), 0.0), 54.0);

    vec3 rimDark = vec3(0.18, 0.25, 0.32);
    vec3 col = mix(rimDark, vec3(0.96, 0.99, 1.0), clamp(spec * 2.2 + (1.0 - outerRing) * 0.25, 0.0, 1.0));
    float alpha = clamp(rim * 0.42 + spec * 0.88 + outerRing * 0.14, 0.04, 0.86);
    gl_FragColor = vec4(col, alpha);
  }
`;

interface BubbleItem {
  alive: boolean;
  vesselId: string;
  localOffset: THREE.Vector3;
  speed: number;
  radius: number;
  phase: number;
}

const SPEC_CACHE: Record<string, { baseY: number; maxY: number; radius: number }> = {};

function getBounds(kind: string) {
  if (!SPEC_CACHE[kind]) {
    const s = buildVesselSpec(kind as 'beaker');
    SPEC_CACHE[kind] = {
      baseY: s.liquidBaseY + 0.008,
      maxY: s.liquidMaxY,
      radius: Math.max(0.014, s.innerRadiusAtY(s.liquidBaseY + 0.03) * 0.72),
    };
  }
  return SPEC_CACHE[kind]!;
}

export function BubblesSystem() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const collarRef = useRef<THREE.InstancedMesh>(null);
  const spawnAccumRef = useRef(0);
  const cursorRef = useRef(0);
  const lastClearNonceRef = useRef(0);

  const bubbles = useMemo<BubbleItem[]>(
    () =>
      Array.from({ length: MAX_BUBBLES }, () => ({
        alive: false,
        vesselId: '',
        localOffset: new THREE.Vector3(),
        speed: 0.1,
        radius: 0.002,
        phase: 0,
      })),
    []
  );

  const sphereGeo = useMemo(() => new THREE.SphereGeometry(1, 10, 8), []);
  const collarGeo = useMemo(() => new THREE.SphereGeometry(1, 8, 6), []);
  const bubbleMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BUBBLE_VERTEX_SHADER,
        fragmentShader: BUBBLE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
      }),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(
    () => () => {
      sphereGeo.dispose();
      collarGeo.dispose();
      bubbleMat.dispose();
    },
    [sphereGeo, collarGeo, bubbleMat]
  );

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const store = useLabStore.getState();

    const clearNonce = (store as unknown as { clearVfxNonce?: number }).clearVfxNonce ?? 0;
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      for (let i = 0; i < MAX_BUBBLES; i++) {
        bubbles[i]!.alive = false;
      }
      inst.count = 0;
      inst.instanceMatrix.needsUpdate = true;
      if (collarRef.current) {
        collarRef.current.count = 0;
        collarRef.current.instanceMatrix.needsUpdate = true;
      }
      return;
    }

    const isMobile = Boolean((store as unknown as { mobileMode?: boolean }).mobileMode);
    const maxActive = isMobile ? MOBILE_MAX_BUBBLES : MAX_BUBBLES;
    const vessels = store.vessels;

    spawnAccumRef.current += dt;
    if (spawnAccumRef.current > 0.025) {
      spawnAccumRef.current = 0;

      // 1. Dense ultra-fine effervescence micro-bubble streams (0.5-1.3 mm) trailing behind activeReactiveOrigins
      const origins = transientSceneState.activeReactiveOrigins;
      for (let oi = 0; oi < origins.length; oi++) {
        const ro = origins[oi]!;
        const v = getVesselSnapshotOrLive(ro.vesselId);
        if (!v || v.shattered || v.volumeMl < 1) continue;
        for (let k = 0; k < 3; k++) {
          const b = bubbles[cursorRef.current % MAX_BUBBLES]!;
          cursorRef.current = (cursorRef.current + 1) % MAX_BUBBLES;
          b.alive = true;
          b.vesselId = v.id;
          b.radius = 0.0005 + Math.random() * 0.0008;
          b.speed = 0.055 + (b.radius / 0.0022) * (b.radius / 0.0022) * 0.2;
          b.phase = Math.random() * 6.283;
          b.localOffset.set(
            ro.x - v.position[0] + (Math.random() - 0.5) * ro.radius * 3.0,
            Math.max(0.01, ro.y - v.position[1] - Math.random() * 0.008),
            ro.z - v.position[2] + (Math.random() - 0.5) * ro.radius * 3.0
          );
        }
      }

      // 2. Effervescent submerged solidParticles (Zn/Mg/CaCO3 in acid)
      const solids = (store as unknown as {
        solidParticles?: Array<{
          vesselId: string;
          localPos: [number, number, number];
          remainingFrac: number;
          effervescent: boolean;
        }>;
      }).solidParticles;
      if (solids && solids.length > 0) {
        for (let si = 0; si < solids.length; si++) {
          const sp = solids[si]!;
          if (!sp.effervescent || sp.remainingFrac <= 0.04) continue;
          const sv = getVesselSnapshotOrLive(sp.vesselId);
          if (!sv || sv.shattered || sv.volumeMl < 2) continue;
          const sb = getBounds(sv.kind);
          const svScale = getVesselScale(sv.capacityMl);
          const fillF = THREE.MathUtils.clamp(sv.volumeMl / Math.max(sv.capacityMl, 1), 0.04, 0.96);
          const sTopY = THREE.MathUtils.lerp(sb.baseY, sb.maxY, fillF);
          const sSpanY = Math.max(0.02, sTopY - sb.baseY);
          const b = bubbles[cursorRef.current % MAX_BUBBLES]!;
          cursorRef.current = (cursorRef.current + 1) % MAX_BUBBLES;
          b.alive = true;
          b.vesselId = sv.id;
          b.radius = 0.001 + Math.random() * 0.0015;
          b.speed = 0.08 + (b.radius / 0.0025) * (b.radius / 0.0025) * 0.24;
          b.phase = Math.random() * 6.283;
          b.localOffset.set(
            (sp.localPos[0] + (Math.random() - 0.5) * 0.08) * sb.radius * svScale,
            (sb.baseY + Math.max(0.02, sp.localPos[1]) * sSpanY) * svScale,
            (sp.localPos[2] + (Math.random() - 0.5) * 0.08) * sb.radius * svScale
          );
        }
      }

      // 3. Hot bottom nucleation sites during boiling / gas-evolving reactions
      for (let i = 0; i < vessels.length; i++) {
        const v = getVesselSnapshotOrLive(vessels[i]!.id) ?? vessels[i]!;
        if (v.shattered || v.volumeMl < 2) continue;
        const isBoiling = v.temperatureK > 362;
        const hasGasRxn = v.smokeEmissions.length > 0 || v.foamExpansion > 0.02;
        const rateSum = Object.values(v.activeReactionRates).reduce((a, b) => a + b, 0);
        const intensity = isBoiling ? 1.0 : hasGasRxn ? 0.72 : rateSum > 0.003 ? 0.34 : 0;
        if (intensity <= 0) continue;

        const bounds = getBounds(v.kind);
        const vScale = getVesselScale(v.capacityMl);
        const count = Math.ceil(intensity * (isBoiling ? 3 : 2));
        for (let c = 0; c < count; c++) {
          const b = bubbles[cursorRef.current % MAX_BUBBLES]!;
          cursorRef.current = (cursorRef.current + 1) % MAX_BUBBLES;
          b.alive = true;
          b.vesselId = v.id;
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * bounds.radius * vScale;
          b.radius = (0.0012 + Math.random() * 0.0022) * (isBoiling ? 1.32 : 1.0);
          b.speed = (0.07 + (b.radius / 0.0025) * (b.radius / 0.0025) * 0.22) * (isBoiling ? 1.35 : 1.0);
          b.phase = Math.random() * 6.283;
          b.localOffset.set(Math.cos(a) * r, bounds.baseY * vScale, Math.sin(a) * r);
        }
      }
    }

    let visible = 0;
    for (let i = 0; i < MAX_BUBBLES; i++) {
      if (visible >= maxActive) break;
      const b = bubbles[i]!;
      if (!b.alive) continue;
      const v = getVesselSnapshotOrLive(b.vesselId);
      if (!v || v.shattered || v.volumeMl < 1) {
        b.alive = false;
        continue;
      }
      const bounds = getBounds(v.kind);
      const vScale = getVesselScale(v.capacityMl);
      const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
      const topY = THREE.MathUtils.lerp(bounds.baseY, bounds.maxY, fillFrac) * vScale;

      // Tangential swirl advection matching magnetic stir bar RPM
      if (v.stirRpm > 20) {
        const omega = Math.min(4.2, (v.stirRpm / 360) * 1.45) * dt;
        const ca = Math.cos(omega);
        const sa = Math.sin(omega);
        const nx = ca * b.localOffset.x - sa * b.localOffset.z;
        const nz = sa * b.localOffset.x + ca * b.localOffset.z;
        b.localOffset.x = nx;
        b.localOffset.z = nz;
      }

      b.localOffset.y += b.speed * dt;
      if (b.localOffset.y >= topY) {
        b.alive = false;
        continue;
      }

      const heightFrac = b.localOffset.y / Math.max(topY, 0.01);
      const popScale = heightFrac > 0.88 ? 1.0 + (heightFrac - 0.88) * 3.2 : 1.0;
      const wobbleX = Math.sin(t * 7.8 + b.phase + b.localOffset.y * 28.0) * 0.0022;
      const wobbleZ = Math.cos(t * 6.9 + b.phase + b.localOffset.y * 25.0) * 0.0022;
      // Follow live moving/tilting vessel transform so bubbles never float behind a dragged or pouring vessel!
      const liveTf = transientSceneState.vesselLiveTransforms.get(v.id);
      const vx = liveTf ? liveTf.x : v.position[0];
      const vy = liveTf ? liveTf.y : v.position[1];
      const vz = liveTf ? liveTf.z : v.position[2];
      const tiltZ = liveTf ? liveTf.tiltZ + liveTf.rotZ : 0;
      let lx = b.localOffset.x + wobbleX;
      let ly = b.localOffset.y;
      if (Math.abs(tiltZ) > 0.003) {
        const c = Math.cos(tiltZ);
        const s = Math.sin(tiltZ);
        const nx = lx * c - ly * s;
        const ny = lx * s + ly * c;
        lx = nx;
        ly = ny;
      }
      if (visible >= maxActive) break;
      const px = vx + lx;
      const py = vy + ly;
      const pz = vz + b.localOffset.z + wobbleZ;
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      const isLarge = b.radius > 0.0024;
      const sx = b.radius * popScale * (isLarge ? 1.09 : 1.0);
      const sy = b.radius * popScale * (isLarge ? 0.84 : 1.0);
      dummy.position.set(px, py, pz);
      dummy.scale.set(sx, sy, sx);
      dummy.updateMatrix();
      inst.setMatrixAt(visible++, dummy.matrix);
    }

    inst.count = visible;
    inst.instanceMatrix.needsUpdate = true;

    // Secondary refractive Fresnel micro-foam bubbles (NO opaque white polka-dots!):
    // Clustered organically around skittering reactive metal wakes + delicate capillary rim edge
    const collarInst = collarRef.current;
    if (collarInst) {
      const maxCollar = isMobile ? MOBILE_MAX_FOAM_COLLAR : MAX_FOAM_COLLAR;
      let cCount = 0;

      // Wake micro-foam around moving activeReactiveOrigins globules
      const wakeOrigins = transientSceneState.activeReactiveOrigins;
      for (let oi = 0; oi < wakeOrigins.length && cCount < maxCollar; oi++) {
        const ro = wakeOrigins[oi]!;
        const rv = getVesselSnapshotOrLive(ro.vesselId);
        if (!rv || rv.shattered || rv.volumeMl < 1) continue;
        for (let k = 0; k < 12 && cCount < maxCollar; k++) {
          const a = (k / 12) * Math.PI * 2 + Math.sin(t * 2.3 + k * 1.9 + oi) * 0.45;
          const dist = ro.radius * (0.9 + ((k * 37) % 10) * 0.22);
          const pop = 0.45 + 0.55 * Math.max(0, Math.sin(t * 6.5 + k * 2.7 + oi));
          const rad = (0.0007 + (k % 3) * 0.00045) * pop;
          dummy.position.set(ro.x + Math.cos(a) * dist, ro.y + 0.0008, ro.z + Math.sin(a) * dist);
          dummy.scale.set(rad, rad * 0.72, rad);
          dummy.updateMatrix();
          collarInst.setMatrixAt(cCount++, dummy.matrix);
        }
      }

      // Organic scattered surface micro-bubbles (ZERO rigid donut ring, ZERO opaque white dots!)
      for (let vi = 0; vi < vessels.length && cCount < maxCollar; vi++) {
        const v = getVesselSnapshotOrLive(vessels[vi]!.id) ?? vessels[vi]!;
        if (v.shattered || v.volumeMl < 2) continue;
        const isBoiling = v.temperatureK > 362;
        const hasGas = v.smokeEmissions.length > 0 || v.foamExpansion > 0.02;
        if (!isBoiling && !hasGas) continue;

        const bounds = getBounds(v.kind);
        const vScale = getVesselScale(v.capacityMl);
        const fillFrac = THREE.MathUtils.clamp(v.volumeMl / Math.max(v.capacityMl, 1), 0.04, 0.96);
        const topY = THREE.MathUtils.lerp(bounds.baseY, bounds.maxY, fillFrac) * vScale;
        const maxR = bounds.radius * vScale * 1.15;
        const perVessel = isBoiling ? 24 : 16;
        const swirl = v.stirRpm > 20 ? t * Math.min(2.2, v.stirRpm / 480) : 0;

        const liveTf = transientSceneState.vesselLiveTransforms.get(v.id);
        const baseX = liveTf ? liveTf.x : v.position[0];
        const baseY = liveTf ? liveTf.y : v.position[1];
        const baseZ = liveTf ? liveTf.z : v.position[2];
        const tiltZ = liveTf ? liveTf.tiltZ + liveTf.rotZ : 0;

        for (let k = 0; k < perVessel && cCount < maxCollar; k++) {
          // Golden-angle spiral + deterministic radial jitter across the ENTIRE liquid surface
          const h1 = ((Math.sin(k * 12.9898 + vi * 78.233) * 43758.5453) % 1 + 1) % 1;
          const h2 = ((Math.sin(k * 41.231 + vi * 19.19) * 19283.412) % 1 + 1) % 1;
          const angle = k * 2.39996 + swirl + Math.sin(t * 1.1 + k) * 0.18;
          const rJit = maxR * Math.sqrt(0.08 + h1 * 0.88);
          const pop = 0.35 + 0.65 * Math.max(0, Math.sin(t * (5.2 + h2 * 3.8) + k * 2.3));
          const rad = (0.0007 + h2 * 0.0012) * pop * Math.min(1.1, vScale);
          let lx = Math.cos(angle) * rJit;
          let ly = topY + 0.0012;
          if (Math.abs(tiltZ) > 0.003) {
            const c = Math.cos(tiltZ);
            const s = Math.sin(tiltZ);
            const nx = lx * c - ly * s;
            const ny = lx * s + ly * c;
            lx = nx;
            ly = ny;
          }
          dummy.position.set(
            baseX + lx,
            baseY + ly,
            baseZ + Math.sin(angle) * rJit
          );
          dummy.scale.set(rad * 1.05, rad * 0.68, rad * 1.05);
          dummy.updateMatrix();
          collarInst.setMatrixAt(cCount++, dummy.matrix);
        }
      }
      collarInst.count = cCount;
      collarInst.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group>
      <instancedMesh
        ref={meshRef}
        args={[sphereGeo, bubbleMat, MAX_BUBBLES]}
        frustumCulled={false}
        renderOrder={7}
      />
      <instancedMesh
        ref={collarRef}
        args={[collarGeo, bubbleMat, MAX_FOAM_COLLAR]}
        frustumCulled={false}
        renderOrder={7}
      />
    </group>
  );
}
