import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  createElectroCellState,
  stepElectroCell,
  type ElectroCellState,
} from '@/engine/electrochem/electrochemSolver';
import {
  simulateGelElectrophoresis,
} from '@/engine/biochem/biochemSolver';
import {
  createBreadboardNetlist,
  solveCircuitMNA,
} from '@/engine/circuits/mnaSolver';
import {
  buildElectroCellConfig,
  createDefaultElectroBioSandboxState,
  type ElectroBioLiveMetrics,
  type ElectroBioSandbox3DProps,
  type ElectroBioSandboxState,
} from './ElectroBioTypes';
import { GalvanicCellRig3D } from './GalvanicCellRig3D';
import { BreadboardCircuit3D } from './BreadboardCircuit3D';
import { GelElectrophoresisTank3D } from './GelElectrophoresisTank3D';
import { soundEngine } from '@/lib/soundEngine';

export {
  createDefaultElectroBioSandboxState,
  solveSandboxCircuit,
  getResistorColorBands,
  buildElectroCellConfig,
  type ElectroBioSandbox3DProps,
  type ElectroBioSandboxState,
  type ElectroBioLiveMetrics,
  type ElectroBioFocusModule,
  type CircuitPowerMode,
} from './ElectroBioTypes';

export { GalvanicCellRig3D } from './GalvanicCellRig3D';
export { BreadboardCircuit3D } from './BreadboardCircuit3D';
export { GelElectrophoresisTank3D } from './GelElectrophoresisTank3D';

/**
 * ChemVerse 3D — Complete Phase 5 Electrochemistry, Breadboard Circuits & Gel Lab
 *
 * Mounts:
 *   - Dual Galvanic/Electrolytic Half-Cells with salt bridge, plating & bubbles
 *   - Interactive Breadboard wired to the Galvanic Cell and DC Power Supply
 *     with color-banded resistor, switch, potentiometer, LED (HDR bloom + burnout smoke),
 *     and digital multimeter
 *   - Gel Electrophoresis tank with glowing fluorescent DNA bands migrating by -log10(bp)
 *
 * Zero React re-renders per frame inside useFrame: simulation stepping, plating growth,
 * electron flow, ion migration, and bubble particles run strictly via mutable refs.
 */
