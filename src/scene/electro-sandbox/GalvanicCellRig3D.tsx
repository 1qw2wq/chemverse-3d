import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  ELECTRODE_SPECS,
  SALT_BRIDGE_SPECS,
  type ElectrodeId,
  type SaltBridgeId,
} from '@/engine/electrochem/electrochemSolver';

export interface GalvanicCellRig3DProps {
  position?: [number, number, number];
  leftElectrode: ElectrodeId;
  rightElectrode: ElectrodeId;
  saltBridge: SaltBridgeId;
  anodeSide: 'left' | 'right';
  cathodeSide: 'left' | 'right';
  electronDirection: 'left_to_right' | 'right_to_left' | 'none';
  currentMa: number;
  cellVoltageV: number;
  /** Mutable refs read directly in useFrame (zero React re-renders!) */
  platingThicknessMmRef: React.MutableRefObject<number>;
  corrosionDepthMmRef: React.MutableRefObject<number>;
  gasRateRef: React.MutableRefObject<{ cathode: number; anode: number }>;
  currentMaRef: React.MutableRefObject<number>;
  leftLabel?: string;
  rightLabel?: string;
  seriesCellCount?: number;
}

const ELECTRON_COUNT = 18;
const ION_COUNT = 14;
const BUBBLE_COUNT = 28;
const ANODE_ION_COUNT = 24;
const CATHODE_ION_COUNT = 24;

