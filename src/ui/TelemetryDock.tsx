import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Image as ImageIcon,
  Maximize2,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  TELEMETRY_CHANNELS,
  extractChannelValue,
  findTitrationEquivalence,
  useTelemetryStore,
  type TelemetryPoint,
  type UserPlotConfig,
} from '@/store/telemetryStore';
import { useReplayStore } from '@/store/replayStore';
import { useLabStore } from '@/store/labStore';
import { cn } from '@/lib/utils';

type PlotTab =
  | 'temp'
  | 'pressure'
  | 'rate'
  | 'titration'
  | 'circuit'
  | 'energy'
  | 'custom';

const TABS: Array<{ id: PlotTab; label: string }> = [
  { id: 'temp', label: 'Temp' },
  { id: 'pressure', label: 'Press' },
  { id: 'rate', label: 'Rate' },
  { id: 'titration', label: 'pH' },
  { id: 'circuit', label: 'V/I/P' },
  { id: 'energy', label: 'Energy' },
  { id: 'custom', label: 'My Plots' },
];

const TRACE_COLORS = ['#22d3ee', '#f59e0b', '#ec4899', '#34d399', '#a78bfa'];

function channelLabel(key: string): string {
  if (key.startsWith('species:')) return `[${key.slice('species:'.length)}] (M)`;
  const found = TELEMETRY_CHANNELS.find((c) => c.key === key);
  return found ? `${found.label} (${found.unit})` : key;
}

