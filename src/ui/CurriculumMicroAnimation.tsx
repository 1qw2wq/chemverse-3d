import { useState } from 'react';
import { BookMarked, ChevronDown, ChevronUp, Maximize2, Pause, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface EnrichedLabMeta {
  id: string;
  code: string;
  title: string;
  animationType?: string;
  balancedEquation?: string;
  keyEquations?: string[];
  examKeyPoints?: string[];
}

type StageMode = 'loop' | 'before' | 'mechanism' | 'after';

export function CurriculumMicroAnimation({ lab }: { lab: EnrichedLabMeta }) {
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [stage, setStage] = useState<StageMode>('loop');
  const [showNotes, setShowNotes] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const animType = lab.animationType ?? 'titration_proton';
  const dur = (baseSec: number) => `${(baseSec / speed).toFixed(2)}s`;
  const playState = playing && stage === 'loop' ? 'running' : 'paused';

  const stageLabel =
    stage === 'before'
      ? '1. Before Reaction (Reactants)'
      : stage === 'mechanism'
        ? '2. Active Mechanism (Collisions / Transfer)'
        : stage === 'after'
          ? '3. After Reaction (Equilibrium / Products)'
          : 'Continuous Loop';

  const renderSvgCanvas = (large: boolean) => {
    const cls = large ? 'h-80 w-full' : 'h-52 w-full';
    const anim = (name: string, baseSec: number, extra?: string) => ({
      animation: `${name} ${dur(baseSec)} ${extra ?? 'infinite ease-in-out'}`,
      animationPlayState: playState,
    });

    let inner: React.ReactNode;
    switch (animType) {
      case 'titration_proton':
      case 'standard_solution_titration':
        inner = (
          <>
            <style>{`
              @keyframes tDrop { 0% { transform: translateY(0); opacity: 1; } 75% { transform: translateY(72px); opacity: 1; } 100% { transform: translateY(82px); opacity: 0; } }
              @keyframes tOH { 0%,100% { transform: translate(0,0); } 50% { transform: translate(-24px,10px); } }
              @keyframes tH { 0%,100% { transform: translate(0,0); } 50% { transform: translate(22px,-6px); } }
              @keyframes tTint { 0%,45% { fill: #cbd5e1; fill-opacity: 0.18; } 75%,100% { fill: #c41e68; fill-opacity: 0.42; } }
            `}</style>
            {/* Burette nozzle */}
            <rect x="108" y="10" width="16" height="32" rx="2" fill="#cbd5e1" fillOpacity="0.22" stroke="#94a3b8" strokeWidth="1.5" />
            <circle cx="116" cy="48" r="5" fill="#1c7ca6" style={stage === 'after' ? { opacity: 0.25 } : anim('tDrop', 1.8, 'infinite linear')} />
            {/* Flask */}
            <path d="M98 78 L134 78 L134 102 L176 184 L56 184 L98 102 Z" fill="#e6eff5" fillOpacity="0.08" stroke="#cbd5e1" strokeWidth="2" />
            <path d="M74 146 L158 146 L174 182 L58 182 Z" style={stage === 'before' ? { fill: '#cbd5e1', fillOpacity: 0.18 } : stage === 'after' ? { fill: '#c41e68', fillOpacity: 0.45 } : anim('tTint', 4.2, 'infinite')} />
            {/* H+ / OH- ions */}
            <g style={stage === 'after' ? { opacity: 0.2 } : anim('tH', 2.4)}>
              <circle cx="92" cy="166" r="10" fill="#be123c" />
              <text x="92" y="170" textAnchor="middle" fontSize="9" fill="#fff" fontWeight="700">H⁺</text>
            </g>
            <g style={stage === 'before' ? { opacity: 0.2 } : anim('tOH', 2.4)}>
              <circle cx="144" cy="160" r="10" fill="#1d4ed8" />
              <text x="144" y="164" textAnchor="middle" fontSize="8.5" fill="#fff" fontWeight="700">OH⁻</text>
            </g>
            {/* Right side mini titration curve */}
            <rect x="210" y="24" width="190" height="162" rx="10" fill="#0b1120" stroke="#334155" />
            <line x1="234" y1="164" x2="386" y2="164" stroke="#64748b" strokeWidth="1.2" />
            <line x1="234" y1="42" x2="234" y2="164" stroke="#64748b" strokeWidth="1.2" />
            <path d="M236 150 Q296 146 306 104 Q316 62 384 54" fill="none" stroke="#c41e68" strokeWidth="2.5" />
            <circle cx="306" cy="104" r="5" fill="#22d3ee" />
            <text x="316" y="102" fontSize="9.5" fill="#67e8f9" fontWeight="600">Equiv pH 7.0</text>
            <text x="310" y="180" textAnchor="middle" fontSize="9" fill="#94a3b8">Volume NaOH added (mL)</text>
            <text x="223" y="104" textAnchor="middle" fontSize="9" fill="#94a3b8" transform="rotate(-90 223 104)">pH</text>
            <text x="306" y="40" textAnchor="middle" fontSize="10.5" fill="#f8fafc" fontWeight="700">H⁺ + OH⁻ → H₂O(l)</text>
          </>
        );
        break;

      case 'beer_lambert_beam':
        inner = (
          <>
            <style>{`
              @keyframes blWave { 0% { stroke-dashoffset: 32; } 100% { stroke-dashoffset: 0; } }
            `}</style>
            <rect x="20" y="72" width="60" height="74" rx="8" fill="#334155" stroke="#94a3b8" strokeWidth="1.5" />
            <text x="50" y="104" textAnchor="middle" fontSize="11" fill="#f8fafc" fontWeight="700">Source</text>
            <text x="50" y="122" textAnchor="middle" fontSize="9.5" fill="#fde68a">I₀ (635 nm)</text>
            <line x1="80" y1="108" x2="156" y2="108" stroke="#d97706" strokeWidth="6" strokeDasharray="8 5" style={anim('blWave', 1.1, 'infinite linear')} />
            <rect x="156" y="48" width="108" height="120" rx="8" fill="#1c7ca6" fillOpacity={stage === 'before' ? 0.16 : stage === 'after' ? 0.62 : 0.42} stroke="#7dd3fc" strokeWidth="2" />
            {[[182, 84], [214, 114], [198, 144], [238, 76], [234, 140]].map(([cx, cy], i) => (
              <g key={i}>
                <circle cx={cx} cy={cy} r="7" fill="#0369a1" />
                <text x={cx} y={cy! + 3} textAnchor="middle" fontSize="6.5" fill="#fff">Cu²⁺</text>
              </g>
            ))}
            <line x1="264" y1="108" x2="340" y2="108" stroke="#d97706" strokeWidth={stage === 'after' ? 2 : 3} strokeOpacity="0.58" strokeDasharray="8 5" style={anim('blWave', 1.1, 'infinite linear')} />
            <rect x="340" y="72" width="60" height="74" rx="8" fill="#0f172a" stroke="#22d3ee" strokeWidth="1.6" />
            <text x="370" y="102" textAnchor="middle" fontSize="10" fill="#67e8f9" fontWeight="700">Detector</text>
            <text x="370" y="122" textAnchor="middle" fontSize="9.5" fill="#cbd5e1">I &lt; I₀</text>
            <text x="210" y="34" textAnchor="middle" fontSize="12" fill="#f8fafc" fontWeight="700">Beer-Lambert Absorption: A = ε·b·c</text>
            <text x="210" y="192" textAnchor="middle" fontSize="10" fill="#cbd5e1">b = 1.00 cm cuvette • Higher [Cu²⁺] absorbs more photons</text>
          </>
        );
        break;

      case 'calorimetry_heat':
      case 'neutralization_enthalpy':
      case 'displacement_redox':
        inner = (
          <>
            <style>{`
              @keyframes calPulse { 0%,100% { r: 18; opacity: 0.35; } 50% { r: 44; opacity: 0.0; } }
              @keyframes calHg { 0%,100% { y: 120px; height: 48px; } 50% { y: 58px; height: 110px; } }
            `}</style>
            {/* Insulated cup */}
            <path d="M54 66 L186 66 L172 184 L68 184 Z" fill="#cbd5e1" fillOpacity="0.2" stroke="#94a3b8" strokeWidth="2.5" />
            <rect x="46" y="56" width="148" height="12" rx="4" fill="#64748b" />
            <circle cx="120" cy="134" r="24" fill="#ea580c" style={stage === 'before' ? { opacity: 0.1 } : anim('calPulse', 2.0)} />
            <text x="120" y="138" textAnchor="middle" fontSize="11" fill="#fed7aa" fontWeight="700">ΔH &lt; 0</text>
            {/* Thermometer */}
            <rect x="206" y="34" width="18" height="146" rx="9" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.6" />
            <rect x="210" y="64" width="10" height="104" rx="5" fill="#dc2626" style={stage === 'before' ? { y: 120, height: 48 } : stage === 'after' ? { y: 58, height: 110 } : anim('calHg', 2.8)} />
            <circle cx="215" cy="176" r="11" fill="#dc2626" />
            {/* Energy diagram */}
            <rect x="248" y="34" width="152" height="146" rx="10" fill="#0b1120" stroke="#334155" />
            <path d="M262 76 L296 76 Q318 46 340 132 L386 132" fill="none" stroke="#f59e0b" strokeWidth="2.5" />
            <line x1="364" y1="76" x2="364" y2="132" stroke="#34d399" strokeWidth="2" />
            <text x="370" y="106" fontSize="9.5" fill="#34d399" fontWeight="700">ΔH</text>
            <text x="324" y="162" textAnchor="middle" fontSize="10" fill="#f8fafc" fontWeight="700">q = m·c·ΔT</text>
            <text x="324" y="198" textAnchor="middle" fontSize="9" fill="#cbd5e1">Exothermic: heat exits system → T_soln↑</text>
          </>
        );
        break;

      case 'iodine_clock_scavenge':
        inner = (
          <>
            <style>{`
              @keyframes icFlash { 0%,60% { fill: #e6eff5; fill-opacity: 0.16; } 68%,100% { fill: #0d1024; fill-opacity: 0.92; } }
            `}</style>
            <rect x="26" y="48" width="136" height="136" rx="12" stroke="#94a3b8" strokeWidth="2" style={stage === 'before' ? { fill: '#e6eff5', fillOpacity: 0.16 } : stage === 'after' ? { fill: '#0d1024', fillOpacity: 0.92 } : anim('icFlash', 4.2, 'infinite')} />
            <text x="94" y="120" textAnchor="middle" fontSize="11.5" fill="#f8fafc" fontWeight="700">
              {stage === 'before' ? 'Clear (S₂O₃²⁻ excess)' : stage === 'after' ? 'I₃⁻ + Starch!' : 'Delay → Flash!'}
            </text>
            <rect x="186" y="40" width="214" height="148" rx="10" fill="#0b1120" stroke="#334155" />
            <text x="202" y="68" fontSize="10.5" fill="#38bdf8" fontWeight="700">Step 1 (Slow): IO₃⁻ → I₂</text>
            <text x="202" y="96" fontSize="10.5" fill="#fbbf24" fontWeight="700">Step 2 (Fast Scavenger):</text>
            <text x="210" y="114" fontSize="9.5" fill="#cbd5e1">I₂ + 2S₂O₃²⁻ → 2I⁻ + S₄O₆²⁻</text>
            <text x="202" y="146" fontSize="10.5" fill="#a5b4fc" fontWeight="700">Step 3 (After depletion):</text>
            <text x="210" y="164" fontSize="9.5" fill="#cbd5e1">I₃⁻ + Starch → deep blue-black</text>
          </>
        );
        break;

      case 'galvanic_nernst':
      case 'voltaic_vs_electrolytic':
      case 'electrode_potentials_she':
        inner = (
          <>
            <style>{`
              @keyframes gFlow { 0% { stroke-dashoffset: 40; } 100% { stroke-dashoffset: 0; } }
            `}</style>
            {/* Left Zn Half-Cell */}
            <rect x="28" y="88" width="108" height="98" rx="8" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" />
            <rect x="66" y="56" width="24" height="98" rx="2" fill="#94a3b8" />
            <text x="82" y="176" textAnchor="middle" fontSize="10.5" fill="#e2e8f0" fontWeight="700">Anode: Zn (−)</text>
            <text x="82" y="198" textAnchor="middle" fontSize="9" fill="#94a3b8">Zn → Zn²⁺ + 2e⁻</text>
            {/* Right Cu Half-Cell */}
            <rect x="284" y="88" width="108" height="98" rx="8" fill="#1c7ca6" fillOpacity="0.4" stroke="#94a3b8" strokeWidth="1.8" />
            <rect x="330" y="56" width="24" height="98" rx="2" fill="#b45309" />
            <text x="338" y="176" textAnchor="middle" fontSize="10.5" fill="#fed7aa" fontWeight="700">Cathode: Cu (+)</text>
            <text x="338" y="198" textAnchor="middle" fontSize="9" fill="#94a3b8">Cu²⁺ + 2e⁻ → Cu</text>
            {/* Wire & Voltmeter */}
            <path d="M78 56 L78 28 L342 28 L342 56" fill="none" stroke="#22d3ee" strokeWidth="3" strokeDasharray="8 6" style={anim('gFlow', 1.2, 'infinite linear')} />
            <circle cx="210" cy="28" r="20" fill="#0f172a" stroke="#22d3ee" strokeWidth="2" />
            <text x="210" y="32" textAnchor="middle" fontSize="10.5" fill="#67e8f9" fontWeight="700">+1.10V</text>
            {/* Salt Bridge */}
            <path d="M118 118 L118 76 L302 76 L302 118" fill="none" stroke="#e2e8f0" strokeWidth="14" strokeOpacity="0.35" strokeLinecap="round" />
            <text x="210" y="96" textAnchor="middle" fontSize="10" fill="#cbd5e1" fontWeight="600">Salt Bridge: NO₃⁻ ← | → K⁺</text>
            <text x="210" y="148" textAnchor="middle" fontSize="10.5" fill="#34d399" fontWeight="700">E = E° − (RT/nF)ln(Q)</text>
          </>
        );
        break;

      case 'molar_volume_syringe':
      case 'gas_evolution_rate':
        inner = (
          <>
            <style>{`
              @keyframes sPlunge { 0%,100% { transform: translateX(0); } 50% { transform: translateX(64px); } }
              @keyframes sBub { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(-48px); opacity: 0; } }
            `}</style>
            <path d="M40 94 L118 94 L132 184 L26 184 Z" fill="#1e293b" stroke="#cbd5e1" strokeWidth="2" />
            <circle cx="64" cy="158" r="4" fill="#bae6fd" style={anim('sBub', 1.2, 'infinite')} />
            <circle cx="88" cy="166" r="4.5" fill="#bae6fd" style={anim('sBub', 1.5, 'infinite')} />
            <circle cx="76" cy="148" r="3.5" fill="#bae6fd" style={anim('sBub', 1.1, 'infinite')} />
            <path d="M78 94 L78 72 L166 72" fill="none" stroke="#94a3b8" strokeWidth="3.5" />
            {/* Gas Syringe */}
            <rect x="166" y="48" width="206" height="48" rx="4" fill="#1e293b" stroke="#cbd5e1" strokeWidth="2" />
            <g style={stage === 'before' ? undefined : stage === 'after' ? { transform: 'translateX(64px)' } : anim('sPlunge', 3.0)}>
              <rect x="202" y="52" width="16" height="40" fill="#475569" stroke="#94a3b8" />
              <line x1="218" y1="72" x2="310" y2="72" stroke="#cbd5e1" strokeWidth="6" />
              <line x1="310" y1="54" x2="310" y2="90" stroke="#94a3b8" strokeWidth="6" />
            </g>
            <text x="270" y="130" textAnchor="middle" fontSize="11.5" fill="#7dd3fc" fontWeight="700">Gas Syringe Volume ΔV = nRT / P</text>
            <text x="270" y="154" textAnchor="middle" fontSize="10" fill="#cbd5e1">Initial slope = rate • Final plateau = total moles</text>
          </>
        );
        break;

      default: // esterification_reflux
        inner = (
          <>
            <style>{`
              @keyframes rVap { 0% { transform: translateY(0); opacity: 0.9; } 100% { transform: translateY(-60px); opacity: 0; } }
            `}</style>
            <circle cx="110" cy="146" r="40" fill="#eceae2" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="2" />
            <rect x="96" y="28" width="28" height="78" fill="#334155" fillOpacity="0.6" stroke="#7dd3fc" strokeWidth="1.8" />
            <circle cx="106" cy="130" r="4" fill="#fde68a" style={anim('rVap', 1.6, 'infinite')} />
            <circle cx="118" cy="136" r="3.5" fill="#fde68a" style={anim('rVap', 1.9, 'infinite')} />
            <text x="276" y="70" textAnchor="middle" fontSize="12" fill="#f8fafc" fontWeight="700">Reflux Condensation</text>
            <text x="276" y="102" textAnchor="middle" fontSize="10.5" fill="#cbd5e1">R-COOH + R'-OH ⇌ R-COOR' + H₂O</text>
            <text x="276" y="128" textAnchor="middle" fontSize="10" fill="#38bdf8">H₂SO₄ catalyst lowers Ea</text>
            <text x="276" y="154" textAnchor="middle" fontSize="9.5" fill="#94a3b8">Cool jacket prevents volatile loss</text>
          </>
        );
    }

    return (
      <svg viewBox="0 0 420 220" className={cn(cls, 'rounded-xl border border-slate-700/70 bg-[#0b1120]')}>
        {inner}
      </svg>
    );
  };

  const renderControls = () => (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      <div className="flex items-center gap-1">
        <button
          onClick={() => setPlaying((p) => !p)}
          className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[9.5px] text-slate-200 hover:border-cyan-400/50 cursor-pointer"
        >
          {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {playing ? 'Pause' : 'Play'}
        </button>
        {([0.5, 1, 2] as const).map((sp) => (
          <button
            key={sp}
            onClick={() => setSpeed(sp)}
            className={cn(
              'rounded border px-1.5 py-0.5 font-mono text-[9px] cursor-pointer',
              speed === sp
                ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            )}
          >
            {sp}×
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1">
        {(['loop', 'before', 'mechanism', 'after'] as const).map((st) => (
          <button
            key={st}
            onClick={() => setStage(st)}
            className={cn(
              'rounded border px-1.5 py-0.5 text-[9px] capitalize cursor-pointer',
              stage === st
                ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            )}
          >
            {st === 'loop' ? 'Loop' : st === 'before' ? '1. Before' : st === 'mechanism' ? '2. Mech' : '3. After'}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <div className="rounded-xl border border-slate-700/60 bg-slate-950/60 p-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <BookMarked className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <span className="truncate text-[10px] font-semibold text-cyan-200">
              {stageLabel}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setExpanded(true)}
              title="Expand full study view"
              className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-medium text-cyan-200 hover:bg-cyan-500/25 cursor-pointer flex items-center gap-0.5"
            >
              <Maximize2 className="h-2.5 w-2.5" />
              Expand
            </button>
            <button
              onClick={() => setShowNotes((v) => !v)}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-300 hover:text-white cursor-pointer flex items-center gap-0.5"
            >
              {showNotes ? <ChevronUp className="h-2.5 w-2.5" /> : <ChevronDown className="h-2.5 w-2.5" />}
              Notes
            </button>
          </div>
        </div>

        {renderSvgCanvas(false)}
        {renderControls()}

        {lab.balancedEquation && (
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-center font-mono text-[10px] text-cyan-100">
            {lab.balancedEquation}
          </div>
        )}

        {showNotes && (
          <div className="space-y-1.5 pt-0.5">
            {lab.keyEquations && lab.keyEquations.length > 0 && (
              <div className="rounded-lg border border-slate-700/50 bg-slate-900/70 p-2">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-violet-300 mb-1">
                  Key Exam Equations
                </div>
                <div className="space-y-0.5 font-mono text-[9.5px] text-slate-200">
                  {lab.keyEquations.map((eq, i) => <div key={i}>• {eq}</div>)}
                </div>
              </div>
            )}
            {lab.examKeyPoints && lab.examKeyPoints.length > 0 && (
              <div className="rounded-lg border border-slate-700/50 bg-slate-900/70 p-2">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                  Exam Focus &amp; Pitfalls
                </div>
                <ul className="space-y-0.5 text-[9.5px] leading-snug text-slate-300">
                  {lab.examKeyPoints.map((pt, i) => <li key={i} className="pl-2 -indent-2">• {pt}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expanded Full Study Modal */}
      {expanded && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="lab-glass-strong flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-600/60">
            <header className="flex items-center justify-between border-b border-slate-700/60 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-white">{lab.code}: {lab.title}</h2>
                <p className="text-[10px] text-cyan-300">{stageLabel}</p>
              </div>
              <Button size="icon" variant="ghost" aria-label="Close study modal" onClick={() => setExpanded(false)}>
                <X className="h-4 w-4" />
              </Button>
            </header>
            <div className="grid grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-3">
              <div className="md:col-span-2 space-y-2.5">
                {renderSvgCanvas(true)}
                {renderControls()}
              </div>
              <div className="space-y-2.5">
                {lab.balancedEquation && (
                  <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-2.5 font-mono text-xs text-cyan-100 text-center">
                    {lab.balancedEquation}
                  </div>
                )}
                {lab.keyEquations && (
                  <div className="rounded-xl border border-slate-700/60 bg-slate-900/80 p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-violet-300 mb-1">Key Exam Equations</div>
                    <div className="space-y-1 font-mono text-[10.5px] text-slate-200">
                      {lab.keyEquations.map((eq, i) => <div key={i}>• {eq}</div>)}
                    </div>
                  </div>
                )}
                {lab.examKeyPoints && (
                  <div className="rounded-xl border border-slate-700/60 bg-slate-900/80 p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-amber-300 mb-1">Exam Focus &amp; Pitfalls</div>
                    <ul className="space-y-1 text-[10.5px] leading-snug text-slate-300">
                      {lab.examKeyPoints.map((pt, i) => <li key={i}>• {pt}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
