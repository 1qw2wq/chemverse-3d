import { useState } from 'react';
import { Maximize2, Pause, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLabStore } from '@/store/labStore';
import { cn } from '@/lib/utils';

type MicroTab = 'electro' | 'circuits' | 'biolab';

export function ElectroBioMicroView() {
  const sandbox = useLabStore((s) => s.sandbox);
  const [tab, setTab] = useState<MicroTab>(
    sandbox.activeTab === 'circuits' || sandbox.activeTab === 'biolab'
      ? sandbox.activeTab
      : 'electro'
  );
  const [playing, setPlaying] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const flowActive =
    sandbox.switchClosed &&
    sandbox.cellCurrentMa > 0.05 &&
    (sandbox.powerMode === 'dc_supply' || sandbox.saltBridge !== 'none');

  const speedSec = Math.max(0.45, Math.min(3.5, 22 / Math.max(2, sandbox.cellCurrentMa)));
  const animState = playing && flowActive ? 'running' : 'paused';
  const belowVf =
    sandbox.switchClosed &&
    !sandbox.ledBurnedOut &&
    sandbox.cellVoltageV < sandbox.ledForwardVoltageV;

  // Approximate Michaelis-Menten rate for Bio-Lab micro view
  const vmaxBase = sandbox.enzymeId === 'catalase' ? 1.0 : sandbox.enzymeId === 'amylase' ? 0.72 : 0.6;
  const kmBase = sandbox.inhibitorType === 'competitive' ? 45 : 18;
  const vmaxEff = sandbox.inhibitorType === 'non_competitive' ? vmaxBase * 0.45 : vmaxBase;
  const tempFactor =
    sandbox.enzymeTempC > 60
      ? Math.max(0.05, 1 - (sandbox.enzymeTempC - 60) * 0.045)
      : Math.max(0.15, Math.exp(-Math.pow((sandbox.enzymeTempC - 37) / 28, 2)));
  const phFactor = Math.max(0.1, Math.exp(-Math.pow((sandbox.enzymePh - 7.0) / 2.6, 2)));
  const vNorm = Math.min(
    1,
    (vmaxEff * sandbox.substrateConcMm) / (kmBase + sandbox.substrateConcMm) * tempFactor * phFactor
  );
  const denatured = sandbox.enzymeTempC >= 65;

  const renderSvg = (large: boolean) => {
    const cls = large ? 'h-80 w-full' : 'h-48 w-full';
    if (tab === 'electro') {
      return (
        <svg viewBox="0 0 420 220" className={cn(cls, 'rounded-xl border border-slate-700/70 bg-[#0b1120]')}>
          <style>{`
            @keyframes emWire { 0% { stroke-dashoffset: 36; } 100% { stroke-dashoffset: 0; } }
            @keyframes emCat { 0% { transform: translate(0,0); opacity: 0.9; } 100% { transform: translate(22px, -6px); opacity: 0; } }
            @keyframes emDep { 0% { transform: translate(-22px, 0); opacity: 0.9; } 100% { transform: translate(0, 0); opacity: 0.2; } }
            @keyframes emK { 0% { transform: translateX(0); } 100% { transform: translateX(34px); } }
            @keyframes emCl { 0% { transform: translateX(0); } 100% { transform: translateX(-34px); } }
          `}</style>
          {/* Left Anode Half-Cell */}
          <rect x="24" y="92" width="116" height="102" rx="8" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.6" />
          <rect x="54" y="54" width="22" height="106" rx="2" fill="#94a3b8" />
          <text x="82" y="182" textAnchor="middle" fontSize="10" fill="#e2e8f0" fontWeight="700">Anode: {sandbox.anodeMetal} (−)</text>
          <text x="82" y="208" textAnchor="middle" fontSize="9" fill="#94a3b8">{sandbox.anodeMetal} → {sandbox.anodeMetal}²⁺ + 2e⁻</text>
          {/* Dissolving cations */}
          <g style={{ animation: `emCat ${speedSec.toFixed(2)}s linear infinite`, animationPlayState: animState }}>
            <circle cx="80" cy="126" r="5" fill="#7dd3fc" />
            <circle cx="84" cy="148" r="4.5" fill="#7dd3fc" />
          </g>
          {/* Right Cathode Half-Cell */}
          <rect x="280" y="92" width="116" height="102" rx="8" fill="#1c7ca6" fillOpacity="0.4" stroke="#94a3b8" strokeWidth="1.6" />
          <rect x="344" y="54" width="22" height="106" rx="2" fill="#b45309" />
          <text x="338" y="182" textAnchor="middle" fontSize="10" fill="#fed7aa" fontWeight="700">Cathode: {sandbox.cathodeMetal} (+)</text>
          <text x="338" y="208" textAnchor="middle" fontSize="9" fill="#94a3b8">{sandbox.cathodeMetal}²⁺ + 2e⁻ → {sandbox.cathodeMetal}(s)</text>
          {/* Depositing cations */}
          <g style={{ animation: `emDep ${speedSec.toFixed(2)}s linear infinite`, animationPlayState: animState }}>
            <circle cx="338" cy="126" r="5" fill="#f59e0b" />
            <circle cx="336" cy="148" r="4.5" fill="#f59e0b" />
          </g>
          {/* External Wire e- flow */}
          <path
            d="M65 54 L65 26 L355 26 L355 54"
            fill="none"
            stroke={flowActive ? '#22d3ee' : '#475569'}
            strokeWidth="3"
            strokeDasharray="6 6"
            style={{ animation: `emWire ${speedSec.toFixed(2)}s linear infinite`, animationPlayState: animState }}
          />
          <circle cx="210" cy="26" r="19" fill="#0f172a" stroke="#22d3ee" strokeWidth="1.8" />
          <text x="210" y="29" textAnchor="middle" fontSize="9.5" fill="#67e8f9" fontWeight="700">{sandbox.cellVoltageV.toFixed(2)}V</text>
          <text x="210" y="54" textAnchor="middle" fontSize="8.5" fill="#cbd5e1">
            {sandbox.seriesCellCount}× cells • {sandbox.cellCurrentMa.toFixed(1)} mA {flowActive ? '(e⁻ →)' : '(paused)'}
          </text>
          {/* Salt Bridge */}
          {sandbox.saltBridge !== 'none' ? (
            <>
              <path d="M126 122 L126 82 L294 82 L294 122" fill="none" stroke="#e2e8f0" strokeWidth="16" strokeOpacity="0.3" strokeLinecap="round" />
              <circle cx="192" cy="82" r="5" fill="#38bdf8" style={{ animation: `emK ${(speedSec * 1.4).toFixed(2)}s linear infinite`, animationPlayState: animState }} />
              <circle cx="228" cy="82" r="5" fill="#f59e0b" style={{ animation: `emCl ${(speedSec * 1.4).toFixed(2)}s linear infinite`, animationPlayState: animState }} />
              <text x="210" y="102" textAnchor="middle" fontSize="8.5" fill="#e2e8f0">
                {sandbox.saltBridge}: Cl⁻ ← | → K⁺
              </text>
            </>
          ) : (
            <text x="210" y="102" textAnchor="middle" fontSize="9.5" fill="#fb7185" fontWeight="700">
              ⚠ Salt bridge removed (I = 0)
            </text>
          )}
          <text x="210" y="156" textAnchor="middle" fontSize="9" fill="#34d399">
            Plated: {sandbox.platedMassMg.toFixed(2)} mg • Corroded: {sandbox.corrodedMassMg.toFixed(2)} mg
          </text>
        </svg>
      );
    }

    if (tab === 'circuits') {
      return (
        <svg viewBox="0 0 420 220" className={cn(cls, 'rounded-xl border border-slate-700/70 bg-[#0b1120]')}>
          <style>{`
            @keyframes ccWire { 0% { stroke-dashoffset: 32; } 100% { stroke-dashoffset: 0; } }
            @keyframes ccPhoton { 0% { opacity: 0.9; transform: translate(0,0); } 100% { opacity: 0; transform: translate(16px,-18px); } }
          `}</style>
          {/* Loop wire */}
          <rect
            x="44"
            y="48"
            width="332"
            height="124"
            rx="16"
            fill="none"
            stroke={flowActive ? '#22d3ee' : '#475569'}
            strokeWidth="3"
            strokeDasharray="6 6"
            style={{ animation: `ccWire ${speedSec.toFixed(2)}s linear infinite`, animationPlayState: animState }}
          />
          {/* Source */}
          <rect x="20" y="84" width="52" height="52" rx="8" fill="#1e293b" stroke="#22d3ee" strokeWidth="1.6" />
          <text x="46" y="107" textAnchor="middle" fontSize="9.5" fill="#f8fafc" fontWeight="700">
            {sandbox.powerMode === 'galvanic' ? `${sandbox.seriesCellCount}× Cell` : 'DC PSU'}
          </text>
          <text x="46" y="122" textAnchor="middle" fontSize="9" fill="#67e8f9">{sandbox.cellVoltageV.toFixed(2)}V</text>
          {/* Switch */}
          <rect x="132" y="34" width="66" height="28" rx="6" fill="#0f172a" stroke="#94a3b8" />
          <text x="165" y="51" textAnchor="middle" fontSize="9" fill={sandbox.switchClosed ? '#34d399' : '#fb7185'} fontWeight="700">
            SW: {sandbox.switchClosed ? 'CLOSED' : 'OPEN'}
          </text>
          {/* Resistor */}
          <rect x="250" y="34" width="84" height="28" rx="6" fill="#78350f" fillOpacity="0.6" stroke="#f59e0b" />
          <text x="292" y="51" textAnchor="middle" fontSize="9" fill="#fde68a" fontWeight="700">
            R = {sandbox.resistorOhm + sandbox.potentiometerOhm}Ω
          </text>
          {/* LED p-n junction */}
          <rect x="334" y="84" width="68" height="52" rx="8" fill="#0f172a" stroke={sandbox.ledBurnedOut ? '#ef4444' : sandbox.ledBrightness > 0.05 ? sandbox.ledColorHex : '#64748b'} strokeWidth="2" />
          <rect x="342" y="96" width="24" height="28" rx="2" fill="#3b82f6" fillOpacity="0.45" />
          <rect x="368" y="96" width="24" height="28" rx="2" fill="#ef4444" fillOpacity="0.45" />
          <text x="354" y="114" textAnchor="middle" fontSize="9" fill="#dbeafe" fontWeight="700">n</text>
          <text x="380" y="114" textAnchor="middle" fontSize="9" fill="#fee2e2" fontWeight="700">p</text>
          {sandbox.ledBrightness > 0.05 && !sandbox.ledBurnedOut && (
            <g style={{ animation: `ccPhoton 1.1s linear infinite`, animationPlayState: playing ? 'running' : 'paused' }}>
              <line x1="366" y1="84" x2="380" y2="66" stroke={sandbox.ledColorHex} strokeWidth="2.5" />
              <line x1="354" y1="84" x2="366" y2="68" stroke={sandbox.ledColorHex} strokeWidth="2" />
            </g>
          )}
          <text x="210" y="116" textAnchor="middle" fontSize="10.5" fill={sandbox.ledBurnedOut ? '#fb7185' : belowVf ? '#fbbf24' : '#34d399'} fontWeight="700">
            {sandbox.ledBurnedOut
              ? 'LED BURNED OUT (Over-current!)'
              : belowVf
                ? `Below Threshold: ${sandbox.cellVoltageV.toFixed(2)}V < Vf (${sandbox.ledForwardVoltageV}V)`
                : sandbox.switchClosed
                  ? `LED LIT • ${Math.round(sandbox.ledBrightness * 100)}% • ${sandbox.cellCurrentMa.toFixed(1)} mA`
                  : 'Switch open — circuit broken'}
          </text>
          <text x="210" y="140" textAnchor="middle" fontSize="9" fill="#cbd5e1">
            P_total = {(sandbox.cellVoltageV * sandbox.cellCurrentMa).toFixed(1)} mW • e⁻ flow (−→+)
          </text>
        </svg>
      );
    }

    // Bio-Lab Micro View
    return (
      <svg viewBox="0 0 420 220" className={cn(cls, 'rounded-xl border border-slate-700/70 bg-[#0b1120]')}>
        <style>{`
          @keyframes bioSub { 0%,100% { transform: translateX(0); } 50% { transform: translateX(30px); } }
          @keyframes gelBand { 0% { transform: translateY(0); } 100% { transform: translateY(28px); } }
        `}</style>
        {/* Enzyme + Substrate */}
        <rect x="16" y="18" width="212" height="184" rx="10" fill="#0f172a" stroke="#334155" />
        <text x="122" y="36" textAnchor="middle" fontSize="10" fill="#a78bfa" fontWeight="700">
          {sandbox.enzymeId.toUpperCase()} Kinetics (T={sandbox.enzymeTempC}°C, pH={sandbox.enzymePh.toFixed(1)})
        </text>
        <path
          d={denatured ? 'M54 114 Q86 80 110 120 Q138 156 172 98' : 'M60 114 A44 44 0 1 1 140 132 L114 114 L140 96 A44 44 0 0 1 60 114 Z'}
          fill={denatured ? 'none' : '#4f46e5'}
          fillOpacity={denatured ? 0 : 0.45}
          stroke={denatured ? '#fb7185' : '#818cf8'}
          strokeWidth={denatured ? 4 : 2}
        />
        {sandbox.inhibitorType === 'competitive' && (
          <polygon points="116,104 134,114 116,124" fill="#ef4444" />
        )}
        {sandbox.inhibitorType === 'non_competitive' && (
          <circle cx="62" cy="144" r="9" fill="#f59e0b" />
        )}
        <circle
          cx="154"
          cy="114"
          r="9"
          fill="#22c55e"
          style={{ animation: `bioSub ${(1.8 - Math.min(1.1, vNorm)).toFixed(2)}s infinite ease-in-out`, animationPlayState: playing ? 'running' : 'paused' }}
        />
        <text x="122" y="176" textAnchor="middle" fontSize="9.5" fill="#cbd5e1">
          v / Vmax = {(vNorm * 100).toFixed(0)}% {denatured ? '(DENATURED!)' : sandbox.inhibitorType !== 'none' ? `(${sandbox.inhibitorType})` : ''}
        </text>
        {/* Gel Electrophoresis Sieving */}
        <rect x="242" y="18" width="162" height="184" rx="10" fill="#0f172a" stroke="#334155" />
        <text x="323" y="36" textAnchor="middle" fontSize="10" fill="#67e8f9" fontWeight="700">DNA Gel ({sandbox.gelVoltageV}V)</text>
        <text x="323" y="54" textAnchor="middle" fontSize="8.5" fill="#94a3b8">− Cathode (Wells)</text>
        <rect x="268" y="60" width="110" height="12" rx="2" fill="#334155" />
        <g style={{ animation: `gelBand ${(3.6 - sandbox.gelVoltageV / 90).toFixed(2)}s linear infinite alternate`, animationPlayState: playing && sandbox.gelRunning ? 'running' : 'paused' }}>
          <rect x="276" y="84" width="38" height="4" rx="1" fill="#38bdf8" />
          <text x="322" y="88" fontSize="7.5" fill="#7dd3fc">1000 bp (slow)</text>
          <rect x="276" y="114" width="38" height="4" rx="1" fill="#22d3ee" />
          <text x="322" y="118" fontSize="7.5" fill="#67e8f9">500 bp</text>
          <rect x="276" y="146" width="38" height="4" rx="1" fill="#34d399" />
          <text x="322" y="150" fontSize="7.5" fill="#6ee7b7">100 bp (fast)</text>
        </g>
        <text x="323" y="190" textAnchor="middle" fontSize="8.5" fill="#facc15">+ Anode (Migration ∝ −log₁₀ bp)</text>
      </svg>
    );
  };

  return (
    <>
      <div className="rounded-xl border border-slate-700/60 bg-slate-950/70 p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <div className="flex gap-0.5 rounded-lg bg-slate-900 p-0.5">
            {(['electro', 'circuits', 'biolab'] as MicroTab[]).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[9px] font-medium capitalize cursor-pointer',
                  tab === t ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40' : 'text-slate-400 hover:text-white'
                )}
              >
                {t === 'biolab' ? 'Bio' : t}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPlaying((p) => !p)}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-200 cursor-pointer"
              title={playing ? 'Pause' : 'Play'}
            >
              {playing ? <Pause className="h-2.5 w-2.5" /> : <Play className="h-2.5 w-2.5" />}
            </button>
            <button
              onClick={() => setExpanded(true)}
              className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] text-cyan-200 cursor-pointer"
              title="Expand Micro-View"
            >
              <Maximize2 className="h-2.5 w-2.5" />
            </button>
          </div>
        </div>
        {renderSvg(false)}
      </div>

      {expanded && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="lab-glass-strong w-full max-w-3xl rounded-2xl border border-slate-600/60 overflow-hidden">
            <header className="flex items-center justify-between border-b border-slate-700/60 px-4 py-3">
              <span className="text-sm font-bold text-white capitalize">{tab} Micro-Mechanism View</span>
              <Button size="icon" variant="ghost" onClick={() => setExpanded(false)}>
                <X className="h-4 w-4" />
              </Button>
            </header>
            <div className="p-4">{renderSvg(true)}</div>
          </div>
        </div>
      )}
    </>
  );
}