function CustomPlotlyCard({
  plot,
  points,
  replayTime,
  replayMode,
  onMinimize,
  onRemove,
}: {
  plot: UserPlotConfig;
  points: TelemetryPoint[];
  replayTime: number;
  replayMode: string;
  onMinimize: () => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (plot.minimized || !ref.current) return;
    let active = true;
    const draw = async () => {
      try {
        const Plotly = await import('plotly.js-dist-min');
        if (!active || !ref.current) return;
        const xs = points.map((p) => extractChannelValue(p, plot.xKey));
        const traces: Array<Record<string, unknown>> = plot.yKeys.map((yk, idx) => ({
          x: xs,
          y: points.map((p) => extractChannelValue(p, yk)),
          type: 'scatter',
          mode: 'lines',
          name: channelLabel(yk),
          line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2 },
        }));

        if (plot.showDerivative && xs.length >= 3 && plot.yKeys[0]) {
          const y0 = points.map((p) => extractChannelValue(p, plot.yKeys[0]!));
          const deriv: number[] = [0];
          for (let i = 1; i < xs.length; i++) {
            const dx = (xs[i] ?? 0) - (xs[i - 1] ?? 0);
            const dy = (y0[i] ?? 0) - (y0[i - 1] ?? 0);
            deriv.push(Math.abs(dx) > 1e-5 ? Number((dy / dx).toFixed(3)) : 0);
          }
          traces.push({
            x: xs,
            y: deriv,
            type: 'scatter',
            mode: 'lines',
            name: `d/d${plot.xKey}`,
            yaxis: 'y2',
            line: { color: '#facc15', width: 1.5, dash: 'dot' },
          });
        }

        const shapes: Array<Record<string, unknown>> = [];
        if (replayMode === 'playback' && plot.xKey === 't') {
          shapes.push({
            type: 'line',
            x0: replayTime,
            x1: replayTime,
            y0: 0,
            y1: 1,
            yref: 'paper',
            line: { color: '#facc15', width: 1.5, dash: 'dot' },
          });
        }

        await Plotly.react(
          ref.current,
          traces as Plotly.Data[],
          {
            margin: { t: 16, r: plot.showDerivative ? 38 : 14, b: 32, l: 44 },
            paper_bgcolor: 'rgba(0,0,0,0)',
            plot_bgcolor: 'rgba(15,23,42,0.55)',
            font: { color: '#cbd5e1', size: 9 },
            xaxis: { title: { text: channelLabel(plot.xKey) }, gridcolor: 'rgba(148,163,184,0.14)' },
            yaxis: { title: { text: plot.yKeys.map(channelLabel).join(' / ') }, gridcolor: 'rgba(148,163,184,0.14)' },
            ...(plot.showDerivative
              ? { yaxis2: { overlaying: 'y', side: 'right', showgrid: false, tickfont: { color: '#facc15' } } }
              : {}),
            legend: { orientation: 'h', y: 1.2, x: 0 },
            shapes: shapes as Partial<Plotly.Shape>[],
          },
          { displayModeBar: false, responsive: true }
        );
      } catch {
        // silent in headless test envs
      }
    };
    void draw();
    return () => {
      active = false;
    };
  }, [plot, points, replayTime, replayMode]);

  return (
    <div className="rounded-xl border border-slate-700/60 bg-slate-900/75 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-slate-700/40">
        <div className="flex items-center gap-1.5 min-w-0">
          <Badge variant={plot.source === 'curriculum' ? 'accent' : 'default'} className="text-[8px] px-1.5 py-0">
            {plot.source === 'curriculum' ? 'Exam' : 'Custom'}
          </Badge>
          <span className="truncate text-[10px] font-semibold text-white">{plot.title}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={onMinimize}
            title={plot.minimized ? 'Expand plot' : 'Minimize plot'}
            className="rounded p-0.5 text-slate-400 hover:text-white cursor-pointer"
          >
            {plot.minimized ? <Maximize2 className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
          </button>
          <button
            onClick={onRemove}
            title="Remove plot"
            className="rounded p-0.5 text-rose-400 hover:text-rose-200 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
      {!plot.minimized && (
        <>
          <div ref={ref} className="h-36 w-full px-1 py-1" />
          {plot.note && (
            <div className="border-t border-slate-700/35 px-2.5 py-1 text-[9px] text-slate-400">
              {plot.note}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function TelemetryDock() {
  const open = useLabStore((s) => s.telemetryOpen);
  const setOpen = useLabStore((s) => s.setTelemetryOpen);
  const mobileMode = useLabStore((s) => s.mobileMode);
  const hasTitrationStrip = useLabStore(
    (s) => !s.showElectroSandbox && s.burette.visible && s.burette.mountedOnStand
  );
  const hasDispenserBar = useLabStore(
    (s) => !s.showElectroSandbox && s.stagedReagent !== null
  );
  const points = useTelemetryStore((s) => s.points);
  const plots = useTelemetryStore((s) => s.plots);
  const preferredTab = useTelemetryStore((s) => s.preferredTab);
  const setPreferredTab = useTelemetryStore((s) => s.setPreferredTab);
  const clearTelemetry = useTelemetryStore((s) => s.clearTelemetry);
  const exportCsv = useTelemetryStore((s) => s.exportCsv);
  const addPlot = useTelemetryStore((s) => s.addPlot);
  const removePlot = useTelemetryStore((s) => s.removePlot);
  const togglePlotMinimized = useTelemetryStore((s) => s.togglePlotMinimized);
  const flushPoints = useTelemetryStore((s) => s.flushPoints);
  const setUiSubscribed = useTelemetryStore((s) => s.setUiSubscribed);
  const getAvailableSpeciesKeys = useTelemetryStore((s) => s.getAvailableSpeciesKeys);

  const replayTime = useReplayStore((s) => s.currentTime);
  const replayMode = useReplayStore((s) => s.mode);

  const [tab, setTab] = useState<PlotTab>('temp');

  useEffect(() => {
    if (preferredTab) {
      setTab(preferredTab as PlotTab);
      setPreferredTab(null);
    }
  }, [preferredTab, setPreferredTab]);
  const [minimized, setMinimized] = useState(false);
  const [showBuilder, setShowBuilder] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newXKey, setNewXKey] = useState('t');
  const [newYKeys, setNewYKeys] = useState<string[]>(['temperatureC']);
  const [newDeriv, setNewDeriv] = useState(false);
  const plotRef = useRef<HTMLDivElement>(null);

  const equivalence = useMemo(
    () => findTitrationEquivalence(points),
    [points]
  );

  // Subscribe to throttled ~1.5 Hz telemetry publishes ONLY while visible & expanded
  useEffect(() => {
    const active = open && !minimized;
    setUiSubscribed(active);
    return () => {
      setUiSubscribed(false);
    };
  }, [open, minimized, setUiSubscribed]);

  // Auto-switch to My Plots when curriculum plots are loaded
  useEffect(() => {
    if (plots.length > 0 && tab !== 'custom' && plots.some((p) => p.source === 'curriculum')) {
      setTab('custom');
    }
  }, [plots.length]);

  useEffect(() => {
    if (!open || minimized || tab === 'custom' || !plotRef.current) return;
    let active = true;

    const renderPlot = async () => {
      try {
        const Plotly = await import('plotly.js-dist-min');
        if (!active || !plotRef.current) return;

        const xs = points.map((p) => p.t);
        let traces: Record<string, unknown>[] = [];
        let xTitle = 'Time (s)';
        let yTitle = '';
        const shapes: Record<string, unknown>[] = [];

        if (tab === 'temp') {
          traces = [
            { x: xs, y: points.map((p) => p.temperatureC), type: 'scatter', mode: 'lines', name: 'Temp °C', line: { color: '#f59e0b', width: 2 } },
          ];
          yTitle = 'Temperature (°C)';
        } else if (tab === 'pressure') {
          traces = [
            { x: xs, y: points.map((p) => p.pressureKpa), type: 'scatter', mode: 'lines', name: 'Pressure kPa', line: { color: '#22d3ee', width: 2 } },
          ];
          yTitle = 'Pressure (kPa)';
        } else if (tab === 'rate') {
          traces = [
            { x: xs, y: points.map((p) => p.reactionRate), type: 'scatter', mode: 'lines', name: 'Reaction Rate', line: { color: '#a78bfa', width: 2 } },
          ];
          yTitle = 'Rate (mol/(L·s))';
        } else if (tab === 'titration') {
          xTitle = 'NaOH Added (mL est.)';
          yTitle = 'pH';
          traces = [
            { x: points.map((p) => p.titrationBaseMl), y: points.map((p) => p.pH), type: 'scatter', mode: 'lines+markers', name: 'pH Curve', marker: { size: 3, color: '#f472b6' }, line: { color: '#ec4899', width: 2 } },
          ];
          if (equivalence) {
            traces.push({
              x: [equivalence.volumeMl],
              y: [equivalence.pH],
              type: 'scatter',
              mode: 'markers',
              name: `Equivalence (pH ${equivalence.pH.toFixed(2)})`,
              marker: { size: 10, color: '#22d3ee', symbol: 'diamond' },
            });
          }
        } else if (tab === 'circuit') {
          traces = [
            { x: xs, y: points.map((p) => p.voltageV), type: 'scatter', mode: 'lines', name: 'Voltage (V)', line: { color: '#22d3ee', width: 2 } },
            { x: xs, y: points.map((p) => p.currentMa), type: 'scatter', mode: 'lines', name: 'Current (mA)', line: { color: '#facc15', width: 2 } },
            { x: xs, y: points.map((p) => p.powerMw), type: 'scatter', mode: 'lines', name: 'Power (mW)', line: { color: '#34d399', width: 2 } },
          ];
          yTitle = 'V / mA / mW';
        } else {
          xTitle = 'Reaction Coordinate';
          yTitle = 'Potential Energy (kJ/mol)';
          traces = [
            { x: [0, 0.25, 0.5, 0.75, 1.0], y: [0, 12, 74, -22, -57.3], type: 'scatter', mode: 'lines', name: 'Uncatalyzed', line: { color: '#f43f5e', width: 2.5, shape: 'spline' } },
            { x: [0, 0.25, 0.5, 0.75, 1.0], y: [0, 8, 42, -26, -57.3], type: 'scatter', mode: 'lines', name: 'Catalyzed', line: { color: '#22d3ee', width: 2.5, dash: 'dash', shape: 'spline' } },
          ];
        }

        if (replayMode === 'playback' && tab !== 'titration' && tab !== 'energy') {
          shapes.push({
            type: 'line',
            x0: replayTime,
            x1: replayTime,
            y0: 0,
            y1: 1,
            yref: 'paper',
            line: { color: '#facc15', width: 1.5, dash: 'dot' },
          });
        }

        await Plotly.react(
          plotRef.current,
          traces as Plotly.Data[],
          {
            margin: { t: 18, r: 16, b: 36, l: 48 },
            paper_bgcolor: 'rgba(0,0,0,0)',
            plot_bgcolor: 'rgba(15,23,42,0.55)',
            font: { color: '#cbd5e1', size: 10 },
            xaxis: { title: { text: xTitle }, gridcolor: 'rgba(148,163,184,0.14)' },
            yaxis: { title: { text: yTitle }, gridcolor: 'rgba(148,163,184,0.14)' },
            legend: { orientation: 'h', y: 1.15, x: 0 },
            shapes: shapes as Partial<Plotly.Shape>[],
          },
          { displayModeBar: false, responsive: true }
        );
      } catch {
        // Plotly fallback silently ignored in headless unit tests
      }
    };

    void renderPlot();
    return () => {
      active = false;
    };
  }, [open, minimized, points, tab, replayTime, replayMode, equivalence]);

  if (!open) return null;

  if (minimized && !mobileMode) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="lab-glass-strong pointer-events-auto fixed bottom-16 right-3.5 z-30 flex items-center gap-2 rounded-xl border border-cyan-500/40 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 cursor-pointer hover:border-cyan-400"
      >
        <Activity className="h-3.5 w-3.5 text-cyan-400" />
        <span>Telemetry ({points.length} pts)</span>
        <Maximize2 className="h-3 w-3 text-slate-400" />
      </button>
    );
  }

  const allChannelKeys = [
    ...TELEMETRY_CHANNELS.map((c) => c.key),
    ...getAvailableSpeciesKeys(),
  ];

  const handleToggleYKey = (k: string) => {
    setNewYKeys((curr) => {
      if (curr.includes(k)) return curr.length > 1 ? curr.filter((x) => x !== k) : curr;
      if (curr.length >= 3) return [...curr.slice(1), k];
      return [...curr, k];
    });
  };

  const handleCreatePlot = () => {
    flushPoints();
    const title = newTitle.trim() || `${channelLabel(newYKeys[0] ?? 'temperatureC')} vs ${channelLabel(newXKey)}`;
    addPlot({
      title,
      xKey: newXKey,
      yKeys: newYKeys,
      showDerivative: newDeriv,
      source: 'user',
    });
    setNewTitle('');
    setShowBuilder(false);
    setTab('custom');
  };

  const handleDownloadCsv = () => {
    const csv = exportCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chemverse-telemetry-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = async () => {
    if (!plotRef.current) return;
    try {
      const Plotly = await import('plotly.js-dist-min');
      await Plotly.downloadImage(plotRef.current, {
        format: 'png',
        width: 960,
        height: 480,
        filename: `chemverse-${tab}-${Date.now()}`,
      });
    } catch {
      // ignore if unavailable
    }
  };

  return (
    <div
      className={cn(
        'lab-glass-strong pointer-events-auto z-30 flex flex-col overflow-hidden rounded-2xl border border-slate-600/50',
        mobileMode
          ? 'max-h-[54vh] w-full'
          : hasTitrationStrip && hasDispenserBar
            ? 'fixed bottom-[178px] left-[72px] right-[324px] mx-auto max-h-[34vh] w-auto max-w-[580px]'
            : hasTitrationStrip || hasDispenserBar
              ? 'fixed bottom-[124px] left-[72px] right-[324px] mx-auto max-h-[36vh] w-auto max-w-[580px]'
              : 'fixed bottom-[76px] left-[72px] right-[324px] mx-auto max-h-[42vh] w-auto max-w-[580px]'
      )}
    >
      <div className="flex items-center justify-between border-b border-slate-700/60 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="h-4 w-4 shrink-0 text-cyan-400" />
          <span className="truncate text-xs font-bold text-white">Telemetry Plots</span>
          <Badge variant="secondary" className="hidden sm:inline-flex">{points.length} pts @ 10Hz</Badge>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <Button
            size="sm"
            variant={showBuilder ? 'default' : 'outline'}
            className="h-6 px-2 text-[9px] mr-1"
            onClick={() => setShowBuilder((v) => !v)}
          >
            <Plus className="h-3 w-3" />
            Add Plot
          </Button>
          <Button size="icon" variant="ghost" className="h-6 w-6" title="Export CSV" onClick={handleDownloadCsv}>
            <Download className="h-3.5 w-3.5" />
          </Button>
          <Button size="icon" variant="ghost" className="h-6 w-6" title="Export PNG" onClick={handleDownloadPng}>
            <ImageIcon className="h-3.5 w-3.5" />
          </Button>
          <Button size="icon" variant="ghost" className="h-6 w-6" title="Clear data" onClick={clearTelemetry}>
            <Trash2 className="h-3.5 w-3.5 text-rose-400" />
          </Button>
          {!mobileMode && (
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6"
              title="Minimize Telemetry"
              aria-label="Minimize telemetry"
              onClick={() => setMinimized(true)}
            >
              <Minus className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button size="icon" variant="ghost" className="h-6 w-6" aria-label="Close telemetry" onClick={() => setOpen(false)}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Add Plot Builder (works before OR after an experiment) */}
      {showBuilder && (
        <div className="border-b border-slate-700/50 bg-slate-950/80 p-2.5 space-y-2 text-[10px]">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Plot title (optional)"
              className="flex-1 min-w-[140px] rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-white focus:border-cyan-400 focus:outline-none"
            />
            <label className="flex items-center gap-1 text-slate-300">
              X:
              <select
                value={newXKey}
                onChange={(e) => setNewXKey(e.target.value)}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-cyan-200"
              >
                {allChannelKeys.map((k) => (
                  <option key={k} value={k}>{channelLabel(k)}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {allChannelKeys.filter((k) => k !== newXKey).map((k) => (
              <button
                key={k}
                onClick={() => handleToggleYKey(k)}
                className={cn(
                  'rounded-full border px-1.5 py-0.5 text-[9px] cursor-pointer',
                  newYKeys.includes(k)
                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                )}
              >
                {channelLabel(k)}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newDeriv}
                onChange={(e) => setNewDeriv(e.target.checked)}
              />
              Overlay 1st derivative (dy/dx)
            </label>
            <Button size="sm" variant="default" className="h-6 px-2.5 text-[10px]" onClick={handleCreatePlot}>
              Create Plot
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-slate-700/40 px-2.5 py-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded-md px-2 py-0.5 text-[10px] font-medium cursor-pointer',
              tab === t.id
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                : 'text-slate-400 hover:text-white'
            )}
          >
            {t.label}
            {t.id === 'custom' && plots.length > 0 ? ` (${plots.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'custom' ? (
        <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
          {plots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-[11px] text-slate-400">
              No custom plots yet. Click <strong>+ Add Plot</strong> above or <strong>Plot Exam Graphs</strong> inside Curriculum Hub — works before OR after an experiment using all recorded data!
            </div>
          ) : (
            plots.map((pl) => (
              <CustomPlotlyCard
                key={pl.id}
                plot={pl}
                points={points}
                replayTime={replayTime}
                replayMode={replayMode}
                onMinimize={() => togglePlotMinimized(pl.id)}
                onRemove={() => removePlot(pl.id)}
              />
            ))
          )}
        </div>
      ) : (
        <>
          <div ref={plotRef} className="h-52 w-full px-1 py-1" />
          {tab === 'titration' && equivalence && (
            <div className="border-t border-slate-700/40 px-3 py-1.5 text-[10px] text-cyan-200">
              1st-Derivative Equivalence: <strong>{equivalence.volumeMl.toFixed(2)} mL</strong> &bull; pH{' '}
              <strong>{equivalence.pH.toFixed(2)}</strong> &bull; max |dpH/dV| ={' '}
              {equivalence.maxDerivative.toFixed(2)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
