import { create } from 'zustand';
import curriculumData from '@/engine/data/curriculum.json';
import type {
  CurriculumBoard,
  CurriculumLab,
  CurriculumStep,
  VesselState,
} from '@/engine/types';
import type { RecommendedPlotSpec } from './telemetryStore';

export interface EnrichedCurriculumLab extends CurriculumLab {
  animationType?: string;
  balancedEquation?: string;
  keyEquations?: string[];
  examKeyPoints?: string[];
  recommendedPlots?: RecommendedPlotSpec[];
}

export interface StepEvalResult {
  stepId: string;
  passed: boolean;
  detail: string;
}

export interface EvalContext {
  vessels: VesselState[];
  circuitLedLit: boolean;
  replayCaptured: boolean;
}

export function evaluateCurriculumStep(
  step: CurriculumStep,
  ctx: EvalContext
): StepEvalResult {
  const { check } = step;
  const vessel = check.vesselId
    ? ctx.vessels.find((v) => v.id === check.vesselId)
    : undefined;

  switch (check.type) {
    case 'vessel_has_reagent': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const rid = check.reagentId ?? '';
      const have = vessel.contents[rid] ?? 0;
      const need = check.minMoles ?? 0.0001;
      const passed = have >= need;
      return {
        stepId: step.id,
        passed,
        detail: `${rid}: ${have.toFixed(4)} / ${need.toFixed(4)} mol`,
      };
    }

    case 'vessel_temp_above': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const target = check.target ?? 298.15;
      const passed = vessel.temperatureK >= target;
      return {
        stepId: step.id,
        passed,
        detail: `${(vessel.temperatureK - 273.15).toFixed(1)} °C >= ${(target - 273.15).toFixed(1)} °C`,
      };
    }

    case 'vessel_temp_below': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const target = check.target ?? 273.15;
      const passed = vessel.temperatureK <= target;
      return {
        stepId: step.id,
        passed,
        detail: `${(vessel.temperatureK - 273.15).toFixed(1)} °C <= ${(target - 273.15).toFixed(1)} °C`,
      };
    }

    case 'vessel_ph_range': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const min = check.min ?? 0;
      const max = check.max ?? 14;
      const passed = vessel.pH >= min && vessel.pH <= max;
      return {
        stepId: step.id,
        passed,
        detail: `pH ${vessel.pH.toFixed(2)} in [${min.toFixed(1)}, ${max.toFixed(1)}]`,
      };
    }

    case 'vessel_stirring': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const minRpm = check.min ?? 100;
      const passed = vessel.stirRpm >= minRpm;
      return {
        stepId: step.id,
        passed,
        detail: `${Math.round(vessel.stirRpm)} / ${minRpm} RPM`,
      };
    }

    case 'reaction_active': {
      if (!vessel) {
        return { stepId: step.id, passed: false, detail: 'Vessel not on bench' };
      }
      const rid = check.reactionId;
      const rate = rid
        ? (vessel.activeReactionRates[rid] ?? 0)
        : Object.values(vessel.activeReactionRates).reduce((a, b) => a + b, 0);
      const passed = rate > 1e-6;
      return {
        stepId: step.id,
        passed,
        detail: `rate ${rate.toFixed(5)} mol/(L·s)`,
      };
    }

    case 'circuit_led_lit': {
      return {
        stepId: step.id,
        passed: ctx.circuitLedLit,
        detail: ctx.circuitLedLit ? 'LED illuminated' : 'LED off (close switch)',
      };
    }

    case 'replay_captured': {
      return {
        stepId: step.id,
        passed: ctx.replayCaptured,
        detail: ctx.replayCaptured ? 'Replay captured' : 'No replay recorded yet',
      };
    }

    default:
      return { stepId: step.id, passed: false, detail: 'Unknown check' };
  }
}

