import { useState } from 'react';
import { BookMarked, ChevronDown, ChevronUp, Pause, Play } from 'lucide-react';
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

export function CurriculumMicroAnimation({ lab }: { lab: EnrichedLabMeta }) {
  const [playing, setPlaying] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const animType = lab.animationType ?? 'titration_proton';

  const pausedStyle = playing ? undefined : ({ animationPlayState: 'paused' } as const);

  const renderDiagram = () => {
    switch (animType) {
      case 'titration_proton':
      case 'standard_solution_titration':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes dropFall { 0% { transform: translateY(0); opacity: 1; } 70% { transform: translateY(34px); opacity: 1; } 100% { transform: translateY(38px); opacity: 0; } }
              @keyframes ionMeet { 0%,100% { transform: translateX(0); } 50% { transform: translateX(18px); } }
              @keyframes tintShift { 0%,45% { fill: #cbd5e1; opacity: 0.25; } 70%,100% { fill: #c41e68; opacity: 0.35; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="44" y="42" width="84" height="36" rx="4" style={{ animation: 'tintShift 4s infinite', ...pausedStyle }} />
            <path d="M52 24 L52 42 L42 78 L130 78 L120 42 L120 24" fill="none" stroke="#94a3b8" strokeWidth="1.5" />
            <circle cx="86" cy="14" r="3.5" fill="#38bdf8" style={{ animation: 'dropFall 1.8s infinite', ...pausedStyle }} />
            <text x="95" y="18" fontSize="8" fill="#7dd3fc">OH⁻ drop</text>
            <g style={{ animation: 'ionMeet 2.2s infinite ease-in-out', ...pausedStyle }}>
              <circle cx="66" cy="60" r="6" fill="#be123c" />
              <text x="66" y="63" textAnchor="middle" fontSize="7" fill="#fff">H⁺</text>
            </g>
            <text x="150" y="34" fontSize="9" fill="#f8fafc" fontWeight="600">H⁺ + OH⁻ → H₂O</text>
            <text x="150" y="50" fontSize="8" fill="#cbd5e1">Equivalence: n(H⁺) = n(OH⁻)</text>
            <text x="150" y="66" fontSize="8" fill="#f472b6">Endpoint: pH 8.2–10.0 rose</text>
          </svg>
        );

      case 'beer_lambert_beam':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes beamWave { 0% { stroke-dashoffset: 24; } 100% { stroke-dashoffset: 0; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="18" y="34" width="32" height="28" rx="4" fill="#334155" stroke="#64748b" />
            <text x="34" y="51" textAnchor="middle" fontSize="8" fill="#e2e8f0">I₀</text>
            <line x1="50" y1="48" x2="104" y2="48" stroke="#d97706" strokeWidth="3.5" strokeDasharray="6 4" style={{ animation: 'beamWave 1s linear infinite', ...pausedStyle }} />
            <rect x="104" y="24" width="52" height="48" rx="4" fill="#1c7ca6" fillOpacity="0.45" stroke="#7dd3fc" strokeWidth="1.2" />
            <circle cx="118" cy="40" r="3" fill="#0ea5e9" />
            <circle cx="140" cy="54" r="3" fill="#0ea5e9" />
            <circle cx="130" cy="36" r="2.5" fill="#0ea5e9" />
            <line x1="156" y1="48" x2="210" y2="48" stroke="#d97706" strokeWidth="1.5" strokeOpacity="0.55" strokeDasharray="6 4" style={{ animation: 'beamWave 1s linear infinite', ...pausedStyle }} />
            <rect x="210" y="34" width="34" height="28" rx="4" fill="#1e293b" stroke="#22d3ee" />
            <text x="227" y="51" textAnchor="middle" fontSize="8" fill="#67e8f9">I &lt; I₀</text>
            <text x="130" y="83" textAnchor="middle" fontSize="8" fill="#cbd5e1">A = ε·b·c = −log₁₀(I / I₀)</text>
          </svg>
        );

      case 'calorimetry_heat':
      case 'neutralization_enthalpy':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes heatPulse { 0%,100% { r: 10; opacity: 0.25; } 50% { r: 22; opacity: 0.0; } }
              @keyframes tempRise { 0%,100% { height: 22px; y: 46px; } 50% { height: 42px; y: 26px; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="34" y="28" width="76" height="48" rx="6" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
            <circle cx="72" cy="54" r="14" fill="#ea580c" style={{ animation: 'heatPulse 2s infinite', ...pausedStyle }} />
            <text x="72" y="57" textAnchor="middle" fontSize="8" fill="#fed7aa">ΔH &lt; 0</text>
            <rect x="132" y="18" width="10" height="54" rx="5" fill="#1e293b" stroke="#64748b" />
            <rect x="134" y="34" width="6" height="36" rx="3" fill="#dc2626" style={{ animation: 'tempRise 2.8s infinite', ...pausedStyle }} />
            <text x="156" y="36" fontSize="9" fill="#fbbf24" fontWeight="600">q = m·c·ΔT</text>
            <text x="156" y="52" fontSize="8" fill="#cbd5e1">Heat released → T↑</text>
            <text x="156" y="66" fontSize="8" fill="#94a3b8">ΔH = −q / n_limiting</text>
          </svg>
        );

      case 'iodine_clock_scavenge':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes clockFlash { 0%,65% { fill: #e2e8f0; fill-opacity: 0.25; } 72%,100% { fill: #0d1024; fill-opacity: 0.9; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="24" y="24" width="62" height="50" rx="6" stroke="#94a3b8" style={{ animation: 'clockFlash 4s infinite', ...pausedStyle }} />
            <text x="55" y="53" textAnchor="middle" fontSize="8" fill="#e2e8f0">t_delay</text>
            <text x="102" y="32" fontSize="8.5" fill="#f8fafc" fontWeight="600">1) S₂O₃²⁻ eats I₂ (clear)</text>
            <text x="102" y="50" fontSize="8.5" fill="#a5b4fc" fontWeight="600">2) S₂O₃²⁻ runs out!</text>
            <text x="102" y="68" fontSize="8.5" fill="#94a3b8">3) I₃⁻ + starch → blue-black</text>
          </svg>
        );

      case 'galvanic_nernst':
      case 'voltaic_vs_electrolytic':
      case 'electrode_potentials_she':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes eFlow { 0% { stroke-dashoffset: 32; } 100% { stroke-dashoffset: 0; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="24" y="38" width="54" height="38" rx="4" fill="#1e293b" stroke="#64748b" />
            <rect x="44" y="28" width="12" height="36" fill="#94a3b8" />
            <text x="51" y="70" textAnchor="middle" fontSize="7.5" fill="#cbd5e1">Zn (-)</text>
            <rect x="182" y="38" width="54" height="38" rx="4" fill="#1c7ca6" fillOpacity="0.4" stroke="#64748b" />
            <rect x="204" y="28" width="12" height="36" fill="#b45309" />
            <text x="209" y="70" textAnchor="middle" fontSize="7.5" fill="#fed7aa">Cu (+)</text>
            <path d="M50 28 L50 18 L210 18 L210 28" fill="none" stroke="#22d3ee" strokeWidth="2" strokeDasharray="5 5" style={{ animation: 'eFlow 1.2s linear infinite', ...pausedStyle }} />
            <text x="130" y="15" textAnchor="middle" fontSize="7.5" fill="#67e8f9">e⁻ flow: Anode → Cathode</text>
            <path d="M72 48 L72 34 L188 34 L188 48" fill="none" stroke="#e2e8f0" strokeWidth="5" strokeOpacity="0.4" />
            <text x="130" y="54" textAnchor="middle" fontSize="7.5" fill="#cbd5e1">Salt Bridge (K⁺ / NO₃⁻)</text>
            <text x="130" y="72" textAnchor="middle" fontSize="8" fill="#34d399">E° = +1.10 V</text>
          </svg>
        );

      case 'molar_volume_syringe':
      case 'gas_evolution_rate':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes plungerSlide { 0%,100% { transform: translateX(0); } 50% { transform: translateX(34px); } }
              @keyframes bubbleUp { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(-22px); opacity: 0; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="26" y="42" width="52" height="36" rx="4" fill="#1e293b" stroke="#94a3b8" />
            <circle cx="44" cy="66" r="2.5" fill="#bae6fd" style={{ animation: 'bubbleUp 1.2s infinite', ...pausedStyle }} />
            <circle cx="58" cy="68" r="2.5" fill="#bae6fd" style={{ animation: 'bubbleUp 1.5s infinite', ...pausedStyle }} />
            <path d="M52 42 L52 34 L112 34" fill="none" stroke="#94a3b8" strokeWidth="2" />
            <rect x="112" y="24" width="110" height="24" rx="3" fill="#1e293b" stroke="#cbd5e1" />
            <g style={{ animation: 'plungerSlide 3s infinite ease-in-out', ...pausedStyle }}>
              <rect x="134" y="26" width="8" height="20" fill="#475569" />
              <line x1="142" y1="36" x2="188" y2="36" stroke="#cbd5e1" strokeWidth="3" />
            </g>
            <text x="168" y="68" textAnchor="middle" fontSize="8" fill="#7dd3fc">Gas Syringe: ΔV = nRT / P</text>
          </svg>
        );

      case 'esterification_reflux':
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes vaporUp { 0% { transform: translateY(0); opacity: 0.9; } 100% { transform: translateY(-24px); opacity: 0; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <circle cx="64" cy="62" r="20" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
            <rect x="57" y="14" width="14" height="30" fill="#334155" stroke="#7dd3fc" strokeWidth="1" />
            <circle cx="64" cy="52" r="2.5" fill="#fde68a" style={{ animation: 'vaporUp 1.5s infinite', ...pausedStyle }} />
            <text x="102" y="34" fontSize="8.5" fill="#f8fafc" fontWeight="600">Acid + Alcohol ⇌ Ester + H₂O</text>
            <text x="102" y="52" fontSize="8" fill="#cbd5e1">H₂SO₄ catalyst + heat</text>
            <text x="102" y="68" fontSize="8" fill="#38bdf8">Reflux condenses volatiles</text>
          </svg>
        );

      default: // displacement_redox
        return (
          <svg viewBox="0 0 260 96" className="h-24 w-full">
            <style>{`
              @keyframes plateCu { 0%,100% { opacity: 0.3; } 50% { opacity: 1; } }
            `}</style>
            <rect x="6" y="6" width="248" height="84" rx="8" fill="#0f172a" stroke="#334155" />
            <rect x="34" y="30" width="60" height="46" rx="4" fill="#1c7ca6" fillOpacity="0.45" stroke="#94a3b8" />
            <rect x="58" y="42" width="12" height="28" fill="#94a3b8" />
            <rect x="56" y="46" width="16" height="24" fill="#b45309" style={{ animation: 'plateCu 3s infinite', ...pausedStyle }} />
            <text x="112" y="36" fontSize="8.5" fill="#f8fafc" fontWeight="600">Zn(s) → Zn²⁺ + 2e⁻</text>
            <text x="112" y="52" fontSize="8.5" fill="#fb923c" fontWeight="600">Cu²⁺ + 2e⁻ → Cu(s)</text>
            <text x="112" y="68" fontSize="8" fill="#94a3b8">Blue fades • Exothermic</text>
          </svg>
        );
    }
  };

  return (
    <div className="rounded-xl border border-slate-700/60 bg-slate-950/60 p-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <BookMarked className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span className="truncate text-[10px] font-semibold text-cyan-200">
            Micro-Mechanism
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setPlaying((p) => !p)}
            title={playing ? 'Pause animation' : 'Play animation'}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-200 hover:border-cyan-400/50 cursor-pointer flex items-center gap-0.5"
          >
            {playing ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
            {playing ? 'Pause' : 'Play'}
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

      {renderDiagram()}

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
                {lab.keyEquations.map((eq, i) => (
                  <div key={i}>• {eq}</div>
                ))}
              </div>
            </div>
          )}

          {lab.examKeyPoints && lab.examKeyPoints.length > 0 && (
            <div className="rounded-lg border border-slate-700/50 bg-slate-900/70 p-2">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                Exam Focus &amp; Pitfalls
              </div>
              <ul className="space-y-0.5 text-[9.5px] leading-snug text-slate-300">
                {lab.examKeyPoints.map((pt, i) => (
                  <li key={i} className={cn('pl-2 -indent-2')}>
                    • {pt}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
