import * as THREE from 'three';

export const MAX_PLUMES = 8;

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  uniform float uTime;
  uniform float uStirSpeed;
  uniform float uConvection;
  uniform float uBoiling;
  uniform float uSplash;
  uniform float uLiquidMaxY;

  void main() {
    vec3 pos = position;

    float yNorm = clamp(pos.y / max(uLiquidMaxY, 0.001), 0.0, 1.0);
    float rDist = length(pos.xz);

    // Rotational vortex depression on top meniscus proportional to stir bar RPM
    if (yNorm > 0.86 && uStirSpeed > 0.01) {
      float vortexDepth = uStirSpeed * 0.018 * exp(-rDist * rDist * 360.0);
      float ripple = sin(rDist * 105.0 - uTime * 9.0) * 0.0008 * uStirSpeed;
      pos.y -= vortexDepth - ripple;
    }

    // Subtle concentric surface splash ripple when drops/solids enter
    if (yNorm > 0.87 && uSplash > 0.01) {
      float splashRing = sin(rDist * 165.0 - uTime * 22.0) * exp(-rDist * 28.0);
      pos.y += splashRing * 0.0028 * uSplash;
    }

    // Gentle thermal shimmer + vigorous boiling surface agitation
    if (yNorm > 0.87 && (uConvection > 0.05 || uBoiling > 0.01)) {
      float gentle = sin(pos.x * 70.0 + uTime * 7.0) * cos(pos.z * 68.0 - uTime * 6.2) * 0.0014 * uConvection;
      float boilA = sin(pos.x * 135.0 + uTime * 19.0) * cos(pos.z * 128.0 - uTime * 17.5);
      float boilB = sin(rDist * 180.0 - uTime * 23.0 + pos.x * 80.0) * 0.65;
      float boilAmp = (boilA + boilB) * 0.0048 * uBoiling;
      pos.y += gentle + boilAmp;
      // Radial pulsing on boiling rim
      pos.xz *= 1.0 + sin(pos.y * 90.0 + uTime * 21.0) * 0.012 * uBoiling;
    }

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
    // Bounded rigid spin + bounded time-independent helical twist
    // Eliminates infinite angular wind-up, concentric moiré rings, and zebra stripes at high RPM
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

    // Smooth organic fluid billows (zero harsh double-domain-warp vertical bands)
    float heatConv = uConvection + uBoiling * 0.75;
    vec3 adv = swirlCoord(pNorm, uTime, uStirSpeed, heatConv);
    float turbA = fbm(adv * 2.35 + vec3(0.0, uTime * (0.12 + heatConv * 0.1), 0.0));
    float turbB = fbm(adv * 3.8 + vec3(0.4, -uTime * 0.16, 0.7));
    float tendrilField = mix(turbA, turbB, 0.5);

    // Beer-Lambert optical depth tinting — never crush dark wet-lab colors below ~0.72
    float depthPath = mix(0.0, 1.0, 1.0 - yNorm);
    vec3 absorb = mix(vec3(1.0), 0.72 + 0.28 * uBaseColor, depthPath * clamp(uBaseOpacity * 0.85, 0.0, 1.0));
    vec3 col = uBaseColor * absorb;
    float alpha = uBaseOpacity;
    float matteMask = 0.0;

    // Immiscible phase layering (e.g., clear-straw hexane over aqueous CuSO4)
    if (uHasLayer > 0.5) {
      float interfaceWave = (tendrilField - 0.5) * (0.012 + uStirSpeed * 0.016 + uBoiling * 0.032);
      float topMask = smoothstep(uLayerSplit - 0.012, uLayerSplit + 0.016, yNorm + interfaceWave);
      col = mix(col, uLayerTopColor, topMask);
      alpha = mix(alpha, uLayerTopOpacity, topMask);
      float meniscusBand = exp(-pow(abs(yNorm + interfaceWave - uLayerSplit) * 42.0, 2.0));
      col += vec3(0.22, 0.25, 0.28) * meniscusBand * 0.06;
    }

    // Subtle realistic luminescence scaling by room lighting:
    // daylight (~0.0) -> 0.08x, dim (~0.55) -> 0.55x, uv_darkroom (1.0) -> 0.95x
    float lumScale = uLightingDim < 0.5
      ? mix(0.08, 0.55, uLightingDim * 2.0)
      : mix(0.55, 0.95, (uLightingDim - 0.5) * 2.0);
    vec3 emissiveAccum = uEmissiveGlow * uEmissiveIntensity * lumScale * (0.72 + 0.28 * turbB);

    // Up to 8 localized reaction plumes
    for (int i = 0; i < MAX_PLUMES; i++) {
      if (i >= uPlumeCount) break;
      vec3 origin = uPlumeOrigin[i];
      vec3 pColor = uPlumeColor[i];
      vec4 prm = uPlumeParams[i];
      float radius = max(prm.x, 0.05);
      float intensity = prm.y;
      float kind = prm.w;

      // Helical swirl & convection distortion so tendrils stretch realistically
      vec3 diff = pNorm - origin;
      float swirlWarp = (0.35 + uStirSpeed * 0.95);
      diff.x += (turbA - 0.5) * 0.58 * swirlWarp * min(radius * 1.4, 1.0);
      diff.z += (turbB - 0.5) * 0.58 * swirlWarp * min(radius * 1.4, 1.0);
      diff.y += (tendrilField - 0.5) * 0.32;

      float dist = length(diff);
      float w = 0.0;

      if (kind < 0.5) {
        // Titration diffusion tendrils (translucent wet-lab dye swirl)
        float core = 1.0 - smoothstep(radius * 0.14, radius * 1.06, dist);
        float ribbon = smoothstep(0.28, 0.78, tendrilField + core * 0.34);
        w = core * (0.4 + 0.72 * ribbon) * intensity;
        col = mix(col, pColor, clamp(w * 0.86, 0.0, 0.92));
        alpha = max(alpha, clamp(alpha + w * 0.32, 0.0, 0.9));
      } else if (kind < 1.5) {
        // Precipitate cloudburst: completely matte, turbid powdery suspension drifting down (reuses turbB!)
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
        vec3 starchColor = mix(vec3(0.043, 0.055, 0.125), pColor, 0.35); // realistic #0b0e20
        col = mix(col, starchColor, blendW);
        alpha = mix(alpha, 0.96, blendW);
        matteMask = max(matteMask, blendW);
      } else {
        // Chemiluminescence / UV Fluorescence Glow (subtle translucent blue, never neon white)
        float glowMask = (1.0 - smoothstep(0.0, radius * 1.32, dist)) * (0.55 + 0.5 * turbB);
        w = glowMask * intensity;
        col = mix(col, pColor, clamp(w * 0.42, 0.0, 0.65));
        emissiveAccum += pColor * w * lumScale * 0.52;
        alpha = max(alpha, clamp(alpha + w * 0.12, 0.0, 0.8));
      }
    }

    // Settled precipitate sediment floor (completely matte powdery solid)
    if (uSedimentHeight > 0.004) {
      float sedNoise = (noise3(pNorm * 14.0) - 0.5) * 0.032;
      float sedMask = 1.0 - smoothstep(uSedimentHeight - 0.022, uSedimentHeight + 0.03, yNorm + sedNoise);
      col = mix(col, uSedimentColor * (0.78 + 0.2 * tendrilField), sedMask * 0.96);
      alpha = mix(alpha, 0.98, sedMask);
      matteMask = max(matteMask, sedMask);
    }

    // Boiling internal foam & subtle rising bubble froth (matte white)
    if (uBoiling > 0.01) {
      float boilStreak = fbm(vec3(pNorm.x * 9.0, pNorm.y * 4.5 - uTime * 3.8, pNorm.z * 9.0));
      float froth = smoothstep(0.58, 0.86, boilStreak) * uBoiling;
      float topFoam = smoothstep(0.82, 0.99, yNorm) * smoothstep(0.35, 0.74, boilStreak) * uBoiling;
      float boilWhite = clamp(froth * 0.42 + topFoam * 0.74, 0.0, 0.84);
      col = mix(col, vec3(0.88, 0.9, 0.92), boilWhite);
      alpha = max(alpha, boilWhite * 0.72);
      matteMask = max(matteMask, boilWhite * 0.8);
    }

    // Frost crystal overlay when T < 273.15 K (matte crystalline ice)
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

    // Translucent wet-lab glass-liquid optical shading:
    // Clearer facing the camera, richer Beer-Lambert color near curved edges
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float edgeThickness = pow(max(1.0 - ndotv, 0.0), 1.8);
    float fresnel = pow(max(1.0 - ndotv, 0.0), 3.4);

    vec3 lightDir = normalize(vec3(0.45, 0.85, 0.55));
    vec3 H = normalize(lightDir + V);
    float spec = pow(max(dot(N, H), 0.0), 22.0);

    float glossSuppress = 1.0 - clamp(matteMask, 0.0, 1.0);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float sheenScale = mix(0.22, 1.0, clamp(luma * 2.5, 0.0, 1.0));
    vec3 sheenTint = mix(col * 1.35 + vec3(0.04), vec3(0.9, 0.92, 0.95), 0.35);

    // Subtle edge optical darkening for realistic liquid-in-glass depth
    vec3 edgeColor = mix(col, col * (0.8 + 0.2 * col), edgeThickness * 0.55 * glossSuppress);
    float ambientFactor = mix(1.0, 0.48, uLightingDim);
    float diffLight = 0.78 + 0.22 * max(dot(N, lightDir), 0.0);
    vec3 lit = edgeColor * (diffLight * ambientFactor + 0.08);
    lit += sheenTint * (fresnel * 0.026 * ambientFactor + spec * 0.02 * ambientFactor) * sheenScale * glossSuppress;
    lit += emissiveAccum;

    float topLip = smoothstep(0.945, 1.0, yNorm);
    lit += sheenTint * topLip * 0.024 * ambientFactor * sheenScale * glossSuppress;

    float opticalAlpha = mix(alpha * 0.88, min(0.96, alpha * 1.12), edgeThickness * glossSuppress);
    opticalAlpha = mix(opticalAlpha, alpha, matteMask);
    gl_FragColor = vec4(lit, clamp(opticalAlpha + fresnel * 0.03 * glossSuppress, 0.12, 0.98));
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
