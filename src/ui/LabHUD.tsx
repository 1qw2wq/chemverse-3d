import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Atom,
  BookOpen,
  Camera,
  Cpu,
  Eye,
  EyeOff,
  Flame,
  FlaskConical,
  Gauge,
  Grid3x3,
  HelpCircle,
  Layers,
  Lock,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  RotateCcw,
  Smartphone,
  Sparkles,
  Snowflake,
  Sun,
  Thermometer,
  Timer,
  Trash2,
  Unlock,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Slider } from '@/components/ui/slider';
import {
  CAMERA_PRESETS,
  PIECE_METALS,
  computeBalanceGrossMassG,
  getActiveVesselReactions,
  getAllowedDispenseModes,
  getVesselThermalStatus,
  useLabStore,
  type WorkspaceTab,
} from '@/store/labStore';
import { resolveToolBehavior } from '@/engine/chemistry/toolSpecs';
import { useTelemetryStore } from '@/store/telemetryStore';
import { useReplayStore } from '@/store/replayStore';
import { useCurriculumStore } from '@/store/curriculumStore';
import type { CameraPresetId, LabLightingMode } from '@/engine/types';
import { InventoryDrawer } from './InventoryDrawer';
import { ReplayStudioBar } from './ReplayStudioBar';
import { CurriculumHub } from './CurriculumHub';
import { TelemetryDock } from './TelemetryDock';
import { ElectroBioMicroView } from './ElectroBioMicroView';
import { OfflineStatusBadge } from './OfflineManager';
import { cn } from '@/lib/utils';

const LIGHTING_OPTIONS: Array<{
  id: LabLightingMode;
  label: string;
  icon: typeof Sun;
}> = [
  { id: 'daylight', label: 'Daylight', icon: Sun },
  { id: 'dim', label: 'Dim Lab', icon: Moon },
  { id: 'uv_darkroom', label: 'UV Dark', icon: Sparkles },
];

const CAMERA_ORDER: CameraPresetId[] = [
  'overview',
  'bench_focus',
  'flask_closeup',
  'fume_hood',
  'overhead',
];

function shortVesselLabel(label: string): string {
  const cleaned = label
    .replace(/^\d+\s*mL\s*/i, '')
    .replace(/\(.*?\)/g, '')
    .trim();
  const first = cleaned.split(/\s+/)[0] ?? label;
  return first === 'Round-Bottom' ? 'RBF' : first;
}

type MobileSheet = 'none' | 'tools' | 'inspect' | 'plots' | 'curriculum' | 'replay' | 'more';

