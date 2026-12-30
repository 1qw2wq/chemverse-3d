import * as THREE from 'three';
import type { VesselKind } from '@/engine/types';

export interface VesselGeometrySpec {
  /** Outer vessel glass geometry (LatheGeometry around Y axis, base at y=0) */
  glassGeo: THREE.LatheGeometry;
  /** Maximum outer radius (m) for snapping / selection ring */
  outerRadius: number;
  /** Rim radius at top opening (m) */
  rimRadius: number;
  /** Total height (m) */
  height: number;
  /** Wall thickness (m) */
  wallThickness: number;
  /** Inner radius function r(y) for liquid profile & markings */
  innerRadiusAtY: (y: number) => number;
  /** Base Y offset where liquid begins */
  liquidBaseY: number;
  /** Max Y where liquid fills to 100% capacity */
  liquidMaxY: number;
  /** Optional cylinder/graduations range */
  labelRadius: number;
  labelYBottom: number;
  labelYTop: number;
}

function buildHollowLathe(
  outerPoints: Array<[number, number]>,
  wall: number,
  segments = 32
): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  pts.push(new THREE.Vector2(0.0005, 0));
  for (const [r, y] of outerPoints) {
    pts.push(new THREE.Vector2(Math.max(0.001, r), y));
  }
  const top = outerPoints[outerPoints.length - 1]!;
  const rimR = top[0];
  const rimY = top[1];
  pts.push(new THREE.Vector2(rimR + wall * 0.75, rimY + wall * 0.6));
  pts.push(new THREE.Vector2(rimR + wall * 0.45, rimY + wall * 1.45));
  pts.push(new THREE.Vector2(Math.max(0.002, rimR - wall * 0.9), rimY + wall * 1.2));

  for (let i = outerPoints.length - 1; i >= 0; i--) {
    const [r, y] = outerPoints[i]!;
    const innerR = Math.max(0.002, r - wall);
    const innerY = Math.max(wall * 1.8, y);
    pts.push(new THREE.Vector2(innerR, innerY));
  }
  pts.push(new THREE.Vector2(0.0005, wall * 1.8));

  const geo = new THREE.LatheGeometry(pts, segments);
  geo.computeVertexNormals();
  return geo;
}

export function buildLiquidGeometry(
  spec: VesselGeometrySpec,
  fillFraction: number,
  segments = 32
): THREE.LatheGeometry {
  const f = THREE.MathUtils.clamp(fillFraction, 0.04, 0.98);
  const topY = THREE.MathUtils.lerp(spec.liquidBaseY, spec.liquidMaxY, f);
  const steps = 12;
  const pts: THREE.Vector2[] = [];

  pts.push(new THREE.Vector2(0.0005, spec.liquidBaseY));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = THREE.MathUtils.lerp(spec.liquidBaseY, topY, t);
    const r = Math.max(0.002, spec.innerRadiusAtY(y) - 0.0012);
    pts.push(new THREE.Vector2(r, y));
  }
  // Concave capillary meniscus curve near top wall
  const topR = Math.max(0.002, spec.innerRadiusAtY(topY) - 0.0012);
  pts.push(new THREE.Vector2(topR * 0.96, topY + 0.0024));
  pts.push(new THREE.Vector2(topR * 0.85, topY + 0.0005));
  pts.push(new THREE.Vector2(topR * 0.52, topY - 0.0006));
  pts.push(new THREE.Vector2(0.0005, topY - 0.0009));

  const geo = new THREE.LatheGeometry(pts, segments);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Realistic visual scale multiplier by vessel capacityMl:
 * 50 mL ~0.69x, 100 mL ~0.82x, 250 mL ~1.00x, 500 mL ~1.16x, 1000 mL ~1.35x.
 */