export function computePercentError(
  observed: number,
  theoretical: number
): number {
  if (!Number.isFinite(observed) || !Number.isFinite(theoretical)) return 0;
  if (Math.abs(theoretical) < 1e-9) return 0;
  return Number((Math.abs((observed - theoretical) / theoretical) * 100).toFixed(2));
}

export function generateLabReportMarkdown(
  lab: CurriculumLab,
  stepResults: StepEvalResult[],
  observedValue: number | null,
  studentNotes: string
): string {
  const passedCount = stepResults.filter((r) => r.passed).length;
  const pctError =
    lab.theoreticalValue && observedValue !== null
      ? computePercentError(observedValue, lab.theoreticalValue.value)
      : null;

  const lines: string[] = [
    `# ${lab.code}: ${lab.title}`,
    `**Board:** ${lab.board} | **Difficulty:** ${lab.difficulty} | **Est. Time:** ${lab.estimatedMinutes} min`,
    `**Generated:** ${new Date().toISOString()}`,
    '',
    '## Summary',
    lab.summary,
    '',
    '## Objectives',
    ...lab.objectives.map((o) => `- ${o}`),
    '',
    `## Auto-Verified Procedure (${passedCount}/${lab.steps.length} complete)`,
  ];

  for (const step of lab.steps) {
    const res = stepResults.find((r) => r.stepId === step.id);
    const mark = res?.passed ? 'x' : ' ';
    lines.push(`- [${mark}] ${step.instruction} *(${res?.detail ?? 'pending'})*`);
  }

  if (lab.theoreticalValue) {
    lines.push('');
    lines.push('## Quantitative Comparison');
    lines.push(
      `- **Theoretical (${lab.theoreticalValue.label}):** ${lab.theoreticalValue.value} ${lab.theoreticalValue.unit}`
    );
    lines.push(
      `- **Observed Value:** ${observedValue !== null ? `${observedValue} ${lab.theoreticalValue.unit}` : 'Not recorded'}`
    );
    lines.push(
      `- **Percent Error:** ${pctError !== null ? `${pctError}% (tolerance ±${lab.theoreticalValue.tolerancePct}%)` : 'N/A'}`
    );
  }

  if (studentNotes.trim()) {
    lines.push('');
    lines.push('## Student Observations & Notes');
    lines.push(studentNotes.trim());
  }

  return lines.join('\n');
}