export function ElectroBioSandbox3D({
  position = [0, 0.78, 0.08],
  rotation = [0, 0, 0],
  scale = 1,
  visible = true,
  lightingMode = 'dim',
  focusModule = 'all',
  stateOverrides,
  onToggleSwitch,
  onPotentiometerChange,
  onLedBurnout,
  onMetricsUpdate,
  resetNonce = 0,
}: ElectroBioSandbox3DProps) {
  const defaultState = useMemo(() => createDefaultElectroBioSandboxState(), []);
  const [localSwitchClosed, setLocalSwitchClosed] = useState(defaultState.switchClosed);
  const [localPotOhm, setLocalPotOhm] = useState(defaultState.potentiometerOhm);
  const [localBurnedOutIds, setLocalBurnedOutIds] = useState<string[]>([]);

  // Merge external overrides with local interactive 3D clicks
  const effectiveState: ElectroBioSandboxState = useMemo(() => {
    const mergedBurned = new Set<string>([
      ...localBurnedOutIds,
      ...(stateOverrides?.burnedOutLedIds ?? []),
    ]);
    return {
      ...defaultState,
      ...stateOverrides,
      switchClosed: stateOverrides?.switchClosed ?? localSwitchClosed,
      potentiometerOhm: stateOverrides?.potentiometerOhm ?? localPotOhm,
      burnedOutLedIds: Array.from(mergedBurned),
      gelConfig: stateOverrides?.gelConfig ?? defaultState.gelConfig,
    };
  }, [defaultState, stateOverrides, localSwitchClosed, localPotOhm, localBurnedOutIds]);

  // Persistent mutable electrochem cell state (for cumulative plating/corrosion/gas moles)
  const electroStateRef = useRef<ElectroCellState>(
    createElectroCellState(buildElectroCellConfig(effectiveState))
  );
  const platingThicknessMmRef = useRef(0);
  const corrosionDepthMmRef = useRef(0);
  const gasRateRef = useRef({ cathode: 0, anode: 0 });
  const currentMaRef = useRef(0);
  const gelTimeMinRef = useRef(effectiveState.gelConfig.runTimeMin);
  const metricsTimerRef = useRef(0);
  const lastReportedBurnoutRef = useRef<string>('');

  // Reset cumulative plating/burnout when resetNonce increments
  useEffect(() => {
    setLocalBurnedOutIds([]);
    lastReportedBurnoutRef.current = '';
    electroStateRef.current = createElectroCellState(buildElectroCellConfig(effectiveState));
    platingThicknessMmRef.current = 0;
    corrosionDepthMmRef.current = 0;
    gelTimeMinRef.current = effectiveState.gelConfig.runTimeMin;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce]);

  // Synchronize external gel runTimeMin changes cleanly
  useEffect(() => {
    gelTimeMinRef.current = effectiveState.gelConfig.runTimeMin;
  }, [effectiveState.gelConfig.runTimeMin]);

  // Compute deterministic instantaneous MNA + Electrochem + Gel snapshot
  const solvedSnapshot = useMemo(() => {
    const loadR = Math.max(
      1,
      effectiveState.seriesResistorOhm + effectiveState.potentiometerOhm
    );
    const eCfg = buildElectroCellConfig(effectiveState, loadR);
    const eState = stepElectroCell(electroStateRef.current, 0, eCfg, 1);

    const netlist = createBreadboardNetlist({
      powerMode: effectiveState.powerMode,
      dcSupplyVoltageV: effectiveState.dcSupplyVoltageV,
      galvanicCellVoltageV: eState.telemetry.openCircuitStackVoltageV,
      galvanicInternalResistanceOhm: eState.telemetry.internalResistanceOhm,
      seriesResistorOhm: effectiveState.seriesResistorOhm,
      potentiometerOhm: effectiveState.potentiometerOhm,
      switchClosed: effectiveState.switchClosed,
      ledForwardVoltageV: effectiveState.ledForwardVoltageV,
      ledMaxCurrentMa: effectiveState.ledMaxCurrentMa,
      ledColorHex: effectiveState.ledColorHex,
    });

    const circuit = solveCircuitMNA(netlist, {
      burnedOutLedIds: effectiveState.burnedOutLedIds,
    });
    const gel = simulateGelElectrophoresis({
      ...effectiveState.gelConfig,
      runTimeMin: gelTimeMinRef.current,
    });
    return { eTelemetry: eState.telemetry, circuit, gel };
  }, [effectiveState]);

  const ledState = solvedSnapshot.circuit.leds.led_1;
  const ledBurnedOut = ledState?.burnedOut ?? false;
  const ledBrightness = ledState?.brightness ?? 0;
  const ledCurrentMa = ledState?.currentMa ?? 0;
  const mmVoltageV =
    solvedSnapshot.circuit.voltmeterReadingsV.voltmeter_led ??
    solvedSnapshot.circuit.voltmeterReadingsV.voltmeter_src ??
    0;
  const mmCurrentMa = solvedSnapshot.circuit.ammeterReadingsMa.ammeter_1 ?? 0;

  // Latch newly detected over-current LED burnout once
  useEffect(() => {
    if (ledBurnedOut && lastReportedBurnoutRef.current !== 'led_1') {
      lastReportedBurnoutRef.current = 'led_1';
      setLocalBurnedOutIds((prev) => (prev.includes('led_1') ? prev : [...prev, 'led_1']));
      soundEngine.playLedBurnout();
      onLedBurnout?.('led_1', solvedSnapshot.circuit.branchCurrentsMa.ammeter_1 ?? 0);
    } else if (!ledBurnedOut && lastReportedBurnoutRef.current === 'led_1') {
      lastReportedBurnoutRef.current = '';
    }
  }, [ledBurnedOut, onLedBurnout, solvedSnapshot.circuit.branchCurrentsMa.ammeter_1]);

  // Continuous solver stepping inside useFrame via mutable refs (zero React re-renders)
  useFrame((_, delta) => {
    if (!visible) return;
    const dt = Math.min(delta, 0.05);
    const loadR = Math.max(1, effectiveState.seriesResistorOhm + effectiveState.potentiometerOhm);
    const eCfg = buildElectroCellConfig(effectiveState, loadR);

    // Step cumulative Faraday electroplating, anode corrosion & gas moles
    const nextElectro = stepElectroCell(
      electroStateRef.current,
      dt,
      eCfg,
      effectiveState.platingAcceleration
    );
    electroStateRef.current = nextElectro;
    platingThicknessMmRef.current = nextElectro.cathodePlatingThicknessMm;
    corrosionDepthMmRef.current = nextElectro.anodeCorrosionDepthMm;
    gasRateRef.current = {
      cathode: nextElectro.telemetry.cathodeGasRateMolPerSec,
      anode: nextElectro.telemetry.anodeGasRateMolPerSec,
    };

    // Electron flow speed follows actual MNA breadboard current when powered by galvanic cell
    const circuitOpen =
      effectiveState.saltBridge === 'none' ||
      (effectiveState.powerMode === 'galvanic' && (!effectiveState.switchClosed || ledBurnedOut));
    currentMaRef.current = circuitOpen
      ? 0
      : effectiveState.powerMode === 'galvanic'
        ? Math.max(0, mmCurrentMa)
        : nextElectro.telemetry.currentMa;

    // Gentle live gel migration advance while running
    if (effectiveState.gelRunning && effectiveState.gelConfig.voltageV > 1) {
      gelTimeMinRef.current = Math.min(55, gelTimeMinRef.current + dt * 0.25);
    }

    // Optional throttled metrics callback (~4 Hz) for UI/Telemetry docks
    if (onMetricsUpdate) {
      metricsTimerRef.current += dt;
      if (metricsTimerRef.current >= 0.25) {
        metricsTimerRef.current = 0;
        const metrics: ElectroBioLiveMetrics = {
          cellVoltageV: nextElectro.telemetry.nernstVoltageV,
          openCircuitStackVoltageV: nextElectro.telemetry.openCircuitStackVoltageV,
          cellCurrentMa: currentMaRef.current,
          electronDirection: nextElectro.telemetry.electronDirection,
          cathodePlatingThicknessMm: nextElectro.cathodePlatingThicknessMm,
          cathodePlatedMassG: nextElectro.cathodePlatedMassG,
          anodeCorrodedMassG: nextElectro.anodeCorrodedMassG,
          cathodeGasMoles: nextElectro.cathodeGasMoles,
          anodeGasMoles: nextElectro.anodeGasMoles,
          ledBrightness,
          ledCurrentMa,
          ledBurnedOut,
          multimeterVoltageV: mmVoltageV,
          multimeterCurrentMa: mmCurrentMa,
          gelCurrentMa: solvedSnapshot.gel.estimatedCurrentMa,
          gelRunTimeMin: gelTimeMinRef.current,
          gelDyeFrontFraction: solvedSnapshot.gel.dyeFrontFraction,
          leftConcM: nextElectro.leftConcM,
          rightConcM: nextElectro.rightConcM,
        };
        onMetricsUpdate(metrics);
      }
    }
  });

  const handleToggleSwitch = (closed: boolean) => {
    soundEngine.playSwitchClick(closed);
    setLocalSwitchClosed(closed);
    onToggleSwitch?.(closed);
  };

  const handlePotChange = (ohm: number) => {
    soundEngine.playDialTick();
    setLocalPotOhm(ohm);
    onPotentiometerChange?.(ohm);
  };

  const showElectro = focusModule === 'all' || focusModule === 'electro';
  const showCircuits = focusModule === 'all' || focusModule === 'circuits';
  const showGel = focusModule === 'all' || focusModule === 'gel';

  const electroPos: [number, number, number] =
    focusModule === 'all' ? [-0.34, 0.006, 0.02] : [0, 0.006, 0];
  const circuitPos: [number, number, number] =
    focusModule === 'all' ? [0.01, 0.006, 0.02] : [0, 0.006, 0];
  const gelPos: [number, number, number] =
    focusModule === 'all' ? [0.35, 0.006, 0.01] : [0, 0.006, 0];

  const matWidth = focusModule === 'all' ? 1.04 : 0.42;

  return (
    <group
      position={position}
      rotation={rotation}
      scale={scale}
      visible={visible}
      name="electro-bio-sandbox-3d"
    >
      {/* ESD Anti-Static Bench Station Mat */}
      <mesh position={[0, 0.003, 0]} receiveShadow>
        <boxGeometry args={[matWidth, 0.006, 0.42]} />
        <meshStandardMaterial
          color={lightingMode === 'uv_darkroom' ? '#0f172a' : '#1e293b'}
          roughness={0.72}
          metalness={0.08}
        />
      </mesh>
      {/* Crisp cyan edge trim */}
      <mesh position={[0, 0.0062, 0.207]}>
        <boxGeometry args={[matWidth, 0.001, 0.006]} />
        <meshStandardMaterial
          color={lightingMode === 'uv_darkroom' ? '#8b5cf6' : '#0284c7'}
          emissive={lightingMode === 'uv_darkroom' ? '#7c3aed' : '#0ea5e9'}
          emissiveIntensity={lightingMode === 'uv_darkroom' ? 1.1 : 0.35}
        />
      </mesh>

      {/* Station 1: Galvanic / Electrolytic Dual Half-Cells */}
      {showElectro && (
        <GalvanicCellRig3D
          position={electroPos}
          leftElectrode={effectiveState.leftElectrode}
          rightElectrode={effectiveState.rightElectrode}
          saltBridge={effectiveState.saltBridge}
          anodeSide={solvedSnapshot.eTelemetry.anodeSide}
          cathodeSide={solvedSnapshot.eTelemetry.cathodeSide}
          electronDirection={
            effectiveState.saltBridge === 'none' ||
            (effectiveState.powerMode === 'galvanic' && !effectiveState.switchClosed)
              ? 'none'
              : solvedSnapshot.eTelemetry.electronDirection
          }
          currentMa={
            effectiveState.powerMode === 'galvanic'
              ? Math.max(0, mmCurrentMa)
              : solvedSnapshot.eTelemetry.currentMa
          }
          cellVoltageV={solvedSnapshot.eTelemetry.nernstVoltageV}
          platingThicknessMmRef={platingThicknessMmRef}
          corrosionDepthMmRef={corrosionDepthMmRef}
          gasRateRef={gasRateRef}
          currentMaRef={currentMaRef}
          seriesCellCount={effectiveState.seriesCellCount}
        />
      )}

      {/* Station 2: Breadboard, DC Supply, Switch, Potentiometer, LED & Multimeter */}
      {showCircuits && (
        <BreadboardCircuit3D
          position={circuitPos}
          lightingMode={lightingMode}
          powerMode={effectiveState.powerMode}
          dcSupplyVoltageV={effectiveState.dcSupplyVoltageV}
          seriesResistorOhm={effectiveState.seriesResistorOhm}
          potentiometerOhm={effectiveState.potentiometerOhm}
          switchClosed={effectiveState.switchClosed}
          ledColorHex={effectiveState.ledColorHex}
          ledBrightness={ledBrightness}
          ledBurnedOut={ledBurnedOut}
          ledCurrentMa={ledCurrentMa}
          multimeterVoltageV={mmVoltageV}
          multimeterCurrentMa={mmCurrentMa}
          onToggleSwitch={handleToggleSwitch}
          onPotentiometerChange={handlePotChange}
        />
      )}

      {/* Station 3: Gel Electrophoresis Tank with Fluorescent DNA Bands */}
      {showGel && (
        <GelElectrophoresisTank3D
          position={gelPos}
          lightingMode={lightingMode}
          gelResult={solvedSnapshot.gel}
          laneCount={effectiveState.gelConfig.lanes.length}
          voltageV={effectiveState.gelConfig.voltageV}
          running={effectiveState.gelRunning}
        />
      )}
    </group>
  );
}