export function getVesselScale(capacityMl: number): number {
  const safe = Math.max(10, capacityMl || 250);
  if (safe <= 250) {
    // 50 -> ~0.69, 100 -> ~0.82, 250 -> 1.00
    return THREE.MathUtils.clamp(Math.pow(safe / 250, 0.23), 0.6, 1.0);
  }
  // 500 -> ~1.16, 1000 -> ~1.35
  return THREE.MathUtils.clamp(Math.pow(safe / 250, 0.215), 1.0, 1.38);
}

export function buildVesselSpec(kind: VesselKind): VesselGeometrySpec {
  const wall = 0.0032;

  if (kind === 'erlenmeyer') {
    const height = 0.215;
    const outerPoints: Array<[number, number]> = [
      [0.068, 0.0],
      [0.078, 0.008],
      [0.082, 0.022],
      [0.079, 0.042],
      [0.066, 0.078],
      [0.049, 0.116],
      [0.032, 0.148],
      [0.025, 0.165],
      [0.0245, 0.205],
      [0.026, height],
    ];
    const innerRadiusAtY = (y: number) => {
      if (y <= 0.022) return 0.076 + Math.sin(THREE.MathUtils.clamp(y / 0.022, 0, 1) * 1.57) * 0.003;
      if (y <= 0.148) {
        const t = (y - 0.022) / (0.148 - 0.022);
        return THREE.MathUtils.lerp(0.079, 0.029, t);
      }
      return 0.0215;
    };
    return {
      glassGeo: buildHollowLathe(outerPoints, wall),
      outerRadius: 0.085,
      rimRadius: 0.026,
      height,
      wallThickness: wall,
      innerRadiusAtY,
      liquidBaseY: 0.007,
      liquidMaxY: 0.14,
      labelRadius: 0.068,
      labelYBottom: 0.03,
      labelYTop: 0.115,
    };
  }

  if (kind === 'round_bottom' || kind === 'pressure_flask') {
    const centerY = 0.095;
    const sphereR = kind === 'pressure_flask' ? 0.092 : 0.088;
    const outerPoints: Array<[number, number]> = [];
    outerPoints.push([0.024, 0.0]);
    for (let i = 0; i <= 18; i++) {
      const a = THREE.MathUtils.lerp(-Math.PI * 0.42, Math.PI * 0.34, i / 18);
      const r = Math.cos(a) * sphereR;
      const y = centerY + Math.sin(a) * sphereR;
      outerPoints.push([r, Math.max(0.002, y)]);
    }
    outerPoints.push([0.034, 0.174]);
    outerPoints.push([0.027, 0.188]);
    outerPoints.push([0.026, 0.24]);
    outerPoints.push([0.029, 0.248]);

    const w = kind === 'pressure_flask' ? 0.0048 : wall;
    const innerRadiusAtY = (y: number) => {
      if (y < 0.168) {
        const dy = y - centerY;
        const innerR = sphereR - w;
        const sq = Math.max(0.0001, innerR * innerR - dy * dy);
        return Math.sqrt(sq);
      }
      return 0.022;
    };

    return {
      glassGeo: buildHollowLathe(outerPoints, w),
      outerRadius: sphereR + 0.004,
      rimRadius: 0.028,
      height: 0.248,
      wallThickness: w,
      innerRadiusAtY,
      liquidBaseY: 0.012,
      liquidMaxY: 0.158,
      labelRadius: sphereR + 0.001,
      labelYBottom: 0.06,
      labelYTop: 0.135,
    };
  }

  if (kind === 'volumetric_flask') {
    const height = 0.265;
    const outerPoints: Array<[number, number]> = [
      [0.056, 0.0],
      [0.068, 0.012],
      [0.072, 0.034],
      [0.064, 0.072],
      [0.044, 0.105],
      [0.018, 0.13],
      [0.014, 0.155],
      [0.014, 0.255],
      [0.017, height],
    ];
    const innerRadiusAtY = (y: number) => {
      if (y <= 0.034) return 0.067;
      if (y <= 0.13) return THREE.MathUtils.lerp(0.067, 0.014, (y - 0.034) / 0.096);
      return 0.011;
    };
    return {
      glassGeo: buildHollowLathe(outerPoints, wall * 0.9),
      outerRadius: 0.074,
      rimRadius: 0.017,
      height,
      wallThickness: wall * 0.9,
      innerRadiusAtY,
      liquidBaseY: 0.008,
      liquidMaxY: 0.205,
      labelRadius: 0.058,
      labelYBottom: 0.032,
      labelYTop: 0.105,
    };
  }

  if (kind === 'separatory_funnel') {
    const height = 0.28;
    const outerPoints: Array<[number, number]> = [
      [0.012, 0.0],
      [0.012, 0.065],
      [0.022, 0.09],
      [0.058, 0.155],
      [0.066, 0.205],
      [0.055, 0.238],
      [0.024, 0.258],
      [0.026, height],
    ];
    const innerRadiusAtY = (y: number) => {
      if (y <= 0.065) return 0.009;
      if (y <= 0.205) return THREE.MathUtils.lerp(0.012, 0.062, (y - 0.065) / 0.14);
      if (y <= 0.258) return THREE.MathUtils.lerp(0.062, 0.021, (y - 0.205) / 0.053);
      return 0.021;
    };
    return {
      glassGeo: buildHollowLathe(outerPoints, wall * 0.9),
      outerRadius: 0.068,
      rimRadius: 0.026,
      height,
      wallThickness: wall * 0.9,
      innerRadiusAtY,
      liquidBaseY: 0.07,
      liquidMaxY: 0.228,
      labelRadius: 0.064,
      labelYBottom: 0.13,
      labelYTop: 0.22,
    };
  }

  if (kind === 'graduated_cylinder') {
    const height = 0.285;
    const outerPoints: Array<[number, number]> = [
      [0.052, 0.0],
      [0.052, 0.008],
      [0.038, 0.015],
      [0.029, 0.022],
      [0.029, 0.275],
      [0.032, height],
    ];
    const innerRadiusAtY = () => 0.0258;
    return {
      glassGeo: buildHollowLathe(outerPoints, wall * 0.9),
      outerRadius: 0.052,
      rimRadius: 0.031,
      height,
      wallThickness: wall * 0.9,
      innerRadiusAtY,
      liquidBaseY: 0.022,
      liquidMaxY: 0.258,
      labelRadius: 0.0298,
      labelYBottom: 0.035,
      labelYTop: 0.255,
    };
  }

  if (kind === 'burette') {
    const height = 0.42;
    const outerPoints: Array<[number, number]> = [
      [0.004, 0.0],
      [0.004, 0.035],
      [0.014, 0.055],
      [0.014, 0.41],
      [0.017, height],
    ];
    const innerRadiusAtY = (y: number) => (y < 0.04 ? 0.0028 : 0.0112);
    return {
      glassGeo: buildHollowLathe(outerPoints, 0.0024),
      outerRadius: 0.018,
      rimRadius: 0.017,
      height,
      wallThickness: 0.0024,
      innerRadiusAtY,
      liquidBaseY: 0.045,
      liquidMaxY: 0.395,
      labelRadius: 0.0146,
      labelYBottom: 0.06,
      labelYTop: 0.39,
    };
  }

  if (kind === 'smoke_chamber') {
    const height = 0.24;
    const radius = 0.095;
    const outerPoints: Array<[number, number]> = [
      [radius * 0.94, 0.0],
      [radius, 0.012],
      [radius, height - 0.01],
      [radius * 1.03, height],
    ];
    const innerRadiusAtY = () => radius - wall;
    return {
      glassGeo: buildHollowLathe(outerPoints, wall),
      outerRadius: radius * 1.04,
      rimRadius: radius * 1.02,
      height,
      wallThickness: wall,
      innerRadiusAtY,
      liquidBaseY: 0.008,
      liquidMaxY: height - 0.025,
      labelRadius: radius + 0.0008,
      labelYBottom: 0.03,
      labelYTop: height - 0.03,
    };
  }

  if (kind === 'test_tube') {
    const height = 0.19;
    const outerPoints: Array<[number, number]> = [
      [0.009, 0.0],
      [0.016, 0.006],
      [0.018, 0.018],
      [0.018, 0.184],
      [0.02, height],
    ];
    const innerRadiusAtY = (y: number) => (y < 0.018 ? 0.013 : 0.0152);
    return {
      glassGeo: buildHollowLathe(outerPoints, wall * 0.8),
      outerRadius: 0.02,
      rimRadius: 0.02,
      height,
      wallThickness: wall * 0.8,
      innerRadiusAtY,
      liquidBaseY: 0.008,
      liquidMaxY: 0.165,
      labelRadius: 0.0185,
      labelYBottom: 0.04,
      labelYTop: 0.14,
    };
  }

  // Default: Griffin low-form borosilicate beaker (250-400 mL)
  const height = 0.168;
  const radius = 0.068;
  const outerPoints: Array<[number, number]> = [
    [radius * 0.88, 0.0],
    [radius * 0.97, 0.006],
    [radius, 0.018],
    [radius, height - 0.008],
    [radius * 1.045, height],
  ];
  const innerRadiusAtY = (y: number) => (y < 0.016 ? radius * 0.9 - wall : radius - wall);

  return {
    glassGeo: buildHollowLathe(outerPoints, wall),
    outerRadius: radius * 1.05,
    rimRadius: radius * 1.03,
    height,
    wallThickness: wall,
    innerRadiusAtY,
    liquidBaseY: 0.007,
    liquidMaxY: height - 0.018,
    labelRadius: radius + 0.0008,
    labelYBottom: 0.024,
    labelYTop: height - 0.028,
  };
}

