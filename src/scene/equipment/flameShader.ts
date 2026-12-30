import * as THREE from 'three';

const FLAME_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uGasFlow;
  uniform float uClamped;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;
    // Organic upward lateral sway / curl strongest near the dancing flame tip
    float h = uv.y;
    float swayAmp = mix(0.008, 0.014, uGasFlow) * h * h * (1.0 - 0.35 * uClamped);
    pos.x += sin(uTime * 11.5 - h * 5.2) * swayAmp + cos(uTime * 19.0 - h * 8.4) * swayAmp * 0.45;
    pos.z += cos(uTime * 9.8 - h * 4.6) * swayAmp * 0.65;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FLAME_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uAirCollar;
  uniform float uGasFlow;
  uniform vec3 uSaltColor;
  uniform float uSaltMix;
  uniform float uClamped;
  uniform float uOpacityScale;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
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

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.12 + vec2(3.1, 7.4);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;

    // 3-octave upward-advected turbulent flow
    float speed = mix(2.8, 5.4, uAirCollar) * (0.75 + 0.45 * uGasFlow);
    vec2 flowUv = vec2(x * 1.9, y * 2.7 - uTime * speed);
    float turb = fbm(flowUv) - 0.5;
    float fineTurb = vnoise(vec2(x * 5.0, y * 7.2 - uTime * speed * 1.45)) - 0.5;

    // Smooth lateral sway increases with height
    float distCenter = x + (turb * 0.36 + fineTurb * 0.14) * pow(max(y, 0.0001), 0.72);

    // Classic laboratory flame teardrop envelope — wider near gauze impingement
    float baseBulb = sin(clamp(y * 3.2, 0.0, 1.5708));
    float oneMinusY = max(1.0 - y, 0.0001);
    float tipTaper = mix(pow(oneMinusY, 0.72), pow(oneMinusY, 0.34), uClamped);
    float widthBase = mix(0.62, 0.54, uAirCollar) * mix(1.0, 1.45, uClamped);
    float outerRadius = max(0.02, widthBase * (0.42 + 0.62 * baseBulb) * tipTaper);
    float radialOuter = abs(distCenter) / outerRadius;

    float outerShape = 1.0 - smoothstep(0.32, 1.04, radialOuter + max(0.0, -turb) * 0.22);
    float bottomFade = smoothstep(0.0, 0.09, y);
    float topFade = 1.0 - smoothstep(mix(0.72, 0.86, uClamped), 1.0, y - turb * 0.1);
    float outerMask = clamp(outerShape * bottomFade * topFade, 0.0, 1.0);

    // Roaring blue Bunsen flame: crisp electric-cyan inner combustion cone + sapphire-violet mantle
    float innerConeH = mix(0.42, 0.52, uGasFlow * 0.6);
    float innerY = clamp(y / innerConeH, 0.0001, 1.0);
    float innerRad = mix(0.34, 0.02, pow(innerY, 0.92));
    float innerDist = abs(distCenter * 0.9) / max(0.02, innerRad);
    float innerConeCore = (1.0 - smoothstep(0.35, 1.0, innerDist)) * (1.0 - smoothstep(0.84, 1.0, innerY)) * bottomFade;
    // Bright reaction-zone rim edge of the primary inner Bunsen cone (avoid pow of negative in GLSL ES!)
    float edgeArg = (innerDist - 0.78) * 5.2;
    float innerConeEdge = exp(-(edgeArg * edgeArg)) * (1.0 - smoothstep(0.8, 1.0, innerY)) * bottomFade;

    vec3 mantleBlue = mix(vec3(0.145, 0.388, 0.922), vec3(0.388, 0.4, 0.945), smoothstep(0.25, 0.85, y));
    vec3 coneCyan = vec3(0.22, 0.74, 0.973);
    vec3 coneWhiteCyan = vec3(0.878, 0.949, 0.996);
    // Tiny occasional ionized-amber flicker near turbulent roaring tip
    float tipIon = smoothstep(0.62, 0.95, y) * smoothstep(0.16, 0.42, turb) * (1.0 - uSaltMix * 0.85);
    vec3 blueCol = mantleBlue * 0.95;
    blueCol = mix(blueCol, coneCyan, clamp(innerConeCore * 0.9, 0.0, 1.0));
    blueCol += coneWhiteCyan * innerConeEdge * 0.85;
    blueCol = mix(blueCol, vec3(0.96, 0.58, 0.16), tipIon * 0.32);

    // Luminous yellow safety flame: pale blue radical base -> incandescent white-yellow core -> dancing orange-amber tips
    vec3 yellowBase = vec3(0.22, 0.56, 0.96);
    vec3 yellowCore = vec3(0.996, 0.976, 0.765);
    vec3 yellowMid = vec3(0.984, 0.749, 0.141);
    vec3 yellowTip = vec3(0.918, 0.345, 0.047);

    float coreMask = (1.0 - smoothstep(0.0, 0.62, radialOuter)) * smoothstep(0.08, 0.34, y) * (1.0 - smoothstep(0.45, 0.82, y));
    vec3 yellowCol = mix(yellowBase, yellowMid, smoothstep(0.03, 0.28, y));
    yellowCol = mix(yellowCol, yellowCore, coreMask * 0.82);
    yellowCol = mix(yellowCol, yellowTip, smoothstep(0.46, 0.9, y + turb * 0.18));

    // Blend seamlessly by air collar openness
    vec3 col = mix(yellowCol, blueCol, smoothstep(0.08, 0.88, uAirCollar));

    // Flame test emission spectrum tinting (Na, K, Cu, Sr, Ba, Ca, Li, Mg)
    if (uSaltMix > 0.01) {
      float saltZone = smoothstep(0.08, 0.35, y) * (1.0 - innerConeCore * 0.55);
      col = mix(col, uSaltColor * (0.95 + 0.45 * smoothstep(0.2, 0.6, y)), uSaltMix * saltZone * 0.9);
    }

    float flicker = 0.88 + 0.12 * sin(uTime * 23.0 + turb * 8.0);
    float blueAlpha = outerMask * 0.56 + (innerConeCore * 0.36 + innerConeEdge * 0.42) * uAirCollar;
    float yellowAlpha = outerMask * 0.72 + coreMask * 0.26;
    float alpha = mix(yellowAlpha, blueAlpha, uAirCollar) * flicker * uOpacityScale;
    // Gently soften alpha so 3 crossed additive planes never blow out to solid white
    alpha = clamp(alpha * 0.48, 0.0, 0.72);
    if (alpha < 0.008) discard;

    gl_FragColor = vec4(col * (0.9 + 0.35 * (1.0 - radialOuter)), alpha);
  }
