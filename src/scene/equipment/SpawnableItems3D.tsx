import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  BENCH_TOP_Y,
  FUME_HOOD_FLOOR_Y,
  useLabStore,
  type SpawnedBenchItem,
} from '@/store/labStore';
import {
  getBenchItemRadius,
  getEffectiveBalance,
  getEffectiveRingHeight,
  GRAB_DEADZONE_PX,
  GRAB_LIFT_Y,
  resolveLiveDragPosition,
  safeFocusCameraOnPoint,
  transientSceneState,
} from '../vfx/sceneBridge';

const DRAG_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BENCH_TOP_Y);

function phToStripColor(ph: number): string {
  const clamped = THREE.MathUtils.clamp(ph, 0, 14);
  if (clamped < 2.5) return '#a82a24';
  if (clamped < 4.5) return '#c45b1d';
  if (clamped < 6.0) return '#c29b22';
  if (clamped < 7.8) return '#5f8a3e';
  if (clamped < 9.5) return '#2f7a68';
  if (clamped < 11.5) return '#284c82';
  return '#4b2a70';
}

function estimateVesselAbsorbance(baseColorHex: string, opacity: number): number {
  const c = new THREE.Color(baseColorHex || '#e6eff5');
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const transmittance = THREE.MathUtils.clamp(1 - opacity * (1 - lum * 0.82), 0.04, 0.99);
  return Math.max(0.0, -Math.log10(transmittance));
}

function createInstrumentLcd(width = 256, height = 112) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

function createVacuumGaugeTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.46;
    ctx.fillStyle = '#edeae2';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.stroke();

    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.78 + (i / 10) * Math.PI * 1.44;
      const major = i % 2 === 0;
      const r0 = major ? r * 0.68 : r * 0.76;
      const r1 = r * 0.88;
      ctx.strokeStyle = i <= 3 ? '#b91c1c' : '#1e293b';
      ctx.lineWidth = major ? 2.5 : 1.3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.fillStyle = '#1e293b';
    ctx.font = '700 13px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('kPa', cx, cy + r * 0.48);
    ctx.font = '600 10px ui-monospace, monospace';
    ctx.fillStyle = '#475569';
    ctx.fillText('VAC', cx, cy - r * 0.25);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGasSyringeScaleTex(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 96);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let ml = 0; ml <= 100; ml += 5) {
      const x = 36 + (ml / 100) * 440;
      const major = ml % 20 === 0;
      ctx.lineWidth = major ? 3 : 1.6;
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x, major ? 44 : 30);
      ctx.stroke();
      if (major) {
        ctx.font = '700 20px ui-monospace, monospace';
        ctx.fillText(`${ml}`, x, 48);
      }
    }
    ctx.font = '600 14px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
    ctx.fillText('mL', 492, 48);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createBottleLabelTex(text: string, subline = 'LAB REAGENT'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ece8de';
    ctx.fillRect(0, 0, 256, 144);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 5;
    ctx.strokeRect(6, 6, 244, 132);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const short = text.length > 15 ? `${text.slice(0, 14)}…` : text;
    ctx.fillText(short, 128, 56);
    ctx.fillStyle = '#475569';
    ctx.font = '600 14px ui-monospace, monospace';
    ctx.fillText(subline, 128, 102);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Build sculpted per-model LatheGeometry / TubeGeometry assets, cleanly disposed on unmount */
function buildSculptedGeos(itemModel: string): Record<string, THREE.BufferGeometry> {
  const geos: Record<string, THREE.BufferGeometry> = {};
  switch (itemModel) {
    case 'crucible': {
      const cup: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.015, 0.0),
        new THREE.Vector2(0.018, 0.008),
        new THREE.Vector2(0.026, 0.041),
        new THREE.Vector2(0.0285, 0.045),
        new THREE.Vector2(0.0245, 0.045),
        new THREE.Vector2(0.0225, 0.041),
        new THREE.Vector2(0.0155, 0.008),
        new THREE.Vector2(0.0, 0.007),
      ];
      geos.cup = new THREE.LatheGeometry(cup, 24);
      const lid: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0055),
        new THREE.Vector2(0.018, 0.0045),
        new THREE.Vector2(0.0295, 0.0015),
        new THREE.Vector2(0.0295, -0.0015),
        new THREE.Vector2(0.023, -0.002),
        new THREE.Vector2(0.0, 0.0),
      ];
      geos.lid = new THREE.LatheGeometry(lid, 22);
      break;
    }
    case 'evaporating_dish': {
      const dish: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.022, 0.001),
        new THREE.Vector2(0.036, 0.007),
        new THREE.Vector2(0.048, 0.02),
        new THREE.Vector2(0.056, 0.032),
        new THREE.Vector2(0.052, 0.0325),
        new THREE.Vector2(0.044, 0.021),
        new THREE.Vector2(0.032, 0.01),
        new THREE.Vector2(0.018, 0.005),
        new THREE.Vector2(0.0, 0.0045),
      ];
      geos.dish = new THREE.LatheGeometry(dish, 24);
      break;
    }
    case 'mortar_pestle': {
      const mortar: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.036, 0.0),
        new THREE.Vector2(0.042, 0.01),
        new THREE.Vector2(0.054, 0.032),
        new THREE.Vector2(0.06, 0.054),
        new THREE.Vector2(0.052, 0.057),
        new THREE.Vector2(0.046, 0.052),
        new THREE.Vector2(0.038, 0.032),
        new THREE.Vector2(0.024, 0.019),
        new THREE.Vector2(0.0, 0.016),
      ];
      geos.mortar = new THREE.LatheGeometry(mortar, 24);
      const pestle: THREE.Vector2[] = [
        new THREE.Vector2(0.0, -0.052),
        new THREE.Vector2(0.013, -0.049),
        new THREE.Vector2(0.016, -0.034),
        new THREE.Vector2(0.011, -0.01),
        new THREE.Vector2(0.009, 0.028),
        new THREE.Vector2(0.012, 0.054),
        new THREE.Vector2(0.008, 0.062),
        new THREE.Vector2(0.0, 0.064),
      ];
      geos.pestle = new THREE.LatheGeometry(pestle, 18);
      break;
    }
    case 'buchner_funnel': {
      const flask: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.052, 0.0),
        new THREE.Vector2(0.054, 0.012),
        new THREE.Vector2(0.022, 0.068),
        new THREE.Vector2(0.021, 0.092),
        new THREE.Vector2(0.024, 0.096),
        new THREE.Vector2(0.019, 0.096),
        new THREE.Vector2(0.018, 0.068),
        new THREE.Vector2(0.05, 0.012),
        new THREE.Vector2(0.0, 0.005),
      ];
      geos.flask = new THREE.LatheGeometry(flask, 22);
      const funnel: THREE.Vector2[] = [
        new THREE.Vector2(0.008, 0.0),
        new THREE.Vector2(0.011, 0.0),
        new THREE.Vector2(0.014, 0.032),
        new THREE.Vector2(0.048, 0.056),
        new THREE.Vector2(0.05, 0.092),
        new THREE.Vector2(0.052, 0.095),
        new THREE.Vector2(0.045, 0.095),
        new THREE.Vector2(0.044, 0.06),
        new THREE.Vector2(0.012, 0.056),
        new THREE.Vector2(0.008, 0.032),
      ];
      geos.funnel = new THREE.LatheGeometry(funnel, 24);
      break;
    }
    case 'reagent_bottle': {
      const bottle: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.035, 0.0),
        new THREE.Vector2(0.039, 0.009),
        new THREE.Vector2(0.039, 0.098),
        new THREE.Vector2(0.032, 0.116),
        new THREE.Vector2(0.018, 0.128),
        new THREE.Vector2(0.018, 0.146),
        new THREE.Vector2(0.021, 0.15),
        new THREE.Vector2(0.0155, 0.15),
        new THREE.Vector2(0.0155, 0.126),
        new THREE.Vector2(0.036, 0.096),
        new THREE.Vector2(0.036, 0.007),
        new THREE.Vector2(0.0, 0.005),
      ];
      geos.bottle = new THREE.LatheGeometry(bottle, 22);
      break;
    }
    case 'wash_bottle': {
      const body: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.032, 0.0),
        new THREE.Vector2(0.036, 0.008),
        new THREE.Vector2(0.036, 0.114),
        new THREE.Vector2(0.026, 0.132),
        new THREE.Vector2(0.015, 0.14),
        new THREE.Vector2(0.015, 0.154),
        new THREE.Vector2(0.0, 0.154),
      ];
      geos.body = new THREE.LatheGeometry(body, 22);
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.152, 0),
        new THREE.Vector3(0.002, 0.184, 0),
        new THREE.Vector3(0.022, 0.204, 0),
        new THREE.Vector3(0.056, 0.194, 0),
        new THREE.Vector3(0.072, 0.172, 0),
      ]);
      geos.spout = new THREE.TubeGeometry(curve, 18, 0.0028, 8, false);
      break;
    }
    case 'crucible_tongs': {
      const armL = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.088, 0.008, -0.02),
        new THREE.Vector3(-0.042, 0.008, -0.012),
        new THREE.Vector3(-0.008, 0.008, 0.0),
        new THREE.Vector3(0.036, 0.008, 0.018),
        new THREE.Vector3(0.072, 0.008, 0.014),
        new THREE.Vector3(0.088, 0.008, 0.003),
      ]);
      const armR = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.088, 0.008, 0.02),
        new THREE.Vector3(-0.042, 0.008, 0.012),
        new THREE.Vector3(-0.008, 0.008, 0.0),
        new THREE.Vector3(0.036, 0.008, -0.018),
        new THREE.Vector3(0.072, 0.008, -0.014),
        new THREE.Vector3(0.088, 0.008, -0.003),
      ]);
      geos.armL = new THREE.TubeGeometry(armL, 18, 0.0024, 6, false);
      geos.armR = new THREE.TubeGeometry(armR, 18, 0.0024, 6, false);
      break;
    }
    case 'dropper_pipette': {
      const glass: THREE.Vector2[] = [
        new THREE.Vector2(0.0014, -0.078),
        new THREE.Vector2(0.0024, -0.056),
        new THREE.Vector2(0.0052, -0.032),
        new THREE.Vector2(0.0052, 0.044),
        new THREE.Vector2(0.0072, 0.048),
        new THREE.Vector2(0.0046, 0.05),
      ];
      geos.dropper = new THREE.LatheGeometry(glass, 16);
      break;
    }
    case 'condenser': {
      const hIn = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.04, 0.215, 0),
        new THREE.Vector3(0.072, 0.19, -0.015),
        new THREE.Vector3(0.068, 0.08, -0.028),
        new THREE.Vector3(0.048, 0.014, -0.032),
      ]);
      const hOut = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.002, 0.095, 0),
        new THREE.Vector3(0.028, 0.078, 0.018),
        new THREE.Vector3(0.045, 0.035, 0.022),
        new THREE.Vector3(0.058, 0.012, 0.018),
      ]);
      geos.hoseIn = new THREE.TubeGeometry(hIn, 16, 0.0032, 6, false);
      geos.hoseOut = new THREE.TubeGeometry(hOut, 16, 0.0032, 6, false);
      break;
    }
    case 'kipp_generator': {
      const kipp: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.056, 0.0),
        new THREE.Vector2(0.06, 0.012),
        new THREE.Vector2(0.054, 0.044),
        new THREE.Vector2(0.032, 0.068),
        new THREE.Vector2(0.048, 0.092),
        new THREE.Vector2(0.052, 0.114),
        new THREE.Vector2(0.042, 0.142),
        new THREE.Vector2(0.018, 0.16),
        new THREE.Vector2(0.042, 0.184),
        new THREE.Vector2(0.046, 0.21),
        new THREE.Vector2(0.036, 0.236),
        new THREE.Vector2(0.016, 0.248),
        new THREE.Vector2(0.016, 0.264),
        new THREE.Vector2(0.022, 0.27),
      ];
      geos.kipp = new THREE.LatheGeometry(kipp, 22);
      break;
    }
    case 'ice_bath': {
      const bucket: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.068, 0.0),
        new THREE.Vector2(0.082, 0.068),
        new THREE.Vector2(0.088, 0.072),
        new THREE.Vector2(0.074, 0.072),
        new THREE.Vector2(0.062, 0.008),
        new THREE.Vector2(0.0, 0.007),
      ];
      geos.bucket = new THREE.LatheGeometry(bucket, 24);
      break;
    }
    case 'vacuum_pump': {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.055, 0.068, 0.052),
        new THREE.Vector3(0.072, 0.052, 0.088),
        new THREE.Vector3(0.048, 0.018, 0.115),
        new THREE.Vector3(0.01, 0.012, 0.108),
      ]);
      geos.hose = new THREE.TubeGeometry(curve, 18, 0.0055, 8, false);
      break;
    }
    case 'distillation_rig': {
      const rec: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.036, 0.0),
        new THREE.Vector2(0.038, 0.008),
        new THREE.Vector2(0.014, 0.058),
        new THREE.Vector2(0.014, 0.082),
        new THREE.Vector2(0.016, 0.085),
      ];
      geos.receiving = new THREE.LatheGeometry(rec, 18);
      break;
    }
    case 'calorimeter_cup': {
      const sleeve: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.043, 0.0),
        new THREE.Vector2(0.055, 0.112),
        new THREE.Vector2(0.048, 0.114),
        new THREE.Vector2(0.038, 0.01),
        new THREE.Vector2(0.0, 0.009),
      ];
      geos.sleeve = new THREE.LatheGeometry(sleeve, 24);
      break;
    }
  }
  return geos;
}

