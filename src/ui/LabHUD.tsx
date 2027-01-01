import { useEffect, useState } from 'react';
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
  computeBalanceGrossMassG,
  computeVesselSolidState,
  getActiveVesselReactions,
  getVesselThermalStatus,
  useLabStore,
  type WorkspaceTab,
} from '@/store/labStore';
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
  const lastVesselId = useLabStore((s) => s.lastVesselId);
  const selectedBenchItemId = useLabStore((s) => s.selectedBenchItemId);
  const selectedEquipment = useLabStore((s) => s.selectedEquipment);
  const armedObject = useLabStore((s) => s.armedObject);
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
  const smokeGenerator = useLabStore((s) => s.smokeGenerator);
  const laserPointer = useLabStore((s) => s.laserPointer);
  const benchItems = useLabStore((s) => s.benchItems);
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
  const selectBenchItem = useLabStore((s) => s.selectBenchItem);
  const selectEquipment = useLabStore((s) => s.selectEquipment);
  const clearSelection = useLabStore((s) => s.clearSelection);
  const toggleGrid = useLabStore((s) => s.toggleGrid);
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
  const moveVesselOffHeat = useLabStore((s) => s.moveVesselOffHeat);
  const setBurette = useLabStore((s) => s.setBurette);
  const setRetortStandVisible = useLabStore((s) => s.setRetortStandVisible);
  const setBalance = useLabStore((s) => s.setBalance);
  const refillBurette = useLabStore((s) => s.refillBurette);
  const setupTitrationBench = useLabStore((s) => s.setupTitrationBench);
  const toggleThermometer = useLabStore((s) => s.toggleThermometer);
  const moveThermometer = useLabStore((s) => s.moveThermometer);
  const setThermometerImmersed = useLabStore((s) => s.setThermometerImmersed);
  const setSmokeGenerator = useLabStore((s) => s.setSmokeGenerator);
  const setLaserPointer = useLabStore((s) => s.setLaserPointer);
  const dispenseBuretteDrop = useLabStore((s) => s.dispenseBuretteDrop);
  const removeBenchItem = useLabStore((s) => s.removeBenchItem);
  const clearBenchItems = useLabStore((s) => s.clearBenchItems);
  const removeVessel = useLabStore((s) => s.removeVessel);
  const deleteSelected = useLabStore((s) => s.deleteSelected);
  const setMobileMode = useLabStore((s) => s.setMobileMode);
  const setZenMinimized = useLabStore((s) => s.setZenMinimized);
  const setStagedDispensing = useLabStore((s) => s.setStagedDispensing);
  const selectStagedBottle = useLabStore((s) => s.selectStagedBottle);
  const dismissStagedBottle = useLabStore((s) => s.dismissStagedBottle);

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
      setStagedDispensing(false);
    }
  }, [stagedReagent?.reagentId, stagedReagent?.toolMode, Boolean(stagedReagent), showElectroSandbox, setStagedDispensing]);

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
        else if (lab.activePour) lab.stopPour(false);
        else if (lab.armedObject) lab.clearSelection();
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

  const selectedVessel =
    vessels.find((v) => v.id === (selectedVesselId ?? lastVesselId)) ?? vessels[0] ?? null;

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
              {(() => {
                const liveSolid = computeVesselSolidState(selectedVessel);
                return (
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
                      <div className="text-[9px] uppercase text-slate-400">
                        {selectedVessel.volumeMl < 1 && liveSolid.bedFillFrac > 0.005 ? 'Solids Fill' : 'Vol'}
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-sky-200">
                        {selectedVessel.volumeMl < 1 && liveSolid.bedFillFrac > 0.005
                          ? `${Math.round(liveSolid.bedFillFrac * 100)}% (${liveSolid.totalSolidMassG.toFixed(1)}g)`
                          : `${selectedVessel.volumeMl.toFixed(1)}/${selectedVessel.capacityMl} mL`}
                      </div>
                    </div>
                  </div>
                );
              })()}

              <p className="rounded-lg border border-cyan-500/25 bg-cyan-950/25 px-2 py-1 text-[9px] leading-snug text-cyan-200/90">
                Use the 3D toolbar directly above this vessel to Pour, add Solvents, Stir, Seal, or mount on Stand. Click a 2nd object to pour/interact!
              </p>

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

                    {isHeated && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-6 w-full px-1.5 text-[9.5px]"
                        onClick={() => moveVesselOffHeat(selectedVessel.id)}
                      >
                        Move Off Heat
                      </Button>
                    )}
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
        <div className="space-y-2 text-[11px]">
          <p className="rounded-lg border border-cyan-500/25 bg-cyan-950/25 px-2 py-1.5 text-[9.5px] leading-snug text-cyan-200/90">
            Controls live directly on each 3D tool! Toggle bench stations below, then click any tool in 3D to adjust dials, flow, temperature &amp; modes.
          </p>

          {/* Compact Bench Station Launchers (full controls appear directly on the 3D tools) */}
          <div className="space-y-1">
            {[
              {
                key: 'hotplate' as const,
                name: 'Hotplate & Stirrer',
                status: hotplate.enabled
                  ? `${Math.round(hotplate.targetTempK - 273.15)}°C · ${hotplate.stirRpm} RPM`
                  : 'Off',
                active: hotplate.enabled,
                pos: hotplate.position,
                onToggle: () => {
                  const next = !hotplate.enabled;
                  setHotplate({ enabled: next });
                  if (next) selectEquipment('hotplate');
                  else if (selectedEquipment === 'hotplate') selectEquipment(null);
                },
              },
              {
                key: 'burner' as const,
                name: 'Bunsen Burner',
                status: burner.enabled
                  ? burner.airCollarOpen > 0.5
                    ? 'Roaring Blue'
                    : 'Safety Flame'
                  : 'Off',
                active: burner.enabled,
                pos: burner.position,
                onToggle: () => {
                  const next = !burner.enabled;
                  setBurner({ enabled: next });
                  if (next) selectEquipment('burner');
                  else if (selectedEquipment === 'burner') selectEquipment(null);
                },
              },
              {
                key: 'lighter' as const,
                name: 'Lab Lighter',
                status: lighter.enabled ? 'Lit' : 'Off',
                active: lighter.enabled,
                pos: [-0.22, 0.86, 0.26] as [number, number, number],
                onToggle: () => {
                  const next = !lighter.enabled;
                  setLighter({
                    enabled: next,
                    targetVesselId: next ? (selectedVesselId ?? lastVesselId ?? vessels[0]?.id ?? null) : null,
                  });
                  if (next) selectEquipment('lighter');
                  else if (selectedEquipment === 'lighter') selectEquipment(null);
                },
              },
              {
                key: 'stand' as const,
                name: 'Retort Stand Rig',
                status: retortStand.visible
                  ? `${(retortStand.ringHeight * 100).toFixed(1)} cm · ${
                      (retortStand.mountedVesselId ? 1 : 0) +
                      (retortStand.mountedBottleId ? 1 : 0) +
                      retortStand.mountedBenchItemIds.length
                    } clamped`
                  : 'Hidden',
                active: retortStand.visible,
                pos: retortStand.position,
                onToggle: () => {
                  const next = !retortStand.visible;
                  setRetortStandVisible(next);
                  if (next) selectEquipment('stand');
                  else if (selectedEquipment === 'stand') selectEquipment(null);
                },
              },
              {
                key: 'burette' as const,
                name: '50 mL Burette',
                status: burette.visible
                  ? `${burette.volumeMl.toFixed(1)} mL (${burette.reagentName})`
                  : 'Hidden',
                active: burette.visible,
                pos: burette.position,
                onToggle: () => {
                  const next = !burette.visible;
                  setBurette({ visible: next });
                  if (next) selectEquipment('burette');
                  else if (selectedEquipment === 'burette') selectEquipment(null);
                },
              },
              {
                key: 'balance' as const,
                name: 'Analytical Balance',
                status: balance.enabled
                  ? `${(
                      computeBalanceGrossMassG({
                        balance,
                        vessels,
                        stagedReagents,
                        benchItems,
                      }) - balance.taredOffsetG
                    ).toFixed(2)} g`
                  : 'Hidden',
                active: balance.enabled,
                pos: balance.position,
                onToggle: () => {
                  const next = !balance.enabled;
                  setBalance({ enabled: next });
                  if (next) selectEquipment('balance');
                  else if (selectedEquipment === 'balance') selectEquipment(null);
                },
              },
              {
                key: 'thermometer' as const,
                name: 'Thermometer',
                status: probes.thermometer
                  ? `${(probes.thermometerTempK - 273.15).toFixed(1)} °C`
                  : 'Off',
                active: probes.thermometer,
                pos: probes.thermometerPos,
                onToggle: () => {
                  const next = !probes.thermometer;
                  toggleThermometer();
                  if (next) selectEquipment('thermometer');
                  else if (selectedEquipment === 'thermometer') selectEquipment(null);
                },
              },
              {
                key: 'smoke_gen' as const,
                name: 'Smoke Generator',
                status: smokeGenerator.enabled ? smokeGenerator.mode.replace('_', ' ') : 'Off',
                active: smokeGenerator.enabled,
                pos: smokeGenerator.position,
                onToggle: () => {
                  const next = !smokeGenerator.enabled;
                  setSmokeGenerator({ enabled: next });
                  if (next) selectEquipment('smoke_gen');
                  else if (selectedEquipment === 'smoke_gen') selectEquipment(null);
                },
              },
              {
                key: 'laser' as const,
                name: 'Laser Pointer',
                status: laserPointer.enabled ? 'Beam ON' : 'Off',
                active: laserPointer.enabled,
                pos: laserPointer.origin,
                onToggle: () => {
                  const next = !laserPointer.enabled;
                  setLaserPointer({ enabled: next });
                  if (next) selectEquipment('laser');
                  else if (selectedEquipment === 'laser') selectEquipment(null);
                },
              },
            ].map((eq) => (
              <div
                key={eq.key}
                className={cn(
                  'flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 transition',
                  selectedEquipment === eq.key
                    ? 'border-cyan-400/60 bg-cyan-500/15'
                    : 'border-slate-700/50 bg-slate-900/60'
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!eq.active) eq.onToggle();
                    else selectEquipment(eq.key);
                  }}
                  onDoubleClick={() => {
                    if (!eq.active) eq.onToggle();
                    selectEquipment(eq.key);
                    focusCameraOnPoint([eq.pos[0], eq.pos[1] + 0.08, eq.pos[2]], eq.name, 0.48);
                  }}
                  title="Click to open 3D controls • Double-click to focus camera"
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="truncate text-[10.5px] font-semibold text-white">{eq.name}</div>
                  <div className="truncate text-[9px] text-slate-400">{eq.status}</div>
                </button>
                <Button
                  size="sm"
                  variant={eq.active ? 'default' : 'outline'}
                  className="h-6 shrink-0 px-2 text-[9.5px]"
                  onClick={eq.onToggle}
                >
                  {eq.active ? 'On' : 'Off'}
                </Button>
              </div>
            ))}
          </div>

          {/* Quick Titration Bench Presets */}
          <div className="rounded-lg border border-slate-700/50 bg-slate-900/60 p-2 space-y-1.5">
            <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
              Titration Bench Presets
            </span>
            <div className="grid grid-cols-2 gap-1">
              <Button size="sm" variant="outline" className="h-6 text-[9.5px]" onClick={() => setupTitrationBench('strong_acid')}>
                Strong (HCl)
              </Button>
              <Button size="sm" variant="outline" className="h-6 text-[9.5px]" onClick={() => setupTitrationBench('weak_acid')}>
                Weak (CH₃COOH)
              </Button>
            </div>
          </div>

          {benchItems.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-700/45 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Spawned Bench Tools ({benchItems.length})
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
                  onClick={() => selectBenchItem(it.id)}
                  onDoubleClick={() => {
                    selectBenchItem(it.id);
                    focusCameraOnPoint(
                      [it.position[0], it.position[1] + 0.08, it.position[2]],
                      it.name,
                      0.46
                    );
                  }}
                  title="Click to show 3D tool controls • Double-click to focus camera"
                  className={cn(
                    'rounded-lg border p-2 cursor-pointer transition',
                    selectedBenchItemId === it.id
                      ? 'border-cyan-400/60 bg-cyan-500/10'
                      : 'border-slate-700/50 bg-slate-900/70 hover:border-slate-600'
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-white text-[10px]">{it.name}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5 text-rose-300 hover:bg-rose-500/20 hover:text-rose-200"
                        title={`Delete ${it.name}`}
                        aria-label={`Delete ${it.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeBenchItem(it.id);
                        }}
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
          {!showElectroSandbox && armedObject && (
            <div
              data-testid="armed-interaction-pill-mobile"
              className="lab-glass-strong pointer-events-auto flex min-w-0 items-center gap-1 rounded-full border border-sky-400/55 px-2 py-1 text-[9.5px] font-medium text-sky-100 shadow-md"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400 animate-pulse" />
              <span className="truncate">{armedObject.label} → tap 2nd</span>
              <button
                type="button"
                aria-label="Clear active selection"
                onClick={clearSelection}
                className="shrink-0 rounded-full px-1 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
          )}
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
            <div className="flex justify-between"><span>Hold Pour / Replay Play</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">Space</kbd></div>
            <div className="flex justify-between"><span>Delete Selected</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-rose-300">Del / ⌫</kbd></div>
            <div className="flex justify-between"><span>Clear Selection / Pour</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">Esc</kbd></div>
            <div className="flex justify-between"><span>Select Only (No Pair)</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">Shift + Click</kbd></div>
            <div className="flex justify-between"><span>Shortcuts Help</span><kbd className="rounded bg-slate-800 px-1.5 font-mono text-[9.5px] text-cyan-300">?</kbd></div>
          </div>
          <p className="border-t border-slate-700/40 pt-1.5 text-[9.5px] text-slate-400">
            Click any 2 objects (vessel → vessel, pipette → vessel/bottle, tool → vessel) to pour or interact. Click any 3D tool for direct on-tool controls.
          </p>
        </div>
      )}

      {/* Top-Center Floating Focus + Armed 2-Object Interaction Pill */}
      {(cameraFocusLabel || (!showElectroSandbox && armedObject)) && (
        <div className="pointer-events-none fixed top-[58px] left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-1.5">
          {!showElectroSandbox && armedObject && (
            <div
              data-testid="armed-interaction-pill"
              className="lab-glass-strong pointer-events-auto flex items-center gap-1.5 rounded-full border border-sky-400/55 px-3 py-1 text-[10px] font-medium text-sky-100 shadow-lg"
            >
              <span className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" />
              <span>
                <strong className="text-white">{armedObject.label}</strong> · Click a 2nd object to pour or interact
              </span>
              <button
                type="button"
                aria-label="Clear active selection"
                onClick={clearSelection}
                className="ml-0.5 rounded-full px-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}
          {cameraFocusLabel && (
            <button
              onClick={() => setCameraPreset('overview')}
              className="lab-glass-strong pointer-events-auto rounded-full border border-cyan-400/50 px-3 py-1 text-[10px] font-medium text-cyan-100 shadow-lg cursor-pointer hover:border-cyan-300"
            >
              Focus: {cameraFocusLabel} · Reset [1]
            </button>
          )}
        </div>
      )}

      {/* Compact Bottom Stack: Multi-Bottle Switcher (only when >1 bottles) + Titration Strip (all pouring/pipette/bottle controls live directly on 3D tools!) */}
      {!showElectroSandbox && (stagedReagents.length > 1 || (burette.visible && burette.mountedOnStand)) && (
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

          {stagedReagents.length > 1 && (
            <div className="lab-glass-strong pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-center gap-1 rounded-full border border-cyan-500/40 px-2.5 py-1 shadow-xl">
              <span className="text-[9px] font-medium text-slate-400">Bottles:</span>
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
        </div>
      )}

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