`;

const GAUZE_SPREAD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GAUZE_SPREAD_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uAirCollar;
  uniform float uGasFlow;
  uniform vec3 uSaltColor;
  uniform float uSaltMix;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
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

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.06 + vec2(2.3, 5.7);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 0.99) discard;

    float angle = atan(p.y, p.x);
    float speed = mix(2.2, 4.2, uAirCollar);
    // Outward-licking turbulent flame tongues under the ceramic wire gauze
    float n = fbm(vec2(angle * 2.8, r * 4.5 - uTime * speed));
    float ringEdge = smoothstep(0.96, 0.14 + n * 0.34, r);
    float centerHot = exp(-r * r * 7.5);
    float tongues = smoothstep(0.28, 0.85, n + (1.0 - r) * 0.52);

    vec3 blueBase = mix(vec3(0.18, 0.48, 0.96), vec3(0.32, 0.8, 0.99), centerHot);
    vec3 yellowBase = mix(vec3(0.93, 0.38, 0.06), vec3(1.0, 0.92, 0.58), centerHot);
    vec3 col = mix(yellowBase, blueBase, uAirCollar);
    if (uSaltMix > 0.01) {
      col = mix(col, uSaltColor, uSaltMix * 0.82);
    }

    float flicker = 0.84 + 0.16 * sin(uTime * 21.0 + n * 7.0);
    float alpha = clamp((ringEdge * tongues * 0.55 + centerHot * 0.32) * (0.68 + 0.32 * uGasFlow) * flicker, 0.0, 0.62);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(col * 1.15, alpha);
  }
`;

export function createLabFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FLAME_VERTEX_SHADER,
    fragmentShader: FLAME_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uAirCollar: { value: 0.9 },
      uGasFlow: { value: 0.7 },
      uSaltColor: { value: new THREE.Color('#4f86f7') },
      uSaltMix: { value: 0 },
      uClamped: { value: 0 },
      uOpacityScale: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createGauzeSpreadFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: GAUZE_SPREAD_VERTEX_SHADER,
    fragmentShader: GAUZE_SPREAD_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uAirCollar: { value: 0.9 },
      uGasFlow: { value: 0.7 },
      uSaltColor: { value: new THREE.Color('#4f86f7') },
      uSaltMix: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
