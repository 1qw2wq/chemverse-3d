import * as THREE from 'three';

/**
 * Shared dynamic world-space parabolic tapered liquid pour stream used by BOTH:
 *   1) BorosilicateVessel (solution/solvent vessel-to-vessel pouring)
 *   2) ReagentDispenser3D (solvent & reagent bottle pouring)
 *
 * Ensures solutions and solvents pour with the EXACT same fluid arc, tapering,
 * surface ripple, optical translucency, and flow-rate-scaled thickness.
 */

export const POUR_STREAM_SEGS = 14;
export const POUR_STREAM_RADIAL = 8;

export function createDynamicPourStreamGeometry(): THREE.BufferGeometry {
  const ringVerts = POUR_STREAM_RADIAL + 1;
  const vertCount = (POUR_STREAM_SEGS + 1) * ringVerts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i < POUR_STREAM_SEGS; i++) {
    for (let j = 0; j < POUR_STREAM_RADIAL; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

export function flowRateToStreamRadius(flowRateMlPerSec: number): number {
  const clamped = THREE.MathUtils.clamp(flowRateMlPerSec, 0.5, 35);
  return THREE.MathUtils.lerp(0.0022, 0.0058, (clamped - 0.5) / 34.5);
}

export function flowRateToTiltAngle(flowRateMlPerSec: number, isStreaming: boolean): number {
  if (!isStreaming) return 0.22;
  const clamped = THREE.MathUtils.clamp(flowRateMlPerSec, 0.5, 35);
  return Number((0.28 + (clamped / 35) * 0.87).toFixed(3));
}

export function updateDynamicPourStreamGeometry(
  geo: THREE.BufferGeometry,
  lipX: number,
  lipY: number,
  lipZ: number,
  landX: number,
  landY: number,
  landZ: number,
  time: number,
  baseRadius: number
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const ringVerts = POUR_STREAM_RADIAL + 1;
  const safeLandY = Math.min(lipY - 0.015, landY);

  for (let i = 0; i <= POUR_STREAM_SEGS; i++) {
    const t = i / POUR_STREAM_SEGS;
    const cx = THREE.MathUtils.lerp(lipX, landX, Math.pow(t, 0.72));
    const cy = THREE.MathUtils.lerp(lipY, safeLandY, Math.pow(t, 1.55));
    const cz = THREE.MathUtils.lerp(lipZ, landZ, t);

    const ripple = 1 + Math.sin(t * 22.0 - time * 26.0) * 0.08;
    const rad = THREE.MathUtils.lerp(baseRadius, baseRadius * 0.56, t) * ripple;

    for (let j = 0; j <= POUR_STREAM_RADIAL; j++) {
      const angle = (j / POUR_STREAM_RADIAL) * Math.PI * 2;
      const idx = (i * ringVerts + j) * 3;
      arr[idx] = cx + Math.cos(angle) * rad;
      arr[idx + 1] = cy;
      arr[idx + 2] = cz + Math.sin(angle) * rad;
    }
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
}

export function applyPourStreamMaterial(
  mat: THREE.MeshPhysicalMaterial,
  colorHex: string,
  baseOpacity: number,
  flowRateMlPerSec: number
): void {
  const flowNorm = THREE.MathUtils.clamp((flowRateMlPerSec - 0.5) / 34.5, 0, 1);
  if (baseOpacity <= 0.3) {
    // Clear liquids & pure solvents (H2O, ethanol, acetone, hexane, HCl, NaOH): identical glassy laminar stream
    mat.color.set('#cde4f2');
    mat.opacity = THREE.MathUtils.lerp(0.28, 0.44, flowNorm);
  } else {
    mat.color.set(colorHex || '#1c7ca6');
    mat.opacity = THREE.MathUtils.clamp(baseOpacity * 0.85 + flowNorm * 0.12, 0.42, 0.82);
  }
  mat.roughness = 0.06;
  mat.clearcoat = 0.45;
  mat.clearcoatRoughness = 0.08;
}