/**
 * Generates a crisp, unstretched transparent CanvasTexture with white/cyan enamel
 * volumetric markings mimicking real Pyrex / Duran borosilicate glassware.
 * Aspect ratio matches the front-facing curved cylinder arc (`thetaLength = 1.24`).
 */
export function createGraduationsTexture(
  kind: VesselKind,
  capacityMl: number,
  arcAspect = 0.78
): THREE.CanvasTexture {
  const width = 512;
  const clampedAspect = Math.max(0.28, Math.min(2.2, arcAspect));
  const height = Math.max(256, Math.min(1024, Math.round(width / clampedAspect)));
  const effectiveCanvasAspect = width / height;
  // Inverse horizontal stretch compensation so narrow cylinders/burettes display crisp 1:1 glyphs
  const rawCompX = effectiveCanvasAspect / Math.max(0.06, arcAspect);
  const compX = Math.max(1.0, Math.min(3.6, rawCompX));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    const stroke = 'rgba(235, 246, 255, 0.92)';
    ctx.strokeStyle = stroke;
    ctx.fillStyle = stroke;
    ctx.textBaseline = 'middle';

    const drawTextUnstretched = (
      txt: string,
      x: number,
      y: number,
      font: string,
      align: CanvasTextAlign,
      fill?: string
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(compX, 1);
      ctx.font = font;
      ctx.textAlign = align;
      if (fill) ctx.fillStyle = fill;
      ctx.fillText(txt, 0, 0);
      ctx.restore();
    };

    const isBurette = kind === 'burette';
    const isNarrow = isBurette || kind === 'graduated_cylinder' || kind === 'test_tube';
    const cx = width * (isBurette ? 0.34 : 0.44);
    const ticks = isBurette || kind === 'graduated_cylinder' ? 10 : 5;
    const majorHalfW = isNarrow ? Math.min(48, 22 * compX) : 58;
    const minorHalfW = majorHalfW * 0.58;
    const tickFontSize = isBurette ? 16 : isNarrow ? 24 : 36;
    const minorFontSize = isBurette ? 13 : isNarrow ? 19 : 26;

    for (let i = isBurette ? 0 : 1; i <= ticks; i++) {
      const frac = i / ticks;
      // Burette reads Class A top-down (0 at top -> capacityMl at bottom)
      const y = isBurette
        ? height * 0.08 + frac * (height * 0.78)
        : height - frac * (height * 0.78) - height * 0.14;
      const major = i % 2 === 0 || ticks <= 5;
      const halfW = major ? majorHalfW : minorHalfW;
      ctx.lineWidth = major ? (isNarrow ? 3.2 : 5) : (isNarrow ? 2 : 3);
      ctx.beginPath();
      ctx.moveTo(cx - halfW, y);
      ctx.lineTo(cx + halfW, y);
      ctx.stroke();

      const ml = Math.round(capacityMl * frac);
      const labelPad = isNarrow ? Math.max(8, 5 * compX) : 18;
      if (!isBurette || major) {
        drawTextUnstretched(
          `${ml}`,
          cx + halfW + labelPad,
          y,
          `700 ${major ? tickFontSize : minorFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`,
          'left',
          stroke
        );
      }
    }

    drawTextUnstretched(
      `${capacityMl} mL`,
      width * 0.5,
      height * (isBurette ? 0.92 : 0.9),
      `700 ${isBurette ? 19 : isNarrow ? 28 : 44}px system-ui, -apple-system, sans-serif`,
      'center',
      'rgba(224, 242, 254, 0.92)'
    );
    drawTextUnstretched(
      isBurette ? 'CLASS A · TD' : 'BORO 3.3',
      width * 0.5,
      height * (isBurette ? 0.96 : 0.955),
      `600 ${isBurette ? 12 : isNarrow ? 15 : 22}px ui-monospace, monospace`,
      'center',
      'rgba(186, 230, 253, 0.78)'
    );
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates procedural branching glass crack lines for high-pressure stress overlay.
 */
export function createGlassCrackTexture(size = 512): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const origins: Array<[number, number]> = [
      [size * 0.36, size * 0.44],
      [size * 0.74, size * 0.62],
    ];
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const drawBranch = (x: number, y: number, angle: number, len: number, width: number, depth: number) => {
      if (depth <= 0 || len < 10) return;
      const segs = 4;
      let cx = x;
      let cy = y;
      let a = angle;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let i = 0; i < segs; i++) {
        a += (rand() - 0.5) * 0.55;
        cx += Math.cos(a) * (len / segs);
        cy += Math.sin(a) * (len / segs);
        ctx.lineTo(cx, cy);
        if (rand() > 0.62 && depth > 1) {
          drawBranch(cx, cy, a + (rand() > 0.5 ? 0.6 : -0.6), len * 0.55, width * 0.65, depth - 1);
        }
      }
      ctx.strokeStyle = 'rgba(240, 249, 255, 0.92)';
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.48)';
      ctx.lineWidth = width * 2.2;
      ctx.stroke();
    };

    for (const [ox, oy] of origins) {
      const rays = 7;
      for (let i = 0; i < rays; i++) {
        const angle = (i / rays) * Math.PI * 2 + (rand() - 0.5) * 0.35;
        drawBranch(ox, oy, angle, size * (0.22 + rand() * 0.16), 2.1, 3);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates procedural dendritic ice/frost crystal overlay texture for T < 273.15K.
 */
export function createFrostTexture(size = 512): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    // Lower gradient frost fog
    const grad = ctx.createLinearGradient(0, size, 0, 0);
    grad.addColorStop(0.0, 'rgba(224, 242, 254, 0.72)');
    grad.addColorStop(0.45, 'rgba(186, 230, 253, 0.35)');
    grad.addColorStop(1.0, 'rgba(224, 242, 254, 0.06)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    let seed = 4242;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Tiny crystalline ferns crawling upward
    for (let i = 0; i < 65; i++) {
      const cx = rand() * size;
      const cy = size - Math.pow(rand(), 1.6) * size * 0.9;
      const r = 6 + rand() * 18;
      ctx.strokeStyle = `rgba(240, 249, 255, ${0.35 + rand() * 0.45})`;
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + rand() * 0.3;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
