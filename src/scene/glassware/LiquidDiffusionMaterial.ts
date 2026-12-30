import * as THREE from 'three';

export const MAX_PLUMES = 8;

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying float vIsTop;
  varying vec2 vWaveGrad;

  uniform float uTime;
  uniform float uStirSpeed;
  uniform float uConvection;
  uniform float uBoiling;
  uniform float uSplash;
  uniform float uLiquidMaxY;
  uniform float uVesselRadius;

  void main() {
    vec3 pos = position;

    float yNorm = clamp(pos.y / max(uLiquidMaxY, 0.001), 0.0, 1.0);
    float rDist = length(pos.xz);
    float rNorm = clamp(rDist / max(uVesselRadius, 0.005), 0.0, 1.2);
    float isTop = smoothstep(0.91, 0.99, yNorm);
    vec2 waveGrad = vec2(0.0);

    // Concave capillary meniscus hugging the borosilicate wall + physical Rankine stir vortex
    if (isTop > 0.01) {
      float meniscusLift = 0.0026 * pow(clamp(rNorm, 0.0, 1.0), 4.0);
      float s = min(uStirSpeed, 2.0);
      float vortexExp = exp(-rNorm * rNorm * 5.2);
      float vortexDepth = 0.015 * s * vortexExp;
      // Analytic radial slope of vortex + meniscus for realistic top-surface normal tilting
      float drH = 0.015 * s * (10.4 * rNorm) * vortexExp + 0.0104 * pow(clamp(rNorm, 0.0, 1.0), 3.0);
      vec2 rDir = rDist > 0.0005 ? pos.xz / rDist : vec2(0.0);
      waveGrad += rDir * drH * 1.45;

      // Subtle concentric vortex capillary ripple
      float vortexRipple = sin(rDist * 96.0 - uTime * 8.5) * 0.00055 * min(s, 1.2);
      pos.y += (meniscusLift - vortexDepth + vortexRipple) * isTop;

      // Smooth radial edge taper so the outer meniscus contact ring NEVER breaks into jagged polygons!
      float edgeDamp = smoothstep(1.0, 0.72, rNorm);

      // Concentric surface splash ripple when drops/solids enter
      if (uSplash > 0.01) {
        float phase = rDist * 165.0 - uTime * 21.0;
        float env = exp(-rDist * 26.0) * edgeDamp;
        float splashRing = sin(phase) * env;
        pos.y += splashRing * 0.002 * uSplash * isTop;
        waveGrad += rDir * cos(phase) * env * 0.3 * uSplash;
      }

      // Thermal shimmer + organic boiling surface agitation (damped smoothly toward glass wall!)
      if (uConvection > 0.05 || uBoiling > 0.01) {
        float gx = cos(pos.x * 68.0 + uTime * 6.8) * cos(pos.z * 66.0 - uTime * 6.0);
        float gz = -sin(pos.x * 68.0 + uTime * 6.8) * sin(pos.z * 66.0 - uTime * 6.0);
        float gentle = sin(pos.x * 68.0 + uTime * 6.8) * cos(pos.z * 66.0 - uTime * 6.0) * 0.0009 * uConvection;
        float boilA = sin(pos.x * 96.0 + uTime * 15.0) * cos(pos.z * 92.0 - uTime * 13.5);
        float boilB = sin(rDist * 124.0 - uTime * 17.5 + pos.x * 58.0) * 0.45;
        pos.y += (gentle + (boilA + boilB) * 0.0022 * uBoiling) * edgeDamp * isTop;
        waveGrad += vec2(gx, gz) * (0.08 * uConvection + 0.34 * uBoiling) * edgeDamp;
      }
    }

    vIsTop = isTop;
    vWaveGrad = waveGrad;
    vLocalPos = pos;
    vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPosition.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPosition.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  #define MAX_PLUMES 8

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying float vIsTop;
  varying vec2 vWaveGrad;

  uniform float uTime;
  uniform vec3 uBaseColor;
  uniform float uBaseOpacity;
  uniform vec3 uEmissiveGlow;
  uniform float uEmissiveIntensity;
  uniform float uStirSpeed;
  uniform float uConvection;
  uniform float uBoiling;
  uniform float uFrost;
  uniform float uLiquidMinY;
  uniform float uLiquidMaxY;
  uniform float uVesselRadius;
  uniform float uSedimentHeight;
  uniform vec3 uSedimentColor;
  uniform float uHasLayer;
  uniform float uLayerSplit;
  uniform vec3 uLayerTopColor;
  uniform float uLayerTopOpacity;
  uniform float uLightingDim; // 0 = daylight, 0.55 = dim, 1.0 = uv_darkroom

  uniform int uPlumeCount;
  uniform vec3 uPlumeOrigin[MAX_PLUMES];
  uniform vec3 uPlumeColor[MAX_PLUMES];
  uniform vec4 uPlumeParams[MAX_PLUMES]; // x: radius, y: intensity, z: ageSec, w: kind (0=diff, 1=precip, 2=clock, 3=glow)

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);

    return mix(nxy0, nxy1, f.z);
  }

  float fbm(vec3 p) {
    float val = 0.0;
    float amp = 0.56;
    for (int i = 0; i < 3; i++) {
      val += amp * noise3(p);
      p = p * 2.08 + vec3(1.7, 9.2, 4.3);
      amp *= 0.48;
    }
    return val;
  }

  vec3 swirlCoord(vec3 pNorm, float time, float stir, float conv) {
    // Bounded rigid spin + bounded time-independent helical twist (ZERO moiré / zebra stripes!)
    float r = length(pNorm.xz);
    float s = min(stir, 1.5);
    float spin = mod(s * 1.45 * time, 6.2831853);
    float twist = (1.0 - smoothstep(0.0, 1.0, r)) * 0.55 * s + sin(pNorm.y * 3.1415926) * 0.35 * s;
    float angle = spin + twist;
    float ca = cos(angle);
    float sa = sin(angle);
    vec2 rotXZ = vec2(ca * pNorm.x - sa * pNorm.z, sa * pNorm.x + ca * pNorm.z);
    float yShift = pNorm.y - conv * time * 0.18;
    return vec3(rotXZ.x, yShift, rotXZ.y);
  }

  void main() {
    float spanY = max(uLiquidMaxY - uLiquidMinY, 0.001);
    float yNorm = clamp((vLocalPos.y - uLiquidMinY) / spanY, 0.0, 1.0);
    float rInv = 1.0 / max(uVesselRadius, 0.005);
    vec3 pNorm = vec3(vLocalPos.x * rInv, yNorm, vLocalPos.z * rInv);

    // Smooth silky organic fluid field
    float heatConv = uConvection + uBoiling * 0.72;
    vec3 adv = swirlCoord(pNorm, uTime, uStirSpeed, heatConv);
    float turbA = fbm(adv * 2.35 + vec3(0.0, uTime * (0.12 + heatConv * 0.09), 0.0));
    float turbB = fbm(adv * 3.8 + vec3(0.4, -uTime * 0.16, 0.7));
    float tendrilField = mix(turbA, turbB, 0.5);

    // View angle & physical cylinder chord optical depth
    vec3 Nbase = normalize(vNormalWorld);
    vec3 N = normalize(Nbase + vec3(-vWaveGrad.x, 0.0, -vWaveGrad.y) * vIsTop);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float edgePath = pow(max(1.0 - ndotv, 0.0), 1.35);

    // True Beer-Lambert optical absorption (crisp center, richer color along curved glass edges)
    vec3 absorb = max(vec3(1.0) - uBaseColor, vec3(0.02));
    float pathScale = (0.35 + 0.65 * edgePath) * clamp(uBaseOpacity * 0.85, 0.08, 0.95);
    vec3 beerTint = exp(-absorb * pathScale * 0.62);
    // Keep authentic dark solutions rich without crushing them to black
    vec3 col = mix(uBaseColor, uBaseColor * (0.72 + 0.28 * beerTint), 0.65);

    // Animated interior caustic shimmer near vessel floor for clear/translucent liquids
    float bottomBand = (1.0 - smoothstep(0.0, 0.28, yNorm)) * (1.0 - smoothstep(0.42, 0.88, uBaseOpacity));
    float cWave = sin(pNorm.x * 16.0 + uTime * 2.2 + turbA * 4.5) * cos(pNorm.z * 16.0 - uTime * 1.9 + turbB * 4.2);
    float caustic = pow(max(0.5 + 0.5 * cWave, 0.0), 3.0) * bottomBand * (0.2 * (1.0 - uLightingDim * 0.55));
    col += mix(uBaseColor * 1.4, vec3(0.95, 0.98, 1.0), 0.65) * caustic;

    float alpha = uBaseOpacity;
    float matteMask = 0.0;

    // Immiscible phase layering (e.g., clear-straw hexane over aqueous CuSO4)
    if (uHasLayer > 0.5) {
      float interfaceWave = (tendrilField - 0.5) * (0.012 + uStirSpeed * 0.016 + uBoiling * 0.032);
      float topMask = smoothstep(uLayerSplit - 0.012, uLayerSplit + 0.016, yNorm + interfaceWave);
      col = mix(col, uLayerTopColor, topMask);
      alpha = mix(alpha, uLayerTopOpacity, topMask);
      float meniscusBand = exp(-pow(abs(yNorm + interfaceWave - uLayerSplit) * 42.0, 2.0));
      col += vec3(0.24, 0.28, 0.32) * meniscusBand * 0.07;
    }

    // Subtle realistic luminescence scaling by room lighting
    float lumScale = uLightingDim < 0.5
      ? mix(0.08, 0.55, uLightingDim * 2.0)
      : mix(0.55, 0.95, (uLightingDim - 0.5) * 2.0);
    vec3 emissiveAccum = uEmissiveGlow * uEmissiveIntensity * lumScale * (0.74 + 0.26 * turbB);

    // Up to 8 localized reaction plumes (silky ink-in-water diffusion wisps)
    for (int i = 0; i < MAX_PLUMES; i++) {
      if (i >= uPlumeCount) break;
      vec3 origin = uPlumeOrigin[i];
      vec3 pColor = uPlumeColor[i];
      vec4 prm = uPlumeParams[i];
      float radius = max(prm.x, 0.05);
      float intensity = prm.y;
      float kind = prm.w;

      vec3 diff = pNorm - origin;
      float swirlWarp = (0.28 + min(uStirSpeed, 1.4) * 0.52);
      diff.x += (turbA - 0.5) * 0.48 * swirlWarp * min(radius * 1.25, 1.0);
      diff.z += (turbB - 0.5) * 0.48 * swirlWarp * min(radius * 1.25, 1.0);
      diff.y += (tendrilField - 0.5) * 0.26;

      float dist = length(diff);
      float w = 0.0;

      if (kind < 0.5) {
        // Silky curling ink-in-water titration & dye diffusion ribbons (ridge-curl contrast)
        float core = 1.0 - smoothstep(radius * 0.1, radius * 1.1, dist);
        float ridge = 1.0 - abs(tendrilField * 2.0 - 1.0);
        float ribbon = smoothstep(0.32, 0.86, mix(tendrilField, ridge, 0.52) + core * 0.34);
        w = core * (0.34 + 0.82 * ribbon) * intensity;
        col = mix(col, pColor, clamp(w * 0.88, 0.0, 0.94));
        alpha = max(alpha, clamp(alpha + w * 0.34, 0.0, 0.92));
      } else if (kind < 1.5) {
        // Matte turbid precipitate cloudburst drifting down
        float cloudNoise = mix(turbA, turbB, 0.62);
        float cloud = (1.0 - smoothstep(radius * 0.08, radius * 1.18, dist)) * smoothstep(0.24, 0.76, cloudNoise);
        w = cloud * intensity * 1.25;
        float blendW = clamp(w, 0.0, 0.96);
        col = mix(col, pColor * (0.88 + 0.16 * cloudNoise), blendW);
        alpha = max(alpha, clamp(alpha + w * 0.54, 0.0, 0.97));
        matteMask = max(matteMask, blendW);
      } else if (kind < 2.5) {
        // Iodine Clock propagating wave front: sharp dark matte blue-black starch-iodine complex (#0b0e20)
        float frontDist = dist - radius * 0.9;
        float inside = 1.0 - smoothstep(-0.05, 0.09, frontDist);
        w = inside * intensity;
        float blendW = clamp(w, 0.0, 0.99);
        vec3 starchColor = mix(vec3(0.043, 0.055, 0.125), pColor, 0.35);
        col = mix(col, starchColor, blendW);
        alpha = mix(alpha, 0.96, blendW);
        matteMask = max(matteMask, blendW);
      } else {
        // Chemiluminescence / UV Fluorescence Glow (subtle translucent blue)
        float glowMask = (1.0 - smoothstep(0.0, radius * 1.32, dist)) * (0.55 + 0.5 * turbB);
        w = glowMask * intensity;
        col = mix(col, pColor, clamp(w * 0.42, 0.0, 0.65));
        emissiveAccum += pColor * w * lumScale * 0.52;
        alpha = max(alpha, clamp(alpha + w * 0.12, 0.0, 0.8));
      }
    }

    // Settled precipitate sediment floor: uneven granular settling haze so suspended
    // golden platelets & crystals remain visible rather than hidden behind a flat opaque band.
    if (uSedimentHeight > 0.004) {
      float sedMound = (fbm(vec3(pNorm.x * 5.5, 0.2, pNorm.z * 5.5)) - 0.5) * 0.09;
      float sedGrain = noise3(pNorm * 26.0);
      float sedFine = noise3(pNorm * 52.0);
      float sedEdge = sedMound + (sedGrain - 0.5) * 0.035;
      float sedMask = 1.0 - smoothstep(uSedimentHeight * 0.35, uSedimentHeight * 0.96 + 0.035, yNorm + sedEdge);
      float denseBottom = 1.0 - smoothstep(0.0, uSedimentHeight * 0.55 + 0.015, yNorm + sedEdge * 0.5);
      float speckle = 0.72 + 0.22 * sedGrain + 0.14 * sedFine;
      vec3 sedCol = uSedimentColor * speckle * (0.85 + 0.18 * tendrilField);
      col = mix(col, sedCol, sedMask * 0.78);
      alpha = mix(alpha, mix(0.62, 0.88, denseBottom), sedMask * 0.86);
      matteMask = max(matteMask, sedMask * 0.72);
    }

    // Boiling froth (matte white)
    if (uBoiling > 0.01) {
      float boilStreak = fbm(vec3(pNorm.x * 8.0, pNorm.y * 4.2 - uTime * 3.4, pNorm.z * 8.0));
      float froth = smoothstep(0.6, 0.86, boilStreak) * uBoiling;
      float topFoam = smoothstep(0.84, 0.99, yNorm) * smoothstep(0.36, 0.74, boilStreak) * uBoiling;
      float boilWhite = clamp(froth * 0.36 + topFoam * 0.68, 0.0, 0.8);
      col = mix(col, vec3(0.88, 0.9, 0.92), boilWhite);
      alpha = max(alpha, boilWhite * 0.68);
      matteMask = max(matteMask, boilWhite * 0.8);
    }

    // Frost crystal overlay when T < 273.15 K
    if (uFrost > 0.01) {
      float crystal = fbm(pNorm * 10.5);
      float fineIce = noise3(pNorm * 28.0);
      float frostHeightMask = mix(1.0, 0.35, yNorm);
      float frostMask = clamp((smoothstep(0.28, 0.75, crystal + fineIce * 0.32) * frostHeightMask + smoothstep(0.88, 1.0, yNorm) * 0.5) * uFrost, 0.0, 0.88);
      vec3 iceCol = vec3(0.82, 0.87, 0.91);
      col = mix(col, iceCol, frostMask * 0.82);
      alpha = max(alpha, frostMask * 0.84);
      matteMask = max(matteMask, frostMask);
    }

    // Dual-light studio softbox reflections + wet refractive Fresnel sheen
    float fresnel = pow(max(1.0 - ndotv, 0.0), 3.8);
    vec3 L1 = normalize(vec3(0.42, 0.88, 0.48));
    vec3 L2 = normalize(vec3(-0.55, 0.78, -0.35));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float specSide = (pow(max(dot(N, H1), 0.0), 32.0) * 0.7 + pow(max(dot(N, H2), 0.0), 28.0) * 0.35) * (1.0 - vIsTop);
    float specTop = (pow(max(dot(N, H1), 0.0), 64.0) * 0.85 + pow(max(dot(N, H2), 0.0), 54.0) * 0.55) * vIsTop;

    float glossSuppress = 1.0 - clamp(matteMask, 0.0, 1.0);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float sheenScale = mix(0.32, 1.0, clamp(luma * 2.4, 0.0, 1.0));
    vec3 sheenTint = mix(col * 1.28 + vec3(0.06), vec3(0.95, 0.97, 1.0), 0.58);

    float ambientFactor = mix(1.0, 0.5, uLightingDim);
    float diffLight = 0.78 + 0.22 * max(dot(N, L1), 0.0);
    vec3 lit = col * (diffLight * ambientFactor + 0.08);
    lit += sheenTint * (fresnel * 0.065 * ambientFactor + specSide * 0.055 * ambientFactor + specTop * 0.42 * ambientFactor) * sheenScale * glossSuppress;
    lit += emissiveAccum;

    // Double-band refractive capillary meniscus contact line at top rim (yNorm in [0.94, 1.0])
    float tirDarkBand = exp(-pow((yNorm - 0.96) * 58.0, 2.0));
    float brightRim = exp(-pow((yNorm - 0.986) * 72.0, 2.0));
    lit *= mix(1.0, 0.72, tirDarkBand * 0.55 * glossSuppress);
    lit += vec3(0.94, 0.97, 1.0) * brightRim * 0.16 * ambientFactor * sheenScale * glossSuppress;

    // Physically translucent center, slightly deeper opacity along curved glass edges
    float opticalAlpha = mix(alpha * 0.82, min(0.96, alpha * 1.2), edgePath * glossSuppress);
    opticalAlpha = mix(opticalAlpha, alpha, matteMask);
    gl_FragColor = vec4(lit, clamp(opticalAlpha + fresnel * 0.055 * glossSuppress + specTop * 0.14 * glossSuppress, 0.12, 0.98));
  }