const RACK_TUBE_COLORS = ['#1c7ca6', '#5c116e', '#d19b12', '#2f855a', '#7c1515', '#c41e68'];

interface BenchItemMeshProps {
  item: SpawnedBenchItem;
}

function BenchItemMesh({ item }: BenchItemMeshProps) {
  const { camera, raycaster, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const isSelected = useLabStore(
    (s) => (s as unknown as { selectedBenchItemId?: string | null }).selectedBenchItemId === item.id
  );
  const rootRef = useRef<THREE.Group>(null);
  const rotorRef = useRef<THREE.Group>(null);
  const pestleRef = useRef<THREE.Mesh>(null);
  const phStripTipRef = useRef<THREE.Mesh>(null);
  const syringePlungerRef = useRef<THREE.Group>(null);
  const vortexCupRef = useRef<THREE.Group>(null);
  const gaugeNeedleRef = useRef<THREE.Group>(null);
  const pumpBodyRef = useRef<THREE.Group>(null);
  const sampleMeshRef = useRef<THREE.Mesh>(null);
  const crucibleInnerRef = useRef<THREE.Mesh>(null);
  const condenserJacketRef = useRef<THREE.Mesh>(null);
  const calStirrerRef = useRef<THREE.Group>(null);
  const actionDropRef = useRef<THREE.Mesh>(null);
  const pipetteLiquidRef = useRef<THREE.Mesh>(null);
  const kippBubbleRefs = useRef<Array<THREE.Mesh | null>>([]);
  const toolAnimRef = useRef<THREE.Group>(null);

  const draggingRef = useRef(false);
  const pointerDownRef = useRef(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const movedRef = useRef(false);
  const dragOffsetRef = useRef(new THREE.Vector3());
  const hitPointRef = useRef(new THREE.Vector3());
  const dragTargetRef = useRef(new THREE.Vector3());
  const livePosRef = useRef(new THREE.Vector3(...item.position));
  const pulseRef = useRef(0);
  const lastDrawRef = useRef(-10);
  const needleAngleRef = useRef(-2.15);

  const modelGeos = useMemo(() => buildSculptedGeos(item.itemModel), [item.itemModel]);

  // Shared non-shiny realistic materials for this item (disposed on unmount)
  const mats = useMemo(
    () => ({
      porcelain: new THREE.MeshStandardMaterial({ color: '#e6e2d8', roughness: 0.72, metalness: 0.0 }),
      ceramicDark: new THREE.MeshStandardMaterial({ color: '#3b4149', roughness: 0.82, metalness: 0.05 }),
      frostedGlass: new THREE.MeshStandardMaterial({
        color: '#dde4eb',
        transparent: true,
        opacity: 0.68,
        roughness: 0.82,
        metalness: 0.0,
      }),
      steel: new THREE.MeshStandardMaterial({ color: '#9aa4b0', roughness: 0.4, metalness: 0.65 }),
      brass: new THREE.MeshStandardMaterial({ color: '#9c7e3b', roughness: 0.46, metalness: 0.58 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.16,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.18,
        clearcoatRoughness: 0.2,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      rubber: new THREE.MeshStandardMaterial({ color: '#272c34', roughness: 0.88, metalness: 0.0 }),
      wood: new THREE.MeshStandardMaterial({ color: '#7a5c42', roughness: 0.85, metalness: 0.0 }),
      ldpe: new THREE.MeshStandardMaterial({
        color: '#dde2e7',
        transparent: true,
        opacity: 0.74,
        roughness: 0.56,
        metalness: 0.0,
      }),
      ice: new THREE.MeshStandardMaterial({
        color: '#d8e6f0',
        transparent: true,
        opacity: 0.82,
        roughness: 0.42,
        metalness: 0.0,
      }),
      paper: new THREE.MeshStandardMaterial({ color: '#d8c98a', roughness: 0.94, metalness: 0.0 }),
      foamCup: new THREE.MeshStandardMaterial({ color: '#e9e7e0', roughness: 0.92, metalness: 0.0 }),
      pumpBlue: new THREE.MeshStandardMaterial({ color: '#335f7d', roughness: 0.64, metalness: 0.08 }),
      waterMatte: new THREE.MeshStandardMaterial({
        color: '#9db8c9',
        transparent: true,
        opacity: 0.62,
        roughness: 0.34,
        metalness: 0.0,
      }),
      mantleTeal: new THREE.MeshStandardMaterial({ color: '#2c4f5e', roughness: 0.62, metalness: 0.18 }),
      fiberglass: new THREE.MeshStandardMaterial({ color: '#d8d2c3', roughness: 0.94, metalness: 0.0 }),
      siliconeTube: new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        transparent: true,
        opacity: 0.72,
        roughness: 0.56,
        metalness: 0.0,
      }),
      mantleGlow: new THREE.MeshStandardMaterial({
        color: '#4b3b34',
        emissive: '#d9531e',
        emissiveIntensity: 0.0,
        roughness: 0.88,
        metalness: 0.0,
      }),
      ledStatus: new THREE.MeshStandardMaterial({
        color: '#334155',
        emissive: '#10b981',
        emissiveIntensity: 0.0,
        roughness: 0.4,
      }),
    }),
    []
  );

  const uvDisplay = useMemo(
    () => (item.itemModel === 'uv_vis_spec' ? createInstrumentLcd(256, 96) : null),
    [item.itemModel]
  );
  const waterBathDisplay = useMemo(
    () => ((item.itemModel as string) === 'water_bath' ? createInstrumentLcd(256, 96) : null),
    [item.itemModel]
  );
  const phDisplay = useMemo(
    () => ((item.itemModel as string) === 'ph_meter_console' ? createInstrumentLcd(256, 112) : null),
    [item.itemModel]
  );
  const condDisplay = useMemo(
    () => ((item.itemModel as string) === 'conductivity_meter' ? createInstrumentLcd(256, 112) : null),
    [item.itemModel]
  );
  const vacGaugeTex = useMemo(
    () => ((item.itemModel as string) === 'vacuum_pump' ? createVacuumGaugeTexture(128) : null),
    [item.itemModel]
  );
  const syringeScaleTex = useMemo(
    () => ((item.itemModel as string) === 'gas_syringe' ? createGasSyringeScaleTex() : null),
    [item.itemModel]
  );
  const bottleLabel = useMemo(
    () =>
      item.itemModel === 'reagent_bottle'
        ? createBottleLabelTex(item.name, 'LAB REAGENT')
        : item.itemModel === 'wash_bottle'
          ? createBottleLabelTex('DI H₂O', 'DISTILLED WATER')
          : null,
    [item.itemModel, item.name]
  );

  // Clean disposal of all procedural geometries, materials & textures on unmount
  useEffect(() => {
    return () => {
      Object.values(modelGeos).forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
      uvDisplay?.tex.dispose();
      waterBathDisplay?.tex.dispose();
      phDisplay?.tex.dispose();
      condDisplay?.tex.dispose();
      vacGaugeTex?.dispose();
      syringeScaleTex?.dispose();
      bottleLabel?.dispose();
    };
  }, [modelGeos, mats, uvDisplay, waterBathDisplay, phDisplay, condDisplay, vacGaugeTex, syringeScaleTex, bottleLabel]);

  // Global drag listeners with 6px deadzone, stand/balance/pipette snap, pointercancel & blur
  useEffect(() => {
    const dom = gl.domElement;
    const finish = (commit: boolean) => {
      const wasDown = pointerDownRef.current;
      const wasDragging = draggingRef.current;
      pointerDownRef.current = false;
      draggingRef.current = false;
      if (!wasDown && !wasDragging) return;
      transientSceneState.orbitLockedByDrag = false;
      dom.style.cursor = 'auto';
      if (!commit) return;
      if (movedRef.current) {
        const p = dragTargetRef.current;
        const st = useLabStore.getState();
        const stand = st.retortStand;
        const bal = getEffectiveBalance();
        const stExt = st as unknown as {
          mountBenchItemOnStand?: (id: string | null) => void;
          aspiratePipette?: (itemId: string, vesselId?: string) => void;
          dispensePipette?: (itemId: string, vesselId?: string) => void;
        };
        const isPipetteTool =
          item.itemModel === 'dropper_pipette' ||
          (item.itemModel as string) === 'pipette_pump';
        const nearVessel = isPipetteTool
          ? st.vessels.find(
              (v) => !v.shattered && Math.hypot(p.x - v.position[0], p.z - v.position[2]) <= 0.13
            )
          : undefined;
        if (nearVessel) {
          const live = st.benchItems.find((b) => b.id === item.id) as
            | (SpawnedBenchItem & { pipettePayload?: { volumeMl?: number } })
            | undefined;
          const loadedMl = live?.pipettePayload?.volumeMl ?? 0;
          if (loadedMl < 0.05) {
            stExt.aspiratePipette?.(item.id, nearVessel.id);
          } else {
            stExt.dispensePipette?.(item.id, nearVessel.id);
          }
          pulseRef.current = 1.0;
          st.moveBenchItem(item.id, [
            THREE.MathUtils.clamp(nearVessel.position[0] + 0.12, -1.2, 1.18),
            nearVessel.position[1] > BENCH_TOP_Y + 0.01 ? BENCH_TOP_Y : nearVessel.position[1],
            THREE.MathUtils.clamp(nearVessel.position[2] + 0.04, -0.4, 0.42),
          ]);
        } else if (stand.visible && Math.hypot(p.x - stand.position[0], p.z - stand.position[2]) <= 0.13) {
          st.moveBenchItem(item.id, [
            stand.position[0],
            stand.position[1] + getEffectiveRingHeight(),
            stand.position[2],
          ]);
          stExt.mountBenchItemOnStand?.(item.id);
        } else if (bal.enabled && Math.hypot(p.x - bal.position[0], p.z - bal.position[2]) <= 0.095) {
          st.moveBenchItem(item.id, [bal.position[0], BENCH_TOP_Y + 0.056, bal.position[2]]);
        } else {
          const surfaceY = p.x > 0.42 && p.z < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
          st.moveBenchItem(item.id, [p.x, surfaceY, p.z]);
        }
      } else {
        pulseRef.current = 1.0;
        useLabStore.getState().interactBenchItem(item.id);
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (!pointerDownRef.current) return;
      if (
        !movedRef.current &&
        Math.hypot(ev.clientX - dragStartRef.current.x, ev.clientY - dragStartRef.current.y) <
          GRAB_DEADZONE_PX
      ) {
        return;
      }
      if (!draggingRef.current) {
        movedRef.current = true;
        draggingRef.current = true;
        transientSceneState.orbitLockedByDrag = true;
        dom.style.cursor = 'grabbing';
      }
      const rect = dom.getBoundingClientRect();
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      if (raycaster.ray.intersectPlane(DRAG_PLANE, hitPointRef.current)) {
        const rawX = hitPointRef.current.x + dragOffsetRef.current.x;
        const rawZ = hitPointRef.current.z + dragOffsetRef.current.z;
        const res = resolveLiveDragPosition(
          item.id,
          rawX,
          rawZ,
          getBenchItemRadius(item.itemModel),
          useLabStore.getState().showGrid,
          false
        );
        dragTargetRef.current.set(res.position[0], res.position[1] + GRAB_LIFT_Y, res.position[2]);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      finish(false);
    };
  }, [camera, gl, item.id, item.itemModel, raycaster]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const liveStore = useLabStore.getState();
    const liveItem = liveStore.benchItems.find((b) => b.id === item.id) ?? item;

    if (rootRef.current) {
      if (draggingRef.current) {
        livePosRef.current.lerp(dragTargetRef.current, Math.min(1, dt * 18));
        rootRef.current.position.copy(livePosRef.current);
      } else {
        livePosRef.current.set(liveItem.position[0], liveItem.position[1], liveItem.position[2]);
        rootRef.current.position.copy(livePosRef.current);
        rootRef.current.rotation.set(liveItem.rotation[0], liveItem.rotation[1], liveItem.rotation[2]);
      }
    }

    // Subtle tactile click feedback pulse
    if (pulseRef.current > 0) {
      pulseRef.current = Math.max(0, pulseRef.current - dt * 3.5);
      if (rootRef.current) {
        const s = 1 + Math.sin(pulseRef.current * Math.PI) * 0.05;
        rootRef.current.scale.set(s, s, s);
      }
    } else if (rootRef.current) {
      rootRef.current.scale.set(1, 1, 1);
    }

    // Animated Centrifuge rotor
    if (item.itemModel === 'centrifuge' && rotorRef.current && liveItem.active) {
      rotorRef.current.rotation.y += 16 * dt;
    }

    // Live colored liquid column inside dropper_pipette & pipette_pump serological tube
    if (
      pipetteLiquidRef.current &&
      (item.itemModel === 'dropper_pipette' || (item.itemModel as string) === 'pipette_pump')
    ) {
      const payload = (
        liveItem as SpawnedBenchItem & {
          pipettePayload?: { volumeMl?: number; capacityMl?: number; colorHex?: string };
        }
      ).pipettePayload;
      const cap = Math.max(0.1, payload?.capacityMl ?? (item.itemModel === 'dropper_pipette' ? 3 : 10));
      const vol = Math.max(0, payload?.volumeMl ?? 0);
      const frac = THREE.MathUtils.clamp(vol / cap, 0, 1);
      pipetteLiquidRef.current.visible = frac > 0.02;
      if (frac > 0.02) {
        const mat = pipetteLiquidRef.current.material as THREE.MeshStandardMaterial;
        mat.color.set(payload?.colorHex || '#7dd3fc');
        if (item.itemModel === 'dropper_pipette') {
          pipetteLiquidRef.current.scale.set(1, frac, 1);
          pipetteLiquidRef.current.position.x = -0.072 + frac * 0.045;
        } else {
          const fullH = 0.145;
          pipetteLiquidRef.current.scale.set(1, frac, 1);
          pipetteLiquidRef.current.position.y = 0.024 + fullH * frac * 0.5;
        }
      }
    }

    // Subtle Mortar pestle bob when interacted
    if (item.itemModel === 'mortar_pestle' && pestleRef.current && pulseRef.current > 0) {
      pestleRef.current.rotation.z = 0.45 + Math.sin(pulseRef.current * Math.PI * 3) * 0.16;
    }

    // Live sampledColorHex synced onto petri_dish, evaporating_dish, buchner_funnel, reagent_bottle, uv_vis_spec, test_tube_rack
    if (sampleMeshRef.current && liveItem.sampledColorHex) {
      (sampleMeshRef.current.material as THREE.MeshStandardMaterial).color.set(
        liveItem.sampledColorHex
      );
    }

    // Crucible glowing inner ceramic when calcining / hot
    if (item.itemModel === 'crucible' && crucibleInnerRef.current) {
      const m = crucibleInnerRef.current.material as THREE.MeshStandardMaterial;
      const hotFrac =
        liveItem.numericValue !== undefined
          ? THREE.MathUtils.clamp((liveItem.numericValue - 180) / 800, 0, 1.3)
          : liveItem.active
            ? 1.0
            : 0.0;
      const glow = hotFrac > 0.05 ? hotFrac * (0.9 + Math.sin(t * 4.2) * 0.14) : 0.0;
      m.emissive.set('#ea580c');
      m.emissiveIntensity = THREE.MathUtils.lerp(m.emissiveIntensity, glow, Math.min(1, dt * 4));
    }

    // Condenser & Distillation Rig cool blue water-jacket sheen when active
    if (
      (item.itemModel === 'condenser' || (item.itemModel as string) === 'distillation_rig') &&
      condenserJacketRef.current
    ) {
      const m = condenserJacketRef.current.material as THREE.MeshStandardMaterial;
      m.emissive.set('#0ea5e9');
      m.emissiveIntensity = liveItem.active ? 0.35 + Math.sin(t * 3.0) * 0.08 : 0.0;
      m.opacity = liveItem.active ? 0.48 : 0.2;
    }

    // Kipp Generator rising CO2 bubbles inside middle glass bulb when active
    if ((item.itemModel as string) === 'kipp_generator') {
      for (let bi = 0; bi < 4; bi++) {
        const bMesh = kippBubbleRefs.current[bi];
        if (!bMesh) continue;
        bMesh.visible = liveItem.active;
        if (liveItem.active) {
          const bp = (t * 1.45 + bi * 0.25) % 1.0;
          bMesh.position.set(
            Math.sin(bi * 2.1 + t * 3.0) * 0.014,
            0.092 + bp * 0.056,
            Math.cos(bi * 1.7 + t * 2.5) * 0.014
          );
          const bs = 0.7 + Math.sin(bp * Math.PI) * 0.5;
          bMesh.scale.setScalar(bs);
        }
      }
    }

    // Click pulse animations across hand tools
    if (pulseRef.current > 0) {
      if (item.itemModel === 'wash_bottle' && toolAnimRef.current) {
        toolAnimRef.current.rotation.z = -Math.sin(pulseRef.current * Math.PI) * 0.24;
      }
      if (item.itemModel === 'dropper_pipette' && toolAnimRef.current) {
        toolAnimRef.current.position.y = Math.sin(pulseRef.current * Math.PI) * 0.025;
      }
      if ((item.itemModel as string) === 'pipette_pump' && toolAnimRef.current) {
        toolAnimRef.current.position.y = Math.sin(pulseRef.current * Math.PI) * 0.018;
      }
      if ((item.itemModel === 'stir_rod' || item.itemModel === 'spatula') && toolAnimRef.current) {
        toolAnimRef.current.rotation.y = Math.sin(pulseRef.current * Math.PI * 3) * 0.35;
      }
      if (item.itemModel === 'crucible_tongs' && toolAnimRef.current) {
        toolAnimRef.current.scale.set(1, 1, 1 - Math.sin(pulseRef.current * Math.PI) * 0.22);
      }
      if ((item.itemModel as string) === 'calorimeter_cup' && calStirrerRef.current) {
        calStirrerRef.current.position.y = Math.sin(pulseRef.current * Math.PI * 4) * 0.016;
      }
      if (actionDropRef.current) {
        const dp = 1 - pulseRef.current;
        actionDropRef.current.visible = dp > 0.05 && dp < 0.92;
        actionDropRef.current.position.y =
          item.itemModel === 'wash_bottle'
            ? 0.168 - dp * dp * 0.145
            : (item.itemModel as string) === 'pipette_pump'
              ? 0.032 - dp * dp * 0.024
              : 0.022 - dp * dp * 0.018;
      }
    } else {
      if (toolAnimRef.current) {
        toolAnimRef.current.rotation.set(0, 0, 0);
        toolAnimRef.current.position.set(0, 0, 0);
        toolAnimRef.current.scale.set(1, 1, 1);
      }
      if (calStirrerRef.current) calStirrerRef.current.position.y = 0;
      if (actionDropRef.current) actionDropRef.current.visible = false;
    }

    // Dynamic pH strip color sampled from selected vessel or item.sampledColorHex
    if (item.itemModel === 'ph_strip_pack' && phStripTipRef.current) {
      const sel = liveStore.vessels.find((v) => v.id === liveStore.selectedVesselId);
      const col = liveItem.sampledColorHex ?? (sel ? phToStripColor(sel.pH) : '#b8b18f');
      (phStripTipRef.current.material as THREE.MeshStandardMaterial).color.set(col);
    }

    // Live Gas Syringe sliding plunger proportional to collected gas volume (0..100 mL)
    if ((item.itemModel as string) === 'gas_syringe' && syringePlungerRef.current) {
      const volMl = THREE.MathUtils.clamp(liveItem.numericValue ?? (liveItem.active ? 42 : 0), 0, 100);
      const targetX = -0.068 + (volMl / 100) * 0.11;
      syringePlungerRef.current.position.x = THREE.MathUtils.lerp(
        syringePlungerRef.current.position.x,
        targetX,
        Math.min(1, dt * 6)
      );
    }

    // Live Water Bath digital temperature LCD
    if ((item.itemModel as string) === 'water_bath' && waterBathDisplay && t - lastDrawRef.current > 0.35) {
      lastDrawRef.current = t;
      const tempC = liveItem.numericValue ?? (liveItem.active ? 60.0 : 25.0);
      const ctx = waterBathDisplay.canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0f171a';
        ctx.fillRect(0, 0, 256, 96);
        ctx.strokeStyle = '#475b66';
        ctx.lineWidth = 3;
        ctx.strokeRect(2, 2, 252, 92);
        ctx.fillStyle = '#8fa9b8';
        ctx.font = '600 13px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('BATH TEMP', 14, 24);
        ctx.textAlign = 'right';
        ctx.fillText(liveItem.active ? 'HEAT' : 'IDLE', 240, 24);
        ctx.fillStyle = liveItem.active ? '#d18a52' : '#94a3b8';
        ctx.font = '700 36px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${tempC.toFixed(1)} °C`, 128, 66);
      }
      waterBathDisplay.tex.needsUpdate = true;
    }

    // Live Beer-Lambert absorbance LCD on UV-Vis Spectrophotometer
    if (item.itemModel === 'uv_vis_spec' && uvDisplay && t - lastDrawRef.current > 0.3) {
      lastDrawRef.current = t;
      const sel = liveStore.vessels.find((v) => v.id === liveStore.selectedVesselId);
      const abs =
        liveItem.numericValue !== undefined
          ? liveItem.numericValue
          : sel
            ? estimateVesselAbsorbance(sel.baseColorHex, sel.baseOpacity)
            : 0.02;
      const ctx = uvDisplay.canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0d1a16';
        ctx.fillRect(0, 0, 256, 96);
        ctx.strokeStyle = '#36584b';
        ctx.lineWidth = 3;
        ctx.strokeRect(2, 2, 252, 92);
        ctx.fillStyle = '#7bb89a';
        ctx.font = '600 13px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('ABS  540 nm', 14, 24);
        ctx.textAlign = 'right';
        ctx.fillText(liveItem.active ? 'READ' : 'STBY', 240, 24);
        ctx.fillStyle = '#9cd9bc';
        ctx.font = '700 38px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(abs.toFixed(3), 128, 66);
      }
      uvDisplay.tex.needsUpdate = true;
    }

    // Digital Benchtop pH Meter live LCD (pH + Nernstian mV)
    if ((item.itemModel as string) === 'ph_meter_console' && phDisplay) {
      mats.ledStatus.emissive.set(liveItem.active ? '#10b981' : '#334155');
      mats.ledStatus.emissiveIntensity = liveItem.active ? 1.15 : 0.0;
      if (t - lastDrawRef.current > 0.25) {
        lastDrawRef.current = t;
        const sel = liveStore.vessels.find((v) => v.id === liveStore.selectedVesselId);
        const phVal =
          liveItem.numericValue !== undefined && Number.isFinite(liveItem.numericValue)
            ? liveItem.numericValue
            : sel
              ? sel.pH
              : 7.0;
        const mV = 59.16 * (7.0 - phVal);
        const ctx = phDisplay.canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0c1c24';
          ctx.fillRect(0, 0, 256, 112);
          ctx.strokeStyle = '#2d6375';
          ctx.lineWidth = 3;
          ctx.strokeRect(2, 2, 252, 108);
          ctx.fillStyle = '#7dd3fc';
          ctx.font = '600 13px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('BENCHTOP pH', 14, 22);
          ctx.textAlign = 'right';
          ctx.fillStyle = liveItem.active ? '#4ade80' : '#94a3b8';
          ctx.fillText(liveItem.active ? 'MEAS' : 'STBY', 242, 22);
          ctx.fillStyle = '#e0f2fe';
          ctx.font = '700 42px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`${THREE.MathUtils.clamp(phVal, 0, 14).toFixed(2)}`, 14, 68);
          ctx.font = '600 18px ui-monospace, monospace';
          ctx.fillStyle = '#7dd3fc';
          ctx.fillText('pH', 132, 66);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#fbbf24';
          ctx.font = '600 15px ui-monospace, monospace';
          ctx.fillText(`${mV >= 0 ? '+' : ''}${mV.toFixed(1)} mV`, 242, 95);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#94a3b8';
          ctx.font = '500 13px ui-monospace, monospace';
          ctx.fillText(phVal < 6.5 ? 'ACIDIC' : phVal > 7.5 ? 'BASIC' : 'NEUTRAL', 14, 95);
        }
        phDisplay.tex.needsUpdate = true;
      }
    }

    // Vortex Mixer high-frequency orbital cup oscillation
    if ((item.itemModel as string) === 'vortex_mixer') {
      mats.ledStatus.emissive.set('#10b981');
      mats.ledStatus.emissiveIntensity = liveItem.active ? 1.35 : 0.12;
      if (vortexCupRef.current) {
        if (liveItem.active) {
          vortexCupRef.current.position.x = Math.cos(t * 58.0) * 0.0042;
          vortexCupRef.current.position.z = Math.sin(t * 58.0) * 0.0042;
          vortexCupRef.current.rotation.z = Math.sin(t * 58.0) * 0.045;
        } else {
          vortexCupRef.current.position.x = THREE.MathUtils.lerp(vortexCupRef.current.position.x, 0, dt * 12);
          vortexCupRef.current.position.z = THREE.MathUtils.lerp(vortexCupRef.current.position.z, 0, dt * 12);
          vortexCupRef.current.rotation.z = THREE.MathUtils.lerp(vortexCupRef.current.rotation.z, 0, dt * 12);
        }
      }
    }

    // Digital Conductivity / TDS Meter live LCD
    if ((item.itemModel as string) === 'conductivity_meter' && condDisplay) {
      mats.ledStatus.emissive.set(liveItem.active ? '#38bdf8' : '#334155');
      mats.ledStatus.emissiveIntensity = liveItem.active ? 1.15 : 0.0;
      if (t - lastDrawRef.current > 0.25) {
        lastDrawRef.current = t;
        const msCm =
          liveItem.numericValue !== undefined && Number.isFinite(liveItem.numericValue)
            ? Math.max(0, liveItem.numericValue)
            : 0.0;
        const statusUpper = (liveItem.statusText ?? '').toUpperCase();
        const elecClass = statusUpper.includes('STRONG')
          ? 'STRONG'
          : statusUpper.includes('WEAK')
            ? 'WEAK'
            : statusUpper.includes('NONE')
              ? 'NONE'
              : msCm >= 5.0
                ? 'STRONG'
                : msCm >= 0.15
                  ? 'WEAK'
                  : 'NONE';
        const ctx = condDisplay.canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0e1920';
          ctx.fillRect(0, 0, 256, 112);
          ctx.strokeStyle = '#335c73';
          ctx.lineWidth = 3;
          ctx.strokeRect(2, 2, 252, 108);
          ctx.fillStyle = '#93c5fd';
          ctx.font = '600 13px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('CONDUCTIVITY', 14, 22);
          ctx.textAlign = 'right';
          ctx.fillStyle =
            elecClass === 'STRONG' ? '#4ade80' : elecClass === 'WEAK' ? '#fbbf24' : '#94a3b8';
          ctx.fillText(elecClass, 242, 22);
          ctx.fillStyle = '#f0f9ff';
          ctx.font = '700 36px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText(msCm >= 100 ? msCm.toFixed(0) : msCm.toFixed(2), 14, 68);
          ctx.font = '600 15px ui-monospace, monospace';
          ctx.fillStyle = '#7dd3fc';
          ctx.fillText('mS/cm', 172, 66);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#94a3b8';
          ctx.font = '500 13px ui-monospace, monospace';
          ctx.fillText(`TDS ~${Math.round(msCm * 500)} ppm`, 14, 95);
        }
        condDisplay.tex.needsUpdate = true;
      }
    }

    // Reflux Heating Mantle subtle warm ceramic inner glow
    if ((item.itemModel as string) === 'heating_mantle') {
      const targetGlow = liveItem.active ? 0.85 + Math.sin(t * 3.8) * 0.14 : 0.0;
      mats.mantleGlow.emissiveIntensity = THREE.MathUtils.lerp(
        mats.mantleGlow.emissiveIntensity,
        targetGlow,
        Math.min(1, dt * 4)
      );
      mats.ledStatus.emissive.set('#f97316');
      mats.ledStatus.emissiveIntensity = liveItem.active ? 1.25 : 0.0;
    }

    // Diaphragm Vacuum Pump needle drop & gentle hum vibration
    if ((item.itemModel as string) === 'vacuum_pump') {
      mats.ledStatus.emissive.set('#10b981');
      mats.ledStatus.emissiveIntensity = liveItem.active ? 1.2 : 0.0;
      const targetAngle = liveItem.active ? 0.72 + Math.sin(t * 17.0) * 0.04 : -2.15;
      needleAngleRef.current = THREE.MathUtils.lerp(needleAngleRef.current, targetAngle, Math.min(1, dt * 3.2));
      if (gaugeNeedleRef.current) {
        gaugeNeedleRef.current.rotation.z = needleAngleRef.current;
      }
      if (pumpBodyRef.current) {
        pumpBodyRef.current.position.y = liveItem.active ? Math.sin(t * 52.0) * 0.0007 : 0;
      }
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useLabStore.getState() as unknown as {
      selectBenchItem?: (id: string | null) => void;
    };
    s.selectBenchItem?.(item.id);
    dragStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    movedRef.current = false;
    DRAG_PLANE.constant = -item.position[1];
    const hit = new THREE.Vector3();
    if (e.ray.intersectPlane(DRAG_PLANE, hit)) {
      pointerDownRef.current = true;
      dragOffsetRef.current.set(item.position[0] - hit.x, 0, item.position[2] - hit.z);
      dragTargetRef.current.set(...item.position);
      livePosRef.current.set(...item.position);
    }
  };

  const renderModel = () => {
    switch (item.itemModel) {
      case 'crucible':
        return (
          <group>
            {/* Hollow flared porcelain crucible cup (LatheGeometry) */}
            {modelGeos.cup && (
              <mesh geometry={modelGeos.cup} material={mats.porcelain} castShadow receiveShadow />
            )}
            {/* Glowing inner ceramic bottom when calcining / hot */}
            <mesh ref={crucibleInnerRef} position={[0, 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.017, 20]} />
              <meshStandardMaterial color="#3b4149" roughness={0.85} metalness={0.04} />
            </mesh>
            {/* Contoured porcelain lid resting ajar w/ ring knob */}
            <group position={[0.013, 0.047, 0]} rotation={[0, 0, -0.2]}>
              {modelGeos.lid && (
                <mesh geometry={modelGeos.lid} material={mats.porcelain} castShadow />
              )}
              <mesh position={[0, 0.009, 0]} material={mats.porcelain}>
                <torusGeometry args={[0.0046, 0.0016, 8, 16]} />
              </mesh>
            </group>
          </group>
        );

      case 'evaporating_dish':
        return (
          <group>
            {/* Shallow hemispherical porcelain bowl w/ flared rim */}
            {modelGeos.dish && (
              <mesh geometry={modelGeos.dish} material={mats.porcelain} castShadow receiveShadow />
            )}
            {/* Live translucent liquid/crystal residue layer */}
            <mesh ref={sampleMeshRef} position={[0, 0.019, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.042, 24]} />
              <meshStandardMaterial
                color={item.sampledColorHex || item.colorHex || '#d4d8dd'}
                transparent
                opacity={0.84}
                roughness={0.44}
              />
            </mesh>
            {/* Spout lip notch */}
            <mesh position={[0.052, 0.031, 0]} rotation={[0, 0, -0.35]} material={mats.porcelain}>
              <boxGeometry args={[0.01, 0.004, 0.012]} />
            </mesh>
          </group>
        );

      case 'petri_dish':
        return (
          <group>
            {/* Rimmed lower glass dish */}
            <mesh position={[0, 0.006, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.048, 0.047, 0.012, 28, 1, true]} />
            </mesh>
            <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.glass}>
              <circleGeometry args={[0.047, 28]} />
            </mesh>
            {/* Agar / sample layer tinted by sampledColorHex */}
            <mesh ref={sampleMeshRef} position={[0, 0.0045, 0]}>
              <cylinderGeometry args={[0.045, 0.045, 0.0055, 28]} />
              <meshStandardMaterial
                color={item.sampledColorHex || item.colorHex || '#d6cfa8'}
                transparent
                opacity={0.76}
                roughness={0.48}
              />
            </mesh>
            {/* Overhanging crystal-clear rimmed cover slightly ajar */}
            <group position={[0.007, 0.012, 0.003]}>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.051, 0.051, 0.01, 28, 1, true]} />
              </mesh>
              <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.glass}>
                <circleGeometry args={[0.051, 28]} />
              </mesh>
            </group>
          </group>
        );

      case 'buchner_funnel':
        return (
          <group>
            {/* Hollow borosilicate Erlenmeyer filter flask */}
            {modelGeos.flask && (
              <mesh geometry={modelGeos.flask} material={mats.glass} receiveShadow />
            )}
            {/* Vacuum sidearm barb */}
            <mesh position={[0.031, 0.072, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass}>
              <cylinderGeometry args={[0.0042, 0.0048, 0.024, 10]} />
            </mesh>
            {/* Ribbed black rubber adapter collar */}
            <mesh position={[0, 0.094, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.022, 0.027, 0.018, 20]} />
            </mesh>
            {/* Sculpted hollow porcelain Büchner funnel */}
            {modelGeos.funnel && (
              <group position={[0, 0.068, 0]}>
                <mesh geometry={modelGeos.funnel} material={mats.porcelain} castShadow />
              </group>
            )}
            {/* Perforated plate / precipitate filter cake disc (tracks sampledColorHex) */}
            <mesh ref={sampleMeshRef} position={[0, 0.13, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.043, 24]} />
              <meshStandardMaterial
                color={item.sampledColorHex || '#d8c98a'}
                roughness={0.94}
                metalness={0.0}
              />
            </mesh>
          </group>
        );

      case 'mortar_pestle':
        return (
          <group>
            {/* Thick concave stoneware mortar bowl (LatheGeometry) */}
            {modelGeos.mortar && (
              <mesh geometry={modelGeos.mortar} material={mats.porcelain} castShadow receiveShadow />
            )}
            {/* Multi-grain irregular powder mound (zero smooth sphere!) */}
            {[
              [0, 0.024, 0, 0.016],
              [-0.012, 0.022, 0.008, 0.011],
              [0.011, 0.021, -0.007, 0.012],
              [0.005, 0.028, 0.005, 0.009],
              [-0.008, 0.026, -0.009, 0.009],
              [0.009, 0.023, 0.01, 0.008],
            ].map(([px, py, pz, r], i) => (
              <mesh key={i} position={[px!, py!, pz!]} scale={[1.2, 0.65, 1.0]}>
                <dodecahedronGeometry args={[r!, 0]} />
                <meshStandardMaterial color={item.colorHex || '#d8d4c8'} roughness={0.94} />
              </mesh>
            ))}
            {/* Contoured flared lathe pestle */}
            {modelGeos.pestle && (
              <mesh
                ref={pestleRef}
                geometry={modelGeos.pestle}
                position={[0.016, 0.072, 0]}
                rotation={[0, 0, 0.45]}
                material={mats.porcelain}
                castShadow
              />
            )}
          </group>
        );

      case 'reagent_bottle':
        return (
          <group>
            {/* Contoured LatheGeometry glass bottle */}
            {modelGeos.bottle && (
              <mesh geometry={modelGeos.bottle} material={mats.glass} receiveShadow />
            )}
            {/* Colored interior solution (tracks live sampledColorHex) */}
            <mesh ref={sampleMeshRef} position={[0, 0.046, 0]}>
              <cylinderGeometry args={[0.035, 0.035, 0.08, 22]} />
              <meshStandardMaterial
                color={item.sampledColorHex || item.colorHex || '#7a5230'}
                transparent
                opacity={0.78}
                roughness={0.34}
              />
            </mesh>
            {/* Ribbed dark cap */}
            <mesh position={[0, 0.156, 0]} material={mats.ceramicDark} castShadow>
              <cylinderGeometry args={[0.021, 0.021, 0.024, 18]} />
            </mesh>
            {/* Curved cylindrical arc label hugging glass wall (zero sticking-out corners!) */}
            {bottleLabel && (
              <mesh position={[0, 0.056, 0]}>
                <cylinderGeometry args={[0.0398, 0.0398, 0.044, 20, 1, true, -0.78, 1.56]} />
                <meshStandardMaterial map={bottleLabel} roughness={0.9} side={THREE.FrontSide} />
              </mesh>
            )}
          </group>
        );

      case 'dropper_pipette':
        return (
          <group>
            {/* Concave ceramic rest block */}
            <mesh position={[0, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.125, 0.016, 0.038]} />
            </mesh>
            <group ref={toolAnimRef}>
              {/* Sculpted graduated Pasteur pipette (LatheGeometry) */}
              {modelGeos.dropper && (
                <mesh
                  geometry={modelGeos.dropper}
                  position={[0, 0.024, 0]}
                  rotation={[0, 0, Math.PI / 2]}
                  material={mats.glass}
                  castShadow
                />
              )}
              {/* Live colored interior liquid column */}
              <mesh
                ref={pipetteLiquidRef}
                position={[-0.045, 0.024, 0]}
                rotation={[0, 0, Math.PI / 2]}
                visible={false}
              >
                <cylinderGeometry args={[0.0036, 0.0016, 0.09, 10]} />
                <meshStandardMaterial color="#7dd3fc" transparent opacity={0.85} roughness={0.2} />
              </mesh>
              {/* Ribbed rubber squeeze bulb */}
              <mesh position={[0.064, 0.024, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.rubber} castShadow>
                <capsuleGeometry args={[0.0095, 0.024, 6, 12]} />
              </mesh>
            </group>
            <mesh ref={actionDropRef} position={[-0.08, 0.02, 0]} visible={false}>
              <sphereGeometry args={[0.0032, 8, 8]} />
              <meshStandardMaterial color="#7dd3fc" transparent opacity={0.82} roughness={0.18} />
            </mesh>
          </group>
        );

      case 'test_tube_rack':
        return (
          <group>
            <mesh position={[0, 0.008, 0]} material={mats.wood} castShadow receiveShadow>
              <boxGeometry args={[0.21, 0.016, 0.066]} />
            </mesh>
            <mesh position={[-0.095, 0.056, 0]} material={mats.wood} castShadow>
              <boxGeometry args={[0.012, 0.088, 0.058]} />
            </mesh>
            <mesh position={[0.095, 0.056, 0]} material={mats.wood} castShadow>
              <boxGeometry args={[0.012, 0.088, 0.058]} />
            </mesh>
            <mesh position={[0, 0.096, 0]} material={mats.wood} castShadow>
              <boxGeometry args={[0.21, 0.01, 0.062]} />
            </mesh>
            {RACK_TUBE_COLORS.map((col, idx) => {
              const x = -0.072 + idx * 0.0288;
              const tubeCol = idx === 0 && item.sampledColorHex ? item.sampledColorHex : col;
              return (
                <group key={idx} position={[x, 0.018, 0]}>
                  <mesh ref={idx === 0 ? sampleMeshRef : undefined} position={[0, 0.032, 0]}>
                    <cylinderGeometry args={[0.008, 0.008, 0.056, 14]} />
                    <meshStandardMaterial color={tubeCol} transparent opacity={0.76} roughness={0.34} />
                  </mesh>
                  <mesh position={[0, 0.068, 0]} material={mats.glass}>
                    <cylinderGeometry args={[0.0095, 0.0095, 0.128, 12]} />
                  </mesh>
                  <mesh position={[0, 0.132, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.glass}>
                    <torusGeometry args={[0.01, 0.0014, 6, 16]} />
                  </mesh>
                </group>
              );
            })}
          </group>
        );

      case 'condenser':
        return (
          <group>
            {/* Heavy base & upright stainless rod */}
            <mesh position={[-0.02, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.14, 0.016, 0.09]} />
            </mesh>
            <mesh position={[-0.052, 0.14, -0.012]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.0055, 0.0055, 0.26, 12]} />
            </mesh>
            {/* Bosshead & clamp arm firmly gripping Liebig jacket */}
            <mesh position={[-0.052, 0.155, -0.012]} material={mats.ceramicDark}>
              <boxGeometry args={[0.022, 0.022, 0.022]} />
            </mesh>
            <mesh position={[-0.018, 0.155, -0.006]} rotation={[0, -0.18, Math.PI / 2]} material={mats.steel}>
              <cylinderGeometry args={[0.0038, 0.0038, 0.072, 10]} />
            </mesh>
            <mesh position={[0.018, 0.155, 0]} rotation={[Math.PI / 2, 0, 0.52]} material={mats.pumpBlue}>
              <torusGeometry args={[0.02, 0.0032, 8, 18]} />
            </mesh>
            {/* Slanted Liebig water jacket w/ 24/40 frosted joints */}
            <group position={[0.018, 0.155, 0]} rotation={[0, 0, 0.52]}>
              <mesh ref={condenserJacketRef}>
                <cylinderGeometry args={[0.018, 0.018, 0.19, 16]} />
                <meshStandardMaterial color="#93c5fd" transparent opacity={0.2} roughness={0.2} depthWrite={false} />
              </mesh>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.007, 0.007, 0.26, 14]} />
              </mesh>
              <mesh position={[0, 0.118, 0]} material={mats.frostedGlass}>
                <cylinderGeometry args={[0.0095, 0.008, 0.024, 14]} />
              </mesh>
              <mesh position={[0, -0.118, 0]} material={mats.frostedGlass}>
                <cylinderGeometry args={[0.008, 0.0095, 0.024, 14]} />
              </mesh>
              <mesh position={[0.022, 0.068, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.brass}>
                <cylinderGeometry args={[0.0038, 0.0038, 0.022, 10]} />
              </mesh>
              <mesh position={[0.022, -0.068, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.brass}>
                <cylinderGeometry args={[0.0038, 0.0038, 0.022, 10]} />
              </mesh>
            </group>
            {/* Curved silicone coolant hoses attached to both barbs */}
            {modelGeos.hoseIn && <mesh geometry={modelGeos.hoseIn} material={mats.siliconeTube} />}
            {modelGeos.hoseOut && <mesh geometry={modelGeos.hoseOut} material={mats.siliconeTube} />}
          </group>
        );

      case 'ice_bath':
        return (
          <group>
            {/* Double-walled insulated ice bucket (LatheGeometry) */}
            {modelGeos.bucket && (
              <mesh geometry={modelGeos.bucket} material={mats.ceramicDark} castShadow receiveShadow />
            )}
            {/* Chilled water layer */}
            <mesh position={[0, 0.056, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.072, 24]} />
              <meshStandardMaterial color="#b4cbd8" transparent opacity={0.62} roughness={0.28} />
            </mesh>
            {/* Faceted crystalline ice shards */}
            {[
              [-0.032, -0.022, 0.25, 0.019],
              [0.018, -0.028, -0.4, 0.018],
              [0.036, 0.012, 0.65, 0.017],
              [-0.026, 0.026, 1.1, 0.018],
              [0.004, 0.012, 0.12, 0.021],
              [-0.042, 0.002, -0.2, 0.016],
              [0.024, -0.008, 0.88, 0.015],
            ].map(([x, z, ry, r], i) => (
              <mesh
                key={i}
                position={[x!, 0.06, z!]}
                rotation={[0.2 * ((i % 3) - 1), ry!, 0.18]}
                scale={[1.15, 0.78, 0.95]}
                material={mats.ice}
                castShadow
              >
                <dodecahedronGeometry args={[r!, 0]} />
              </mesh>
            ))}
          </group>
        );

      case 'centrifuge':
        return (
          <group>
            {/* Chamfered cylindrical base housing */}
            <mesh position={[0, 0.054, 0]} material={mats.porcelain} castShadow receiveShadow>
              <cylinderGeometry args={[0.086, 0.095, 0.108, 28]} />
            </mesh>
            <mesh position={[0, 0.028, 0.082]} rotation={[-0.25, 0, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.092, 0.036, 0.018]} />
            </mesh>
            <mesh position={[0.024, 0.028, 0.093]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.01, 0.01, 0.01, 16]} />
            </mesh>
            <mesh position={[0, 0.109, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.ceramicDark}>
              <circleGeometry args={[0.072, 24]} />
            </mesh>
            {/* Spinning rotor with 6 angled micro-tubes + colored caps */}
            <group ref={rotorRef} position={[0, 0.116, 0]}>
              <mesh material={mats.steel}>
                <cylinderGeometry args={[0.018, 0.022, 0.016, 16]} />
              </mesh>
              {RACK_TUBE_COLORS.map((capCol, k) => {
                const a = (k / 6) * Math.PI * 2;
                return (
                  <group
                    key={k}
                    position={[Math.cos(a) * 0.044, 0.005, Math.sin(a) * 0.044]}
                    rotation={[Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55]}
                  >
                    <mesh material={mats.ldpe}>
                      <cylinderGeometry args={[0.0068, 0.0046, 0.032, 10]} />
                    </mesh>
                    <mesh position={[0, 0.017, 0]}>
                      <cylinderGeometry args={[0.0076, 0.0076, 0.005, 10]} />
                      <meshStandardMaterial color={capCol} roughness={0.5} />
                    </mesh>
                  </group>
                );
              })}
            </group>
            {/* Hinged translucent polycarbonate dome lid w/ latch tab */}
            <mesh position={[0, 0.126, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.076, 0.08, 0.018, 24]} />
            </mesh>
            <mesh position={[0, 0.118, 0.078]} material={mats.pumpBlue}>
              <boxGeometry args={[0.022, 0.01, 0.01]} />
            </mesh>
          </group>
        );

      case 'uv_vis_spec':
        return (
          <group>
            <mesh position={[0, 0.052, 0]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.19, 0.104, 0.145]} />
            </mesh>
            {/* Recessed dark cuvette sample well showing colored cuvette */}
            <mesh position={[-0.048, 0.105, -0.008]} material={mats.ceramicDark}>
              <boxGeometry args={[0.068, 0.01, 0.078]} />
            </mesh>
            <mesh ref={sampleMeshRef} position={[-0.048, 0.124, -0.008]}>
              <boxGeometry args={[0.016, 0.038, 0.016]} />
              <meshStandardMaterial
                color={item.sampledColorHex || '#1c7ca6'}
                transparent
                opacity={0.82}
                roughness={0.22}
              />
            </mesh>
            {/* Live Beer-Lambert absorbance LCD */}
            {uvDisplay && (
              <mesh position={[0.038, 0.066, 0.0735]}>
                <planeGeometry args={[0.092, 0.036]} />
                <meshBasicMaterial map={uvDisplay.tex} />
              </mesh>
            )}
            {[-0.06, -0.03, 0.0].map((bx, i) => (
              <mesh key={i} position={[bx, 0.03, 0.074]} material={mats.steel}>
                <boxGeometry args={[0.018, 0.012, 0.006]} />
              </mesh>
            ))}
          </group>
        );

      case 'wash_bottle':
        return (
          <group>
            <group ref={toolAnimRef}>
              {modelGeos.body && (
                <mesh geometry={modelGeos.body} material={mats.ldpe} castShadow receiveShadow />
              )}
              {/* Internal DI water column */}
              <mesh position={[0, 0.046, 0]}>
                <cylinderGeometry args={[0.031, 0.031, 0.082, 20]} />
                <meshStandardMaterial color="#b9d4e6" transparent opacity={0.48} roughness={0.28} />
              </mesh>
              {/* Ribbed blue screw cap */}
              <mesh position={[0, 0.15, 0]}>
                <cylinderGeometry args={[0.0185, 0.0185, 0.018, 18]} />
                <meshStandardMaterial color="#36628a" roughness={0.58} />
              </mesh>
              {/* Curved TubeGeometry swan-neck dispensing spout */}
              {modelGeos.spout && <mesh geometry={modelGeos.spout} material={mats.ldpe} />}
              {/* Curved DI H2O label band */}
              {bottleLabel && (
                <mesh position={[0, 0.064, 0]}>
                  <cylinderGeometry args={[0.0368, 0.0368, 0.04, 20, 1, true, -0.78, 1.56]} />
                  <meshStandardMaterial map={bottleLabel} roughness={0.9} side={THREE.FrontSide} />
                </mesh>
              )}
            </group>
            <mesh ref={actionDropRef} position={[0.072, 0.168, 0]} visible={false}>
              <sphereGeometry args={[0.0035, 8, 8]} />
              <meshStandardMaterial color="#bae6fd" transparent opacity={0.82} roughness={0.18} />
            </mesh>
          </group>
        );

      case 'ph_strip_pack':
        return (
          <group>
            <mesh position={[0, 0.032, 0]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.068, 0.064, 0.024]} />
            </mesh>
            {['#a82a24', '#c45b1d', '#c29b22', '#5f8a3e', '#284c82', '#4b2a70'].map((c, i) => (
              <mesh key={i} position={[-0.022 + i * 0.0088, 0.032, 0.0126]}>
                <planeGeometry args={[0.0075, 0.028]} />
                <meshStandardMaterial color={c} roughness={0.85} />
              </mesh>
            ))}
            <mesh ref={phStripTipRef} position={[0, 0.072, 0]} rotation={[0.12, 0, 0]}>
              <boxGeometry args={[0.012, 0.038, 0.0018]} />
              <meshStandardMaterial color="#c29b22" roughness={0.94} />
            </mesh>
          </group>
        );

      case 'spatula':
        return (
          <group ref={toolAnimRef}>
            {/* Knurled stainless center handle */}
            <mesh position={[0, 0.006, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.ceramicDark} castShadow>
              <cylinderGeometry args={[0.004, 0.004, 0.056, 12]} />
            </mesh>
            <mesh position={[0, 0.006, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.0026, 0.0026, 0.165, 10]} />
            </mesh>
            {/* Tapered flat blade */}
            <mesh position={[-0.088, 0.005, 0]} material={mats.steel} castShadow>
              <boxGeometry args={[0.034, 0.0018, 0.011]} />
            </mesh>
            {/* Curved micro-scoop end */}
            <mesh position={[0.088, 0.0065, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.006, 0.005, 0.026, 10, 1, true, 0, Math.PI]} />
            </mesh>
          </group>
        );

      case 'stir_rod':
        return (
          <group ref={toolAnimRef}>
            <mesh position={[0, 0.006, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass} castShadow>
              <capsuleGeometry args={[0.0045, 0.17, 6, 12]} />
            </mesh>
          </group>
        );

      case 'crucible_tongs':
        return (
          <group ref={toolAnimRef}>
            {/* Bowed steel pincer arms (TubeGeometry) */}
            {modelGeos.armL && <mesh geometry={modelGeos.armL} material={mats.steel} castShadow />}
            {modelGeos.armR && <mesh geometry={modelGeos.armR} material={mats.steel} castShadow />}
            {/* Brass pivot rivet */}
            <mesh position={[-0.008, 0.008, 0]} material={mats.brass}>
              <cylinderGeometry args={[0.0052, 0.0052, 0.009, 12]} />
            </mesh>
            {/* Ergonomic finger rings */}
            <mesh position={[-0.094, 0.008, -0.02]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <torusGeometry args={[0.013, 0.0024, 8, 18]} />
            </mesh>
            <mesh position={[-0.094, 0.008, 0.02]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <torusGeometry args={[0.013, 0.0024, 8, 18]} />
            </mesh>
          </group>
        );

      case 'calorimeter_cup' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Double-walled insulated foam sleeve (LatheGeometry) */}
            {modelGeos.sleeve && (
              <mesh geometry={modelGeos.sleeve} material={mats.foamCup} castShadow receiveShadow />
            )}
            {/* Stepped dark insulated lid */}
            <mesh position={[0, 0.114, 0]} material={mats.ceramicDark} castShadow>
              <cylinderGeometry args={[0.056, 0.056, 0.009, 28]} />
            </mesh>
            <mesh position={[0, 0.121, 0]} material={mats.ceramicDark}>
              <cylinderGeometry args={[0.044, 0.048, 0.006, 24]} />
            </mesh>
            {/* Graduated thermometer stem w/ crimson alcohol column */}
            <mesh position={[-0.016, 0.168, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.0032, 0.0032, 0.098, 10]} />
            </mesh>
            <mesh position={[-0.016, 0.156, 0]}>
              <cylinderGeometry args={[0.0014, 0.0014, 0.068, 8]} />
              <meshStandardMaterial color="#a82a24" roughness={0.5} />
            </mesh>
            {/* Bobbing wire loop stirrer */}
            <group ref={calStirrerRef}>
              <mesh position={[0.018, 0.15, 0]} material={mats.steel}>
                <cylinderGeometry args={[0.002, 0.002, 0.062, 8]} />
              </mesh>
              <mesh position={[0.018, 0.183, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.rubber}>
                <cylinderGeometry args={[0.0046, 0.0046, 0.024, 10]} />
              </mesh>
            </group>
          </group>
        );

      case 'gas_syringe' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Support cradle stand w/ dual stainless clamps */}
            <mesh position={[0, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.2, 0.016, 0.072]} />
            </mesh>
            <mesh position={[-0.052, 0.036, 0]} material={mats.steel}>
              <boxGeometry args={[0.012, 0.048, 0.046]} />
            </mesh>
            <mesh position={[0.024, 0.036, 0]} material={mats.steel}>
              <boxGeometry args={[0.012, 0.048, 0.046]} />
            </mesh>
            {/* Horizontal graduated borosilicate syringe barrel */}
            <mesh position={[-0.012, 0.062, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass} castShadow>
              <cylinderGeometry args={[0.018, 0.018, 0.15, 22]} />
            </mesh>
            {/* Printed 0-100 mL graduation CanvasTexture arc along front of barrel */}
            {syringeScaleTex && (
              <mesh position={[-0.012, 0.062, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.0186, 0.0186, 0.135, 20, 1, true, -0.75, 1.5]} />
                <meshBasicMaterial map={syringeScaleTex} transparent opacity={0.92} depthWrite={false} side={THREE.FrontSide} />
              </mesh>
            )}
            {/* Luer-lock brass gas barb */}
            <mesh position={[-0.096, 0.062, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.brass}>
              <cylinderGeometry args={[0.0036, 0.006, 0.024, 12]} />
            </mesh>
            {/* Sliding plunger assembly */}
            <group ref={syringePlungerRef} position={[-0.068, 0.062, 0]}>
              <mesh rotation={[0, 0, Math.PI / 2]} material={mats.rubber}>
                <cylinderGeometry args={[0.016, 0.016, 0.012, 20]} />
              </mesh>
              <mesh position={[0.064, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.porcelain}>
                <cylinderGeometry args={[0.0055, 0.0055, 0.125, 12]} />
              </mesh>
              <mesh position={[0.128, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.porcelain}>
                <cylinderGeometry args={[0.02, 0.02, 0.008, 18]} />
              </mesh>
            </group>
          </group>
        );

      case 'water_bath' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            <mesh position={[0, 0.042, 0]} material={mats.steel} castShadow receiveShadow>
              <boxGeometry args={[0.2, 0.084, 0.155]} />
            </mesh>
            <mesh position={[0, 0.085, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.204, 0.006, 0.159]} />
            </mesh>
            <mesh position={[0, 0.078, -0.01]} rotation={[-Math.PI / 2, 0, 0]} material={mats.waterMatte}>
              <planeGeometry args={[0.172, 0.115]} />
            </mesh>
            {waterBathDisplay && (
              <mesh position={[0, 0.036, 0.079]}>
                <planeGeometry args={[0.088, 0.032]} />
                <meshBasicMaterial map={waterBathDisplay.tex} />
              </mesh>
            )}
          </group>
        );

      case 'distillation_rig' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Heavy retort base & upright steel rod */}
            <mesh position={[-0.02, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.26, 0.016, 0.12]} />
            </mesh>
            <mesh position={[-0.068, 0.175, -0.032]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.006, 0.006, 0.33, 12]} />
            </mesh>
            {/* Bosshead clamp arm #1 gripping Vigreux column */}
            <mesh position={[-0.068, 0.135, -0.032]} material={mats.ceramicDark}>
              <boxGeometry args={[0.022, 0.022, 0.022]} />
            </mesh>
            <mesh position={[-0.068, 0.135, -0.012]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.0038, 0.0038, 0.042, 8]} />
            </mesh>
            <mesh position={[-0.068, 0.135, 0.01]} rotation={[Math.PI / 2, 0, 0]} material={mats.pumpBlue}>
              <torusGeometry args={[0.014, 0.0028, 6, 16]} />
            </mesh>
            {/* Bosshead clamp arm #2 gripping slanted Liebig condenser */}
            <mesh position={[-0.068, 0.215, -0.032]} material={mats.ceramicDark}>
              <boxGeometry args={[0.022, 0.022, 0.022]} />
            </mesh>
            <mesh position={[-0.022, 0.205, -0.012]} rotation={[0.2, 0.38, Math.PI / 2 - 0.18]} material={mats.steel}>
              <cylinderGeometry args={[0.0038, 0.0038, 0.1, 8]} />
            </mesh>
            <mesh position={[0.018, 0.19, 0.01]} rotation={[Math.PI / 2, 0, 0.85]} material={mats.pumpBlue}>
              <torusGeometry args={[0.017, 0.0028, 6, 16]} />
            </mesh>
            {/* Boiling RBF flask */}
            <mesh position={[-0.068, 0.056, 0.01]} material={mats.glass}>
              <sphereGeometry args={[0.04, 18, 14]} />
            </mesh>
            <mesh position={[-0.068, 0.044, 0.01]}>
              <sphereGeometry args={[0.032, 16, 12]} />
              <meshStandardMaterial color={item.colorHex || '#c9a66b'} transparent opacity={0.68} roughness={0.34} />
            </mesh>
            {/* Frosted Vigreux column */}
            <mesh position={[-0.068, 0.165, 0.01]} material={mats.frostedGlass}>
              <cylinderGeometry args={[0.012, 0.012, 0.145, 14]} />
            </mesh>
            {/* Still head & thermometer adapter */}
            <mesh position={[-0.046, 0.242, 0.01]} rotation={[0, 0, -0.65]} material={mats.glass}>
              <cylinderGeometry args={[0.008, 0.008, 0.056, 10]} />
            </mesh>
            <mesh position={[-0.068, 0.268, 0.01]} material={mats.rubber}>
              <cylinderGeometry args={[0.007, 0.007, 0.014, 10]} />
            </mesh>
            <mesh position={[-0.068, 0.3, 0.01]}>
              <cylinderGeometry args={[0.0018, 0.0018, 0.062, 8]} />
              <meshStandardMaterial color="#a82a24" roughness={0.45} />
            </mesh>
            {/* Clamped Liebig condenser (cool blue sheen when active) */}
            <group position={[0.018, 0.19, 0.01]} rotation={[0, 0, 0.85]}>
              <mesh ref={condenserJacketRef}>
                <cylinderGeometry args={[0.015, 0.015, 0.15, 16]} />
                <meshStandardMaterial color="#93c5fd" transparent opacity={0.2} roughness={0.2} depthWrite={false} />
              </mesh>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.0055, 0.0055, 0.195, 12]} />
              </mesh>
            </group>
            {/* Vacuum takeoff bend & Erlenmeyer receiving flask */}
            <mesh position={[0.088, 0.118, 0.01]} rotation={[0, 0, 0.22]} material={mats.frostedGlass}>
              <cylinderGeometry args={[0.0065, 0.0055, 0.04, 10]} />
            </mesh>
            {modelGeos.receiving && (
              <group position={[0.092, 0.016, 0.01]}>
                <mesh geometry={modelGeos.receiving} material={mats.glass} />
                <mesh position={[0, 0.018, 0]}>
                  <cylinderGeometry args={[0.024, 0.032, 0.028, 16]} />
                  <meshStandardMaterial color="#cde4f2" transparent opacity={0.58} roughness={0.25} />
                </mesh>
              </group>
            )}
          </group>
        );

      case 'kipp_generator' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Sculpted 3-globe hourglass borosilicate LatheGeometry */}
            {modelGeos.kipp && (
              <mesh geometry={modelGeos.kipp} material={mats.glass} receiveShadow />
            )}
            {/* Acid inside lower base */}
            <mesh position={[0, 0.026, 0]}>
              <cylinderGeometry args={[0.044, 0.052, 0.04, 18]} />
              <meshStandardMaterial color="#b4cbd8" transparent opacity={0.52} roughness={0.32} />
            </mesh>
            {/* Marble/zinc chip bed in middle globe */}
            {[
              [-0.014, 0.098, 0.008],
              [0.014, 0.096, -0.006],
              [0.0, 0.104, 0.012],
              [-0.008, 0.102, -0.014],
              [0.016, 0.102, 0.01],
            ].map(([bx, by, bz], i) => (
              <mesh key={i} position={[bx!, by!, bz!]} material={mats.ceramicDark}>
                <dodecahedronGeometry args={[0.012, 0]} />
              </mesh>
            ))}
            {/* Rising CO2 bubbles inside middle globe when active */}
            {[0, 1, 2, 3].map((bi) => (
              <mesh
                key={bi}
                ref={(el) => {
                  kippBubbleRefs.current[bi] = el;
                }}
                visible={false}
              >
                <sphereGeometry args={[0.0038, 8, 8]} />
                <meshStandardMaterial color="#e0f2fe" transparent opacity={0.82} roughness={0.18} />
              </mesh>
            ))}
            {/* Side glass stopcock w/ PTFE plug */}
            <mesh position={[0.068, 0.114, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass}>
              <cylinderGeometry args={[0.0055, 0.0055, 0.044, 10]} />
            </mesh>
            <mesh position={[0.076, 0.114, 0]} material={mats.porcelain}>
              <boxGeometry args={[0.009, 0.03, 0.009]} />
            </mesh>
            <mesh position={[0, 0.272, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.016, 0.013, 0.018, 16]} />
            </mesh>
          </group>
        );

      case 'pipette_pump' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Compact weighted bench stand foot */}
            <mesh position={[0, 0.006, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <cylinderGeometry args={[0.036, 0.042, 0.012, 22]} />
            </mesh>
            <group ref={toolAnimRef}>
              {/* Translucent graduated serological pipette tube */}
              <mesh position={[0, 0.102, 0]} material={mats.glass} castShadow>
                <cylinderGeometry args={[0.0062, 0.0024, 0.165, 14]} />
              </mesh>
              {/* Live colored interior liquid column */}
              <mesh ref={pipetteLiquidRef} position={[0, 0.098, 0]} visible={false}>
                <cylinderGeometry args={[0.0046, 0.002, 0.145, 12]} />
                <meshStandardMaterial color="#7dd3fc" transparent opacity={0.85} roughness={0.2} />
              </mesh>
              {/* Silicone nosecone chuck */}
              <mesh position={[0, 0.184, 0]} material={mats.rubber}>
                <cylinderGeometry args={[0.013, 0.0085, 0.022, 16]} />
              </mesh>
              {/* Beveled Pipette Gun horizontal barrel housing */}
              <mesh position={[0.018, 0.214, 0]} rotation={[0, 0, Math.PI / 2 - 0.18]} material={mats.pumpBlue} castShadow>
                <capsuleGeometry args={[0.018, 0.062, 6, 14]} />
              </mesh>
              {/* Rounded angled pistol grip w/ matte dark rubber pad */}
              <mesh position={[0.046, 0.17, 0]} rotation={[0, 0, -0.34]} material={mats.porcelain} castShadow>
                <capsuleGeometry args={[0.014, 0.064, 6, 12]} />
              </mesh>
              <mesh position={[0.056, 0.17, 0]} rotation={[0, 0, -0.34]} material={mats.rubber}>
                <boxGeometry args={[0.008, 0.056, 0.02]} />
              </mesh>
              {/* Mini LCD speed strip on barrel side */}
              <mesh position={[0.028, 0.22, 0.0185]} rotation={[0, 0, -0.18]}>
                <planeGeometry args={[0.026, 0.012]} />
                <meshBasicMaterial color="#0d1c24" />
              </mesh>
              {/* Thumb Aspirate (emerald) & Dispense (amber) triggers */}
              <mesh position={[0.022, 0.194, 0]}>
                <boxGeometry args={[0.014, 0.012, 0.015]} />
                <meshStandardMaterial color="#10b981" roughness={0.4} />
              </mesh>
              <mesh position={[0.028, 0.172, 0]}>
                <boxGeometry args={[0.014, 0.012, 0.015]} />
                <meshStandardMaterial color="#f59e0b" roughness={0.4} />
              </mesh>
              {/* Rear speed wheel */}
              <mesh position={[0.056, 0.228, 0]} rotation={[0, 0, -0.18]} material={mats.ceramicDark}>
                <cylinderGeometry args={[0.011, 0.011, 0.022, 14]} />
              </mesh>
            </group>
            <mesh ref={actionDropRef} position={[0, 0.024, 0]} visible={false}>
              <sphereGeometry args={[0.0036, 8, 8]} />
              <meshStandardMaterial color="#7dd3fc" transparent opacity={0.82} roughness={0.18} />
            </mesh>
          </group>
        );

      case 'ph_meter_console' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            <mesh position={[0, 0.032, -0.005]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.155, 0.064, 0.13]} />
            </mesh>
            <mesh position={[0, 0.072, -0.022]} rotation={[-0.45, 0, 0]} material={mats.ceramicDark} castShadow>
              <boxGeometry args={[0.148, 0.062, 0.022]} />
            </mesh>
            {phDisplay && (
              <mesh position={[0, 0.077, -0.01]} rotation={[-0.45, 0, 0]}>
                <planeGeometry args={[0.122, 0.05]} />
                <meshBasicMaterial map={phDisplay.tex} />
              </mesh>
            )}
            {[-0.044, -0.015, 0.015, 0.044].map((bx, i) => (
              <mesh key={i} position={[bx, 0.038, 0.062]} material={i === 1 ? mats.pumpBlue : mats.steel}>
                <boxGeometry args={[0.022, 0.01, 0.008]} />
              </mesh>
            ))}
            <mesh position={[-0.06, 0.054, 0.058]} material={mats.ledStatus}>
              <sphereGeometry args={[0.0038, 10, 8]} />
            </mesh>
            <mesh position={[0.072, 0.12, -0.018]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.0045, 0.005, 0.18, 12]} />
            </mesh>
            <mesh position={[0.052, 0.205, 0.006]} rotation={[0.25, 0, 1.32]} material={mats.steel}>
              <cylinderGeometry args={[0.0035, 0.0035, 0.052, 10]} />
            </mesh>
            <mesh position={[0.028, 0.195, 0.018]} material={mats.ceramicDark}>
              <boxGeometry args={[0.024, 0.018, 0.022]} />
            </mesh>
            <mesh position={[0.028, 0.15, 0.018]} material={mats.glass}>
              <cylinderGeometry args={[0.006, 0.006, 0.11, 14]} />
            </mesh>
            <mesh position={[0.028, 0.175, 0.018]} material={mats.pumpBlue}>
              <cylinderGeometry args={[0.0068, 0.0068, 0.016, 12]} />
            </mesh>
            <mesh position={[0.028, 0.094, 0.018]}>
              <sphereGeometry args={[0.0065, 12, 10]} />
              <meshStandardMaterial color="#38bdf8" transparent opacity={0.7} roughness={0.22} />
            </mesh>
          </group>
        );

      case 'vortex_mixer' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            <mesh position={[0, 0.044, 0]} material={mats.mantleTeal} castShadow receiveShadow>
              <cylinderGeometry args={[0.054, 0.068, 0.088, 28]} />
            </mesh>
            <mesh position={[0, 0.008, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.071, 0.072, 0.016, 28]} />
            </mesh>
            <mesh position={[0, 0.036, 0.059]} rotation={[-0.22, 0, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.064, 0.036, 0.012]} />
            </mesh>
            <mesh position={[0.016, 0.036, 0.066]} rotation={[Math.PI / 2 - 0.22, 0, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.009, 0.0095, 0.01, 16]} />
            </mesh>
            <mesh position={[-0.018, 0.041, 0.066]} material={mats.ledStatus}>
              <sphereGeometry args={[0.004, 10, 8]} />
            </mesh>
            <group ref={vortexCupRef} position={[0, 0.098, 0]}>
              <mesh material={mats.steel}>
                <cylinderGeometry args={[0.022, 0.026, 0.014, 20]} />
              </mesh>
              <mesh position={[0, 0.014, 0]} material={mats.rubber} castShadow>
                <cylinderGeometry args={[0.032, 0.019, 0.024, 22]} />
              </mesh>
              <mesh position={[0, 0.0262, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.ceramicDark}>
                <ringGeometry args={[0.014, 0.029, 22]} />
              </mesh>
            </group>
          </group>
        );

      case 'conductivity_meter' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            <mesh position={[0, 0.03, -0.004]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.15, 0.06, 0.126]} />
            </mesh>
            <mesh position={[0, 0.069, -0.02]} rotation={[-0.45, 0, 0]} material={mats.steel}>
              <boxGeometry args={[0.142, 0.058, 0.02]} />
            </mesh>
            {condDisplay && (
              <mesh position={[0, 0.074, -0.009]} rotation={[-0.45, 0, 0]}>
                <planeGeometry args={[0.118, 0.048]} />
                <meshBasicMaterial map={condDisplay.tex} />
              </mesh>
            )}
            <mesh position={[-0.056, 0.048, 0.056]} material={mats.ledStatus}>
              <sphereGeometry args={[0.0038, 10, 8]} />
            </mesh>
            {[-0.03, 0, 0.03].map((bx, i) => (
              <mesh key={i} position={[bx, 0.034, 0.06]} material={mats.porcelain}>
                <boxGeometry args={[0.022, 0.01, 0.007]} />
              </mesh>
            ))}
            <mesh position={[0.068, 0.112, -0.014]} material={mats.steel}>
              <cylinderGeometry args={[0.0042, 0.0045, 0.165, 10]} />
            </mesh>
            <mesh position={[0.048, 0.188, 0.01]} rotation={[0.2, 0, 1.35]} material={mats.steel}>
              <cylinderGeometry args={[0.0032, 0.0032, 0.046, 10]} />
            </mesh>
            <mesh position={[0.028, 0.135, 0.022]} material={mats.ceramicDark}>
              <cylinderGeometry args={[0.0075, 0.0075, 0.105, 14]} />
            </mesh>
            <mesh position={[0.028, 0.094, 0.022]} material={mats.steel}>
              <cylinderGeometry args={[0.008, 0.008, 0.006, 14]} />
            </mesh>
            <mesh position={[0.028, 0.084, 0.022]} material={mats.steel}>
              <cylinderGeometry args={[0.008, 0.008, 0.006, 14]} />
            </mesh>
          </group>
        );

      case 'heating_mantle' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            <mesh position={[0, 0.032, 0]} material={mats.mantleTeal} castShadow receiveShadow>
              <cylinderGeometry args={[0.084, 0.088, 0.064, 32]} />
            </mesh>
            <mesh position={[0, 0.005, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.09, 0.09, 0.01, 32]} />
            </mesh>
            <mesh position={[0, 0.068, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.fiberglass}>
              <torusGeometry args={[0.068, 0.016, 14, 32]} />
            </mesh>
            <mesh position={[0, 0.062, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.mantleGlow}>
              <circleGeometry args={[0.062, 28]} />
            </mesh>
            <mesh position={[0, 0.063, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.024, 0.048, 24]} />
              <meshStandardMaterial color="#3b322e" roughness={0.9} />
            </mesh>
            <mesh position={[0, 0.03, 0.088]} rotation={[Math.PI / 2, 0, 0]} material={mats.ceramicDark}>
              <cylinderGeometry args={[0.012, 0.013, 0.014, 18]} />
            </mesh>
            <mesh position={[-0.026, 0.034, 0.086]} material={mats.ledStatus}>
              <sphereGeometry args={[0.0042, 10, 8]} />
            </mesh>
          </group>
        );

      case 'vacuum_pump' as SpawnedBenchItem['itemModel']:
        return (
          <group ref={pumpBodyRef}>
            <mesh position={[-0.008, 0.052, 0]} material={mats.pumpBlue} castShadow receiveShadow>
              <boxGeometry args={[0.165, 0.092, 0.105]} />
            </mesh>
            {[
              [-0.072, -0.04],
              [0.056, -0.04],
              [-0.072, 0.04],
              [0.056, 0.04],
            ].map(([fx, fz], i) => (
              <mesh key={i} position={[fx!, 0.006, fz!]} material={mats.rubber}>
                <cylinderGeometry args={[0.011, 0.012, 0.012, 12]} />
              </mesh>
            ))}
            {[-0.052, -0.036, -0.02, -0.004].map((lx, i) => (
              <mesh key={i} position={[lx, 0.052, 0.0535]} material={mats.ceramicDark}>
                <boxGeometry args={[0.008, 0.056, 0.004]} />
              </mesh>
            ))}
            <mesh position={[0.055, 0.068, 0.004]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.028, 0.03, 0.044, 20]} />
            </mesh>
            <mesh position={[0.055, 0.068, 0.04]} rotation={[Math.PI / 2, 0, 0]} material={mats.brass}>
              <cylinderGeometry args={[0.006, 0.007, 0.024, 12]} />
            </mesh>
            {modelGeos.hose && <mesh geometry={modelGeos.hose} material={mats.siliconeTube} />}
            <mesh position={[0.055, 0.116, 0.004]} rotation={[Math.PI / 2, 0, 0]} material={mats.brass}>
              <cylinderGeometry args={[0.024, 0.024, 0.016, 24]} />
            </mesh>
            <group position={[0.055, 0.116, 0.0128]}>
              {vacGaugeTex && (
                <mesh>
                  <circleGeometry args={[0.021, 24]} />
                  <meshBasicMaterial map={vacGaugeTex} />
                </mesh>
              )}
              <group ref={gaugeNeedleRef} position={[0, 0, 0.0012]} rotation={[0, 0, -2.15]}>
                <mesh position={[0, 0.008, 0]}>
                  <boxGeometry args={[0.0022, 0.016, 0.001]} />
                  <meshBasicMaterial color="#b91c1c" />
                </mesh>
              </group>
              <mesh position={[0, 0, 0.0016]} material={mats.ceramicDark}>
                <circleGeometry args={[0.0025, 10]} />
              </mesh>
            </group>
            <mesh position={[0.024, 0.032, 0.054]} material={mats.ledStatus}>
              <sphereGeometry args={[0.004, 10, 8]} />
            </mesh>
            <mesh position={[0.046, 0.032, 0.055]} material={mats.ceramicDark}>
              <boxGeometry args={[0.012, 0.018, 0.008]} />
            </mesh>
            <mesh position={[-0.088, 0.05, 0.015]} material={mats.glass}>
              <cylinderGeometry args={[0.016, 0.016, 0.068, 16]} />
            </mesh>
            <mesh position={[-0.088, 0.024, 0.015]} material={mats.porcelain}>
              <cylinderGeometry args={[0.013, 0.013, 0.012, 14]} />
            </mesh>
          </group>
        );
    }
  };

  return (
    <group
      ref={rootRef}
      position={item.position}
      rotation={item.rotation}
      onPointerDown={handlePointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        const p = rootRef.current?.position ?? livePosRef.current;
        safeFocusCameraOnPoint([p.x, p.y + 0.08, p.z], item.name, 0.46);
      }}
      onContextMenu={(e) => {
        e.stopPropagation();
        e.nativeEvent.preventDefault();
        useLabStore.getState().removeBenchItem(item.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
    >
      {renderModel()}
      {(hovered || isSelected) && (
        <Html position={[0, 0.175, 0]} center zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <div className="flex items-center gap-1 whitespace-nowrap rounded border border-slate-500/50 bg-slate-950/88 px-1.5 py-0.5 text-[9px] font-medium text-slate-200 shadow-md backdrop-blur-sm">
            <span>{item.name}</span>
            <button
              type="button"
              title="Use / Interact"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                pulseRef.current = 1.0;
                useLabStore.getState().interactBenchItem(item.id);
              }}
              className="ml-0.5 rounded bg-cyan-500/25 px-1 text-[9px] font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/45"
            >
              Use
            </button>
            <button
              type="button"
              title="Delete item (Del / Right-click)"
              style={{ pointerEvents: 'auto' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                useLabStore.getState().removeBenchItem(item.id);
              }}
              className="rounded px-1 text-[9px] font-bold leading-none text-rose-300 transition-colors hover:bg-rose-500/35 hover:text-rose-100"
            >
              ✕
            </button>
          </div>
        </Html>
      )}
    </group>
  );
}

export function SpawnableItems3D() {
  const benchItems = useLabStore((s) => s.benchItems);
  return (
    <group>
      {benchItems.map((item) => (
        <BenchItemMesh key={item.id} item={item} />
      ))}
    </group>
  );
}
