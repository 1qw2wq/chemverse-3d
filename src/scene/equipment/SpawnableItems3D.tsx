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

function createUvVisDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}

function createWaterBathDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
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

    // Scale ticks (-100 to 0 kPa sweeping 240 deg)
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

function createBottleLabelTex(text: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#e8e4da';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 120);
    ctx.fillStyle = '#1e293b';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const short = text.length > 16 ? `${text.slice(0, 15)}…` : text;
    ctx.fillText(short, 128, 52);
    ctx.fillStyle = '#475569';
    ctx.font = '500 13px ui-monospace, monospace';
    ctx.fillText('LAB REAGENT', 128, 86);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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

  // Shared non-shiny realistic materials for this item (disposed on unmount)
  const mats = useMemo(
    () => ({
      porcelain: new THREE.MeshStandardMaterial({ color: '#e6e2d8', roughness: 0.72, metalness: 0.0 }),
      ceramicDark: new THREE.MeshStandardMaterial({ color: '#3e444c', roughness: 0.82, metalness: 0.05 }),
      steel: new THREE.MeshStandardMaterial({ color: '#9aa4b0', roughness: 0.42, metalness: 0.62 }),
      brass: new THREE.MeshStandardMaterial({ color: '#9c7e3b', roughness: 0.46, metalness: 0.58 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: '#f2f5f8',
        transparent: true,
        opacity: 0.14,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 0.12,
        clearcoatRoughness: 0.22,
        depthWrite: false,
      }),
      rubber: new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.88, metalness: 0.0 }),
      wood: new THREE.MeshStandardMaterial({ color: '#7a5c42', roughness: 0.85, metalness: 0.0 }),
      ldpe: new THREE.MeshStandardMaterial({
        color: '#dde2e7',
        transparent: true,
        opacity: 0.76,
        roughness: 0.58,
        metalness: 0.0,
      }),
      ice: new THREE.MeshStandardMaterial({
        color: '#d8e3ec',
        transparent: true,
        opacity: 0.82,
        roughness: 0.62,
        metalness: 0.0,
      }),
      paper: new THREE.MeshStandardMaterial({ color: '#d8c98a', roughness: 0.94, metalness: 0.0 }),
      foamCup: new THREE.MeshStandardMaterial({ color: '#e9e7e0', roughness: 0.92, metalness: 0.0 }),
      pumpBlue: new THREE.MeshStandardMaterial({ color: '#396182', roughness: 0.68, metalness: 0.05 }),
      waterMatte: new THREE.MeshStandardMaterial({
        color: '#9db8c9',
        transparent: true,
        opacity: 0.64,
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
    () => (item.itemModel === 'uv_vis_spec' ? createUvVisDisplay() : null),
    [item.itemModel]
  );
  const waterBathDisplay = useMemo(
    () => ((item.itemModel as string) === 'water_bath' ? createWaterBathDisplay() : null),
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
  const vacHoseGeo = useMemo(() => {
    if ((item.itemModel as string) !== 'vacuum_pump') return null;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.055, 0.068, 0.052),
      new THREE.Vector3(0.072, 0.052, 0.088),
      new THREE.Vector3(0.048, 0.018, 0.115),
      new THREE.Vector3(0.01, 0.012, 0.108),
    ]);
    return new THREE.TubeGeometry(curve, 18, 0.0055, 8, false);
  }, [item.itemModel]);
  const bottleLabel = useMemo(
    () => (item.itemModel === 'reagent_bottle' ? createBottleLabelTex(item.name) : null),
    [item.itemModel, item.name]
  );

  // Clean geometry-owned textures & materials on unmount
  useEffect(() => {
    return () => {
      Object.values(mats).forEach((m) => m.dispose());
      uvDisplay?.tex.dispose();
      waterBathDisplay?.tex.dispose();
      phDisplay?.tex.dispose();
      condDisplay?.tex.dispose();
      vacGaugeTex?.dispose();
      vacHoseGeo?.dispose();
      bottleLabel?.dispose();
    };
  }, [mats, uvDisplay, waterBathDisplay, phDisplay, condDisplay, vacGaugeTex, vacHoseGeo, bottleLabel]);

  // Global drag listeners with 6px deadzone, collision separation, pointercancel & blur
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
        const surfaceY = p.x > 0.42 && p.z < 0.22 ? FUME_HOOD_FLOOR_Y : BENCH_TOP_Y;
        useLabStore.getState().moveBenchItem(item.id, [p.x, surfaceY, p.z]);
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
        const s = 1 + Math.sin(pulseRef.current * Math.PI) * 0.06;
        rootRef.current.scale.set(s, s, s);
      }
    } else if (rootRef.current) {
      rootRef.current.scale.set(1, 1, 1);
    }

    // Animated Centrifuge rotor
    if (item.itemModel === 'centrifuge' && rotorRef.current) {
      const speed = liveItem.active ? 16 : 0;
      if (speed > 0) rotorRef.current.rotation.y += speed * dt;
    }

    // Subtle Mortar pestle bob when interacted
    if (item.itemModel === 'mortar_pestle' && pestleRef.current && pulseRef.current > 0) {
      pestleRef.current.rotation.z = 0.45 + Math.sin(pulseRef.current * Math.PI * 3) * 0.14;
    }

    // Dynamic pH strip color sampled from selected vessel or item.sampledColorHex
    if (item.itemModel === 'ph_strip_pack' && phStripTipRef.current) {
      const sel = liveStore.vessels.find((v) => v.id === liveStore.selectedVesselId);
      const col = liveItem.sampledColorHex ?? (sel ? phToStripColor(sel.pH) : '#b8b18f');
      const m = phStripTipRef.current.material as THREE.MeshStandardMaterial;
      m.color.set(col);
    }

    // Live Gas Syringe sliding plunger proportional to collected gas volume (0..100 mL)
    if ((item.itemModel as string) === 'gas_syringe' && syringePlungerRef.current) {
      const volMl = THREE.MathUtils.clamp(liveItem.numericValue ?? (liveItem.active ? 42 : 12), 0, 100);
      const targetX = -0.025 + (volMl / 100) * 0.095;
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
            <mesh position={[0, 0.022, 0]} material={mats.porcelain} castShadow receiveShadow>
              <cylinderGeometry args={[0.026, 0.017, 0.044, 24]} />
            </mesh>
            <mesh position={[0, 0.026, 0]} material={mats.ceramicDark}>
              <cylinderGeometry args={[0.022, 0.022, 0.036, 20]} />
            </mesh>
            {/* Resting porcelain lid */}
            <mesh position={[0.014, 0.047, 0]} rotation={[0, 0, -0.22]} material={mats.porcelain} castShadow>
              <cylinderGeometry args={[0.029, 0.028, 0.005, 24]} />
            </mesh>
            <mesh position={[0.015, 0.053, 0]} material={mats.porcelain}>
              <torusGeometry args={[0.005, 0.0018, 8, 16]} />
            </mesh>
          </group>
        );

      case 'evaporating_dish':
        return (
          <group>
            <mesh position={[0, 0.016, 0]} material={mats.porcelain} castShadow receiveShadow>
              <cylinderGeometry args={[0.054, 0.032, 0.03, 28]} />
            </mesh>
            <mesh position={[0, 0.031, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.048, 24]} />
              <meshStandardMaterial color={item.colorHex || '#d4d8dd'} roughness={0.62} />
            </mesh>
          </group>
        );

      case 'petri_dish':
        return (
          <group>
            <mesh position={[0, 0.006, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.048, 0.047, 0.012, 24]} />
            </mesh>
            <mesh position={[0, 0.004, 0]}>
              <cylinderGeometry args={[0.044, 0.044, 0.005, 28]} />
              <meshStandardMaterial
                color={item.colorHex || '#d6cfa8'}
                transparent
                opacity={0.72}
                roughness={0.58}
              />
            </mesh>
            {/* Slightly offset upper glass cover */}
            <mesh position={[0.008, 0.014, 0.004]} material={mats.glass}>
              <cylinderGeometry args={[0.051, 0.051, 0.009, 28]} />
            </mesh>
          </group>
        );

      case 'buchner_funnel':
        return (
          <group>
            {/* Filter flask lower base */}
            <mesh position={[0, 0.045, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.032, 0.054, 0.09, 20]} />
            </mesh>
            <mesh position={[0.038, 0.068, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass}>
              <cylinderGeometry args={[0.0045, 0.0045, 0.024, 10]} />
            </mesh>
            {/* Rubber adapter collar */}
            <mesh position={[0, 0.092, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.022, 0.028, 0.016, 20]} />
            </mesh>
            {/* Porcelain Buchner funnel */}
            <mesh position={[0, 0.114, 0]} material={mats.porcelain} castShadow>
              <cylinderGeometry args={[0.048, 0.016, 0.032, 26]} />
            </mesh>
            <mesh position={[0, 0.142, 0]} material={mats.porcelain} castShadow>
              <cylinderGeometry args={[0.048, 0.048, 0.032, 26]} />
            </mesh>
            {/* Matte filter paper disc */}
            <mesh position={[0, 0.132, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.paper}>
              <circleGeometry args={[0.043, 24]} />
            </mesh>
          </group>
        );

      case 'mortar_pestle':
        return (
          <group>
            {/* Thick stoneware mortar bowl */}
            <mesh position={[0, 0.028, 0]} material={mats.porcelain} castShadow receiveShadow>
              <cylinderGeometry args={[0.058, 0.038, 0.056, 28]} />
            </mesh>
            <mesh position={[0, 0.052, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.044, 24]} />
              <meshStandardMaterial color="#c9c4b8" roughness={0.86} />
            </mesh>
            {/* Ground solid inside bowl */}
            <mesh position={[0, 0.048, 0]}>
              <sphereGeometry args={[0.026, 12, 8]} />
              <meshStandardMaterial color={item.colorHex || '#d8d4c8'} roughness={0.92} />
            </mesh>
            {/* Angled pestle */}
            <mesh
              ref={pestleRef}
              position={[0.018, 0.072, 0]}
              rotation={[0, 0, 0.45]}
              material={mats.porcelain}
              castShadow
            >
              <capsuleGeometry args={[0.011, 0.088, 6, 14]} />
            </mesh>
          </group>
        );

      case 'reagent_bottle':
        return (
          <group>
            <mesh position={[0, 0.058, 0]} material={mats.glass} receiveShadow>
              <cylinderGeometry args={[0.038, 0.038, 0.116, 20]} />
            </mesh>
            {/* Colored interior solution */}
            <mesh position={[0, 0.046, 0]}>
              <cylinderGeometry args={[0.034, 0.034, 0.082, 22]} />
              <meshStandardMaterial
                color={item.colorHex || '#7a5230'}
                transparent
                opacity={0.78}
                roughness={0.35}
              />
            </mesh>
            {/* Shoulder & cap */}
            <mesh position={[0, 0.128, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.018, 0.036, 0.024, 20]} />
            </mesh>
            <mesh position={[0, 0.148, 0]} material={mats.ceramicDark} castShadow>
              <cylinderGeometry args={[0.02, 0.02, 0.024, 18]} />
            </mesh>
            {/* Matte paper label */}
            {bottleLabel && (
              <mesh position={[0, 0.058, 0.0385]}>
                <planeGeometry args={[0.048, 0.034]} />
                <meshStandardMaterial map={bottleLabel} roughness={0.88} />
              </mesh>
            )}
          </group>
        );

      case 'dropper_pipette':
        return (
          <group>
            {/* Low porcelain rest block */}
            <mesh position={[0, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.12, 0.016, 0.036]} />
            </mesh>
            {/* Glass Pasteur pipette */}
            <mesh position={[-0.01, 0.024, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass} castShadow>
              <cylinderGeometry args={[0.0055, 0.0022, 0.135, 14]} />
            </mesh>
            {/* Matte rubber bulb */}
            <mesh position={[0.064, 0.024, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.rubber} castShadow>
              <capsuleGeometry args={[0.009, 0.024, 6, 12]} />
            </mesh>
          </group>
        );

      case 'test_tube_rack':
        return (
          <group>
            {/* Wooden 2-tier rack base, pillars, and upper deck */}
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
            {/* 6 realistic borosilicate test tubes with muted wet-lab colored solutions */}
            {RACK_TUBE_COLORS.map((col, idx) => {
              const x = -0.072 + idx * 0.0288;
              return (
                <group key={idx} position={[x, 0.018, 0]}>
                  <mesh position={[0, 0.032, 0]}>
                    <cylinderGeometry args={[0.008, 0.008, 0.056, 14]} />
                    <meshStandardMaterial
                      color={col}
                      transparent
                      opacity={0.72}
                      roughness={0.38}
                    />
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
            {/* Compact clamp base */}
            <mesh position={[0, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.11, 0.016, 0.08]} />
            </mesh>
            <mesh position={[-0.035, 0.13, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.0055, 0.0055, 0.24, 12]} />
            </mesh>
            {/* Outer Liebig water jacket (tilted) */}
            <group position={[0.018, 0.15, 0]} rotation={[0, 0, 0.52]}>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.018, 0.018, 0.19, 14]} />
              </mesh>
              {/* Inner vapor tube */}
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.007, 0.007, 0.26, 14]} />
              </mesh>
              {/* Coolant side barbs */}
              <mesh position={[0.022, 0.065, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.brass}>
                <cylinderGeometry args={[0.0038, 0.0038, 0.022, 10]} />
              </mesh>
              <mesh position={[0.022, -0.065, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.brass}>
                <cylinderGeometry args={[0.0038, 0.0038, 0.022, 10]} />
              </mesh>
            </group>
          </group>
        );

      case 'ice_bath':
        return (
          <group>
            {/* Insulated matte slate trough */}
            <mesh position={[0, 0.032, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.18, 0.064, 0.15]} />
            </mesh>
            {/* Chilled water layer */}
            <mesh position={[0, 0.056, 0]}>
              <boxGeometry args={[0.16, 0.016, 0.13]} />
              <meshStandardMaterial color="#b4cbd8" transparent opacity={0.62} roughness={0.28} />
            </mesh>
            {/* Matte frosty ice cubes */}
            {[
              [-0.048, -0.028, 0.25],
              [0.015, -0.032, -0.4],
              [0.052, 0.012, 0.65],
              [-0.032, 0.032, 1.1],
              [0.004, 0.018, 0.12],
              [-0.055, 0.006, -0.2],
              [0.045, -0.018, 0.88],
            ].map(([x, z, ry], i) => (
              <mesh
                key={i}
                position={[x!, 0.064, z!]}
                rotation={[0.08 * (i % 3 - 1), ry!, 0.06]}
                material={mats.ice}
                castShadow
              >
                <boxGeometry args={[0.028, 0.022, 0.026]} />
              </mesh>
            ))}
          </group>
        );

      case 'centrifuge':
        return (
          <group>
            <mesh position={[0, 0.056, 0]} material={mats.porcelain} castShadow receiveShadow>
              <cylinderGeometry args={[0.086, 0.094, 0.112, 28]} />
            </mesh>
            {/* Control skirt & dial */}
            <mesh position={[0, 0.028, 0.082]} rotation={[-0.25, 0, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.092, 0.036, 0.018]} />
            </mesh>
            <mesh position={[0.024, 0.028, 0.093]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.01, 0.01, 0.01, 16]} />
            </mesh>
            {/* Recessed rotor bay with spinning tubes */}
            <mesh position={[0, 0.113, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.ceramicDark}>
              <circleGeometry args={[0.072, 24]} />
            </mesh>
            <group ref={rotorRef} position={[0, 0.118, 0]}>
              <mesh material={mats.steel}>
                <cylinderGeometry args={[0.018, 0.022, 0.014, 16]} />
              </mesh>
              {[0, 1, 2, 3].map((k) => {
                const a = (k / 4) * Math.PI * 2;
                return (
                  <mesh
                    key={k}
                    position={[Math.cos(a) * 0.042, 0.004, Math.sin(a) * 0.042]}
                    rotation={[Math.sin(a) * 0.55, 0, -Math.cos(a) * 0.55]}
                    material={mats.ldpe}
                  >
                    <cylinderGeometry args={[0.007, 0.005, 0.032, 10]} />
                  </mesh>
                );
              })}
            </group>
            {/* Slightly tinted polycarbonate dome lid */}
            <mesh position={[0, 0.128, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.076, 0.08, 0.018, 24]} />
            </mesh>
          </group>
        );

      case 'uv_vis_spec':
        return (
          <group>
            <mesh position={[0, 0.052, 0]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.19, 0.104, 0.145]} />
            </mesh>
            {/* Cuvette sample bay lid */}
            <mesh position={[-0.045, 0.106, -0.01]} material={mats.ceramicDark}>
              <boxGeometry args={[0.068, 0.014, 0.078]} />
            </mesh>
            {/* Live Beer-Lambert absorbance LCD */}
            {uvDisplay && (
              <mesh position={[0.038, 0.066, 0.0735]}>
                <planeGeometry args={[0.092, 0.036]} />
                <meshBasicMaterial map={uvDisplay.tex} />
              </mesh>
            )}
            {/* Front keypad buttons */}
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
            <mesh position={[0, 0.062, 0]} material={mats.ldpe} castShadow receiveShadow>
              <cylinderGeometry args={[0.036, 0.036, 0.124, 24]} />
            </mesh>
            <mesh position={[0, 0.132, 0]} material={mats.ldpe}>
              <cylinderGeometry args={[0.016, 0.035, 0.022, 20]} />
            </mesh>
            {/* Blue screw cap */}
            <mesh position={[0, 0.148, 0]}>
              <cylinderGeometry args={[0.018, 0.018, 0.018, 18]} />
              <meshStandardMaterial color="#36628a" roughness={0.62} />
            </mesh>
            {/* Bent swan-neck dispensing spout */}
            <mesh position={[0, 0.172, 0]} material={mats.ldpe}>
              <cylinderGeometry args={[0.0032, 0.0036, 0.042, 10]} />
            </mesh>
            <mesh position={[0.022, 0.19, 0]} rotation={[0, 0, -1.12]} material={mats.ldpe}>
              <cylinderGeometry args={[0.0022, 0.0032, 0.056, 10]} />
            </mesh>
          </group>
        );

      case 'ph_strip_pack':
        return (
          <group>
            <mesh position={[0, 0.032, 0]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.068, 0.064, 0.024]} />
            </mesh>
            {/* Printed color reference chart bar */}
            {['#a82a24', '#c45b1d', '#c29b22', '#5f8a3e', '#284c82', '#4b2a70'].map((c, i) => (
              <mesh key={i} position={[-0.022 + i * 0.0088, 0.032, 0.0126]}>
                <planeGeometry args={[0.0075, 0.028]} />
                <meshStandardMaterial color={c} roughness={0.85} />
              </mesh>
            ))}
            {/* Protruding paper test strip tinted dynamically to live vessel pH */}
            <mesh ref={phStripTipRef} position={[0, 0.072, 0]} rotation={[0.12, 0, 0]}>
              <boxGeometry args={[0.012, 0.038, 0.0018]} />
              <meshStandardMaterial color="#c29b22" roughness={0.94} />
            </mesh>
          </group>
        );

      case 'spatula':
        return (
          <group>
            <mesh position={[0, 0.006, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.0028, 0.0028, 0.165, 10]} />
            </mesh>
            <mesh position={[-0.085, 0.005, 0]} material={mats.steel} castShadow>
              <boxGeometry args={[0.028, 0.002, 0.012]} />
            </mesh>
            <mesh position={[0.085, 0.005, 0]} material={mats.steel} castShadow>
              <boxGeometry args={[0.022, 0.003, 0.009]} />
            </mesh>
          </group>
        );

      case 'stir_rod':
        return (
          <group>
            <mesh position={[0, 0.006, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass} castShadow>
              <capsuleGeometry args={[0.0045, 0.17, 6, 12]} />
            </mesh>
          </group>
        );

      case 'crucible_tongs':
        return (
          <group>
            <mesh position={[0, 0.008, -0.008]} rotation={[0, 0.16, 0]} material={mats.steel} castShadow>
              <boxGeometry args={[0.17, 0.004, 0.005]} />
            </mesh>
            <mesh position={[0, 0.008, 0.008]} rotation={[0, -0.16, 0]} material={mats.steel} castShadow>
              <boxGeometry args={[0.17, 0.004, 0.005]} />
            </mesh>
            <mesh position={[-0.01, 0.008, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.005, 0.005, 0.008, 12]} />
            </mesh>
            <mesh position={[-0.085, 0.008, -0.02]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <torusGeometry args={[0.012, 0.0022, 8, 18]} />
            </mesh>
            <mesh position={[-0.085, 0.008, 0.02]} rotation={[Math.PI / 2, 0, 0]} material={mats.steel}>
              <torusGeometry args={[0.012, 0.0022, 8, 18]} />
            </mesh>
          </group>
        );

      case 'calorimeter_cup' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Outer matte insulated foam/polymer sleeve */}
            <mesh position={[0, 0.056, 0]} material={mats.foamCup} castShadow receiveShadow>
              <cylinderGeometry args={[0.054, 0.043, 0.112, 28]} />
            </mesh>
            {/* Nested inner cup lip */}
            <mesh position={[0, 0.11, 0]} material={mats.porcelain}>
              <cylinderGeometry args={[0.048, 0.046, 0.008, 24]} />
            </mesh>
            {/* Insulated lid */}
            <mesh position={[0, 0.116, 0]} material={mats.ceramicDark} castShadow>
              <cylinderGeometry args={[0.056, 0.056, 0.01, 28]} />
            </mesh>
            {/* Thermometer stem */}
            <mesh position={[-0.016, 0.165, 0]} material={mats.glass}>
              <cylinderGeometry args={[0.0032, 0.0032, 0.095, 10]} />
            </mesh>
            <mesh position={[-0.016, 0.155, 0]}>
              <cylinderGeometry args={[0.0014, 0.0014, 0.068, 8]} />
              <meshStandardMaterial color="#a82a24" roughness={0.5} />
            </mesh>
            {/* Wire stirrer loop handle */}
            <mesh position={[0.018, 0.148, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.002, 0.002, 0.06, 8]} />
            </mesh>
            <mesh position={[0.018, 0.18, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.rubber}>
              <cylinderGeometry args={[0.0045, 0.0045, 0.022, 10]} />
            </mesh>
          </group>
        );

      case 'gas_syringe' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Support cradle stand */}
            <mesh position={[0, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.19, 0.016, 0.068]} />
            </mesh>
            <mesh position={[-0.048, 0.036, 0]} material={mats.steel}>
              <boxGeometry args={[0.012, 0.044, 0.042]} />
            </mesh>
            <mesh position={[0.022, 0.036, 0]} material={mats.steel}>
              <boxGeometry args={[0.012, 0.044, 0.042]} />
            </mesh>
            {/* Horizontal graduated borosilicate syringe barrel */}
            <mesh position={[-0.01, 0.06, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass} castShadow>
              <cylinderGeometry args={[0.018, 0.018, 0.145, 22]} />
            </mesh>
            {/* Tip nozzle */}
            <mesh position={[-0.092, 0.06, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass}>
              <cylinderGeometry args={[0.0035, 0.006, 0.024, 12]} />
            </mesh>
            {/* Sliding plunger assembly */}
            <group ref={syringePlungerRef} position={[0.01, 0.06, 0]}>
              <mesh rotation={[0, 0, Math.PI / 2]} material={mats.rubber}>
                <cylinderGeometry args={[0.016, 0.016, 0.012, 20]} />
              </mesh>
              <mesh position={[0.056, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.porcelain}>
                <cylinderGeometry args={[0.0055, 0.0055, 0.11, 12]} />
              </mesh>
              <mesh position={[0.112, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.porcelain}>
                <cylinderGeometry args={[0.02, 0.02, 0.008, 18]} />
              </mesh>
            </group>
          </group>
        );

      case 'water_bath' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Brushed stainless heated bath basin */}
            <mesh position={[0, 0.042, 0]} material={mats.steel} castShadow receiveShadow>
              <boxGeometry args={[0.2, 0.084, 0.155]} />
            </mesh>
            {/* Matte dark rim bezel */}
            <mesh position={[0, 0.085, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.204, 0.006, 0.159]} />
            </mesh>
            {/* Matte water surface */}
            <mesh position={[0, 0.078, -0.01]} rotation={[-Math.PI / 2, 0, 0]} material={mats.waterMatte}>
              <planeGeometry args={[0.172, 0.115]} />
            </mesh>
            {/* Front digital temp readout */}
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
            {/* Retort stand base & upright rod */}
            <mesh position={[-0.04, 0.008, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.22, 0.016, 0.11]} />
            </mesh>
            <mesh position={[-0.06, 0.165, -0.025]} material={mats.steel}>
              <cylinderGeometry args={[0.006, 0.006, 0.31, 12]} />
            </mesh>
            {/* Boiling flask */}
            <mesh position={[-0.06, 0.056, 0.01]} material={mats.glass}>
              <sphereGeometry args={[0.04, 16, 12]} />
            </mesh>
            <mesh position={[-0.06, 0.044, 0.01]}>
              <sphereGeometry args={[0.032, 14, 10]} />
              <meshStandardMaterial color={item.colorHex || '#c9a66b'} transparent opacity={0.62} roughness={0.38} />
            </mesh>
            {/* Vertical Vigreux column */}
            <mesh position={[-0.06, 0.165, 0.01]} material={mats.glass}>
              <cylinderGeometry args={[0.012, 0.012, 0.15, 14]} />
            </mesh>
            {/* Distillation head bend */}
            <mesh position={[-0.04, 0.24, 0.01]} rotation={[0, 0, -0.65]} material={mats.glass}>
              <cylinderGeometry args={[0.008, 0.008, 0.05, 10]} />
            </mesh>
            {/* Slanted Liebig condenser */}
            <group position={[0.02, 0.185, 0.01]} rotation={[0, 0, 0.85]}>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.015, 0.015, 0.15, 14]} />
              </mesh>
              <mesh material={mats.glass}>
                <cylinderGeometry args={[0.0055, 0.0055, 0.19, 10]} />
              </mesh>
            </group>
            {/* Receiving flask */}
            <mesh position={[0.088, 0.052, 0.01]} material={mats.glass}>
              <cylinderGeometry args={[0.014, 0.036, 0.072, 16]} />
            </mesh>
          </group>
        );

      case 'kipp_generator' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Wide stabilizing base bulb */}
            <mesh position={[0, 0.034, 0]} material={mats.glass} receiveShadow>
              <cylinderGeometry args={[0.046, 0.058, 0.068, 20]} />
            </mesh>
            {/* Acid inside base */}
            <mesh position={[0, 0.026, 0]}>
              <cylinderGeometry args={[0.042, 0.052, 0.042, 18]} />
              <meshStandardMaterial color="#b4cbd8" transparent opacity={0.48} roughness={0.35} />
            </mesh>
            {/* Middle reaction globe with Zn/marble pellets */}
            <mesh position={[0, 0.112, 0]} material={mats.glass}>
              <sphereGeometry args={[0.05, 18, 14]} />
            </mesh>
            <mesh position={[0, 0.098, 0]} material={mats.ceramicDark}>
              <sphereGeometry args={[0.028, 10, 8]} />
            </mesh>
            {/* Side glass gas outlet stopcock */}
            <mesh position={[0.064, 0.112, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.glass}>
              <cylinderGeometry args={[0.0055, 0.0055, 0.042, 10]} />
            </mesh>
            <mesh position={[0.072, 0.112, 0]} material={mats.brass}>
              <boxGeometry args={[0.008, 0.028, 0.008]} />
            </mesh>
            {/* Upper thistle reservoir globe */}
            <mesh position={[0, 0.205, 0]} material={mats.glass}>
              <sphereGeometry args={[0.044, 18, 14]} />
            </mesh>
            <mesh position={[0, 0.256, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.015, 0.013, 0.018, 16]} />
            </mesh>
          </group>
        );

      case 'pipette_pump' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Small display foot */}
            <mesh position={[0, 0.006, 0]} material={mats.ceramicDark} castShadow receiveShadow>
              <cylinderGeometry args={[0.032, 0.036, 0.012, 20]} />
            </mesh>
            {/* Graduated glass volumetric pipette */}
            <mesh position={[0, 0.11, 0]} material={mats.glass} castShadow>
              <cylinderGeometry args={[0.0055, 0.0028, 0.2, 14]} />
            </mesh>
            {/* Bulb expansion near mid-stem */}
            <mesh position={[0, 0.1, 0]} material={mats.glass}>
              <sphereGeometry args={[0.011, 14, 12]} />
            </mesh>
            {/* Matte thumbwheel pump collar */}
            <mesh position={[0, 0.23, 0]} material={mats.pumpBlue} castShadow>
              <cylinderGeometry args={[0.012, 0.009, 0.068, 18]} />
            </mesh>
            {/* Side thumbwheel */}
            <mesh position={[0.014, 0.228, 0]} rotation={[0, 0, Math.PI / 2]} material={mats.porcelain}>
              <cylinderGeometry args={[0.011, 0.011, 0.006, 16]} />
            </mesh>
            {/* Top plunger cap */}
            <mesh position={[0, 0.278, 0]} material={mats.porcelain}>
              <cylinderGeometry args={[0.008, 0.008, 0.028, 14]} />
            </mesh>
          </group>
        );

      case 'ph_meter_console' as SpawnedBenchItem['itemModel']:
        return (
          <group>
            {/* Sloped matte lab benchtop pH meter housing */}
            <mesh position={[0, 0.032, -0.005]} material={mats.porcelain} castShadow receiveShadow>
              <boxGeometry args={[0.155, 0.064, 0.13]} />
            </mesh>
            {/* Angled upper bezel console tilted UP toward viewer */}
            <mesh position={[0, 0.072, -0.022]} rotation={[-0.45, 0, 0]} material={mats.ceramicDark} castShadow>
              <boxGeometry args={[0.148, 0.062, 0.022]} />
            </mesh>
            {/* Live backlit LCD showing pH & Nernstian mV */}
            {phDisplay && (
              <mesh position={[0, 0.077, -0.01]} rotation={[-0.45, 0, 0]}>
                <planeGeometry args={[0.122, 0.05]} />
                <meshBasicMaterial map={phDisplay.tex} />
              </mesh>
            )}
            {/* Front tactile membrane buttons */}
            {[-0.044, -0.015, 0.015, 0.044].map((bx, i) => (
              <mesh key={i} position={[bx, 0.038, 0.062]} material={i === 1 ? mats.pumpBlue : mats.steel}>
                <boxGeometry args={[0.022, 0.01, 0.008]} />
              </mesh>
            ))}
            {/* Status LED */}
            <mesh position={[-0.06, 0.054, 0.058]} material={mats.ledStatus}>
              <sphereGeometry args={[0.0038, 10, 8]} />
            </mesh>
            {/* Articulated gooseneck electrode holder arm & glass-bulb pH probe */}
            <mesh position={[0.072, 0.12, -0.018]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.0045, 0.005, 0.18, 12]} />
            </mesh>
            <mesh position={[0.052, 0.205, 0.006]} rotation={[0.25, 0, 1.32]} material={mats.steel}>
              <cylinderGeometry args={[0.0035, 0.0035, 0.052, 10]} />
            </mesh>
            <mesh position={[0.028, 0.195, 0.018]} material={mats.ceramicDark}>
              <boxGeometry args={[0.024, 0.018, 0.022]} />
            </mesh>
            {/* Glass pH electrode body & tip bulb */}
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
            {/* Heavy cast-metal matte blue-slate base */}
            <mesh position={[0, 0.044, 0]} material={mats.mantleTeal} castShadow receiveShadow>
              <cylinderGeometry args={[0.054, 0.068, 0.088, 28]} />
            </mesh>
            {/* Dark rubber base skirt */}
            <mesh position={[0, 0.008, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.071, 0.072, 0.016, 28]} />
            </mesh>
            {/* Front control strip + RPM dial + power LED */}
            <mesh position={[0, 0.036, 0.059]} rotation={[-0.22, 0, 0]} material={mats.ceramicDark}>
              <boxGeometry args={[0.064, 0.036, 0.012]} />
            </mesh>
            <mesh position={[0.016, 0.036, 0.066]} rotation={[Math.PI / 2 - 0.22, 0, 0]} material={mats.steel}>
              <cylinderGeometry args={[0.009, 0.0095, 0.01, 16]} />
            </mesh>
            <mesh position={[-0.018, 0.041, 0.066]} material={mats.ledStatus}>
              <sphereGeometry args={[0.004, 10, 8]} />
            </mesh>
            {/* Oscillating rubber cone cup pad */}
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
            {/* Matte charcoal & slate benchtop conductivity/TDS console */}
            <mesh position={[0, 0.03, -0.004]} material={mats.ceramicDark} castShadow receiveShadow>
              <boxGeometry args={[0.15, 0.06, 0.126]} />
            </mesh>
            {/* Tilted display hood angled UP toward viewer */}
            <mesh position={[0, 0.069, -0.02]} rotation={[-0.45, 0, 0]} material={mats.steel}>
              <boxGeometry args={[0.142, 0.058, 0.02]} />
            </mesh>
            {/* Live backlit conductivity LCD (mS/cm + STRONG/WEAK/NONE + TDS) */}
            {condDisplay && (
              <mesh position={[0, 0.074, -0.009]} rotation={[-0.45, 0, 0]}>
                <planeGeometry args={[0.118, 0.048]} />
                <meshBasicMaterial map={condDisplay.tex} />
              </mesh>
            )}
            {/* Status LED & keypad */}
            <mesh position={[-0.056, 0.048, 0.056]} material={mats.ledStatus}>
              <sphereGeometry args={[0.0038, 10, 8]} />
            </mesh>
            {[-0.03, 0, 0.03].map((bx, i) => (
              <mesh key={i} position={[bx, 0.034, 0.06]} material={mats.porcelain}>
                <boxGeometry args={[0.022, 0.01, 0.007]} />
              </mesh>
            ))}
            {/* Probe stand + dual-platinum black electrode cell */}
            <mesh position={[0.068, 0.112, -0.014]} material={mats.steel}>
              <cylinderGeometry args={[0.0042, 0.0045, 0.165, 10]} />
            </mesh>
            <mesh position={[0.048, 0.188, 0.01]} rotation={[0.2, 0, 1.35]} material={mats.steel}>
              <cylinderGeometry args={[0.0032, 0.0032, 0.046, 10]} />
            </mesh>
            <mesh position={[0.028, 0.135, 0.022]} material={mats.ceramicDark}>
              <cylinderGeometry args={[0.0075, 0.0075, 0.105, 14]} />
            </mesh>
            {/* Dual platinum-black electrode sensing ring bands */}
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
            {/* Spun-metal lower housing */}
            <mesh position={[0, 0.032, 0]} material={mats.mantleTeal} castShadow receiveShadow>
              <cylinderGeometry args={[0.084, 0.088, 0.064, 32]} />
            </mesh>
            {/* Rubber base trim */}
            <mesh position={[0, 0.005, 0]} material={mats.rubber}>
              <cylinderGeometry args={[0.09, 0.09, 0.01, 32]} />
            </mesh>
            {/* Braided matte fiberglass upper rim */}
            <mesh position={[0, 0.068, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.fiberglass}>
              <torusGeometry args={[0.068, 0.016, 14, 32]} />
            </mesh>
            {/* Recessed ceramic inner heating well with subtle warm glow when active */}
            <mesh position={[0, 0.062, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.mantleGlow}>
              <circleGeometry args={[0.062, 28]} />
            </mesh>
            <mesh position={[0, 0.063, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.024, 0.048, 24]} />
              <meshStandardMaterial color="#3b322e" roughness={0.9} />
            </mesh>
            {/* Front rotary heat control knob & pilot LED */}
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
            {/* Industrial matte blue-slate diaphragm pump housing */}
            <mesh position={[-0.008, 0.052, 0]} material={mats.pumpBlue} castShadow receiveShadow>
              <boxGeometry args={[0.165, 0.092, 0.105]} />
            </mesh>
            {/* Rubber vibration-isolation feet */}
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
            {/* Side cooling louver ribs */}
            {[-0.052, -0.036, -0.02, -0.004].map((lx, i) => (
              <mesh key={i} position={[lx, 0.052, 0.0535]} material={mats.ceramicDark}>
                <boxGeometry args={[0.008, 0.056, 0.004]} />
              </mesh>
            ))}
            {/* Brass diaphragm pump head */}
            <mesh position={[0.055, 0.068, 0.004]} material={mats.steel} castShadow>
              <cylinderGeometry args={[0.028, 0.03, 0.044, 20]} />
            </mesh>
            {/* Brass hose barb */}
            <mesh position={[0.055, 0.068, 0.04]} rotation={[Math.PI / 2, 0, 0]} material={mats.brass}>
              <cylinderGeometry args={[0.006, 0.007, 0.024, 12]} />
            </mesh>
            {/* Silicone vacuum hose */}
            {vacHoseGeo && <mesh geometry={vacHoseGeo} material={mats.siliconeTube} />}
            {/* Analog brass-rimmed vacuum pressure gauge (-100 to 0 kPa) facing front */}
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
            {/* Status LED & power toggle switch */}
            <mesh position={[0.024, 0.032, 0.054]} material={mats.ledStatus}>
              <sphereGeometry args={[0.004, 10, 8]} />
            </mesh>
            <mesh position={[0.046, 0.032, 0.055]} material={mats.ceramicDark}>
              <boxGeometry args={[0.012, 0.018, 0.008]} />
            </mesh>
            {/* Moisture trap mini-bowl & filter cake indicator */}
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