export function generateLabReportHtml(
  lab: CurriculumLab,
  stepResults: StepEvalResult[],
  observedValue: number | null,
  studentNotes: string
): string {
  const passedCount = stepResults.filter((r) => r.passed).length;
  const pctError =
    lab.theoreticalValue && observedValue !== null
      ? computePercentError(observedValue, lab.theoreticalValue.value)
      : null;

  const esc = (s: string) =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');

  const rows = lab.steps
    .map((step) => {
      const res = stepResults.find((r) => r.stepId === step.id);
      const status = res?.passed ? 'PASS' : 'PENDING';
      const color = res?.passed ? '#10b981' : '#f59e0b';
      return `<tr><td style="color:${color};font-weight:700">${status}</td><td>${esc(step.instruction)}</td><td>${esc(res?.detail ?? '')}</td></tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(lab.code)} — ${esc(lab.title)}</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0b1120; color:#e2e8f0; max-width:820px; margin:2rem auto; padding:1.5rem; }
  h1 { color:#22d3ee; margin-bottom:0.25rem; }
  .meta { color:#94a3b8; font-size:0.9rem; margin-bottom:1.5rem; }
  table { width:100%; border-collapse:collapse; margin:1rem 0; }
  th, td { border:1px solid #334155; padding:0.5rem 0.75rem; text-align:left; font-size:0.9rem; }
  th { background:#1e293b; color:#cbd5e1; }
  .box { background:#111827; border:1px solid #334155; border-radius:8px; padding:1rem; margin-top:1rem; }
</style></head><body>
<h1>${esc(lab.code)}: ${esc(lab.title)}</h1>
<div class="meta">Board: ${esc(lab.board)} &bull; Difficulty: ${esc(lab.difficulty)} &bull; Completed: ${passedCount}/${lab.steps.length} &bull; ${esc(new Date().toISOString())}</div>
<p>${esc(lab.summary)}</p>
<h2>Checklist Results</h2>
<table><thead><tr><th>Status</th><th>Step</th><th>Live Reading</th></tr></thead><tbody>${rows}</tbody></table>
${
  lab.theoreticalValue
    ? `<div class="box"><h2>Error Analysis</h2>
<p><strong>${esc(lab.theoreticalValue.label)}:</strong> Theoretical ${lab.theoreticalValue.value} ${esc(lab.theoreticalValue.unit)} &bull; Observed ${observedValue ?? 'N/A'} ${esc(lab.theoreticalValue.unit)} &bull; <strong>% Error:</strong> ${pctError !== null ? `${pctError}%` : 'N/A'}</p></div>`
    : ''
}
${studentNotes.trim() ? `<div class="box"><h2>Student Notes</h2><p>${esc(studentNotes)}</p></div>` : ''}
</body></html>`;
}

export const ALL_CURRICULUM_LABS: EnrichedCurriculumLab[] =
  curriculumData as EnrichedCurriculumLab[];

export interface CurriculumStoreState {
  selectedBoard: CurriculumBoard;
  activeLabId: string | null;
  stepResults: Record<string, StepEvalResult>;
  observedValues: Record<string, number>;
  studentNotes: Record<string, string>;

  setSelectedBoard: (board: CurriculumBoard) => void;
  setActiveLabId: (id: string | null) => void;
  evaluateActiveLab: (ctx: EvalContext) => StepEvalResult[];
  evaluateLabById: (labId: string, ctx: EvalContext) => StepEvalResult[];
  setObservedValue: (labId: string, value: number) => void;
  setStudentNote: (labId: string, note: string) => void;
  getLabsForBoard: (board: CurriculumBoard) => EnrichedCurriculumLab[];
  getActiveLab: () => EnrichedCurriculumLab | null;
}

export const useCurriculumStore = create<CurriculumStoreState>((set, get) => ({
  selectedBoard: 'AP',
  activeLabId: ALL_CURRICULUM_LABS[0]?.id ?? null,
  stepResults: {},
  observedValues: {},
  studentNotes: {},

  setSelectedBoard: (selectedBoard) => {
    const first = ALL_CURRICULUM_LABS.find((l) => l.board === selectedBoard);
    set({
      selectedBoard,
      activeLabId: first?.id ?? get().activeLabId,
    });
  },

  setActiveLabId: (activeLabId) => set({ activeLabId }),

  evaluateLabById: (labId, ctx) => {
    const lab = ALL_CURRICULUM_LABS.find((l) => l.id === labId);
    if (!lab) return [];
    const results = lab.steps.map((step) => evaluateCurriculumStep(step, ctx));
    const map: Record<string, StepEvalResult> = { ...get().stepResults };
    for (const r of results) {
      map[r.stepId] = r;
    }
    set({ stepResults: map });
    return results;
  },

  evaluateActiveLab: (ctx) => {
    const id = get().activeLabId;
    if (!id) return [];
    return get().evaluateLabById(id, ctx);
  },

  setObservedValue: (labId, value) =>
    set((s) => ({
      observedValues: { ...s.observedValues, [labId]: value },
    })),

  setStudentNote: (labId, note) =>
    set((s) => ({
      studentNotes: { ...s.studentNotes, [labId]: note },
    })),

  getLabsForBoard: (board) =>
    ALL_CURRICULUM_LABS.filter((l) => l.board === board),

  getActiveLab: () => {
    const id = get().activeLabId;
    return ALL_CURRICULUM_LABS.find((l) => l.id === id) ?? null;
  },
}));