export function LabHUD() {
  const activeWorkspace = useLabStore((s) => s.activeWorkspace);
  const lightingMode = useLabStore((s) => s.lightingMode);
  const cameraPreset = useLabStore((s) => s.cameraPreset);
  const cameraFocusLabel = useLabStore((s) => s.cameraFocusTarget?.label ?? null);
  const showGrid = useLabStore((s) => s.showGrid);
  const fpsEstimate = useLabStore((s) => s.fpsEstimate);
  const selectedVesselId = useLabStore((s) => s.selectedVesselId);
  const selectedBenchItemId = useLabStore((s) => s.selectedBenchItemId);
  const vessels = useLabStore((s) => s.vessels);
  const inventoryOpen = useLabStore((s) => s.inventoryOpen);
  const telemetryOpen = useLabStore((s) => s.telemetryOpen);
  const curriculumOpen = useLabStore((s) => s.curriculumOpen);
  const showElectroSandbox = useLabStore((s) => s.showElectroSandbox);
  const sandbox = useLabStore((s) => s.sandbox);
  const burner = useLabStore((s) => s.burner);
  const hotplate = useLabStore((s) => s.hotplate);
  const lighter = useLabStore((s) => s.lighter);
  const burette = useLabStore((s) => s.burette);
  const retortStand = useLabStore((s) => s.retortStand);
  const balance = useLabStore((s) => s.balance);
  const probes = useLabStore((s) => s.probes);
  const standMountedVesselId = useLabStore((s) => s.standMountedVesselId);
  const smokeGenerator = useLabStore((s) => s.smokeGenerator);
  const laserPointer = useLabStore((s) => s.laserPointer);
  const benchItems = useLabStore((s) => s.benchItems);
  const activePour = useLabStore((s) => s.activePour);
  const activePipetteAction = useLabStore((s) => s.activePipetteAction);
  const stagedReagent = useLabStore((s) => s.stagedReagent);
  const stagedReagents = useLabStore((s) => s.stagedReagents);
  const activeStagedReagentId = useLabStore((s) => s.activeStagedReagentId);
  const solidParticles = useLabStore((s) => s.solidParticles);
  const mobileMode = useLabStore((s) => s.mobileMode);
  const zenMinimized = useLabStore((s) => s.zenMinimized);

  const selectWorkspace = useLabStore((s) => s.selectWorkspace);
  const setLightingMode = useLabStore((s) => s.setLightingMode);
  const setCameraPreset = useLabStore((s) => s.setCameraPreset);
  const focusCameraOnPoint = useLabStore((s) => s.focusCameraOnPoint);
  const selectVessel = useLabStore((s) => s.selectVessel);
  const toggleGrid = useLabStore((s) => s.toggleGrid);
  const updateVesselParam = useLabStore((s) => s.updateVesselParam);
  const resetBench = useLabStore((s) => s.resetBench);
  const setInventoryOpen = useLabStore((s) => s.setInventoryOpen);
  const setTelemetryOpen = useLabStore((s) => s.setTelemetryOpen);
  const setCurriculumOpen = useLabStore((s) => s.setCurriculumOpen);
  const setMolecularModalOpen = useLabStore((s) => s.setMolecularModalOpen);
  const setOfflineModalOpen = useLabStore((s) => s.setOfflineModalOpen);
  const setShowElectroSandbox = useLabStore((s) => s.setShowElectroSandbox);
  const updateSandbox = useLabStore((s) => s.updateSandbox);
  const setBurner = useLabStore((s) => s.setBurner);
  const setHotplate = useLabStore((s) => s.setHotplate);
  const setLighter = useLabStore((s) => s.setLighter);
  const placeVesselOnHotplate = useLabStore((s) => s.placeVesselOnHotplate);
  const placeVesselOverBurner = useLabStore((s) => s.placeVesselOverBurner);
  const moveVesselOffHeat = useLabStore((s) => s.moveVesselOffHeat);
  const setBurette = useLabStore((s) => s.setBurette);
  const setBuretteMounted = useLabStore((s) => s.setBuretteMounted);
  const setRetortStandVisible = useLabStore((s) => s.setRetortStandVisible);
  const setRetortStandHeight = useLabStore((s) => s.setRetortStandHeight);
  const setBalance = useLabStore((s) => s.setBalance);
  const moveBalance = useLabStore((s) => s.moveBalance);
  const tareBalance = useLabStore((s) => s.tareBalance);
  const mountBottleOnStand = useLabStore((s) => s.mountBottleOnStand);
  const toggleBenchItemOnStand = useLabStore((s) => s.toggleBenchItemOnStand);
  const placeBurnerUnderStand = useLabStore((s) => s.placeBurnerUnderStand);
  const placeLighterUnderStand = useLabStore((s) => s.placeLighterUnderStand);
  const removeHeatUnderStand = useLabStore((s) => s.removeHeatUnderStand);
  const refillBurette = useLabStore((s) => s.refillBurette);
  const setupTitrationBench = useLabStore((s) => s.setupTitrationBench);
  const mountVesselOnStand = useLabStore((s) => s.mountVesselOnStand);
  const toggleThermometer = useLabStore((s) => s.toggleThermometer);
  const moveThermometer = useLabStore((s) => s.moveThermometer);
  const setThermometerImmersed = useLabStore((s) => s.setThermometerImmersed);
  const setSmokeGenerator = useLabStore((s) => s.setSmokeGenerator);
  const setLaserPointer = useLabStore((s) => s.setLaserPointer);
  const dispenseBuretteDrop = useLabStore((s) => s.dispenseBuretteDrop);
  const interactBenchItem = useLabStore((s) => s.interactBenchItem);
  const removeBenchItem = useLabStore((s) => s.removeBenchItem);
  const clearBenchItems = useLabStore((s) => s.clearBenchItems);
  const removeVessel = useLabStore((s) => s.removeVessel);
  const deleteSelected = useLabStore((s) => s.deleteSelected);
  const setMobileMode = useLabStore((s) => s.setMobileMode);
  const setZenMinimized = useLabStore((s) => s.setZenMinimized);
  const setStagedToolMode = useLabStore((s) => s.setStagedToolMode);
  const setStagedDispensing = useLabStore((s) => s.setStagedDispensing);
  const dispenseFromStaged = useLabStore((s) => s.dispenseFromStaged);
  const selectStagedBottle = useLabStore((s) => s.selectStagedBottle);
  const dismissStagedBottle = useLabStore((s) => s.dismissStagedBottle);

  const pressStartMolRef = useRef<number>(0);
  const stopPourHold = () => {
    setStagedDispensing(false);
  };
  const startPourHold = () => {
    pressStartMolRef.current = useLabStore.getState().stagedReagent?.totalAddedMol ?? 0;
    setStagedDispensing(true);
  };
  // Always release pour hold on window blur / unmount (single driver lives in ReagentDispenser3D useFrame)
  useEffect(() => {
    const onBlur = () => setStagedDispensing(false);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      setStagedDispensing(false);
    };
  }, [setStagedDispensing]);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'vessel' | 'equipment' | 'sandbox'>('vessel');
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>('none');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pourTargetId, setPourTargetId] = useState<string>('');
  const [customPourMl, setCustomPourMl] = useState<string>('5');
  const [customPipetteMl, setCustomPipetteMl] = useState<string>('');
  const [, setThermalTick] = useState(0);

  // Refresh live thermal/thermometer readout at ~4 Hz while Vessel or Equipment inspector is open (zero 60 Hz re-render storm)
  useEffect(() => {
    if (!inspectorOpen || (inspectorTab === 'vessel' && !selectedVesselId) || inspectorTab === 'sandbox') return;
    const id = window.setInterval(() => setThermalTick((n) => (n + 1) % 10000), 250);
    return () => window.clearInterval(id);
  }, [inspectorOpen, inspectorTab, selectedVesselId]);

  const plotCount = useTelemetryStore((s) => s.plots.length);
  const activeLabId = useCurriculumStore((s) => s.activeLabId);

  // Clean up hold-to-pour state if bottle is dismissed, mode changes, or leaving Chem Lab workspace
  useEffect(() => {
    if (!stagedReagent || showElectroSandbox) {
      stopPourHold();
    }
  }, [stagedReagent?.reagentId, stagedReagent?.toolMode, Boolean(stagedReagent), showElectroSandbox]);

  // Global keyboard shortcuts (ignored when typing inside inputs/textareas/selects)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'h' || e.key === 'H') {
        setZenMinimized(!useLabStore.getState().zenMinimized);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        useLabStore.getState().deleteSelected();
      } else if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        const lab = useLabStore.getState();
        if (lab.molecularModalOpen) lab.setMolecularModalOpen(false);
        else if (lab.offlineModalOpen) lab.setOfflineModalOpen(false);
        else if (lab.stagedReagent) lab.dismissStagedBottle();
        else if (lab.activeLeftPanel !== 'none') lab.setActiveLeftPanel('none');
        else if (lab.telemetryOpen) lab.setTelemetryOpen(false);
      } else if (e.key === ' ') {
        const labNow = useLabStore.getState();
        if (labNow.activePour?.staged && labNow.activePour.targetId) {
          e.preventDefault();
          if (!e.repeat && !labNow.activePour.isStreaming) {
            labNow.startContinuousPour(
              labNow.activePour.sourceId,
              labNow.activePour.targetId,
              labNow.activePour.flowRate
            );
          }
          return;
        }
        const rep = useReplayStore.getState();
        if (rep.keyframes.length >= 2) {
          e.preventDefault();
          if (rep.mode !== 'playback') rep.enterPlayback();
          else rep.setIsPlaying(!rep.isPlaying);
        }
      } else if (e.key >= '1' && e.key <= '5') {
        const preset = CAMERA_ORDER[parseInt(e.key, 10) - 1];
        if (preset) useLabStore.getState().setCameraPreset(preset);
      } else if (e.key === '?') {
        setShortcutsOpen((v) => !v);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        const labNow = useLabStore.getState();
        if (labNow.activePour?.staged && labNow.activePour.isStreaming && labNow.activePour.targetVolumeMl == null) {
          labNow.stopPour(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [setZenMinimized, shortcutsOpen]);

  const selectedVessel = vessels.find((v) => v.id === selectedVesselId) ?? null;

  const openMobileSheet = (sheet: MobileSheet) => {
    const next: MobileSheet = mobileSheet === sheet ? 'none' : sheet;
    setMobileSheet(next);
    setInventoryOpen(next === 'tools');
    setTelemetryOpen(next === 'plots');
    setCurriculumOpen(next === 'curriculum');
  };

  // Global Zen / Minimize-All single restore chip
  if (zenMinimized) {
    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex items-start justify-end p-3">
        <button
          onClick={() => setZenMinimized(false)}
          className="lab-glass-strong pointer-events-auto flex items-center gap-2 rounded-full border border-cyan-400/50 px-3.5 py-2 text-xs font-semibold text-cyan-100 shadow-lg cursor-pointer hover:border-cyan-300"
          title="Show HUD (H)"
        >
          <Eye className="h-4 w-4 text-cyan-400" />
          <span>Show UI</span>
          <Maximize2 className="h-3.5 w-3.5 text-slate-400" />
        </button>
      </div>
    );
  }

  const renderInspectorBody = () => (
    <CardContent className="flex flex-col gap-2.5 overflow-y-auto pt-2.5">
      {inspectorTab === 'vessel' && (
        <>
          <div className="flex flex-wrap gap-1">
            {vessels.map((v) => {
              const short = shortVesselLabel(v.label);
              const suffix = v.inFumeHood && short !== 'Hood' ? ' (H)' : '';
              return (
                <button
                  key={v.id}
                  onClick={() => selectVessel(v.id)}
                  onDoubleClick={() =>
                    focusCameraOnPoint(
                      [v.position[0], v.position[1] + 0.1, v.position[2]],
                      v.label,
                      0.52
                    )
                  }
                  title="Click to select • Double-click to focus camera"
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer',
                    v.id === selectedVesselId
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                      : 'border-slate-700/70 bg-slate-900/50 text-slate-400 hover:text-slate-200'
                  )}
                >
                  {short}{suffix}
                </button>
              );
            })}
          </div>

          {selectedVessel ? (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="rounded-lg border border-slate-700/45 bg-slate-950/55 p-2">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-slate-400">
                    <Thermometer className="h-3 w-3 text-amber-400" />
                    Temp
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-white">
                    {(selectedVessel.temperatureK - 273.15).toFixed(1)} °C
                  </div>
                </div>
                <div className="rounded-lg border border-slate-700/45 bg-slate-950/55 p-2">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-slate-400">
                    <Gauge className="h-3 w-3 text-cyan-400" />
                    Pressure
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-white">
                    {(selectedVessel.pressurePa / 1000).toFixed(1)} kPa
                  </div>
                </div>
                <div className="rounded-lg border border-slate-700/45 bg-slate-950/55 p-2">
                  <div className="text-[9px] uppercase text-slate-400">pH</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-fuchsia-300">
                    {selectedVessel.pH.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-700/45 bg-slate-950/55 p-2">
                  <div className="text-[9px] uppercase text-slate-400">Vol</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-sky-200">
                    {selectedVessel.volumeMl}/{selectedVessel.capacityMl} mL
                  </div>
                </div>
              </div>

              <Slider
                label="Stir Bar"
                displayValue={`${Math.round(selectedVessel.stirRpm)} RPM`}
                min={0}
                max={1200}
                step={10}
                value={selectedVessel.stirRpm}
                onChange={(stirRpm) =>
                  updateVesselParam(selectedVessel.id, { stirRpm })
                }
              />
              {(() => {
                const liveVessel =
                  useLabStore.getState().vessels.find((v) => v.id === selectedVessel.id) ??
                  selectedVessel;
                const thermal = getVesselThermalStatus(liveVessel, {
                  hotplate,
                  burner,
                  lighter,
                  benchItems,
                });
                const lighterActive =
                  lighter.enabled && lighter.targetVesselId === selectedVessel.id;
                const isHeated =
                  thermal.source === 'hotplate' ||
                  thermal.source === 'burner' ||
                  thermal.source === 'lighter';
                const badgeClass =
                  thermal.source === 'burner'
                    ? 'border-orange-400/50 bg-orange-500/20 text-orange-200'
                    : thermal.source === 'hotplate'
                      ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                      : thermal.source === 'lighter'
                        ? 'border-yellow-400/50 bg-yellow-500/20 text-yellow-100'
                        : thermal.source === 'ice_bath'
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                          : thermal.source === 'exothermic'
                            ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                            : 'border-slate-600/50 bg-slate-800/70 text-slate-300';
                const rateStr = thermal.isBoiling
                  ? 'Boiling Plateau'
                  : `${thermal.rateCPerSec >= 0 ? '+' : ''}${thermal.rateCPerSec.toFixed(1)} °C/s`;

                return (
                  <div
                    className="space-y-1.5 rounded-lg border border-slate-700/50 bg-slate-950/65 p-2"
                    data-testid="thermal-readout-card"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                        {thermal.source === 'ice_bath' ? (
                          <Snowflake className="h-3 w-3 text-sky-300" />
                        ) : (
                          <Flame className={cn('h-3 w-3', isHeated ? 'text-amber-400' : 'text-slate-500')} />
                        )}
                        Thermal Physics
                      </span>
                      <span className={cn('rounded border px-1.5 py-0.5 text-[9px] font-medium', badgeClass)}>
                        {thermal.label}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between font-mono tabular-nums">
                      <div className="text-xs font-semibold text-white">
                        {(liveVessel.temperatureK - 273.15).toFixed(1)} °C{' '}
                        <span className="text-[9.5px] font-normal text-slate-400">
                          ({liveVessel.temperatureK.toFixed(1)} K)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-[10px] font-semibold',
                          thermal.isBoiling
                            ? 'text-cyan-300'
                            : thermal.rateCPerSec > 0.05
                              ? 'text-amber-300'
                              : thermal.rateCPerSec < -0.05
                                ? 'text-sky-300'
                                : 'text-slate-400'
                        )}
                      >
                        {rateStr}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-slate-400">
                      <span>
                        In: <span className="text-amber-300">+{thermal.powerInWatts.toFixed(0)} W</span>
                        {' '}| Loss: <span className="text-sky-300">-{thermal.powerLossWatts.toFixed(0)} W</span>
                      </span>
                      {thermal.source === 'hotplate' && (
                        <span className="text-amber-200/90">Plate {thermal.hotplateSurfaceC.toFixed(0)}°C</span>
                      )}
                      {thermal.isBoiling && (
                        <span className="text-cyan-300">Evap {thermal.evapRateMlPerMin.toFixed(1)} mL/m</span>
                      )}
                    </div>

                    {thermal.flameZone && thermal.flameZone.zoneId !== 'off' && (
                      <div
                        className="flex items-center justify-between rounded border px-1.5 py-0.5 text-[9px] font-medium"
                        style={{
                          borderColor: `${thermal.flameZone.badgeColor}70`,
                          backgroundColor: `${thermal.flameZone.badgeColor}1a`,
                          color: thermal.flameZone.badgeColor,
                        }}
                      >
                        <span className="truncate">{thermal.flameZone.label}</span>
                        <span className="ml-1 shrink-0 font-mono">{thermal.flameZone.flameTempC}°C</span>
                      </div>
                    )}

                    {thermal.dryHeatingWarning && (
                      <div className="rounded border border-rose-400/50 bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">
                        Dry-heating warning! Vessel nearly empty.
                      </div>
                    )}

                    {/* Realistic Lagged Thermometer Bulb Readout */}
                    {(() => {
                      const liveProbes = useLabStore.getState().probes;
                      const attachedHere =
                        liveProbes.thermometer &&
                        liveProbes.thermometerVesselId === selectedVessel.id;
                      const med = liveProbes.thermometerMedium;
                      const medBadge =
                        attachedHere && med === 'liquid'
                          ? { text: 'In Liquid', cls: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' }
                          : attachedHere && med === 'vapor'
                            ? { text: 'Not in Liquid · Air/Vapor', cls: 'border-amber-400/50 bg-amber-500/20 text-amber-200' }
                            : med === 'flame'
                              ? { text: 'Hot Air / Flame', cls: 'border-orange-400/50 bg-orange-500/20 text-orange-200' }
                              : { text: 'Room Air', cls: 'border-slate-600/50 bg-slate-800/70 text-slate-300' };
                      return (
                        <div className="flex items-center justify-between gap-1.5 rounded border border-slate-700/45 bg-slate-900/60 px-1.5 py-1">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <Thermometer className="h-3 w-3 shrink-0 text-rose-400" />
                              <span className="font-mono text-[10px] font-semibold tabular-nums text-white">
                                {(liveProbes.thermometerTempK - 273.15).toFixed(1)} °C
                              </span>
                              <span className={cn('truncate rounded border px-1 py-0 text-[8.5px] font-medium', medBadge.cls)}>
                                {medBadge.text}
                              </span>
                            </div>
                          </div>
                          {attachedHere ? (
                            <Button
                              size="sm"
                              variant={liveProbes.thermometerImmersed ? 'outline' : 'default'}
                              className="h-5 shrink-0 px-1.5 text-[8.5px]"
                              onClick={() => setThermometerImmersed(!liveProbes.thermometerImmersed)}
                            >
                              {liveProbes.thermometerImmersed ? 'Lift to Air' : 'Dip in Liquid'}
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-5 shrink-0 px-1.5 text-[8.5px]"
                              onClick={() =>
                                moveThermometer(
                                  [liveVessel.position[0], liveVessel.position[1] + 0.08, liveVessel.position[2]],
                                  selectedVessel.id
                                )
                              }
                            >
                              Attach Therm.
                            </Button>
                          )}
                        </div>
                      );
                    })()}

                    {(thermal.isBoiling || thermal.isSuperheating || thermal.isFreezing) && (
                      <div
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[9.5px] font-medium',
                          thermal.isSuperheating
                            ? 'bg-rose-500/20 text-rose-200 border border-rose-400/40'
                            : thermal.isBoiling
                              ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-400/35'
                              : 'bg-sky-500/15 text-sky-200 border border-sky-400/35'
                        )}
                      >
                        {thermal.isSuperheating
                          ? `Superheating (sealed)! Pressure rising (${(liveVessel.pressurePa / 1000).toFixed(0)} kPa)`
                          : thermal.isBoiling
                            ? `Boiling at ${(thermal.boilingPointK - 273.15).toFixed(1)} °C — releasing steam`
                            : 'Freezing point reached (≤ 0 °C)'}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1 pt-0.5">
                      <Button
                        size="sm"
                        variant={thermal.source === 'hotplate' ? 'default' : 'outline'}
                        className="h-6 px-1.5 text-[9.5px]"
                        onClick={() => placeVesselOnHotplate(selectedVessel.id)}
                      >
                        Put on Hotplate
                      </Button>
                      <Button
                        size="sm"
                        variant={thermal.source === 'burner' ? 'default' : 'outline'}
                        className="h-6 px-1.5 text-[9.5px]"
                        onClick={() => placeVesselOverBurner(selectedVessel.id)}
                      >
                        Place Over Burner
                      </Button>
                      <Button
                        size="sm"
                        variant={lighterActive ? 'default' : 'outline'}
                        className="h-6 px-1.5 text-[9.5px]"
                        onClick={() =>
                          setLighter({
                            enabled: !lighterActive,
                            targetVesselId: !lighterActive ? selectedVessel.id : null,
                          })
                        }
                      >
                        {lighterActive ? 'Stop Lighter' : 'Hold Lighter'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-6 px-1.5 text-[9.5px]"
                        onClick={() => moveVesselOffHeat(selectedVessel.id)}
                      >
                        Move Off Heat
                      </Button>
                    </div>
                    <p className="text-[8.5px] leading-tight text-slate-500">
                      Drag vessel onto the Hotplate or Burner tripod, or use controls above. Adjust appliance dial in Equipment tab.
                    </p>
                  </div>
                );
              })()}
              {/* Read-only physical reaction state badges (never editable fake sliders!) */}
              {(selectedVessel.sedimentHeight > 0.01 ||
                selectedVessel.emissiveIntensity > 0.05 ||
                selectedVessel.crystalProgress > 0.02 ||
                selectedVessel.foamExpansion > 0.05) && (
                <div className="flex flex-wrap gap-1 border-t border-slate-700/45 pt-2">
                  {selectedVessel.sedimentHeight > 0.01 && (
                    <span className="rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-200">
                      Precipitate: {Math.round(selectedVessel.sedimentHeight * 100)}%
                    </span>
                  )}
                  {selectedVessel.emissiveIntensity > 0.05 && (
                    <span className="rounded border border-blue-400/45 bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-medium text-blue-200">
                      Luminescence: Active
                    </span>
                  )}
                  {selectedVessel.crystalProgress > 0.02 && (
                    <span className="rounded border border-cyan-400/45 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-medium text-cyan-200">
                      Crystals: {Math.round(selectedVessel.crystalProgress * 100)}%
                    </span>
                  )}
                  {selectedVessel.foamExpansion > 0.05 && (
                    <span className="rounded border border-emerald-400/45 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-medium text-emerald-200">
                      Foam: Active
                    </span>
                  )}
                </div>
              )}

              {(selectedVessel.kind === 'separatory_funnel' || selectedVessel.kind === 'burette') && (
                <div className="grid grid-cols-2 gap-1.5 border-t border-slate-700/45 pt-2">
                  {selectedVessel.kind === 'separatory_funnel' ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-[10px]"
                        onClick={() => useLabStore.getState().drainSeparatoryLayer(selectedVessel.id)}
                      >
                        Drain Bottom Layer
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="text-[10px]"
                        onClick={() => {
                          useLabStore.getState().updateVesselParam(selectedVessel.id, { stirRpm: 600 });
                          window.setTimeout(() => useLabStore.getState().updateVesselParam(selectedVessel.id, { stirRpm: 0 }), 900);
                        }}
                      >
                        Shake &amp; Mix
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-[10px]"
                        onClick={() => useLabStore.getState().dispenseFromBuretteVessel(selectedVessel.id, 0.05)}
                      >
                        Drop 0.05 mL
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="text-[10px]"
                        onClick={() => useLabStore.getState().dispenseFromBuretteVessel(selectedVessel.id, 1.0)}
                      >
                        Drain 1 mL
                      </Button>
                    </>
                  )}
                </div>
              )}

              {selectedVessel.volumeMl > 0.1 && (vessels.length > 1 || burette.visible) && (() => {
                const otherVessels = vessels.filter((v) => v.id !== selectedVessel.id);
                const resolvedTarget =
                  pourTargetId && (pourTargetId === '__burette__' || otherVessels.some((v) => v.id === pourTargetId))
                    ? pourTargetId
                    : (otherVessels[0]?.id ?? (burette.visible ? '__burette__' : ''));
                const doPour = (vol: number) => {
                  if (!resolvedTarget) return;
                  if (resolvedTarget === '__burette__') {
                    useLabStore.getState().pourVesselIntoBurette(selectedVessel.id, vol);
                  } else {
                    useLabStore.getState().pourVessel(selectedVessel.id, resolvedTarget, vol);
                  }
                };
                return (
                  <div className="space-y-1.5 rounded-lg border border-cyan-500/30 bg-slate-950/60 p-2">
                    <div className="flex items-center justify-between gap-1 text-[9.5px]">
                      <span className="font-semibold text-cyan-200">Pour Into</span>
                      <select
                        value={resolvedTarget}
                        onChange={(e) => setPourTargetId(e.target.value)}
                        className="max-w-[140px] truncate rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9.5px] text-white"
                      >
                        {otherVessels.map((v) => (
                          <option key={v.id} value={v.id}>{shortVesselLabel(v.label)} ({v.volumeMl.toFixed(0)} mL)</option>
                        ))}
                        {burette.visible && <option value="__burette__">Burette (50 mL)</option>}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <Button
                        size="sm"
                        variant="default"
                        className="h-6 bg-cyan-600/80 px-1.5 text-[9px] text-white hover:bg-cyan-500"
                        onClick={() => {
                          if (!resolvedTarget) return;
                          useLabStore.getState().stagePour(selectedVessel.id, resolvedTarget);
                        }}
                      >
                        Open Tilt-Pour Controls
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 border-cyan-400/50 px-1.5 text-[9px] text-cyan-200"
                        onPointerDown={() => {
                          if (!resolvedTarget) return;
                          useLabStore.getState().startContinuousPour(selectedVessel.id, resolvedTarget, 10);
                        }}
                        onPointerUp={() => useLabStore.getState().stopPour(true)}
                        onPointerLeave={() => {
                          if (useLabStore.getState().activePour?.isStreaming && useLabStore.getState().activePour?.targetVolumeMl == null) {
                            useLabStore.getState().stopPour(true);
                          }
                        }}
                      >
                        Hold to Pour
                      </Button>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      <Button size="sm" variant="outline" className="h-5 px-1 text-[8.5px]" onClick={() => doPour(5)}>+5 mL</Button>
                      <Button size="sm" variant="outline" className="h-5 px-1 text-[8.5px]" onClick={() => doPour(10)}>+10 mL</Button>
                      <Button size="sm" variant="outline" className="h-5 px-1 text-[8.5px]" onClick={() => doPour(selectedVessel.volumeMl * 0.5)}>Half</Button>
                      <Button size="sm" variant="secondary" className="h-5 px-1 text-[8.5px]" onClick={() => doPour(selectedVessel.volumeMl)}>All</Button>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-1.5 border-t border-slate-700/45 pt-2">
                <Button
                  size="sm"
                  variant={selectedVessel.sealed ? 'default' : 'outline'}
                  className="text-[10px]"
                  onClick={() => updateVesselParam(selectedVessel.id, { sealed: !selectedVessel.sealed })}
                >
                  {selectedVessel.sealed ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                  {selectedVessel.sealed ? 'Unseal' : 'Seal Stopper'}
                </Button>
                <Button
                  size="sm"
                  variant={standMountedVesselId === selectedVessel.id ? 'default' : 'outline'}
                  className="text-[10px]"
                  onClick={() =>
                    mountVesselOnStand(
                      standMountedVesselId === selectedVessel.id ? null : selectedVessel.id
                    )
                  }
                >
                  {standMountedVesselId === selectedVessel.id ? 'Off Stand' : 'Put on Stand'}
                </Button>
              </div>

              <Button
                size="sm"
                variant="destructive"
                className="w-full text-[10px]"
                title="Delete Vessel (Del)"
                aria-label="Delete Vessel"
                onClick={() => removeVessel(selectedVessel.id)}
              >
                <Trash2 className="h-3 w-3" />
                Delete Vessel
              </Button>

              {/* Live Reactions in Beaker */}
              {(() => {
                const activeRxns = getActiveVesselReactions(selectedVessel);
                const vesselSolids = solidParticles.filter((sp) => sp.vesselId === selectedVessel.id);
                const solidCounts: Record<string, number> = {};
                for (const sp of vesselSolids) {
                  solidCounts[sp.reagentId] = (solidCounts[sp.reagentId] ?? 0) + 1;
                }
                const contentEntries = Object.entries(selectedVessel.contents)
                  .filter(([, mol]) => mol > 1e-6)
                  .sort((a, b) => b[1] - a[1]);
                return (
                  <div className="space-y-2 border-t border-slate-700/45 pt-2">
                    <div className="rounded-lg border border-cyan-500/30 bg-slate-950/75 p-2 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                          Live Reactions in Beaker
                        </span>
                        <Badge variant={activeRxns.length > 0 ? 'success' : 'secondary'} className="text-[8px] px-1.5 py-0">
                          {activeRxns.length}
                        </Badge>
                      </div>
                      {activeRxns.length === 0 ? (
                        <p className="text-[9.5px] text-slate-400">
                          No active reaction yet — add reactive reagents using Bottle / Pour / Pipette / Spoon.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {activeRxns.slice(0, 4).map((rxn) => (
                            <div key={rxn.ruleId} className="rounded-md border border-slate-700/60 bg-slate-900/70 p-1.5 space-y-0.5">
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-[10px] font-semibold text-white">{rxn.name}</span>
                                <Badge variant={rxn.deltaH < -1 ? 'warning' : rxn.deltaH > 1 ? 'default' : 'secondary'} className="text-[8px] px-1 py-0 shrink-0">
                                  {rxn.deltaH !== 0 ? `ΔH ${rxn.deltaH > 0 ? '+' : ''}${rxn.deltaH.toFixed(0)} kJ` : rxn.category}
                                </Badge>
                              </div>
                              <div className="font-mono text-[9px] text-cyan-200 break-words">{rxn.equation}</div>
                              {rxn.ionicEquation && (
                                <div className="font-mono text-[8.5px] text-violet-200/90 break-words">{rxn.ionicEquation}</div>
                              )}
                              <div className="flex items-center justify-between text-[8.5px] text-slate-400">
                                <span className="truncate">{rxn.visualSummary}</span>
                                <span className="font-mono text-emerald-300 shrink-0 ml-1">
                                  {rxn.rate > 0 ? `${rxn.rate.toFixed(4)} M/s` : 'ready'}
                                </span>
                              </div>
                              {(rxn.limitingReagent || rxn.progressPct !== undefined) && (
                                <div className="flex items-center justify-between text-[8px] font-mono text-slate-400">
                                  <span>Limiting: <strong className="text-amber-300">{rxn.limitingReagent ?? 'n/a'}</strong></span>
                                  <span>Progress: <strong className="text-cyan-300">{rxn.progressPct ?? 0}%</strong></span>
                                </div>
                              )}
                              <p className="text-[8.5px] leading-snug text-slate-300">{rxn.description}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-700/50 bg-slate-950/60 p-2 space-y-1">
                      <div className="flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                        <span>Solids &amp; Contents</span>
                        <span className="font-mono text-amber-300">{vesselSolids.length} chunks</span>
                      </div>
                      {Object.keys(solidCounts).length > 0 && (
                        <div className="flex flex-wrap gap-1 pb-0.5">
                          {Object.entries(solidCounts).map(([rid, count]) => (
                            <span key={rid} className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[8.5px] text-amber-200">
                              {rid}(s): {count}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1">
                        {contentEntries.slice(0, 8).map(([rid, mol]) => (
                          <span key={rid} className="rounded border border-slate-700/70 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[8.5px] text-slate-300">
                            {rid}: {mol < 0.01 ? mol.toFixed(4) : mol.toFixed(2)}m
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </>
          ) : vessels.length === 0 && benchItems.length === 0 && !showElectroSandbox ? (
            <div className="rounded-xl border border-dashed border-cyan-500/40 bg-slate-950/70 p-3 space-y-2.5">
              <div className="text-center">
                <p className="text-[11px] font-semibold text-white">Bench is ready</p>
                <p className="text-[9.5px] text-slate-400">Follow 3 quick steps to start experimenting:</p>
              </div>
              <ol className="space-y-1 text-[9.5px] text-slate-300">
                <li><strong className="text-cyan-300">1.</strong> Pick a Course or spawn glassware from Tools</li>
                <li><strong className="text-cyan-300">2.</strong> Click <strong className="text-white">Bottle</strong> to Pour, Pipette, or Spoon reagents</li>
                <li><strong className="text-cyan-300">3.</strong> Inspect Live Reactions &amp; plot custom graphs</li>
              </ol>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" className="flex-1 text-[10px]" onClick={() => setInventoryOpen(true)}>
                  Browse Tools
                </Button>
                <Button size="sm" variant="uv" className="flex-1 text-[10px]" onClick={() => selectWorkspace('courses')}>
                  Pick a Course
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-center text-[11px] text-slate-400">Select a vessel on the bench.</p>
          )}
        </>
      )}

      {inspectorTab === 'equipment' && (
        <div className="space-y-2.5 text-[11px]">
          {/* Magnetic Hotplate & Stirrer */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Hotplate &amp; Stirrer</span>
              <Button size="sm" variant={hotplate.enabled ? 'destructive' : 'outline'} className="h-6 px-2 text-[10px]" onClick={() => setHotplate({ enabled: !hotplate.enabled })}>
                {hotplate.enabled ? 'Off' : 'On'}
              </Button>
            </div>
            <Slider
              label="Heat Temp"
              displayValue={`${Math.round(hotplate.targetTempK - 273.15)} °C`}
              min={298.15}
              max={623.15}
              step={5}
              value={hotplate.targetTempK}
              onChange={(targetTempK) => setHotplate({ targetTempK, enabled: true })}
            />
            <Slider
              label="Stir Speed"
              displayValue={`${Math.round(hotplate.stirRpm)} RPM`}
              min={0}
              max={1200}
              step={20}
              value={hotplate.stirRpm}
              onChange={(stirRpm) => setHotplate({ stirRpm, enabled: true })}
            />
          </div>

          {/* Bunsen Burner */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-semibold text-white">Bunsen Burner</span>
                <Badge
                  variant="default"
                  className={
                    burner.enabled
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40 text-[8px] px-1 py-0'
                      : 'bg-slate-700/40 text-slate-400 border border-slate-600/40 text-[8px] px-1 py-0'
                  }
                >
                  {burner.enabled ? 'Lit' : 'Off'}
                </Badge>
              </div>
              <Button size="sm" variant={burner.enabled ? 'destructive' : 'outline'} className="h-6 px-2 text-[10px]" onClick={() => setBurner({ enabled: !burner.enabled })}>
                {burner.enabled ? 'Turn Off' : 'Ignite'}
              </Button>
            </div>
            <Slider
              label="Flame Height"
              displayValue={`${Math.round(burner.gasFlow * 100)}%`}
              min={0.1}
              max={1}
              step={0.05}
              value={burner.gasFlow}
              onChange={(gasFlow) => setBurner({ gasFlow })}
            />
            <Slider label="Air Collar" displayValue={burner.airCollarOpen > 0.5 ? 'Blue' : 'Yellow'} min={0} max={1} step={0.05} value={burner.airCollarOpen} onChange={(airCollarOpen) => setBurner({ airCollarOpen })} />
          </div>

          {/* Retort Stand Rig */}
          <div className="rounded-lg border border-sky-500/35 bg-slate-900/70 p-2 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate font-semibold text-white">Retort Stand Rig</span>
                <Badge variant="secondary" className="text-[8px] px-1 py-0">
                  {(retortStand.mountedVesselId ? 1 : 0) +
                    (retortStand.mountedBottleId ? 1 : 0) +
                    retortStand.mountedBenchItemIds.length} on stand
                </Badge>
              </div>
              <Button
                size="sm"
                variant={retortStand.visible ? 'default' : 'outline'}
                className="h-5 px-1.5 text-[9px]"
                onClick={() => setRetortStandVisible(!retortStand.visible)}
              >
                {retortStand.visible ? 'Hide' : 'Show'}
              </Button>
            </div>
            <Slider
              label="Clamp Height"
              displayValue={`${(retortStand.ringHeight * 100).toFixed(1)} cm`}
              min={0.145}
              max={0.340}
              step={0.005}
              value={retortStand.ringHeight}
              onChange={(h) => setRetortStandHeight(h)}
            />
            {(() => {
              const standVessel = retortStand.mountedVesselId
                ? vessels.find((v) => v.id === retortStand.mountedVesselId)
                : undefined;
              const liveStatus = standVessel
                ? getVesselThermalStatus(standVessel, {
                    hotplate,
                    burner,
                    lighter,
                    benchItems,
                    retortStand,
                  })
                : null;
              if (!liveStatus?.flameZone || liveStatus.flameZone.zoneId === 'off') return null;
              const fz = liveStatus.flameZone;
              return (
                <div
                  className="flex items-center justify-between rounded border px-1.5 py-0.5 text-[9px] font-medium"
                  style={{
                    borderColor: `${fz.badgeColor}70`,
                    backgroundColor: `${fz.badgeColor}1a`,
                    color: fz.badgeColor,
                  }}
                >
                  <span className="truncate">{fz.label}</span>
                  <span className="ml-1 shrink-0 font-mono">{fz.flameTempC}°C · {fz.powerWatts} W</span>
                </div>
              );
            })()}
            <div className="grid grid-cols-3 gap-1">
              <Button
                size="sm"
                variant={retortStand.underStandHeat === 'burner' ? 'default' : 'outline'}
                className="h-6 px-1 text-[9px]"
                onClick={placeBurnerUnderStand}
              >
                Burner Under
              </Button>
              <Button
                size="sm"
                variant={retortStand.underStandHeat === 'lighter' ? 'default' : 'outline'}
                className="h-6 px-1 text-[9px]"
                onClick={placeLighterUnderStand}
              >
                Lighter Under
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-6 px-1 text-[9px]"
                onClick={removeHeatUnderStand}
              >
                No Heat
              </Button>
            </div>
            <p className="text-[8.5px] leading-tight text-slate-400">
              Drag the stand base/rod in 3D to move all connected vessels, bottles, tools &amp; burner together.
            </p>
          </div>

          {/* Analytical Balance */}
          <div className="rounded-lg border border-emerald-500/35 bg-slate-900/70 p-2 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate font-semibold text-white">Analytical Balance</span>
              <Button
                size="sm"
                variant={balance.enabled ? 'default' : 'outline'}
                className="h-5 px-1.5 text-[9px]"
                onClick={() => setBalance({ enabled: !balance.enabled })}
              >
                {balance.enabled ? 'Hide' : 'Show'}
              </Button>
            </div>
            <div className="flex items-center justify-between rounded bg-slate-950/75 px-2 py-1 font-mono text-[10px]">
              <span className="text-slate-400">Net Mass</span>
              <span className="font-bold text-emerald-300 tabular-nums">
                {(
                  computeBalanceGrossMassG({
                    balance,
                    vessels,
                    stagedReagents,
                    benchItems,
                  }) - balance.taredOffsetG
                ).toFixed(balance.precisionDecimals ?? 4)}{' '}
                g
              </span>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-6 flex-1 text-[9.5px]" onClick={tareBalance}>
                Tare (0.00 g)
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-6 flex-1 text-[9.5px]"
                disabled={!selectedVessel}
                onClick={() => {
                  if (!selectedVessel) return;
                  if (!balance.enabled) moveBalance(balance.position);
                  const bp = useLabStore.getState().balance.position;
                  useLabStore.setState((s) => ({
                    vessels: s.vessels.map((v) =>
                      v.id === selectedVessel.id
                        ? { ...v, position: [bp[0], bp[1] + 0.056, bp[2]] as [number, number, number] }
                        : v
                    ),
                    balance: { ...s.balance, enabled: true, vesselId: selectedVessel.id },
                  }));
                }}
              >
                Weigh Vessel
              </Button>
            </div>
          </div>

          {/* Long Tube (50 mL Burette) */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/30" style={{ backgroundColor: burette.colorHex }} />
                <span className="truncate font-semibold text-white">Burette ({burette.volumeMl.toFixed(1)} mL)</span>
              </div>
              <Button size="sm" variant={burette.mountedOnStand ? 'default' : 'outline'} className="h-5 px-1.5 text-[9px]" onClick={() => setBuretteMounted(!burette.mountedOnStand)}>
                {burette.mountedOnStand ? 'Take off Stand' : 'Put on Stand'}
              </Button>
            </div>
            <div className="truncate text-[9.5px] text-slate-400">
              Loaded: <span className="text-cyan-200">{burette.reagentName}</span> • Delivered: <span className="font-mono text-amber-300">{burette.deliveredMl.toFixed(2)} mL</span>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-6 flex-1 text-[10px]" onClick={() => dispenseBuretteDrop(0.05)}>+0.05 mL</Button>
              <Button size="sm" variant="secondary" className="h-6 flex-1 text-[10px]" onClick={() => dispenseBuretteDrop(1)}>+1 mL</Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => refillBurette()}>Refill</Button>
            </div>
            <div className="grid grid-cols-2 gap-1 pt-0.5">
              <Button size="sm" variant="outline" className="h-5 text-[9px]" onClick={() => setupTitrationBench('strong_acid')}>
                Strong (HCl)
              </Button>
              <Button size="sm" variant="outline" className="h-5 text-[9px]" onClick={() => setupTitrationBench('weak_acid')}>
                Weak (CH₃COOH)
              </Button>
            </div>
          </div>

          {/* Grabbable Thermometer */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Grabbable Thermometer</span>
              <Button size="sm" variant={probes.thermometer ? 'destructive' : 'outline'} className="h-6 px-2 text-[10px]" onClick={toggleThermometer}>
                {probes.thermometer ? 'Off' : 'On'}
              </Button>
            </div>
            <div className="flex items-center justify-between text-[9.5px] text-slate-400">
              <span>
                {probes.thermometerMedium === 'liquid'
                  ? 'In vessel liquid'
                  : probes.thermometerMedium === 'vapor'
                    ? 'Not in liquid (air/vapor)'
                    : probes.thermometerMedium === 'flame'
                      ? 'Over hot air / flame'
                      : 'Benchtop ambient'}
              </span>
              <span className="font-mono text-amber-300">
                {(probes.thermometerTempK - 273.15).toFixed(1)} °C
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Smoke Generator</span>
              <Button size="sm" variant={smokeGenerator.enabled ? 'destructive' : 'outline'} className="h-6 px-2 text-[10px]" onClick={() => setSmokeGenerator({ enabled: !smokeGenerator.enabled })}>
                {smokeGenerator.enabled ? 'Stop' : 'Emit'}
              </Button>
            </div>
            <select
              value={smokeGenerator.mode}
              onChange={(e) => setSmokeGenerator({ mode: e.target.value as typeof smokeGenerator.mode })}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-white"
            >
              <option value="dry_ice">Dry Ice (Heavy CO₂)</option>
              <option value="white_fog">NH₃ + HCl White Smoke</option>
              <option value="no2">NO₂ Brown Vapor</option>
              <option value="br2">Br₂ Orange Vapor</option>
              <option value="i2">I₂ Violet Sublimation</option>
              <option value="tyndall_mist">Tyndall Mist</option>
            </select>
          </div>

          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 flex items-center justify-between">
            <span className="font-semibold text-white">Laser Pointer</span>
            <Button size="sm" variant={laserPointer.enabled ? 'default' : 'outline'} className="h-6 px-2 text-[10px]" onClick={() => setLaserPointer({ enabled: !laserPointer.enabled })}>
              {laserPointer.enabled ? 'ON' : 'OFF'}
            </Button>
          </div>

          {benchItems.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-700/45 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Spawned Bench Items ({benchItems.length})
                </span>
                <button
                  onClick={clearBenchItems}
                  className="rounded px-1.5 py-0.5 text-[9px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                  title="Clear all spawned bench items"
                >
                  Clear All
                </button>
              </div>
              {benchItems.map((it) => (
                <div
                  key={it.id}
                  onDoubleClick={() =>
                    focusCameraOnPoint(
                      [it.position[0], it.position[1] + 0.08, it.position[2]],
                      it.name,
                      0.46
                    )
                  }
                  title="Double-click to focus camera on item"
                  className={cn(
                    'rounded-lg border p-2',
                    selectedBenchItemId === it.id
                      ? 'border-cyan-400/60 bg-cyan-500/10'
                      : 'border-slate-700/50 bg-slate-900/70'
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-white text-[10px]">{it.name}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant={retortStand.mountedBenchItemIds.includes(it.id) ? 'default' : 'outline'}
                        className="h-5 px-1.5 text-[9px]"
                        onClick={() => toggleBenchItemOnStand(it.id)}
                      >
                        {retortStand.mountedBenchItemIds.includes(it.id) ? 'Unclamp' : 'Stand'}
                      </Button>
                      <Button size="sm" variant="outline" className="h-5 px-1.5 text-[9px]" onClick={() => interactBenchItem(it.id)}>Use</Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5 text-rose-300 hover:bg-rose-500/20 hover:text-rose-200"
                        title={`Delete ${it.name}`}
                        aria-label={`Delete ${it.name}`}
                        onClick={() => removeBenchItem(it.id)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-slate-400">
                    {it.sampledColorHex && <span className="inline-block h-2 w-2 rounded-full border border-white/30" style={{ backgroundColor: it.sampledColorHex }} />}
                    <span className="truncate">{it.statusText}</span>
                    {it.pipettePayload && (
                      <span className="ml-auto shrink-0 rounded bg-cyan-500/20 px-1 py-0 font-mono text-[8px] text-cyan-200">
                        {it.pipettePayload.capacityMl < 1
                          ? `${(it.pipettePayload.volumeMl * 1000).toFixed(0)}/${(it.pipettePayload.capacityMl * 1000).toFixed(0)} µL`
                          : `${it.pipettePayload.volumeMl.toFixed(1)}/${it.pipettePayload.capacityMl.toFixed(0)} mL`}
                      </span>
                    )}
                  </div>
                  {resolveToolBehavior(it.toolId, it.name, it.itemModel).kind === 'test_tube_rack' && (
                    <div className="mt-1 flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-5 flex-1 px-1.5 text-[8.5px]"
                        onClick={() => useLabStore.getState().rackVesselInSlot(it.id)}
                      >
                        Add Test Tube
                      </Button>
                    </div>
                  )}
                  {(it.itemModel === 'dropper_pipette' || it.itemModel === 'pipette_pump') &&
                    resolveToolBehavior(it.toolId, it.name, it.itemModel).kind !== 'melting_point' && (
                    <div className="mt-1 grid grid-cols-3 gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-5 px-1 text-[8.5px]"
                        onClick={() => useLabStore.getState().aspiratePipette(it.id)}
                      >
                        Draw
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-5 px-1 text-[8.5px]"
                        disabled={!it.pipettePayload || it.pipettePayload.volumeMl <= 0.01}
                        onClick={() => useLabStore.getState().dispensePipette(it.id, undefined, it.itemModel === 'pipette_pump' ? 1.0 : 0.25)}
                      >
                        Drop
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-5 px-1 text-[8.5px]"
                        disabled={!it.pipettePayload || it.pipettePayload.volumeMl <= 0.01}
                        onClick={() => useLabStore.getState().dispensePipette(it.id)}
                      >
                        Dispense
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {inspectorTab === 'sandbox' && (
        <div className="space-y-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">3D Electro / Bio / Circuits</span>
            <Button size="sm" variant={showElectroSandbox ? 'default' : 'outline'} className="h-6 px-2 text-[10px]" onClick={() => setShowElectroSandbox(!showElectroSandbox)}>
              {showElectroSandbox ? 'Shown' : 'Show'}
            </Button>
          </div>

          <ElectroBioMicroView />

          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-700/50 bg-slate-950/60 p-2">
            <div>
              <div className="text-[9px] text-slate-400">Source EMF</div>
              <div className="font-mono text-xs text-cyan-300">{sandbox.cellVoltageV.toFixed(2)} V</div>
            </div>
            <div>
              <div className="text-[9px] text-slate-400">MNA Current</div>
              <div className="font-mono text-xs text-amber-300">{sandbox.cellCurrentMa.toFixed(1)} mA</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button size="sm" variant={sandbox.switchClosed ? 'default' : 'secondary'} className="flex-1 text-[10px]" onClick={() => updateSandbox({ switchClosed: !sandbox.switchClosed })}>
              Switch: {sandbox.switchClosed ? 'Closed' : 'Open'}
            </Button>
            <Badge variant={sandbox.ledBurnedOut ? 'danger' : sandbox.ledBrightness > 0.05 ? 'success' : 'secondary'}>
              {sandbox.ledBurnedOut ? 'BURNT' : sandbox.ledBrightness > 0.05 ? `LED ${Math.round(sandbox.ledBrightness * 100)}%` : 'OFF'}
            </Badge>
          </div>

          {!sandbox.ledBurnedOut && sandbox.switchClosed && sandbox.cellVoltageV < sandbox.ledForwardVoltageV && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[9.5px] text-amber-200">
              Source <strong>{sandbox.cellVoltageV.toFixed(2)} V</strong> &lt; LED forward voltage <strong>{sandbox.ledForwardVoltageV.toFixed(2)} V</strong>. Use <strong>2× / 3×</strong> cells in series or switch to DC Supply!
            </div>
          )}

          {sandbox.ledBurnedOut && (
            <Button size="sm" variant="destructive" className="w-full text-[10px]" onClick={() => updateSandbox({ ledBurnedOut: false, resistorOhm: 220 })}>
              Replace Burned LED (Set 220 Ω)
            </Button>
          )}

          {/* Electro Controls */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-1.5">
            <div className="text-[9.5px] font-semibold uppercase tracking-wider text-cyan-300">Electrochemistry</div>
            <div className="grid grid-cols-2 gap-1.5">
              <select value={sandbox.anodeMetal} onChange={(e) => updateSandbox({ anodeMetal: e.target.value as typeof sandbox.anodeMetal })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                {['Mg', 'Zn', 'Fe', 'Cu', 'Ag', 'Pt', 'C'].map((m) => <option key={m} value={m}>Anode: {m}</option>)}
              </select>
              <select value={sandbox.cathodeMetal} onChange={(e) => updateSandbox({ cathodeMetal: e.target.value as typeof sandbox.cathodeMetal })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                {['Mg', 'Zn', 'Fe', 'Cu', 'Ag', 'Pt', 'C'].map((m) => <option key={m} value={m}>Cathode: {m}</option>)}
              </select>
            </div>
            <div className="flex items-center justify-between gap-1 text-[10px]">
              <span className="text-slate-400">Series Cells:</span>
              <div className="flex gap-1">
                {([1, 2, 3] as const).map((n) => (
                  <button key={n} onClick={() => updateSandbox({ seriesCellCount: n })} className={cn('rounded px-2 py-0.5 font-mono text-[9.5px] cursor-pointer', sandbox.seriesCellCount === n ? 'bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50' : 'bg-slate-800 text-slate-400')}>
                    {n}×
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <select value={sandbox.saltBridge} onChange={(e) => updateSandbox({ saltBridge: e.target.value as typeof sandbox.saltBridge })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                <option value="KCl">Bridge: KCl</option>
                <option value="KNO3">Bridge: KNO₃</option>
                <option value="none">Bridge: Removed</option>
              </select>
              <select value={sandbox.cellMode} onChange={(e) => updateSandbox({ cellMode: e.target.value as typeof sandbox.cellMode })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                <option value="galvanic">Galvanic</option>
                <option value="electrolytic">Electrolytic</option>
              </select>
            </div>
            <Slider label="Electrolyte Conc" displayValue={`${sandbox.electrolyteConcM.toFixed(2)} M`} min={0.05} max={2.5} step={0.05} value={sandbox.electrolyteConcM} onChange={(electrolyteConcM) => updateSandbox({ electrolyteConcM })} />
          </div>

          {/* Circuits Controls */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-1.5">
            <div className="text-[9.5px] font-semibold uppercase tracking-wider text-amber-300">Circuits &amp; LED</div>
            <div className="flex gap-1">
              <button onClick={() => updateSandbox({ powerMode: 'galvanic' })} className={cn('flex-1 rounded py-1 text-[9.5px] font-medium cursor-pointer', sandbox.powerMode === 'galvanic' ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/40' : 'bg-slate-800 text-slate-400')}>Galvanic Cell</button>
              <button onClick={() => updateSandbox({ powerMode: 'dc_supply' })} className={cn('flex-1 rounded py-1 text-[9.5px] font-medium cursor-pointer', sandbox.powerMode === 'dc_supply' ? 'bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/40' : 'bg-slate-800 text-slate-400')}>DC Supply</button>
            </div>
            {sandbox.powerMode === 'dc_supply' && (
              <Slider label="DC Voltage" displayValue={`${sandbox.supplyVoltageV.toFixed(1)} V`} min={0} max={12} step={0.1} value={sandbox.supplyVoltageV} onChange={(supplyVoltageV) => updateSandbox({ supplyVoltageV })} />
            )}
            <div className="flex flex-wrap gap-1">
              {[
                { label: 'Red 1.85V', color: '#ef4444', vf: 1.85 },
                { label: 'Green 1.85V', color: '#22c55e', vf: 1.85 },
                { label: 'Amber 2.0V', color: '#f59e0b', vf: 2.0 },
                { label: 'Blue 3.0V', color: '#3b82f6', vf: 3.0 },
              ].map((led) => (
                <button
                  key={led.label}
                  onClick={() => updateSandbox({ ledColorHex: led.color, ledForwardVoltageV: led.vf })}
                  className={cn(
                    'rounded border px-1.5 py-0.5 text-[9px] cursor-pointer',
                    sandbox.ledColorHex === led.color ? 'border-white/70 bg-slate-800 text-white' : 'border-slate-700 bg-slate-950 text-slate-400'
                  )}
                >
                  {led.label}
                </button>
              ))}
            </div>
            <Slider label="Load Resistor" displayValue={`${sandbox.resistorOhm} Ω`} min={10} max={1000} step={10} value={sandbox.resistorOhm} onChange={(resistorOhm) => updateSandbox({ resistorOhm })} />
            <Slider label="Potentiometer" displayValue={`${sandbox.potentiometerOhm} Ω`} min={0} max={1000} step={10} value={sandbox.potentiometerOhm} onChange={(potentiometerOhm) => updateSandbox({ potentiometerOhm })} />
          </div>

          {/* Bio-Lab Controls */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-1.5">
            <div className="text-[9.5px] font-semibold uppercase tracking-wider text-violet-300">Bio-Lab &amp; Gel</div>
            <div className="grid grid-cols-2 gap-1.5">
              <select value={sandbox.enzymeId} onChange={(e) => updateSandbox({ enzymeId: e.target.value as typeof sandbox.enzymeId })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                <option value="catalase">Catalase</option>
                <option value="amylase">Amylase</option>
                <option value="lactase">Lactase</option>
              </select>
              <select value={sandbox.inhibitorType} onChange={(e) => updateSandbox({ inhibitorType: e.target.value as typeof sandbox.inhibitorType })} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                <option value="none">No Inhibitor</option>
                <option value="competitive">Competitive</option>
                <option value="non_competitive">Non-Comp.</option>
              </select>
            </div>
            <Slider label="Substrate [S]" displayValue={`${sandbox.substrateConcMm} mM`} min={1} max={100} step={1} value={sandbox.substrateConcMm} onChange={(substrateConcMm) => updateSandbox({ substrateConcMm })} />
            <Slider label="Enzyme Temp" displayValue={`${sandbox.enzymeTempC} °C`} min={5} max={85} step={1} value={sandbox.enzymeTempC} onChange={(enzymeTempC) => updateSandbox({ enzymeTempC })} />
            <Slider label="Buffer pH" displayValue={sandbox.enzymePh.toFixed(1)} min={2} max={12} step={0.1} value={sandbox.enzymePh} onChange={(enzymePh) => updateSandbox({ enzymePh })} />
            <div className="flex items-center gap-1.5">
              <select value={sandbox.assayId} onChange={(e) => updateSandbox({ assayId: e.target.value as typeof sandbox.assayId })} className="flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-white">
                <option value="benedicts">Benedict&apos;s (Sugar)</option>
                <option value="biuret">Biuret (Protein)</option>
                <option value="lugols">Lugol&apos;s (Starch)</option>
                <option value="sudan_iii">Sudan III (Lipid)</option>
              </select>
              <Button size="sm" variant={sandbox.gelRunning ? 'default' : 'outline'} className="h-6 px-2 text-[9.5px]" onClick={() => updateSandbox({ gelRunning: !sandbox.gelRunning })}>
                Gel: {sandbox.gelRunning ? 'Run' : 'Hold'}
              </Button>
            </div>
            <Slider label="Gel Voltage" displayValue={`${sandbox.gelVoltageV} V`} min={50} max={200} step={10} value={sandbox.gelVoltageV} onChange={(gelVoltageV) => updateSandbox({ gelVoltageV })} />
          </div>
        </div>
      )}
    </CardContent>
  );

  // ========================== MOBILE MODE LAYOUT ==========================
  if (mobileMode) {
    return (
      <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between overflow-x-hidden">
        {/* Compact single-row mobile top bar */}
        <header className="flex items-center justify-between gap-1.5 px-2.5 pt-2">
          <div className="lab-glass pointer-events-auto flex items-center gap-1.5 rounded-xl px-2.5 py-1.5">
            <FlaskConical className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-bold text-white">ChemVerse</span>
          </div>
          <div className="lab-glass pointer-events-auto flex items-center gap-1 rounded-xl px-1.5 py-1">
            <Button size="icon" variant="ghost" className="h-8 w-8" title="Switch to Desktop Mode" aria-label="Switch to Desktop Mode" onClick={() => setMobileMode(false)}>
              <Monitor className="h-4 w-4 text-cyan-300" />
            </Button>
            <Button size="icon" variant="ghost" className="h-8 w-8" title="Minimize All (H)" aria-label="Minimize All" onClick={() => setZenMinimized(true)}>
              <EyeOff className="h-4 w-4 text-slate-300" />
            </Button>
          </div>
        </header>

        {/* Bottom slide-up sheet + 44px touch nav bar */}
        <div className="flex flex-col gap-1.5 px-2 pb-2">
          {mobileSheet === 'tools' && <InventoryDrawer />}
          {mobileSheet === 'curriculum' && <CurriculumHub />}
          {mobileSheet === 'plots' && <TelemetryDock />}
          {mobileSheet === 'replay' && (
            <div className="max-h-[40vh] overflow-x-auto">
              <ReplayStudioBar />
            </div>
          )}
          {mobileSheet === 'inspect' && (
            <Card className="pointer-events-auto flex max-h-[54vh] w-full flex-col overflow-hidden">
              <div className="flex gap-1 border-b border-slate-700/40 px-2.5 py-2">
                {(['vessel', 'equipment', 'sandbox'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setInspectorTab(t)}
                    className={cn(
                      'flex-1 rounded-md py-1.5 text-[11px] font-medium capitalize cursor-pointer',
                      inspectorTab === t ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40' : 'text-slate-400'
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {renderInspectorBody()}
            </Card>
          )}
          {mobileSheet === 'more' && (
            <div className="lab-glass-strong pointer-events-auto rounded-2xl border border-slate-600/50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-200">Lighting</span>
                <div className="flex gap-1">
                  {LIGHTING_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setLightingMode(opt.id)}
                      className={cn(
                        'rounded-lg px-2 py-1 text-[10px] font-medium cursor-pointer',
                        lightingMode === opt.id ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/40' : 'bg-slate-900 text-slate-400'
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAMERA_ORDER.map((id) => (
                  <button
                    key={id}
                    onClick={() => setCameraPreset(id)}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-[10px] font-medium cursor-pointer',
                      cameraPreset === id ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/40' : 'bg-slate-900 text-slate-300'
                    )}
                  >
                    {CAMERA_PRESETS[id].label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" className="flex-1" onClick={() => setMolecularModalOpen(true)}>
                  <Atom className="h-3.5 w-3.5" /> 3D Mol
                </Button>
                <Button size="sm" variant="secondary" className="flex-1" onClick={() => setOfflineModalOpen(true)}>
                  Offline
                </Button>
                <Button size="sm" variant="ghost" onClick={resetBench}>
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}

          {/* 44px touch bottom nav bar */}
          <nav className="lab-glass-strong pointer-events-auto grid grid-cols-6 gap-0.5 rounded-2xl border border-slate-600/50 p-1">
            {[
              { id: 'tools' as const, label: 'Tools', icon: FlaskConical },
              { id: 'inspect' as const, label: 'Inspect', icon: Gauge },
              { id: 'plots' as const, label: 'Plots', icon: Timer },
              { id: 'curriculum' as const, label: 'AP/IB', icon: BookOpen },
              { id: 'replay' as const, label: 'Replay', icon: Video },
              { id: 'more' as const, label: 'More', icon: MoreHorizontal },
            ].map((item) => {
              const Icon = item.icon;
              const active = mobileSheet === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => openMobileSheet(item.id)}
                  className={cn(
                    'flex min-h-[44px] flex-col items-center justify-center rounded-xl text-[9px] font-medium cursor-pointer transition',
                    active ? 'bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/45' : 'text-slate-400 active:bg-slate-800'
                  )}
                >
                  <Icon className="h-4 w-4 mb-0.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    );
  }

  // ========================== DESKTOP MODE LAYOUT ==========================
  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3">
      {/* Top Floating Scientific Command Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="lab-glass pointer-events-auto flex items-center gap-2.5 rounded-2xl px-3 py-1.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 shadow-[0_0_20px_rgba(34,211,238,0.45)]">
            <FlaskConical className="h-4 w-4 text-slate-950" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-white">
                ChemVerse <span className="text-cyan-400">3D</span>
              </span>
              <Badge variant="default">Lab Studio</Badge>
            </div>
            <p className="text-[9px] text-slate-400">
              Chemistry • Electro • Bio • Circuits • Replay
            </p>
          </div>
        </div>

        {/* Center Unified 5-Tab Workspace Switcher + Lighting */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="lab-glass pointer-events-auto flex items-center gap-0.5 rounded-xl p-1" role="tablist" aria-label="Workspace Switcher">
            {(
              [
                { id: 'chem', label: 'Chem Lab' },
                { id: 'courses', label: 'Courses' },
                { id: 'electro', label: 'Electro' },
                { id: 'biolab', label: 'Bio-Lab' },
                { id: 'circuits', label: 'Circuits' },
              ] as Array<{ id: WorkspaceTab; label: string }>
            ).map((ws) => (
              <button
                key={ws.id}
                role="tab"
                aria-selected={activeWorkspace === ws.id}
                onClick={() => {
                  selectWorkspace(ws.id);
                  if (ws.id === 'electro' || ws.id === 'biolab' || ws.id === 'circuits') {
                    setInspectorTab('sandbox');
                    setInspectorOpen(true);
                  }
                }}
                className={cn(
                  'rounded-lg px-2 py-1 text-[11px] font-medium transition-all cursor-pointer',
                  activeWorkspace === ws.id && ws.id === 'courses'
                    ? 'bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/45'
                    : activeWorkspace === ws.id
                      ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/45'
                      : 'text-slate-400 hover:text-slate-200'
                )}
              >
                {ws.label}
              </button>
            ))}
          </div>

          <div className="lab-glass pointer-events-auto flex items-center gap-1 rounded-xl p-1" role="group" aria-label="Lab Lighting Mode">
            {LIGHTING_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = lightingMode === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => setLightingMode(opt.id)}
                  className={cn(
                    'flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-all cursor-pointer',
                    active && opt.id === 'uv_darkroom'
                      ? 'bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/50'
                      : active
                        ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/45'
                        : 'text-slate-400 hover:text-slate-200'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Utility Toggles */}
        <div className="lab-glass pointer-events-auto flex items-center gap-1 rounded-xl px-2 py-1">
          <div className="flex items-center gap-1 pr-1 text-[11px] font-mono tabular-nums text-emerald-300">
            <Activity className="h-3.5 w-3.5" />
            <span>{fpsEstimate} FPS</span>
          </div>
          {(selectedVesselId || selectedBenchItemId) && (
            <Button
              variant="ghost"
              size="icon"
              title="Delete selected item/vessel (Del)"
              aria-label="Delete selected item or vessel"
              onClick={deleteSelected}
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-400" />
            </Button>
          )}
          <Button
            variant={shortcutsOpen ? 'outline' : 'ghost'}
            size="icon"
            title="Controls & Keyboard Shortcuts (?)"
            aria-label="Controls and Keyboard Shortcuts"
            onClick={() => setShortcutsOpen((v) => !v)}
          >
            <HelpCircle className="h-3.5 w-3.5 text-cyan-300" />
          </Button>
          <Button variant="ghost" size="icon" title="Switch to Mobile Mode" aria-label="Switch to Mobile Mode" onClick={() => setMobileMode(true)}>
            <Smartphone className="h-3.5 w-3.5 text-cyan-300" />
          </Button>
          <Button variant="ghost" size="icon" title="Minimize All UI (H)" aria-label="Minimize All UI" onClick={() => setZenMinimized(true)}>
            <EyeOff className="h-3.5 w-3.5 text-slate-300" />
          </Button>
          <OfflineStatusBadge onClick={() => setOfflineModalOpen(true)} />
          <Button variant={showGrid ? 'outline' : 'ghost'} size="icon" title="Toggle Bench Snap Grid" aria-label="Toggle Bench Snap Grid" onClick={toggleGrid}>
            <Grid3x3 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="h-7 px-2 text-[10px]"
            title="Clear Table (wipes all vessels, items, bottles, equipment & replay)"
            aria-label="Clear Table"
            onClick={resetBench}
          >
            <RotateCcw className="h-3 w-3" />
            <span className="hidden sm:inline">Clear Table</span>
          </Button>
        </div>
      </header>

      {/* Middle Layer */}
      <div className="my-2 flex flex-1 items-start justify-between gap-2 overflow-hidden">
        <div className="flex h-full items-start gap-2">
          <aside className="lab-glass pointer-events-auto hidden flex-col gap-1 rounded-2xl p-1.5 sm:flex">
            {[
              {
                id: 'reagents',
                label: 'Tools',
                icon: FlaskConical,
                active: inventoryOpen,
                badge: vessels.length + benchItems.length,
                onClick: () => setInventoryOpen(!inventoryOpen),
              },
              {
                id: 'electro',
                label: 'Electro',
                icon: Zap,
                active: activeWorkspace === 'electro',
                badge: 0,
                onClick: () => {
                  selectWorkspace('electro');
                  setInspectorTab('sandbox');
                  setInspectorOpen(true);
                },
              },
              {
                id: 'biolab',
                label: 'Bio-Lab',
                icon: Layers,
                active: activeWorkspace === 'biolab',
                badge: 0,
                onClick: () => {
                  selectWorkspace('biolab');
                  setInspectorTab('sandbox');
                  setInspectorOpen(true);
                },
              },
              {
                id: 'circuits',
                label: 'Circuits',
                icon: Cpu,
                active: activeWorkspace === 'circuits',
                badge: 0,
                onClick: () => {
                  selectWorkspace('circuits');
                  setInspectorTab('sandbox');
                  setInspectorOpen(true);
                },
              },
              { id: 'molecules', label: '3D Mol', icon: Atom, active: false, badge: 0, onClick: () => setMolecularModalOpen(true) },
              { id: 'telemetry', label: 'Plots', icon: Timer, active: telemetryOpen, badge: plotCount, onClick: () => setTelemetryOpen(!telemetryOpen) },
              { id: 'curriculum', label: 'Courses', icon: BookOpen, active: curriculumOpen, badge: activeLabId ? 1 : 0, onClick: () => setCurriculumOpen(!curriculumOpen) },
            ].map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.id}
                  onClick={mod.onClick}
                  title={mod.label}
                  className={cn(
                    'relative flex h-11 w-11 flex-col items-center justify-center rounded-xl transition-all cursor-pointer',
                    mod.active ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/45' : 'text-slate-400 hover:bg-slate-800/75 hover:text-cyan-200'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="mt-0.5 text-[8px] font-medium tracking-tight">{mod.label}</span>
                  {mod.badge > 0 && (
                    <span className="absolute right-0.5 top-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-cyan-500/90 px-1 text-[8px] font-bold text-slate-950">
                      {mod.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </aside>

          <InventoryDrawer />
          <CurriculumHub />
        </div>

        {/* Right Floating Inspector */}
        <aside className="pointer-events-auto flex max-h-full w-72 flex-col gap-2">
          {!inspectorOpen ? (
            <Button variant="outline" size="sm" className="self-end lab-glass" onClick={() => setInspectorOpen(true)}>
              <FlaskConical className="h-3.5 w-3.5" />
              Inspector
            </Button>
          ) : (
            <Card className="flex max-h-[calc(100vh-160px)] flex-col overflow-hidden">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="flex items-center gap-1.5">
                  <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Inspector</span>
                </CardTitle>
                <button
                  onClick={() => setInspectorOpen(false)}
                  title="Minimize Inspector"
                  aria-label="Minimize Inspector"
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
              </CardHeader>

              <div className="flex gap-1 border-b border-slate-700/40 px-2.5 pb-2">
                {(['vessel', 'equipment', 'sandbox'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setInspectorTab(t)}
                    className={cn(
                      'flex-1 rounded-md py-1 text-[10px] font-medium capitalize cursor-pointer',
                      inspectorTab === t ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40' : 'text-slate-400 hover:text-white'
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {renderInspectorBody()}
            </Card>
          )}
        </aside>
      </div>

      {/* ? Controls & Keyboard Shortcuts Popover */}
      {shortcutsOpen && (
        <div className="pointer-events-auto fixed right-3.5 top-14 z-40 w-72 rounded-2xl border border-slate-600/60 lab-glass-strong p-3 shadow-2xl space-y-2 text-[10.5px]">
          <div className="flex items-center justify-between border-b border-slate-700/50 pb-1.5">
            <span className="font-bold text-white">Controls &amp; Shortcuts</span>
            <button onClick={() => setShortcutsOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1 text-slate-300">
            <div className="flex justify-between"><span>Camera Presets</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">1 – 5</kbd></div>
            <div className="flex justify-between"><span>Toggle Zen / Hide UI</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">H</kbd></div>
            <div className="flex justify-between"><span>Replay Play / Pause</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">Space</kbd></div>
            <div className="flex justify-between"><span>Delete Selected</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-rose-300">Del / ⌫</kbd></div>
            <div className="flex justify-between"><span>Close Drawer / Bottle</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">Esc</kbd></div>
            <div className="flex justify-between"><span>Shortcuts Help</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">?</kbd></div>
          </div>
          <p className="border-t border-slate-700/40 pt-1.5 text-[9.5px] text-slate-400">
            Drag vessels, thermometer, burette, or burner directly on the bench. Right-click any bench item to delete.
          </p>
        </div>
      )}

      {/* Top-Center Floating Focus Pill (never collides with bottom Camera bar!) */}
      {cameraFocusLabel && (
        <div className="pointer-events-none fixed top-[58px] left-1/2 -translate-x-1/2 z-20">
          <button
            onClick={() => setCameraPreset('overview')}
            className="lab-glass-strong pointer-events-auto rounded-full border border-cyan-400/50 px-3 py-1 text-[10px] font-medium text-cyan-100 shadow-lg cursor-pointer hover:border-cyan-300"
          >
            Focus: {cameraFocusLabel} · Reset [1]
          </button>
        </div>
      )}

      {/* Bottom Floating Stack: Dispenser Bar + Titration Control Strip (never overlap each other or ReplayStudioBar!) */}
      {!showElectroSandbox && (stagedReagent || (burette.visible && burette.mountedOnStand)) && (
        <div className="pointer-events-none fixed bottom-[68px] inset-x-2 z-30 flex flex-col items-center gap-1.5">
          {burette.visible && burette.mountedOnStand && (() => {
            const targetFlask =
              vessels.find((v) => v.id === burette.targetVesselId) ??
              vessels.find((v) => Math.hypot(v.position[0] - burette.position[0], v.position[2] - burette.position[2]) < 0.14) ??
              null;
            return (
              <div
                className="lab-glass-strong pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-amber-400/45 px-2.5 py-1 shadow-xl text-[9.5px]"
                data-testid="titration-control-strip"
              >
                <span className="font-semibold text-amber-200">Titration</span>
                <span className="font-mono text-white tabular-nums">
                  Delivered: <strong className="text-amber-300">{burette.deliveredMl.toFixed(2)} mL</strong>
                </span>
                <span className="hidden sm:inline font-mono text-slate-300 tabular-nums">
                  Reading: {(burette.capacityMl - burette.volumeMl).toFixed(2)} mL
                </span>
                {targetFlask && (
                  <span className="font-mono text-fuchsia-300 tabular-nums">
                    pH {targetFlask.pH.toFixed(2)}
                  </span>
                )}
                {targetFlask &&
                  !Object.keys(targetFlask.contents).some(
                    (id) =>
                      (targetFlask.contents[id] ?? 0) > 1e-6 &&
                      /phenolphthalein|bromothymol|methyl_orange|methyl_red|universal_indicator|red_cabbage|phenol_red|thymol_blue|bromocresol|alizarin|congo_red|litmus/i.test(id)
                  ) && (
                    <span className="rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[8.5px] font-medium text-amber-200">
                      No indicator (add from Reagents)
                    </span>
                  )}
                <div className="flex items-center gap-0.5 rounded border border-slate-700/70 bg-slate-900/90 p-0.5">
                  {[0.1, 0.2, 0.5].map((m) => (
                    <button
                      key={m}
                      onClick={() => refillBurette(burette.reagentId, m)}
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[8.5px] font-mono cursor-pointer',
                        Math.abs(burette.titrantMolarity - m) < 0.01
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'text-slate-400 hover:text-white'
                      )}
                    >
                      {m.toFixed(2)}M
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="outline" className="h-6 px-1.5 text-[9px]" onClick={() => dispenseBuretteDrop(0.02)}>
                  ½ Drop
                </Button>
                <Button size="sm" variant="outline" className="h-6 px-1.5 text-[9px]" onClick={() => dispenseBuretteDrop(0.05)}>
                  1 Drop
                </Button>
                <Button size="sm" variant="secondary" className="h-6 px-1.5 text-[9px]" onClick={() => dispenseBuretteDrop(1)}>
                  +1 mL
                </Button>
                <Button
                  size="sm"
                  variant={burette.flowMode === 'dropwise' ? 'default' : 'outline'}
                  className="h-6 px-1.5 text-[9px]"
                  onClick={() => {
                    const nextMode =
                      burette.flowMode === 'closed'
                        ? 'dropwise'
                        : burette.flowMode === 'dropwise'
                          ? 'stream'
                          : 'closed';
                    setBurette({
                      flowMode: nextMode,
                      stopcockOpen: nextMode === 'closed' ? 0 : nextMode === 'dropwise' ? 0.35 : 1.0,
                      dropping: nextMode !== 'closed',
                    });
                  }}
                >
                  Stopcock: {burette.flowMode === 'closed' ? 'Closed' : burette.flowMode === 'dropwise' ? 'Dropwise' : 'Stream'}
                </Button>
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[9px]" onClick={() => refillBurette()}>
                  Refill 50 mL
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-1.5 text-[9px] text-cyan-200"
                  onClick={() => {
                    useTelemetryStore.getState().setPreferredTab('titration');
                    setTelemetryOpen(true);
                  }}
                >
                  <Activity className="h-3 w-3" />
                  Plot Curve
                </Button>
              </div>
            );
          })()}
          {stagedReagent && (
          <div className="lab-glass-strong pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-col items-center gap-1 rounded-2xl border border-cyan-500/45 px-2.5 py-1.5 shadow-2xl">
            {stagedReagents.length > 1 && (
              <div className="flex max-w-full flex-wrap items-center justify-center gap-1 border-b border-slate-700/50 pb-1">
                {stagedReagents.map((b) => (
                  <div
                    key={b.id}
                    className={cn(
                      'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-medium cursor-pointer transition',
                      b.id === activeStagedReagentId
                        ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                        : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:text-white'
                    )}
                    onClick={() => selectStagedBottle(b.id)}
                  >
                    <span className="h-2 w-2 rounded-full border border-white/30" style={{ backgroundColor: b.colorHex }} />
                    <span>{b.formula}</span>
                    <button
                      aria-label={`Put away ${b.formula}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissStagedBottle(b.id);
                      }}
                      className="ml-0.5 text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
            <div className="flex items-center gap-2 pr-1">
              <span
                className="h-4 w-4 rounded-full border border-white/30 shrink-0"
                style={{ backgroundColor: stagedReagent.colorHex }}
              />
              <div className="leading-tight">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-white">
                  <span>{stagedReagent.formula}</span>
                  <Badge variant="secondary" className="text-[8px] px-1 py-0 capitalize">
                    {stagedReagent.phase}
                  </Badge>
                </div>
                <div className="text-[9px] text-slate-400">
                  Added: {stagedReagent.totalAddedMol.toFixed(4)} mol ({stagedReagent.totalAddedMl.toFixed(1)} mL)
                  {stagedReagent.scoopCount > 0 ? ` • ${stagedReagent.scoopCount} scoop${stagedReagent.scoopCount > 1 ? 's' : ''}` : ''}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-700/70 bg-slate-900/90 p-0.5">
              {getAllowedDispenseModes(stagedReagent.reagentId, stagedReagent.phase).map((m) => {
                const isPieceMetal = PIECE_METALS.has(stagedReagent.reagentId.toLowerCase());
                const label =
                  m === 'spoon' && isPieceMetal
                    ? 'Forceps'
                    : m === 'pour' && stagedReagent.phase === 'solid'
                      ? 'Shake'
                      : m;
                return (
                  <button
                    key={m}
                    onClick={() => {
                      stopPourHold();
                      setStagedToolMode(m);
                    }}
                    className={cn(
                      'rounded-md px-2 py-1 text-[10px] font-medium capitalize cursor-pointer',
                      stagedReagent.toolMode === m
                        ? 'bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50'
                        : 'text-slate-400 hover:text-white'
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {stagedReagent.toolMode === 'pour' ? (
              <Button
                size="sm"
                variant={stagedReagent.isDispensing ? 'destructive' : 'default'}
                className="h-7 px-3 text-[10px] select-none"
                onPointerDown={startPourHold}
                onPointerUp={stopPourHold}
                onPointerLeave={stopPourHold}
                onPointerCancel={stopPourHold}
                onClick={() => {
                  const curMol = useLabStore.getState().stagedReagent?.totalAddedMol ?? 0;
                  if (Math.abs(curMol - pressStartMolRef.current) < 1e-6) {
                    dispenseFromStaged();
                  }
                }}
              >
                {stagedReagent.phase === 'solid' ? 'Hold to Shake' : 'Hold to Pour'}
              </Button>
            ) : stagedReagent.toolMode === 'pipette' ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-3 text-[10px]"
                onClick={() => {
                  setStagedDispensing(true);
                  dispenseFromStaged(0.002);
                  window.setTimeout(() => setStagedDispensing(false), 320);
                }}
              >
                Drop (Pipette)
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-3 text-[10px]"
                onClick={() => {
                  setStagedDispensing(true);
                  dispenseFromStaged(0.02);
                  window.setTimeout(() => setStagedDispensing(false), 380);
                }}
              >
                {PIECE_METALS.has(stagedReagent.reagentId.toLowerCase())
                  ? 'Drop Piece (Forceps)'
                  : 'Scoop (Spoon)'}
              </Button>
            )}

            <Button
              size="sm"
              variant={retortStand.mountedBottleId === stagedReagent.id ? 'default' : 'outline'}
              className="h-7 px-2 text-[9.5px]"
              onClick={() =>
                mountBottleOnStand(
                  retortStand.mountedBottleId === stagedReagent.id ? null : stagedReagent.id
                )
              }
            >
              {retortStand.mountedBottleId === stagedReagent.id ? 'Off Stand' : 'Stand'}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-slate-300 hover:text-white"
              title="Put Away Bottle"
              aria-label="Put Away Bottle"
              onClick={() => {
                stopPourHold();
                dismissStagedBottle(stagedReagent.id);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
            </div>
          </div>
          )}
        </div>
      )}

      {/* Floating Pour Control Dock (bottom-center while tilt-pour is staged or streaming) */}
      {!showElectroSandbox && activePour && (activePour.staged || activePour.isStreaming) && (() => {
        const src = vessels.find((v) => v.id === activePour.sourceId);
        if (!src) return null;
        const otherVessels = vessels.filter((v) => v.id !== src.id && !v.shattered);
        const targetId = activePour.targetId ?? otherVessels[0]?.id ?? (burette.visible ? '__burette__' : '');
        const dst = targetId && targetId !== '__burette__' ? vessels.find((v) => v.id === targetId) : null;
        const startHold = () => {
          if (!targetId) return;
          useLabStore.getState().startContinuousPour(src.id, targetId, activePour.flowRate);
        };
        const stopHold = () => {
          const cur = useLabStore.getState().activePour;
          if (cur?.isStreaming && cur.targetVolumeMl == null) {
            useLabStore.getState().stopPour(true);
          }
        };
        const runMeasured = (volMl: number) => {
          if (!targetId || volMl <= 0) return;
          useLabStore.getState().startContinuousPour(src.id, targetId, Math.max(activePour.flowRate, 12), volMl);
        };
        return (
          <div className="pointer-events-auto fixed bottom-16 left-1/2 z-30 w-[min(94vw,620px)] -translate-x-1/2">
            <div className="lab-glass space-y-2 rounded-2xl border border-cyan-400/45 bg-slate-950/90 p-3 shadow-2xl shadow-cyan-950/50 backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/40" style={{ backgroundColor: src.baseColorHex }} />
                  <span className="font-semibold text-white truncate">{shortVesselLabel(src.label)}</span>
                  <span className="font-mono text-cyan-300">({src.volumeMl.toFixed(1)} mL)</span>
                  <span className="text-slate-400">→</span>
                  <select
                    value={targetId}
                    onChange={(e) => useLabStore.getState().setPourTarget(e.target.value)}
                    className="max-w-[175px] truncate rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-white"
                  >
                    {otherVessels.map((v) => (
                      <option key={v.id} value={v.id}>
                        {shortVesselLabel(v.label)} ({v.volumeMl.toFixed(1)}/{v.capacityMl} mL)
                      </option>
                    ))}
                    {burette.visible && (
                      <option value="__burette__">
                        Burette ({burette.volumeMl.toFixed(1)}/{burette.capacityMl} mL)
                      </option>
                    )}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary" className="bg-cyan-500/20 font-mono text-[9.5px] text-cyan-200">
                    Poured: {activePour.pouredSoFarMl.toFixed(1)} mL
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[9.5px] text-slate-300 hover:text-white"
                    onClick={() => useLabStore.getState().stopPour(false)}
                  >
                    Return Vessel
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={activePour.isStreaming ? 'default' : 'secondary'}
                  className={cn(
                    'h-9 min-w-[148px] select-none touch-none px-4 text-[11px] font-bold tracking-wide',
                    activePour.isStreaming
                      ? 'bg-cyan-500 text-slate-950 ring-2 ring-cyan-300 hover:bg-cyan-400'
                      : 'border border-cyan-400/50 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/35'
                  )}
                  onPointerDown={startHold}
                  onPointerUp={stopHold}
                  onPointerLeave={stopHold}
                  onPointerCancel={stopHold}
                >
                  {activePour.isStreaming ? 'POURING… (Release to Pause)' : 'HOLD TO POUR (Space)'}
                </Button>
                <div className="flex flex-1 min-w-[180px] items-center gap-2">
                  <div className="flex-1">
                    <Slider
                      label="Tilt / Flow"
                      displayValue={`${activePour.flowRate.toFixed(1)} mL/s`}
                      min={0.5}
                      max={35}
                      step={0.5}
                      value={activePour.flowRate}
                      onChange={(flow) => useLabStore.getState().setPourFlow(flow)}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { label: 'Drop 1', rate: 1 },
                    { label: 'Slow 4', rate: 4 },
                    { label: 'Steady 12', rate: 12 },
                    { label: 'Fast 30', rate: 30 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => useLabStore.getState().setPourFlow(p.rate)}
                      className={cn(
                        'rounded border px-1.5 py-0.5 text-[9px] font-medium cursor-pointer',
                        Math.abs(activePour.flowRate - p.rate) < 0.8
                          ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[0.5, 1, 5, 10, 25].map((vol) => (
                    <Button key={vol} size="sm" variant="outline" className="h-5 px-1.5 text-[8.5px]" onClick={() => runMeasured(vol)}>
                      +{vol}
                    </Button>
                  ))}
                  <Button size="sm" variant="outline" className="h-5 px-1.5 text-[8.5px]" onClick={() => runMeasured(src.volumeMl * 0.5)}>Half</Button>
                  <Button size="sm" variant="outline" className="h-5 px-1.5 text-[8.5px]" onClick={() => runMeasured(src.volumeMl)}>All</Button>
                  <input
                    type="number"
                    min={0.1}
                    max={Math.max(1, src.capacityMl)}
                    step={0.5}
                    value={customPourMl}
                    onChange={(e) => setCustomPourMl(e.target.value)}
                    aria-label="Custom pour volume mL"
                    className="h-5 w-12 rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[9px] text-white"
                  />
                  {activePour.isStreaming ? (
                    <Button size="sm" variant="destructive" className="h-5 px-2 text-[8.5px]" onClick={() => useLabStore.getState().stopPour(true)}>
                      Stop
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="default"
                      className="h-5 bg-cyan-600 px-2 text-[8.5px] text-white hover:bg-cyan-500"
                      onClick={() => runMeasured(parseFloat(customPourMl) || 5)}
                    >
                      Pour{dst ? '' : ' mL'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Floating Pipette Control Dock (bottom-center when a pipette/gun is selected or animating, and Pour dock is closed) */}
      {!showElectroSandbox && !(activePour && (activePour.staged || activePour.isStreaming)) && (() => {
        const activePipItem = activePipetteAction
          ? benchItems.find((it) => it.id === activePipetteAction.itemId)
          : undefined;
        const selectedPipItem = selectedBenchItemId
          ? benchItems.find((it) => it.id === selectedBenchItemId)
          : undefined;
        const pip = activePipItem ?? selectedPipItem;
        if (!pip) return null;
        if (pip.itemModel !== 'dropper_pipette' && pip.itemModel !== 'pipette_pump') return null;
        const pSpec = resolveToolBehavior(pip.toolId, pip.name, pip.itemModel);
        if (pSpec.kind === 'melting_point') return null;

        const capMl = pSpec.capacityMl ?? (pip.itemModel === 'pipette_pump' ? 10 : 3);
        const isMicro = capMl < 1;
        const loadedMl = pip.pipettePayload?.volumeMl ?? 0;
        const fillPct = Math.max(0, Math.min(100, (loadedMl / capMl) * 100));
        const activeTargetId =
          pip.pipetteTargetVesselId ??
          activePipetteAction?.targetVesselId ??
          selectedVesselId ??
          vessels[0]?.id ??
          null;
        const presets =
          capMl <= 0.02
            ? [
                { label: '2 µL', ml: 0.002 },
                { label: '5 µL', ml: 0.005 },
                { label: '10 µL', ml: 0.01 },
              ]
            : isMicro
              ? [
                  { label: `${Math.round(capMl * 250)} µL`, ml: Number((capMl * 0.25).toFixed(3)) },
                  { label: `${Math.round(capMl * 500)} µL`, ml: Number((capMl * 0.5).toFixed(3)) },
                  { label: 'Full', ml: capMl },
                ]
              : capMl <= 3
                ? [
                    { label: '0.1 mL', ml: 0.1 },
                    { label: '0.5 mL', ml: 0.5 },
                    { label: '1.0 mL', ml: 1.0 },
                    { label: 'Full', ml: capMl },
                  ]
                : [
                    { label: '0.5 mL', ml: 0.5 },
                    { label: '1 mL', ml: 1.0 },
                    { label: '2.5 mL', ml: 2.5 },
                    { label: '5 mL', ml: Math.min(5, capMl) },
                    { label: 'Full', ml: capMl },
                  ];
        const chosenMl = parseFloat(customPipetteMl) > 0 ? parseFloat(customPipetteMl) : (pSpec.stepMl ?? presets[1]?.ml ?? capMl * 0.5);
        const readout = isMicro
          ? `${(loadedMl * 1000).toFixed(0)} / ${(capMl * 1000).toFixed(0)} µL`
          : `${loadedMl.toFixed(1)} / ${capMl.toFixed(1)} mL`;

        return (
          <div className="pointer-events-auto fixed bottom-16 left-1/2 z-30 w-[min(94vw,590px)] -translate-x-1/2">
            <div className="lab-glass space-y-2 rounded-2xl border border-emerald-400/40 bg-slate-950/90 p-3 shadow-2xl backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/40"
                    style={{ backgroundColor: pip.pipettePayload?.colorHex ?? '#334155' }}
                  />
                  <span className="font-semibold text-white truncate">{pip.name}</span>
                  <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${fillPct}%`,
                        backgroundColor: pip.pipettePayload?.colorHex ?? '#22d3ee',
                      }}
                    />
                  </div>
                  <span className="font-mono text-[9.5px] text-emerald-200">{readout}</span>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[9.5px] text-slate-300 hover:text-white"
                  onClick={() => {
                    useLabStore.getState().clearPipetteAction();
                    useLabStore.getState().selectBenchItem(null);
                  }}
                >
                  Rest Pipette
                </Button>
              </div>

              {vessels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-[9px] uppercase tracking-wider text-slate-400">Target:</span>
                  {vessels
                    .filter((v) => !v.shattered)
                    .map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => useLabStore.getState().setPipetteTarget(pip.id, v.id)}
                        className={cn(
                          'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] transition-all cursor-pointer',
                          activeTargetId === v.id
                            ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                            : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'
                        )}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: v.baseColorHex }} />
                        <span>{shortVesselLabel(v.label)}</span>
                        <span className="font-mono text-[8.5px] text-slate-400">{v.volumeMl.toFixed(0)}</span>
                      </button>
                    ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {presets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setCustomPipetteMl(String(p.ml))}
                      className={cn(
                        'rounded border px-1.5 py-0.5 text-[9px] font-medium cursor-pointer',
                        Math.abs(chosenMl - p.ml) < 1e-5
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                          : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'
                      )}
                    >
                      {p.label}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={isMicro ? 0.001 : 0.05}
                    max={capMl}
                    step={isMicro ? 0.001 : 0.1}
                    value={customPipetteMl}
                    placeholder={String(chosenMl)}
                    onChange={(e) => setCustomPipetteMl(e.target.value)}
                    aria-label="Custom pipette volume mL"
                    className="h-5 w-14 rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[9px] text-white"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="default"
                    className="h-6 bg-emerald-600 px-2.5 text-[9.5px] text-white hover:bg-emerald-500"
                    disabled={!activeTargetId}
                    onClick={() => useLabStore.getState().aspiratePipette(pip.id, activeTargetId ?? undefined, chosenMl)}
                  >
                    Draw (Aspirate)
                  </Button>
                  <Button
                    size="sm"
                    variant="default"
                    className="h-6 bg-cyan-600 px-2.5 text-[9.5px] text-white hover:bg-cyan-500"
                    disabled={!activeTargetId || loadedMl <= 0.0001}
                    onClick={() => useLabStore.getState().dispensePipette(pip.id, activeTargetId ?? undefined, chosenMl)}
                  >
                    Dispense (Drop)
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[9px] text-slate-300 hover:text-white"
                    disabled={loadedMl <= 0.0001}
                    onClick={() => useLabStore.getState().emptyPipette(pip.id)}
                  >
                    Rinse / Empty
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Bottom Floating Dock: Single-line Camera Presets + Replay Studio Bar */}
      <footer className="flex flex-wrap items-end justify-between gap-2">
        <div className="lab-glass pointer-events-auto flex shrink-0 items-center gap-1 rounded-2xl p-1 whitespace-nowrap">
          <div className="flex items-center gap-1 px-1.5 text-[10px] font-medium uppercase text-slate-400">
            <Camera className="h-3 w-3 text-cyan-400" />
            <span className="hidden md:inline">View</span>
          </div>
          {CAMERA_ORDER.map((id) => {
            const preset = CAMERA_PRESETS[id];
            return (
              <button
                key={id}
                onClick={() => setCameraPreset(id)}
                className={cn(
                  'rounded-lg px-2 py-1 text-[10px] font-medium transition-all cursor-pointer',
                  cameraPreset === id && !cameraFocusLabel ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/45' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <ReplayStudioBar />
      </footer>
    </div>
  );
}
