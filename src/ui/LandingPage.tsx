import {
  Activity,
  ArrowRight,
  Atom,
  BookOpen,
  Cpu,
  Flame,
  FlaskConical,
  Keyboard,
  Layers,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  useLabStore,
  type PresetDemoId,
  type WorkspaceTab,
} from '@/store/labStore';
import { soundEngine } from '@/lib/soundEngine';
import { useKeyboardUiStore } from '@/lib/keyboardControls';

interface SimCard {
  id: WorkspaceTab;
  title: string;
  subtitle: string;
  badge: string;
  accent: string;
  icon: typeof FlaskConical;
  highlights: string[];
}

const SIMULATION_MODES: SimCard[] = [
  {
    id: 'chem',
    title: '3D Chemistry Lab',
    subtitle: 'Full borosilicate glassware, unified pouring physics, titration, volumetric smoke & real animated solid particles.',
    badge: 'Thermodynamics',
    accent: 'from-cyan-500/20 to-sky-500/5 border-cyan-400/35 hover:border-cyan-300/70',
    icon: FlaskConical,
    highlights: ['Stoichiometric kinetics & pH', 'Seamless pour & pipette', 'Real-amount 3D particles'],
  },
  {
    id: 'electro',
    title: 'Electrochemistry',
    subtitle: 'Dual galvanic & electrolytic half-cells with salt bridges, Nernst EMF, Faraday plating & live gas evolution.',
    badge: 'Nernst + Faraday',
    accent: 'from-amber-500/20 to-orange-500/5 border-amber-400/35 hover:border-amber-300/70',
    icon: Zap,
    highlights: ['1×–3× series cells', 'Live electrode plating', 'Anode & cathode bubbling'],
  },
  {
    id: 'circuits',
    title: 'Circuits & Breadboard',
    subtitle: 'Modified Nodal Analysis breadboard wired to galvanic cells or DC supply with resistor color bands & LED burnout.',
    badge: 'MNA Solver',
    accent: 'from-emerald-500/20 to-teal-500/5 border-emerald-400/35 hover:border-emerald-300/70',
    icon: Cpu,
    highlights: ['Live digital multimeter', 'Interactive switch & pot', 'Over-current LED pop'],
  },
  {
    id: 'biolab',
    title: 'Bio-Lab & Gel Tank',
    subtitle: 'Michaelis-Menten enzyme kinetics with competitive/non-competitive inhibitors, assays & UV DNA gel migration.',
    badge: 'Biochemistry',
    accent: 'from-violet-500/20 to-fuchsia-500/5 border-violet-400/35 hover:border-violet-300/70',
    icon: Layers,
    highlights: ['DNA band migration', 'Temp & pH denaturation', '4 biochemical assays'],
  },
];

const QUICK_EXPERIMENTS: Array<{
  id: PresetDemoId;
  title: string;
  formula: string;
  tag: string;
}> = [
  { id: 'titration_swirl', title: 'Titration Swirl', formula: 'HCl + NaOH', tag: 'Rose pH Plume' },
  { id: 'pbi2_precipitate', title: 'PbI₂ Golden Rain', formula: 'Pb²⁺ + 2 I⁻ → PbI₂↓', tag: 'Shimmering Platelets' },
  { id: 'luminol_glow', title: 'Luminol UV Glow', formula: 'Chemiluminescence', tag: 'UV Darkroom' },
  { id: 'elephant_toothpaste', title: 'Elephant Toothpaste', formula: '2 H₂O₂ → 2 H₂O + O₂', tag: 'Catalytic Foam' },
];

