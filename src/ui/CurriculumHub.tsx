import { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  FileCode2,
  FileText,
  LineChart,
  Maximize2,
  Minus,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { CurriculumBoard } from '@/engine/types';
import {
  computePercentError,
  generateLabReportHtml,
  generateLabReportMarkdown,
  useCurriculumStore,
} from '@/store/curriculumStore';
import { useLabStore } from '@/store/labStore';
import { useReplayStore } from '@/store/replayStore';
import { useTelemetryStore } from '@/store/telemetryStore';
import { soundEngine } from '@/lib/soundEngine';
import { CurriculumMicroAnimation } from './CurriculumMicroAnimation';
import { cn } from '@/lib/utils';

const BOARDS: Array<{ id: CurriculumBoard; label: string }> = [
  { id: 'AP', label: 'AP' },
  { id: 'IB_SL', label: 'IB SL' },
  { id: 'IB_HL', label: 'IB HL' },
  { id: 'A_LEVEL', label: 'A-Level' },
];

export function CurriculumHub() {
  const open = useLabStore((s) => s.curriculumOpen);
  const setOpen = useLabStore((s) => s.setCurriculumOpen);
  const setTelemetryOpen = useLabStore((s) => s.setTelemetryOpen);
  const mobileMode = useLabStore((s) => s.mobileMode);
  const vessels = useLabStore((s) => s.vessels);
  const ledBrightness = useLabStore((s) => s.sandbox.ledBrightness);
  const ledBurnedOut = useLabStore((s) => s.sandbox.ledBurnedOut);
  const replayKeyframes = useReplayStore((s) => s.keyframes);

  const selectedBoard = useCurriculumStore((s) => s.selectedBoard);
  const activeLabId = useCurriculumStore((s) => s.activeLabId);
  const stepResults = useCurriculumStore((s) => s.stepResults);
  const observedValues = useCurriculumStore((s) => s.observedValues);
  const studentNotes = useCurriculumStore((s) => s.studentNotes);
  const setSelectedBoard = useCurriculumStore((s) => s.setSelectedBoard);
  const setActiveLabId = useCurriculumStore((s) => s.setActiveLabId);
  const loadCourseSetup = useLabStore((s) => s.loadCourseSetup);
  const evaluateActiveLab = useCurriculumStore((s) => s.evaluateActiveLab);
  const setObservedValue = useCurriculumStore((s) => s.setObservedValue);
  const setStudentNote = useCurriculumStore((s) => s.setStudentNote);
  const getLabsForBoard = useCurriculumStore((s) => s.getLabsForBoard);
  const getActiveLab = useCurriculumStore((s) => s.getActiveLab);
  const loadCurriculumPlots = useTelemetryStore((s) => s.loadCurriculumPlots);

  const [exportToast, setExportToast] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  const boardLabs = getLabsForBoard(selectedBoard);
  const activeLab = getActiveLab();

  useEffect(() => {
    if (!open || !activeLab) return;
    evaluateActiveLab({
      vessels,
      circuitLedLit: ledBrightness > 0.05 && !ledBurnedOut,
      replayCaptured: replayKeyframes.length >= 2,
    });
  }, [open, activeLab, vessels, ledBrightness, ledBurnedOut, replayKeyframes.length, evaluateActiveLab]);

  if (!open) return null;

  if (minimized && !mobileMode) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="lab-glass-strong pointer-events-auto flex items-center gap-2 rounded-xl border border-violet-500/40 px-3 py-1.5 text-[11px] font-semibold text-violet-100 cursor-pointer hover:border-violet-400"
      >
        <BookOpen className="h-3.5 w-3.5 text-violet-300" />
        <span>{activeLab?.code ?? 'Curriculum'}</span>
        <Maximize2 className="h-3 w-3 text-slate-400" />
      </button>
    );
  }

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportToast(`Exported ${filename}`);
    window.setTimeout(() => setExportToast(null), 2200);
  };

  const resultsForActive = activeLab
    ? activeLab.steps.map((st) => stepResults[st.id] ?? { stepId: st.id, passed: false, detail: 'pending' })
    : [];
  const passedCount = resultsForActive.filter((r) => r.passed).length;
  const obs = activeLab ? (observedValues[activeLab.id] ?? null) : null;
  const pctError =
    activeLab?.theoreticalValue && obs !== null
      ? computePercentError(obs, activeLab.theoreticalValue.value)
      : null;

  const handlePlotExamGraphs = () => {
    if (!activeLab?.recommendedPlots || activeLab.recommendedPlots.length === 0) return;
    loadCurriculumPlots(activeLab.id, activeLab.recommendedPlots);
    setTelemetryOpen(true);
  };

  return (
    <aside
      className={cn(
        'lab-glass-strong pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-violet-500/40',
        mobileMode ? 'max-h-[54vh] w-full' : 'max-h-[calc(100vh-140px)] w-96'
      )}
    >
      <div className="flex items-center justify-between border-b border-slate-700/60 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="h-4 w-4 shrink-0 text-violet-300" />
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold text-white">Curriculum Hub</h3>
            <p className="truncate text-[10px] text-slate-400">13 AP / IB / A-Level Practicals</p>
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {!mobileMode && (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              title="Minimize Curriculum Hub"
              aria-label="Minimize curriculum hub"
              onClick={() => setMinimized(true)}
            >
              <Minus className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            aria-label="Close curriculum hub"
            onClick={() => setOpen(false)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Board Switcher */}
      <div className="grid grid-cols-4 gap-1 border-b border-slate-700/50 p-2">
        {BOARDS.map((b) => (
          <button
            key={b.id}
            onClick={() => setSelectedBoard(b.id)}
            className={cn(
              'rounded-lg py-1 text-[10px] font-semibold cursor-pointer',
              selectedBoard === b.id
                ? 'bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/50'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            )}
          >
            {b.label}
          </button>
        ))}
      </div>

      {/* Lab Selector */}
      <div className="flex flex-col gap-1 border-b border-slate-700/40 p-2 max-h-28 overflow-y-auto shrink-0">
        {boardLabs.map((lab) => (
          <button
            key={lab.id}
            onClick={() => {
              soundEngine.playUiClick();
              setActiveLabId(lab.id);
              loadCourseSetup(lab.id);
            }}
            className={cn(
              'flex items-center justify-between rounded-lg px-2.5 py-1 text-left text-[11px] cursor-pointer',
              activeLabId === lab.id
                ? 'bg-cyan-500/15 text-cyan-100 ring-1 ring-cyan-400/40'
                : 'text-slate-300 hover:bg-slate-800/70'
            )}
          >
            <span className="truncate font-medium">{lab.title}</span>
            <span className="ml-2 shrink-0 font-mono text-[9px] text-slate-400">{lab.code}</span>
          </button>
        ))}
      </div>

      {/* Active Lab Details */}
      {activeLab && (
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <Badge variant="accent">{activeLab.difficulty}</Badge>
              <span className="font-mono text-[10px] text-emerald-300">
                {passedCount}/{activeLab.steps.length} verified
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
              {activeLab.summary}
            </p>
          </div>

          {/* Interactive Micro-Animation + Balanced Equation + Key Equations + Exam Pitfalls */}
          <CurriculumMicroAnimation lab={activeLab} />

          {/* 1-Click Load Course Setup on Bench + Plot Exam Graphs */}
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="default"
              className="flex-1 text-[10px]"
              onClick={() => loadCourseSetup(activeLab.id)}
            >
              Load on Bench
            </Button>
            {activeLab.recommendedPlots && activeLab.recommendedPlots.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="flex-1 text-[10px] border-cyan-400/50 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25"
                onClick={handlePlotExamGraphs}
              >
                <LineChart className="h-3.5 w-3.5" />
                Exam Plots ({activeLab.recommendedPlots.length})
              </Button>
            )}
          </div>

          {/* Checklist */}
          <div className="space-y-1.5">
            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Auto-Verified Steps
            </h4>
            {activeLab.steps.map((step) => {
              const res = stepResults[step.id];
              const passed = Boolean(res?.passed);
              return (
                <div
                  key={step.id}
                  className={cn(
                    'flex items-start gap-2 rounded-lg border p-2 text-[11px]',
                    passed
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                      : 'border-slate-700/60 bg-slate-900/60 text-slate-300'
                  )}
                >
                  {passed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div>{step.instruction}</div>
                    <div className="mt-0.5 font-mono text-[9px] text-slate-400">
                      {res?.detail ?? 'waiting...'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Error Calculator */}
          {activeLab.theoreticalValue && (
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/70 p-2.5">
              <div className="text-[10px] font-semibold text-slate-300">
                % Error Calculator — {activeLab.theoreticalValue.label}
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
                <span>
                  Theo: <strong className="text-white">{activeLab.theoreticalValue.value}</strong>{' '}
                  {activeLab.theoreticalValue.unit}
                </span>
                <input
                  type="number"
                  step="0.01"
                  value={obs ?? ''}
                  placeholder="Observed"
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    if (Number.isFinite(val)) setObservedValue(activeLab.id, val);
                  }}
                  className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-cyan-200 focus:outline-none"
                />
              </div>
              {pctError !== null && (
                <div className="mt-1 font-mono text-[10px] text-cyan-300">
                  Error: <strong>{pctError}%</strong> (tol ±{activeLab.theoreticalValue.tolerancePct}%)
                </div>
              )}
            </div>
          )}

          {/* Notes */}
          <textarea
            rows={2}
            value={studentNotes[activeLab.id] ?? ''}
            onChange={(e) => setStudentNote(activeLab.id, e.target.value)}
            placeholder="Add observations or conclusion notes..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950/70 p-2 text-[11px] text-white focus:border-violet-400 focus:outline-none"
          />

          {/* Report Export */}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="flex-1 text-[10px]"
              onClick={() =>
                downloadFile(
                  generateLabReportMarkdown(
                    activeLab,
                    resultsForActive,
                    obs,
                    studentNotes[activeLab.id] ?? ''
                  ),
                  `${activeLab.code}-report.md`,
                  'text/markdown'
                )
              }
            >
              <FileText className="h-3.5 w-3.5" />
              Export .md
            </Button>
            <Button
              size="sm"
              variant="uv"
              className="flex-1 text-[10px]"
              onClick={() =>
                downloadFile(
                  generateLabReportHtml(
                    activeLab,
                    resultsForActive,
                    obs,
                    studentNotes[activeLab.id] ?? ''
                  ),
                  `${activeLab.code}-report.html`,
                  'text/html'
                )
              }
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Export .html
            </Button>
          </div>
          {exportToast && (
            <div className="flex items-center justify-center gap-1 text-[10px] text-emerald-300">
              <Download className="h-3 w-3" />
              {exportToast}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