function makeSmallBadgeTexture(text: string, bg: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = color;
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelTexture(text: string, subtext: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, canvas.width / 2, 44);
    ctx.fillStyle = accent;
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText(subtext, canvas.width / 2, 78);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function GalvanicCellRig3D({
  position = [0, 0, 0],
  leftElectrode,
  rightElectrode,
  saltBridge,
  anodeSide,
  cathodeSide,
  electronDirection,
  platingThicknessMmRef,
  corrosionDepthMmRef,
  gasRateRef,
  currentMaRef,
  seriesCellCount = 1,
}: GalvanicCellRig3DProps) {
  const leftSpec = ELECTRODE_SPECS[leftElectrode];
  const rightSpec = ELECTRODE_SPECS[rightElectrode];
  const bridgeSpec = SALT_BRIDGE_SPECS[saltBridge];

  // Beaker centers
  const leftX = -0.095;
  const rightX = 0.095;
  const beakerRadius = 0.052;
  const beakerHeight = 0.125;

  // Wire curve over the top between electrodes (for electron bead animation)
  const { wireGeo, wireCurve, saltBridgeGeo, saltCurve } = useMemo(() => {
    const wc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(leftX, 0.18, 0),
      new THREE.Vector3(leftX, 0.235, 0),
      new THREE.Vector3(-0.04, 0.255, 0.015),
      new THREE.Vector3(0.04, 0.255, 0.015),
      new THREE.Vector3(rightX, 0.235, 0),
      new THREE.Vector3(rightX, 0.18, 0),
    ]);
    const wg = new THREE.TubeGeometry(wc, 48, 0.0028, 10, false);

    // Inverted U-shaped glass salt bridge dipping into both half-cells
    const sc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(leftX + 0.024, 0.042, 0),
      new THREE.Vector3(leftX + 0.024, 0.155, 0),
      new THREE.Vector3(leftX + 0.042, 0.178, 0),
      new THREE.Vector3(rightX - 0.042, 0.178, 0),
      new THREE.Vector3(rightX - 0.024, 0.155, 0),
      new THREE.Vector3(rightX - 0.024, 0.042, 0),
    ]);
    const sg = new THREE.TubeGeometry(sc, 40, 0.0085, 14, false);
    return { wireGeo: wg, wireCurve: wc, saltBridgeGeo: sg, saltCurve: sc };
  }, []);

  const leftLabelTex = useMemo(
    () =>
      makeLabelTexture(
        `${leftSpec.symbol} (${anodeSide === 'left' ? '−' : '+'})`,
        anodeSide === 'left'
          ? `ANODE · ${leftSpec.ionFormula}↑`
          : `CATHODE · ${leftSpec.ionFormula}↓`,
        anodeSide === 'left' ? '#f59e0b' : '#38bdf8'
      ),
    [leftSpec.symbol, leftSpec.ionFormula, anodeSide]
  );

  const rightLabelTex = useMemo(
    () =>
      makeLabelTexture(
        `${rightSpec.symbol} (${cathodeSide === 'right' ? '+' : '−'})`,
        cathodeSide === 'right'
          ? `CATHODE · ${rightSpec.ionFormula}↓`
          : `ANODE · ${rightSpec.ionFormula}↑`,
        cathodeSide === 'right' ? '#38bdf8' : '#f59e0b'
      ),
    [rightSpec.symbol, rightSpec.ionFormula, cathodeSide]
  );

  const bridgeBadgeTex = useMemo(
    () =>
      makeSmallBadgeTexture(
        cathodeSide === 'right'
          ? `← ${bridgeSpec.anionFormula || 'Cl⁻'}   e⁻→   ${bridgeSpec.cationFormula || 'K⁺'} →`
          : `← ${bridgeSpec.cationFormula || 'K⁺'}   ←e⁻   ${bridgeSpec.anionFormula || 'Cl⁻'} →`,
        'rgba(15, 23, 42, 0.9)',
        '#bae6fd'
      ),
    [cathodeSide, bridgeSpec.cationFormula, bridgeSpec.anionFormula]
  );

  // Dispose procedural GPU resources cleanly
  useEffect(() => {
    return () => {
      wireGeo.dispose();
      saltBridgeGeo.dispose();
    };
  }, [wireGeo, saltBridgeGeo]);

  useEffect(() => () => leftLabelTex.dispose(), [leftLabelTex]);
  useEffect(() => () => rightLabelTex.dispose(), [rightLabelTex]);
  useEffect(() => () => bridgeBadgeTex.dispose(), [bridgeBadgeTex]);

  // Refs for animated meshes (zero re-renders inside useFrame)
  const leftPlateMeshRef = useRef<THREE.Mesh>(null);
  const rightPlateMeshRef = useRef<THREE.Mesh>(null);
  const leftPlatingCoatRef = useRef<THREE.Mesh>(null);
  const rightPlatingCoatRef = useRef<THREE.Mesh>(null);
  const electronMeshRef = useRef<THREE.InstancedMesh>(null);
  const cationMeshRef = useRef<THREE.InstancedMesh>(null);
  const anionMeshRef = useRef<THREE.InstancedMesh>(null);
  const bubbleMeshRef = useRef<THREE.InstancedMesh>(null);
  const anodeIonMeshRef = useRef<THREE.InstancedMesh>(null);
  const cathodeIonMeshRef = useRef<THREE.InstancedMesh>(null);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const electronPhaseRef = useRef(0);
  const ionPhaseRef = useRef(0);
  const anodeIonSeeds = useMemo(
    () =>
      Array.from({ length: ANODE_ION_COUNT }, (_, i) => ({
        phase: (i / ANODE_ION_COUNT) % 1,
        yFrac: 0.12 + ((i * 7) % 13) / 15,
        zOff: Math.sin(i * 11.7) * 0.022,
        spreadX: 0.022 + (i % 4) * 0.008,
        speed: 0.28 + (i % 5) * 0.07,
      })),
    []
  );
  const cathodeIonSeeds = useMemo(
    () =>
      Array.from({ length: CATHODE_ION_COUNT }, (_, i) => ({
        phase: (i / CATHODE_ION_COUNT) % 1,
        yFrac: 0.12 + ((i * 5) % 11) / 13,
        zOff: Math.cos(i * 13.3) * 0.024,
        startX: 0.024 + (i % 4) * 0.0085,
        speed: 0.26 + (i % 5) * 0.07,
      })),
    []
  );
  const bubbleSeeds = useMemo(
    () =>
      Array.from({ length: BUBBLE_COUNT }, (_, i) => ({
        phase: (i / BUBBLE_COUNT) * 1.0,
        ox: Math.sin(i * 17.3) * 0.015,
        oz: Math.cos(i * 23.7) * 0.015,
        speed: 0.45 + (i % 5) * 0.09,
        size: 0.002 + (i % 3) * 0.0009,
        isCathode: i % 3 !== 0, // ~2:1 ratio H2:O2 matching water electrolysis!
      })),
    []
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const iMa = Math.abs(currentMaRef.current);
    const flowSpeed = Math.min(1.6, iMa * 0.018);

    const bridgeOn = bridgeSpec.connected && iMa > 0.05;

    // 1. Animated electron flow beads along top wire arch
    if (electronMeshRef.current) {
      if (bridgeOn && electronDirection !== 'none') {
        electronPhaseRef.current = (electronPhaseRef.current + dt * Math.max(0.14, flowSpeed)) % 1;
      }
      for (let i = 0; i < ELECTRON_COUNT; i++) {
        const rawT = (i / ELECTRON_COUNT + electronPhaseRef.current) % 1;
        const t = electronDirection === 'right_to_left' ? 1 - rawT : rawT;
        const pt = wireCurve.getPointAt(t);
        dummy.position.copy(pt);
        const s = bridgeOn && electronDirection !== 'none' ? 1 : 0.0001;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        electronMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      electronMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2. Migrating cations (toward cathode) and anions (toward anode) inside salt bridge
    if (bridgeOn) {
      ionPhaseRef.current = (ionPhaseRef.current + dt * Math.max(0.1, flowSpeed * 0.65)) % 1;
    }
    if (cationMeshRef.current) {
      for (let i = 0; i < ION_COUNT; i++) {
        const rawT = (i / ION_COUNT + ionPhaseRef.current) % 1;
        // Cations flow toward cathode
        const t = cathodeSide === 'right' ? rawT : 1 - rawT;
        const pt = saltCurve.getPointAt(t);
        dummy.position.set(pt.x, pt.y + 0.0028, pt.z + 0.003);
        dummy.scale.setScalar(bridgeOn ? 1 : 0.0001);
        dummy.updateMatrix();
        cationMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      cationMeshRef.current.instanceMatrix.needsUpdate = true;
    }
    if (anionMeshRef.current) {
      for (let i = 0; i < ION_COUNT; i++) {
        const rawT = (i / ION_COUNT + ionPhaseRef.current) % 1;
        // Anions flow toward anode
        const t = anodeSide === 'right' ? rawT : 1 - rawT;
        const pt = saltCurve.getPointAt(t);
        dummy.position.set(pt.x, pt.y - 0.0028, pt.z - 0.003);
        dummy.scale.setScalar(bridgeOn ? 1 : 0.0001);
        dummy.updateMatrix();
        anionMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      anionMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2b. Anode dissolution ions detaching outward from anode plate into electrolyte
    const anodeSpec = anodeSide === 'left' ? leftSpec : rightSpec;
    const cathodeSpec = cathodeSide === 'left' ? leftSpec : rightSpec;
    const ionSpeedScale = Math.max(0.45, Math.min(2.2, iMa * 0.08 + 0.35));

    if (anodeIonMeshRef.current) {
      const showAnodeIons = bridgeOn && !anodeSpec.inert;
      const plateX = anodeSide === 'left' ? leftX - 0.016 : rightX + 0.016;
      const outwardSign = anodeSide === 'left' ? 1 : -1;
      for (let i = 0; i < ANODE_ION_COUNT; i++) {
        const s = anodeIonSeeds[i]!;
        if (!showAnodeIons) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          anodeIonMeshRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        s.phase = (s.phase + dt * s.speed * ionSpeedScale) % 1;
        const ease = 1 - Math.pow(1 - s.phase, 1.6);
        const ix = plateX + outwardSign * (0.006 + ease * s.spreadX);
        const iy = 0.02 + s.yFrac * 0.068 - Math.sin(s.phase * Math.PI) * 0.005;
        const iz = s.zOff * (0.5 + ease * 0.75);
        dummy.position.set(ix, iy, iz);
        const scalePulse = (0.7 + 0.4 * Math.sin(s.phase * Math.PI)) * 0.0036;
        dummy.scale.setScalar(scalePulse);
        dummy.updateMatrix();
        anodeIonMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      anodeIonMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2c. Cathode deposition ions migrating through electrolyte onto cathode plate
    if (cathodeIonMeshRef.current) {
      const showCathodeIons = bridgeOn && !cathodeSpec.inert;
      const plateX = cathodeSide === 'left' ? leftX - 0.016 : rightX + 0.016;
      const inwardSign = cathodeSide === 'left' ? 1 : -1;
      for (let i = 0; i < CATHODE_ION_COUNT; i++) {
        const s = cathodeIonSeeds[i]!;
        if (!showCathodeIons) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          cathodeIonMeshRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        s.phase = (s.phase + dt * s.speed * ionSpeedScale) % 1;
        const remain = 1 - s.phase;
        const ix = plateX + inwardSign * (0.004 + remain * s.startX);
        const iy = 0.02 + s.yFrac * 0.068 + Math.cos(s.phase * Math.PI * 2 + i) * 0.0035;
        const iz = s.zOff * (0.35 + remain * 0.75);
        dummy.position.set(ix, iy, iz);
        const scalePulse = (0.65 + 0.45 * Math.sin(s.phase * Math.PI)) * 0.0038;
        dummy.scale.setScalar(scalePulse);
        dummy.updateMatrix();
        cathodeIonMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      cathodeIonMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3. Visible cathode electroplating thickness & anode corrosion thinning
    const plateGrow = Math.min(0.011, platingThicknessMmRef.current * 0.006);
    const corrodeShrink = Math.min(0.55, corrosionDepthMmRef.current * 0.35);

    const applyMetalWear = (
      side: 'left' | 'right',
      plateMesh: THREE.Mesh | null,
      coatMesh: THREE.Mesh | null,
      isInert: boolean
    ) => {
      if (!plateMesh || !coatMesh) return;
      if (isInert) {
        plateMesh.scale.set(1, 1, 1);
        coatMesh.visible = false;
        return;
      }
      if (side === cathodeSide) {
        plateMesh.scale.set(1, 1, 1);
        coatMesh.visible = plateGrow > 0.0004;
        coatMesh.scale.set(1 + plateGrow * 42, 1, 1 + plateGrow * 110);
      } else {
        plateMesh.scale.set(Math.max(0.45, 1 - corrodeShrink * 0.4), 1, Math.max(0.45, 1 - corrodeShrink));
        coatMesh.visible = false;
      }
    };

    applyMetalWear('left', leftPlateMeshRef.current, leftPlatingCoatRef.current, leftSpec.inert);
    applyMetalWear('right', rightPlateMeshRef.current, rightPlatingCoatRef.current, rightSpec.inert);

    // 4. Electrolysis gas bubbles rising from inert/gas-evolving electrodes
    if (bubbleMeshRef.current) {
      const gasRates = gasRateRef.current;
      const showCathodeBubbles =
        gasRates.cathode > 1e-9 || (cathodeSide === 'left' ? leftSpec.inert : rightSpec.inert) && iMa > 1;
      const showAnodeBubbles =
        gasRates.anode > 1e-9 || (anodeSide === 'left' ? leftSpec.inert : rightSpec.inert) && iMa > 1;

      for (let i = 0; i < BUBBLE_COUNT; i++) {
        const b = bubbleSeeds[i]!;
        const active = b.isCathode ? showCathodeBubbles : showAnodeBubbles;
        if (!active) {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          bubbleMeshRef.current.setMatrixAt(i, dummy.matrix);
          continue;
        }
        b.phase = (b.phase + dt * b.speed) % 1;
        const targetSide = b.isCathode ? cathodeSide : anodeSide;
        const bx = targetSide === 'left' ? leftX - 0.016 : rightX + 0.016;
        const by = 0.018 + b.phase * 0.082;
        const wobble = Math.sin(b.phase * 14 + i) * 0.003;
        dummy.position.set(bx + b.ox + wobble, by, b.oz);
        dummy.scale.setScalar(b.size * (0.7 + b.phase * 0.6));
        dummy.updateMatrix();
        bubbleMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      bubbleMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group position={position} name="galvanic-cell-rig">
      {/* Subtle acrylic base plate */}
      <mesh position={[0, 0.004, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.31, 0.008, 0.16]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.35} />
      </mesh>

      {/* Left & Right Half-Cell Beakers */}
      {[
        { x: leftX, spec: leftSpec, side: 'left' as const, labelTex: leftLabelTex, plateRef: leftPlateMeshRef, coatRef: leftPlatingCoatRef },
        { x: rightX, spec: rightSpec, side: 'right' as const, labelTex: rightLabelTex, plateRef: rightPlateMeshRef, coatRef: rightPlatingCoatRef },
      ].map(({ x, spec, side, labelTex, plateRef, coatRef }) => (
        <group key={side} position={[x, 0.008, 0]}>
          {/* Electrolyte liquid volume */}
          <mesh position={[0, 0.048, 0]}>
            <cylinderGeometry args={[beakerRadius - 0.003, beakerRadius - 0.003, 0.09, 28]} />
            <meshPhysicalMaterial
              color={spec.electrolyteColorHex}
              transparent
              opacity={spec.electrolyteOpacity}
              roughness={0.08}
              metalness={0.02}
              transmission={0.18}
              depthWrite={false}
            />
          </mesh>
          {/* Meniscus rim */}
          <mesh position={[0, 0.093, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[beakerRadius - 0.01, beakerRadius - 0.003, 28]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.35} depthWrite={false} />
          </mesh>
          {/* Borosilicate glass wall */}
          <mesh position={[0, beakerHeight * 0.5, 0]} castShadow>
            <cylinderGeometry args={[beakerRadius, beakerRadius, beakerHeight, 32, 1, true]} />
            <meshPhysicalMaterial
              color="#e0f2fe"
              transparent
              opacity={0.22}
              roughness={0.06}
              metalness={0.05}
              clearcoat={1.0}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          {/* Glass base disc */}
          <mesh position={[0, 0.003, 0]}>
            <cylinderGeometry args={[beakerRadius, beakerRadius, 0.006, 28]} />
            <meshPhysicalMaterial color="#bae6fd" transparent opacity={0.35} roughness={0.08} />
          </mesh>
          {/* Flared top lip */}
          <mesh position={[0, beakerHeight, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[beakerRadius, 0.0028, 10, 32]} />
            <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.45} roughness={0.08} />
          </mesh>

          {/* Metal / Graphite Electrode Plate */}
          <group position={[side === 'left' ? -0.016 : 0.016, 0.095, 0]}>
            <mesh ref={plateRef} castShadow>
              <boxGeometry args={[0.024, 0.145, 0.006]} />
              <meshStandardMaterial
                color={spec.metalColorHex}
                metalness={spec.metalness}
                roughness={spec.roughness}
              />
            </mesh>
            {/* Dynamic electroplating deposit coat on active cathode */}
            <mesh ref={coatRef} position={[0, -0.032, 0]} visible={false}>
              <boxGeometry args={[0.025, 0.082, 0.0068]} />
              <meshStandardMaterial
                color={spec.metalColorHex}
                metalness={Math.min(0.95, spec.metalness)}
                roughness={0.55}
              />
            </mesh>
            {/* Alligator clip terminal cap */}
            <mesh position={[0, 0.075, 0]}>
              <boxGeometry args={[0.016, 0.018, 0.018]} />
              <meshStandardMaterial
                color={side === anodeSide ? '#1e293b' : '#dc2626'}
                roughness={0.42}
              />
            </mesh>
          </group>

          {/* Front chemistry plate label */}
          <mesh position={[0, 0.036, beakerRadius + 0.006]} rotation={[-0.18, 0, 0]}>
            <planeGeometry args={[0.086, 0.032]} />
            <meshBasicMaterial map={labelTex} transparent />
          </mesh>
        </group>
      ))}

      {/* Series stack indicator chip when 2+ cells wired */}
      {seriesCellCount > 1 && (
        <mesh position={[0, 0.025, 0.056]}>
          <boxGeometry args={[0.052, 0.016, 0.014]} />
          <meshStandardMaterial color="#0284c7" emissive="#0ea5e9" emissiveIntensity={0.65} />
        </mesh>
      )}

      {/* Salt Bridge U-Tube */}
      {bridgeSpec.connected && (
        <group>
          <mesh geometry={saltBridgeGeo}>
            <meshPhysicalMaterial
              color={bridgeSpec.gelColorHex}
              transparent
              opacity={0.38}
              roughness={0.12}
              clearcoat={1.0}
              depthWrite={false}
            />
          </mesh>
          {/* Cotton plugs at both tips */}
          <mesh position={[leftX + 0.024, 0.04, 0]}>
            <sphereGeometry args={[0.0082, 10, 10]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.95} />
          </mesh>
          <mesh position={[rightX - 0.024, 0.04, 0]}>
            <sphereGeometry args={[0.0082, 10, 10]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.95} />
          </mesh>
        </group>
      )}

      {/* Micro-flow direction legend badge above salt bridge */}
      {bridgeSpec.connected && (
        <mesh position={[0, 0.212, 0.004]}>
          <planeGeometry args={[0.132, 0.024]} />
          <meshBasicMaterial map={bridgeBadgeTex} transparent />
        </mesh>
      )}

      {/* Top External Wire Bridge */}
      <mesh geometry={wireGeo}>
        <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.65} />
      </mesh>

      {/* Instanced Electron Flow Beads (bright cyan-gold e−) */}
      <instancedMesh ref={electronMeshRef} args={[undefined, undefined, ELECTRON_COUNT]}>
        <sphereGeometry args={[0.0068, 12, 12]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#22d3ee"
          emissiveIntensity={2.6}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Instanced Salt-Bridge Cations K+ (sky-blue toward cathode) & Anions Cl− (warm amber toward anode) */}
      <instancedMesh ref={cationMeshRef} args={[undefined, undefined, ION_COUNT]}>
        <sphereGeometry args={[0.0042, 10, 10]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0ea5e9"
          emissiveIntensity={1.65}
          toneMapped={false}
        />
      </instancedMesh>
      <instancedMesh ref={anionMeshRef} args={[undefined, undefined, ION_COUNT]}>
        <sphereGeometry args={[0.0042, 10, 10]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={1.65}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Instanced Anode Dissolution Ions (e.g. Zn2+ / Mg2+ detaching outward from anode surface) */}
      <instancedMesh ref={anodeIonMeshRef} args={[undefined, undefined, ANODE_ION_COUNT]}>
        <sphereGeometry args={[1, 10, 10]} />
        <meshStandardMaterial
          color="#e2e8f0"
          emissive="#fbbf24"
          emissiveIntensity={1.15}
          roughness={0.22}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Instanced Cathode Deposition Ions (e.g. Cu2+ migrating onto cathode plate as it thickens) */}
      <instancedMesh ref={cathodeIonMeshRef} args={[undefined, undefined, CATHODE_ION_COUNT]}>
        <sphereGeometry args={[1, 10, 10]} />
        <meshStandardMaterial
          color={cathodeSide === 'left' ? leftSpec.electrolyteColorHex : rightSpec.electrolyteColorHex}
          emissive="#38bdf8"
          emissiveIntensity={1.35}
          roughness={0.2}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Instanced Electrolysis Gas Bubbles */}
      <instancedMesh ref={bubbleMeshRef} args={[undefined, undefined, BUBBLE_COUNT]}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.72}
          roughness={0.05}
          metalness={0.1}
        />
      </instancedMesh>
    </group>
  );
}