export function LandingPage() {
  const soundMuted = useLabStore((s) => s.soundMuted);
  const setSoundMuted = useLabStore((s) => s.setSoundMuted);
  const setShowLandingPage = useLabStore((s) => s.setShowLandingPage);
  const selectWorkspace = useLabStore((s) => s.selectWorkspace);
  const triggerPresetDemo = useLabStore((s) => s.triggerPresetDemo);
  const toggleShortcutsOpen = useKeyboardUiStore((s) => s.toggleShortcutsOpen);

  const launchWorkspace = (tab: WorkspaceTab) => {
    soundEngine.unlock();
    selectWorkspace(tab);
    setShowLandingPage(false);
  };

  const launchDemo = (demoId: PresetDemoId) => {
    soundEngine.unlock();
    selectWorkspace('chem');
    setShowLandingPage(false);
    triggerPresetDemo(demoId);
  };

  return (
    <div
      data-testid="landing-page"
      className="relative flex h-screen w-screen flex-col overflow-y-auto bg-[#060911] text-slate-100"
    >
      {/* Ambient scientific background glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-cyan-500/15 blur-[120px]" />
        <div className="absolute right-0 top-1/3 h-96 w-96 rounded-full bg-violet-600/15 blur-[130px]" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-sky-500/10 blur-[120px]" />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #38bdf8 1px, transparent 1px), linear-gradient(to bottom, #38bdf8 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
      </div>

      {/* Top Navigation */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-blue-600 shadow-[0_0_24px_rgba(34,211,238,0.45)]">
            <FlaskConical className="h-5 w-5 text-slate-950" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-bold tracking-tight text-white">
                ChemVerse <span className="text-cyan-400">3D</span>
              </span>
              <Badge variant="default">Lab Studio</Badge>
            </div>
            <p className="text-[11px] text-slate-400">
              Interactive 3D Virtual Science Workbench
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs text-slate-300"
            title="Keyboard Controls & Shortcuts (?)"
            aria-label="Open keyboard controls and shortcuts"
            onClick={toggleShortcutsOpen}
          >
            <Keyboard className="h-4 w-4 text-cyan-300" />
            <span className="hidden sm:inline">Keys</span>
            <kbd className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[9.5px] text-cyan-300">?</kbd>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs text-slate-300"
            title={soundMuted ? 'Unmute sound effects (M)' : 'Mute sound effects (M)'}
            aria-label={soundMuted ? 'Unmute sound effects' : 'Mute sound effects'}
            onClick={() => {
              soundEngine.unlock();
              setSoundMuted(!soundMuted);
              if (soundMuted) soundEngine.playUiClick();
            }}
          >
            {soundMuted ? (
              <VolumeX className="h-4 w-4 text-slate-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-cyan-300" />
            )}
            <span className="hidden sm:inline">{soundMuted ? 'Sound Off' : 'Sound On'}</span>
            <kbd className="hidden rounded bg-slate-800 px-1 py-0.5 font-mono text-[9.5px] text-slate-300 sm:inline">M</kbd>
          </Button>
          <Button
            size="sm"
            title="Open Chemistry Lab (Enter)"
            className="gap-1.5 bg-cyan-500 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            onClick={() => launchWorkspace('chem')}
          >
            Open Lab
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 px-5 pb-12 pt-4 sm:px-8 sm:pt-8">
        {/* Hero Section */}
        <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/35 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-200">
              <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
              Real-Time Physics · Procedural Lab Audio · 100% Offline Ready
            </div>

            <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-5xl sm:leading-[1.1]">
              Experiment Freely in a{' '}
              <span className="bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400 bg-clip-text text-transparent">
                Living 3D Science Lab
              </span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Pour solutions and solvents with continuous laminar fluid physics, watch real
              stoichiometric reactions and animated 3D particles respond to heat and stirring, wire
              live breadboard circuits, and run AP, IB, and A-Level practicals directly in your
              browser.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                size="lg"
                title="Enter 3D Chemistry Lab (Enter)"
                className="h-11 gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-sky-500 px-6 text-sm font-bold text-slate-950 shadow-[0_0_28px_rgba(34,211,238,0.35)] hover:from-cyan-300 hover:to-sky-400"
                onClick={() => launchWorkspace('chem')}
              >
                <FlaskConical className="h-4 w-4" />
                Enter Chemistry Lab
                <kbd className="rounded bg-slate-950/25 px-1.5 py-0.5 font-mono text-[10px] text-slate-950">↵</kbd>
                <ArrowRight className="h-4 w-4" />
              </Button>
              <Button
                size="lg"
                variant="outline"
                title="Open AP / IB / A-Level Courses (C)"
                className="h-11 gap-2 rounded-xl border-violet-400/45 bg-violet-500/10 px-5 text-sm font-semibold text-violet-100 hover:bg-violet-500/20"
                onClick={() => launchWorkspace('courses')}
              >
                <BookOpen className="h-4 w-4 text-violet-300" />
                AP / IB / A-Level Courses
                <kbd className="rounded bg-violet-950/70 px-1.5 py-0.5 font-mono text-[10px] text-violet-200">C</kbd>
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-slate-400">
              <span className="flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-emerald-400" /> Live 10 Hz Plotly Telemetry
              </span>
              <span className="flex items-center gap-1.5">
                <Video className="h-3.5 w-3.5 text-cyan-400" /> 60 FPS Replay &amp; WebM Export
              </span>
              <span className="flex items-center gap-1.5">
                <Atom className="h-3.5 w-3.5 text-violet-400" /> RDKit 3D Molecular Viewer
              </span>
            </div>
          </div>

          {/* Interactive Hero Preview Panel */}
          <div className="lg:col-span-5">
            <div className="lab-glass-strong relative overflow-hidden rounded-3xl border border-cyan-500/30 p-5 shadow-2xl">
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-cyan-200">
                  <Flame className="h-3.5 w-3.5 text-amber-400" />
                  Live Engine Preview
                </span>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
                  WebGL 2 + Web Audio
                </span>
              </div>

              {/* Stylized animated beaker + pouring stream + animated particles SVG */}
              <div className="relative flex h-56 items-center justify-center rounded-2xl border border-slate-700/60 bg-gradient-to-b from-slate-900/90 to-slate-950/95">
                <svg
                  viewBox="0 0 320 200"
                  className="h-full w-full"
                  role="img"
                  aria-label="3D laboratory glassware pouring and animated particles illustration"
                >
                  <defs>
                    <linearGradient id="cv-liquid" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.82" />
                      <stop offset="100%" stopColor="#0284c7" stopOpacity="0.95" />
                    </linearGradient>
                    <linearGradient id="cv-stream" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#bae6fd" stopOpacity="0.85" />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.45" />
                    </linearGradient>
                    <radialGradient id="cv-glow" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
                      <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                    </radialGradient>
                  </defs>

                  {/* Bench line & soft glow */}
                  <ellipse cx="165" cy="172" rx="110" ry="14" fill="url(#cv-glow)" />
                  <line x1="20" y1="172" x2="300" y2="172" stroke="#334155" strokeWidth="2" />

                  {/* Tilted pouring bottle */}
                  <g transform="translate(88 46) rotate(48)">
                    <rect x="-16" y="-22" width="32" height="54" rx="5" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
                    <rect x="-8" y="-34" width="16" height="14" rx="2" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
                    <rect x="-13" y="-6" width="26" height="35" rx="3" fill="#38bdf8" opacity="0.55" />
                  </g>

                  {/* Curved laminar pouring stream */}
                  <path
                    d="M 118 42 Q 152 46 158 118"
                    fill="none"
                    stroke="url(#cv-stream)"
                    strokeWidth="5.5"
                    strokeLinecap="round"
                  />

                  {/* Receiving borosilicate beaker */}
                  <g transform="translate(120 74)">
                    <path
                      d="M 10 42 L 76 42 L 76 92 Q 76 98 70 98 L 16 98 Q 10 98 10 92 Z"
                      fill="url(#cv-liquid)"
                    />
                    {/* Animated crystalline / precipitate particles */}
                    <circle cx="24" cy="84" r="3" fill="#facc15">
                      <animate attributeName="cy" values="62;88;62" dur="3.1s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="38" cy="76" r="2.6" fill="#fde047">
                      <animate attributeName="cy" values="54;90;54" dur="2.6s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="54" cy="82" r="3.2" fill="#facc15">
                      <animate attributeName="cy" values="58;89;58" dur="3.4s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="64" cy="74" r="2.4" fill="#e0f2fe">
                      <animate attributeName="cy" values="86;48;86" dur="2.2s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="32" cy="68" r="2.2" fill="#bae6fd">
                      <animate attributeName="cy" values="88;46;88" dur="2.8s" repeatCount="indefinite" />
                    </circle>
                    <circle cx="46" cy="88" r="2.8" fill="#fde047">
                      <animate attributeName="cy" values="66;92;66" dur="2.4s" repeatCount="indefinite" />
                    </circle>
                    {/* Glass outline & graduation ticks */}
                    <path
                      d="M 6 0 L 10 92 Q 10 98 16 98 L 70 98 Q 76 98 76 92 L 80 0"
                      fill="none"
                      stroke="#cbd5e1"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <line x1="16" y1="24" x2="26" y2="24" stroke="#94a3b8" strokeWidth="1.2" />
                    <line x1="16" y1="46" x2="28" y2="46" stroke="#94a3b8" strokeWidth="1.2" />
                    <line x1="16" y1="68" x2="26" y2="68" stroke="#94a3b8" strokeWidth="1.2" />
                  </g>

                  {/* Mini glowing circuit LED badge on right */}
                  <g transform="translate(242 92)">
                    <rect x="0" y="34" width="48" height="44" rx="8" fill="#0f172a" stroke="#334155" strokeWidth="1.4" />
                    <circle cx="24" cy="22" r="10" fill="#22c55e" opacity="0.25" />
                    <circle cx="24" cy="22" r="5.5" fill="#4ade80" />
                    <text x="24" y="60" textAnchor="middle" fill="#38bdf8" fontSize="10" fontFamily="monospace">
                      2.20V
                    </text>
                  </g>
                </svg>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-slate-700/50 bg-slate-950/70 p-2">
                  <div className="font-mono text-sm font-bold text-cyan-300">220+</div>
                  <div className="text-[10px] text-slate-400">Lab Tools</div>
                </div>
                <div className="rounded-xl border border-slate-700/50 bg-slate-950/70 p-2">
                  <div className="font-mono text-sm font-bold text-amber-300">4 Sims</div>
                  <div className="text-[10px] text-slate-400">With Full SFX</div>
                </div>
                <div className="rounded-xl border border-slate-700/50 bg-slate-950/70 p-2">
                  <div className="font-mono text-sm font-bold text-violet-300">13 Labs</div>
                  <div className="text-[10px] text-slate-400">AP · IB · A-Level</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4 Interactive Simulation Workspaces */}
        <section className="space-y-4">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white sm:text-xl">Choose a Simulation Studio</h2>
              <p className="text-xs text-slate-400">
                Jump directly into any 3D workbench — switch seamlessly anytime from the top bar.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {SIMULATION_MODES.map((sim, idx) => {
              const Icon = sim.icon;
              return (
                <button
                  key={sim.id}
                  type="button"
                  title={`Launch ${sim.title} (Press ${idx + 1})`}
                  onClick={() => launchWorkspace(sim.id)}
                  className={`group flex flex-col justify-between rounded-2xl border bg-gradient-to-b p-4 text-left transition-all cursor-pointer ${sim.accent}`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950/70 ring-1 ring-white/10">
                        <Icon className="h-4.5 w-4.5 text-white" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <kbd className="rounded border border-slate-700 bg-slate-950/80 px-1.5 py-0.5 font-mono text-[9.5px] text-cyan-300">
                          {idx + 1}
                        </kbd>
                        <Badge variant="secondary" className="text-[9px]">
                          {sim.badge}
                        </Badge>
                      </div>
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white group-hover:text-cyan-200 transition-colors">
                        {sim.title}
                      </h3>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                        {sim.subtitle}
                      </p>
                    </div>
                    <ul className="space-y-1 pt-1 text-[10.5px] text-slate-300/90">
                      {sim.highlights.map((h) => (
                        <li key={h} className="flex items-center gap-1.5">
                          <span className="h-1 w-1 rounded-full bg-cyan-400" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="mt-4 flex items-center gap-1 text-xs font-semibold text-cyan-300 group-hover:translate-x-0.5 transition-transform">
                    <span>Launch Studio</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Quick-Launch Showcase Reactions */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-white">One-Click Live Experiments</h2>
              <p className="text-xs text-slate-400">
                Launch straight into an iconic chemistry demonstration with live audio &amp; VFX.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {QUICK_EXPERIMENTS.map((exp, idx) => (
              <button
                key={exp.id}
                type="button"
                title={`Run ${exp.title} (Shift+${idx + 1})`}
                onClick={() => launchDemo(exp.id)}
                className="lab-glass flex items-center justify-between rounded-xl border border-slate-700/60 px-3.5 py-2.5 text-left transition hover:border-cyan-400/60 hover:bg-cyan-500/10 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-white">{exp.title}</span>
                    <kbd className="shrink-0 rounded bg-slate-800/90 px-1 py-0.5 font-mono text-[8.5px] text-slate-300">
                      ⇧{idx + 1}
                    </kbd>
                  </div>
                  <div className="truncate font-mono text-[10px] text-cyan-300">{exp.formula}</div>
                  <div className="text-[9.5px] text-slate-400">{exp.tag}</div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