`;

export function createLiquidDiffusionMaterial(): THREE.ShaderMaterial {
  const originArr = Array.from({ length: MAX_PLUMES }, () => new THREE.Vector3(0, 0.5, 0));
  const colorArr = Array.from({ length: MAX_PLUMES }, () => new THREE.Color('#ffffff'));
  const paramsArr = Array.from({ length: MAX_PLUMES }, () => new THREE.Vector4(0.1, 0, 0, 0));

  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color('#cfe9f7') },
      uBaseOpacity: { value: 0.45 },
      uEmissiveGlow: { value: new THREE.Color('#000000') },
      uEmissiveIntensity: { value: 0.0 },
      uStirSpeed: { value: 0.0 },
      uConvection: { value: 0.0 },
      uBoiling: { value: 0.0 },
      uSplash: { value: 0.0 },
      uFrost: { value: 0.0 },
      uLiquidMinY: { value: 0.008 },
      uLiquidMaxY: { value: 0.12 },
      uVesselRadius: { value: 0.065 },
      uSedimentHeight: { value: 0.0 },
      uSedimentColor: { value: new THREE.Color('#eab308') },
      uHasLayer: { value: 0.0 },
      uLayerSplit: { value: 0.65 },
      uLayerTopColor: { value: new THREE.Color('#f59e0b') },
      uLayerTopOpacity: { value: 0.55 },
      uLightingDim: { value: 0.5 },
      uPlumeCount: { value: 0 },
      uPlumeOrigin: { value: originArr },
      uPlumeColor: { value: colorArr },
      uPlumeParams: { value: paramsArr },
    },
  });
}
