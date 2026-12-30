import type { VesselKind } from '@/engine/types';

export interface ToolThumbInput {
  id: string;
  name: string;
  category: string;
  kind?: VesselKind;
  itemModel?: string;
  colorHex?: string;
}

export interface ReagentThumbInput {
  id: string;
  formula: string;
  name: string;
  category: string;
  colorHex: string;
}

export function ToolThumbnail({ tool }: { tool: ToolThumbInput }) {
  const m = (tool.itemModel ?? tool.kind ?? '').toLowerCase();
  const c = tool.colorHex ?? '#94a3b8';

  let body: React.ReactNode;
  if (m === 'erlenmeyer') {
    body = (
      <>
        <path d="M18 8 L26 8 L26 16 L36 36 L8 36 L18 16 Z" fill="#e6eff5" fillOpacity="0.24" stroke="#cbd5e1" strokeWidth="1.5" />
        <path d="M12 28 L32 28 L35 35 L9 35 Z" fill={c} fillOpacity="0.55" />
      </>
    );
  } else if (m === 'round_bottom') {
    body = (
      <>
        <rect x="19" y="6" width="6" height="11" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.4" />
        <circle cx="22" cy="27" r="11" fill="#e6eff5" fillOpacity="0.2" stroke="#cbd5e1" strokeWidth="1.5" />
        <path d="M12.5 29 A10 10 0 0 0 31.5 29 Z" fill={c} fillOpacity="0.5" />
      </>
    );
  } else if (m === 'graduated_cylinder') {
    body = (
      <>
        <rect x="17" y="6" width="10" height="30" rx="1.5" fill="#e6eff5" fillOpacity="0.2" stroke="#cbd5e1" strokeWidth="1.4" />
        <rect x="13" y="36" width="18" height="3" rx="1" fill="#64748b" />
        <rect x="18" y="20" width="8" height="15" fill={c} fillOpacity="0.55" />
        <path d="M19 11 h4 M19 15 h3 M19 19 h4 M19 23 h3 M19 27 h4" stroke="#e2e8f0" strokeWidth="0.9" />
      </>
    );
  } else if (m === 'volumetric_flask') {
    body = (
      <>
        <rect x="20" y="6" width="4" height="16" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.3" />
        <line x1="18" y1="14" x2="26" y2="14" stroke="#cbd5e1" strokeWidth="0.9" />
        <path d="M19 22 L10 36 L34 36 L25 22 Z" fill={c} fillOpacity="0.38" stroke="#cbd5e1" strokeWidth="1.4" />
      </>
    );
  } else if (m === 'separatory_funnel') {
    body = (
      <>
        <path d="M15 9 L29 9 L24 27 L20 27 Z" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.4" />
        <path d="M16.5 14 L27.5 14 L26 20 L18 20 Z" fill="#e8e4d8" fillOpacity="0.55" />
        <path d="M18 20 L26 20 L23.5 26 L20.5 26 Z" fill="#1c7ca6" fillOpacity="0.6" />
        <line x1="22" y1="27" x2="22" y2="38" stroke="#cbd5e1" strokeWidth="1.6" />
        <rect x="17" y="30" width="10" height="2.4" rx="1" fill="#f59e0b" />
      </>
    );
  } else if (m === 'test_tube') {
    body = (
      <>
        <path d="M18 7 L26 7 L26 32 A4 4 0 0 1 18 32 Z" fill="#e6eff5" fillOpacity="0.24" stroke="#cbd5e1" strokeWidth="1.5" />
        <path d="M19 22 L25 22 L25 32 A3 3 0 0 1 19 32 Z" fill={c} fillOpacity="0.58" />
      </>
    );
  } else if (m === 'burette') {
    body = (
      <>
        <rect x="19" y="4" width="6" height="28" rx="1" fill="#e6eff5" fillOpacity="0.24" stroke="#cbd5e1" strokeWidth="1.3" />
        <rect x="20" y="10" width="4" height="21" fill="#1c7ca6" fillOpacity="0.55" />
        <rect x="16" y="31" width="12" height="2.5" rx="1" fill="#94a3b8" />
        <line x1="22" y1="33.5" x2="22" y2="40" stroke="#cbd5e1" strokeWidth="1.5" />
      </>
    );
  } else if (m === 'test_tube_rack') {
    body = (
      <>
        <rect x="5" y="18" width="34" height="3" rx="1" fill="#78716c" />
        <rect x="5" y="33" width="34" height="4" rx="1" fill="#57534e" />
        {[10, 17, 24, 31].map((x, i) => (
          <g key={x}>
            <rect x={x} y="9" width="4.5" height="24" rx="2" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1" />
            <rect x={x + 0.6} y="20" width="3.3" height="12" rx="1.2" fill={['#c41e68', '#1c7ca6', '#d19b12', '#2f855a'][i]} fillOpacity="0.65" />
          </g>
        ))}
      </>
    );
  } else if (m === 'gas_syringe') {
    body = (
      <>
        <rect x="8" y="17" width="22" height="10" rx="1.5" fill="#e6eff5" fillOpacity="0.24" stroke="#cbd5e1" strokeWidth="1.4" />
        <rect x="18" y="18" width="4" height="8" fill="#475569" />
        <line x1="22" y1="22" x2="38" y2="22" stroke="#cbd5e1" strokeWidth="2.5" />
        <line x1="38" y1="17" x2="38" y2="27" stroke="#94a3b8" strokeWidth="2.5" />
        <line x1="4" y1="22" x2="8" y2="22" stroke="#94a3b8" strokeWidth="1.6" />
      </>
    );
  } else if (m === 'calorimeter_cup') {
    body = (
      <>
        <path d="M12 15 L32 15 L29 36 L15 36 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.3" />
        <rect x="10" y="13" width="24" height="3.5" rx="1" fill="#cbd5e1" />
        <line x1="19" y1="6" x2="19" y2="15" stroke="#dc2626" strokeWidth="2" />
        <line x1="25" y1="7" x2="25" y2="15" stroke="#64748b" strokeWidth="1.4" />
      </>
    );
  } else if (m === 'water_bath') {
    body = (
      <>
        <rect x="6" y="18" width="32" height="18" rx="2" fill="#64748b" stroke="#cbd5e1" strokeWidth="1.2" />
        <rect x="9" y="14" width="26" height="5" rx="1" fill="#3b82f6" fillOpacity="0.45" stroke="#94a3b8" strokeWidth="1" />
        <rect x="12" y="24" width="12" height="6" rx="1" fill="#0f172a" />
        <text x="18" y="28.5" textAnchor="middle" fontSize="4.5" fill="#34d399">60°C</text>
      </>
    );
  } else if (m === 'distillation_rig' || m === 'condenser') {
    body = (
      <>
        <circle cx="13" cy="31" r="7" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.3" />
        <line x1="13" y1="12" x2="13" y2="24" stroke="#cbd5e1" strokeWidth="2.4" />
        <line x1="13" y1="13" x2="31" y2="26" stroke="#7dd3fc" strokeWidth="4" strokeOpacity="0.45" />
        <line x1="13" y1="13" x2="31" y2="26" stroke="#cbd5e1" strokeWidth="1.4" />
        <rect x="29" y="26" width="8" height="11" rx="1.5" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.2" />
      </>
    );
  } else if (m === 'burner') {
    body = (
      <>
        <rect x="12" y="34" width="20" height="4" rx="1" fill="#475569" />
        <rect x="19" y="16" width="6" height="18" fill="#64748b" />
        <path d="M22 4 Q27 11 22 16 Q17 11 22 4 Z" fill="#3b82f6" fillOpacity="0.85" />
        <path d="M22 9 Q24.5 13 22 16 Q19.5 13 22 9 Z" fill="#e0f2fe" fillOpacity="0.85" />
      </>
    );
  } else if (m === 'hotplate') {
    body = (
      <>
        <rect x="6" y="18" width="32" height="18" rx="2.5" fill="#334155" stroke="#64748b" strokeWidth="1.2" />
        <ellipse cx="22" cy="18" rx="14" ry="3.5" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
        <circle cx="13" cy="29" r="3" fill="#991b1b" />
        <circle cx="31" cy="29" r="3" fill="#22d3ee" />
      </>
    );
  } else if (m === 'uv_vis_spec') {
    body = (
      <>
        <rect x="5" y="14" width="34" height="22" rx="3" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
        <rect x="9" y="19" width="15" height="9" rx="1" fill="#0f172a" stroke="#22d3ee" strokeWidth="0.8" />
        <text x="16.5" y="25" textAnchor="middle" fontSize="4.5" fill="#67e8f9">0.42 AU</text>
        <rect x="28" y="17" width="6" height="10" rx="1" fill="#1c7ca6" fillOpacity="0.65" />
      </>
    );
  } else if (m === 'ph_strip_pack') {
    body = (
      <>
        <rect x="10" y="9" width="24" height="26" rx="3" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.2" />
        {['#a61c2e', '#c9881c', '#3a8056', '#27648f', '#4f286e'].map((hex, i) => (
          <rect key={hex} x={12 + i * 4.1} y="15" width="3.5" height="16" rx="0.5" fill={hex} />
        ))}
      </>
    );
  } else if (m === 'wash_bottle') {
    body = (
      <>
        <rect x="13" y="16" width="16" height="21" rx="3" fill="#dce4ea" fillOpacity="0.82" stroke="#94a3b8" strokeWidth="1.2" />
        <rect x="18" y="11" width="6" height="5" fill="#cbd5e1" />
        <path d="M21 11 L21 7 L34 11" fill="none" stroke="#94a3b8" strokeWidth="2" />
      </>
    );
  } else if (m === 'mortar_pestle') {
    body = (
      <>
        <path d="M9 22 Q9 36 22 36 Q35 36 35 22 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.3" />
        <line x1="25" y1="24" x2="34" y2="9" stroke="#cbd5e1" strokeWidth="4.5" strokeLinecap="round" />
      </>
    );
  } else if (m === 'crucible' || m === 'evaporating_dish') {
    body = (
      <>
        <path d="M12 18 L32 18 L28 34 L16 34 Z" fill="#e6ecf2" stroke="#94a3b8" strokeWidth="1.3" />
        <ellipse cx="22" cy="18" rx="10" ry="2.5" fill="#cbd5e1" />
      </>
    );
  } else if (m === 'buchner_funnel') {
    body = (
      <>
        <rect x="13" y="8" width="18" height="12" rx="1.5" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.3" />
        <path d="M13 20 L20 28 L24 28 L31 20 Z" fill="#cbd5e1" />
        <line x1="22" y1="28" x2="22" y2="38" stroke="#94a3b8" strokeWidth="2.4" />
      </>
    );
  } else if (m === 'ice_bath') {
    body = (
      <>
        <rect x="6" y="20" width="32" height="15" rx="2" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
        {[[10, 15], [18, 13], [26, 15], [14, 19], [23, 19]].map(([x, y], i) => (
          <rect key={i} x={x} y={y} width="7" height="6" rx="1" fill="#dbeafe" fillOpacity="0.82" stroke="#93c5fd" strokeWidth="0.8" />
        ))}
      </>
    );
  } else if (m === 'centrifuge') {
    body = (
      <>
        <rect x="9" y="16" width="26" height="20" rx="4" fill="#cbd5e1" stroke="#64748b" strokeWidth="1.3" />
        <ellipse cx="22" cy="16" rx="12" ry="4" fill="#94a3b8" />
        <circle cx="22" cy="27" r="4" fill="#334155" />
      </>
    );
  } else if (m === 'kipp_generator') {
    body = (
      <>
        <circle cx="22" cy="10" r="5" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.2" />
        <circle cx="22" cy="21" r="7" fill="#e6eff5" fillOpacity="0.24" stroke="#cbd5e1" strokeWidth="1.3" />
        <circle cx="22" cy="33" r="6" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.2" />
        <line x1="29" y1="21" x2="38" y2="21" stroke="#cbd5e1" strokeWidth="2" />
      </>
    );
  } else if (m === 'pipette_pump' || m === 'dropper_pipette') {
    body = (
      <>
        <rect x="19" y="5" width="6" height="10" rx="1.5" fill="#3b82f6" />
        <line x1="22" y1="15" x2="22" y2="38" stroke="#cbd5e1" strokeWidth="2.4" />
        <circle cx="22" cy="39" r="1.8" fill="#7dd3fc" />
      </>
    );
  } else if (m === 'laser') {
    body = (
      <>
        <rect x="6" y="18" width="20" height="8" rx="2" fill="#334155" stroke="#94a3b8" strokeWidth="1.1" />
        <line x1="26" y1="22" x2="40" y2="22" stroke="#22c55e" strokeWidth="2" />
      </>
    );
  } else if (m === 'probe') {
    body = (
      <>
        <rect x="20" y="6" width="4" height="30" rx="2" fill="#cbd5e1" />
        <circle cx="22" cy="35" r="4" fill="#dc2626" />
        <line x1="22" y1="15" x2="22" y2="34" stroke="#dc2626" strokeWidth="1.6" />
      </>
    );
  } else if (m === 'balance') {
    body = (
      <>
        <rect x="6" y="24" width="32" height="12" rx="2" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.2" />
        <rect x="11" y="19" width="22" height="3" rx="1" fill="#94a3b8" />
        <rect x="13" y="28" width="12" height="5" rx="0.8" fill="#0f172a" />
      </>
    );
  } else if (m === 'ph_meter_console') {
    body = (
      <>
        <rect x="6" y="20" width="24" height="16" rx="2" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
        <rect x="9" y="23" width="18" height="7" rx="1" fill="#0f172a" stroke="#22d3ee" strokeWidth="0.8" />
        <text x="18" y="28.2" textAnchor="middle" fontSize="4.6" fill="#67e8f9">7.00</text>
        <path d="M29 24 L34 10 L36 10" fill="none" stroke="#94a3b8" strokeWidth="1.6" />
        <rect x="34.5" y="10" width="3" height="22" rx="1.2" fill="#e2e8f0" fillOpacity="0.6" stroke="#cbd5e1" strokeWidth="0.9" />
      </>
    );
  } else if (m === 'vortex_mixer') {
    body = (
      <>
        <path d="M9 36 L12 20 L32 20 L35 36 Z" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
        <ellipse cx="22" cy="18" rx="7" ry="4" fill="#1e293b" stroke="#22d3ee" strokeWidth="1" />
        <circle cx="22" cy="29" r="3" fill="#22c55e" />
        <path d="M16 11 Q22 6 28 11" fill="none" stroke="#38bdf8" strokeWidth="1.3" strokeDasharray="2 1.5" />
      </>
    );
  } else if (m === 'conductivity_meter') {
    body = (
      <>
        <rect x="6" y="19" width="24" height="17" rx="2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.2" />
        <rect x="9" y="22" width="18" height="7" rx="1" fill="#0f172a" stroke="#fbbf24" strokeWidth="0.8" />
        <text x="18" y="27.2" textAnchor="middle" fontSize="4.2" fill="#fcd34d">mS/cm</text>
        <line x1="35" y1="10" x2="35" y2="33" stroke="#cbd5e1" strokeWidth="2.5" />
        <rect x="33.2" y="29" width="3.6" height="4" rx="0.8" fill="#64748b" />
      </>
    );
  } else if (m === 'heating_mantle') {
    body = (
      <>
        <path d="M7 18 L37 18 L35 36 L9 36 Z" fill="#475569" stroke="#94a3b8" strokeWidth="1.2" />
        <path d="M12 18 A10 8 0 0 0 32 18 Z" fill="#f97316" fillOpacity="0.55" stroke="#fdba74" strokeWidth="1" />
        <circle cx="15" cy="29" r="2.8" fill="#f59e0b" />
        <circle cx="29" cy="29" r="2.2" fill="#ef4444" />
      </>
    );
  } else if (m === 'vacuum_pump') {
    body = (
      <>
        <rect x="8" y="22" width="26" height="14" rx="2.5" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />
        <circle cx="16" cy="17" r="5" fill="#f1f5f9" stroke="#64748b" strokeWidth="1.2" />
        <line x1="16" y1="17" x2="19" y2="14" stroke="#ef4444" strokeWidth="1.2" />
        <path d="M27 22 Q27 10 38 10" fill="none" stroke="#94a3b8" strokeWidth="2" />
      </>
    );
  } else {
    // Default Beaker
    body = (
      <>
        <path d="M11 10 L33 10 L32 36 L12 36 Z" fill="#e6eff5" fillOpacity="0.22" stroke="#cbd5e1" strokeWidth="1.5" />
        <rect x="12.5" y="21" width="19" height="14" fill={c} fillOpacity="0.52" />
        <path d="M14 16 h4 M14 22 h3 M14 28 h4" stroke="#e2e8f0" strokeWidth="0.9" />
      </>
    );
  }

  return (
    <svg
      viewBox="0 0 44 44"
      className="h-11 w-11 shrink-0 rounded-lg border border-slate-700/70 bg-slate-950/80 p-0.5"
      aria-hidden="true"
    >
      {body}
    </svg>
  );
}

export function ReagentThumbnail({ reagent }: { reagent: ReagentThumbInput }) {
  const cat = reagent.category.toLowerCase();
  const col = reagent.colorHex || '#e6eff5';

  let body: React.ReactNode;
  if (cat === 'indicator' || cat === 'fluorophore') {
    // Amber/clear dropper bottle
    body = (
      <>
        <rect x="14" y="16" width="16" height="21" rx="3" fill="#e2e8f0" fillOpacity="0.18" stroke="#94a3b8" strokeWidth="1.3" />
        <rect x="15.5" y="22" width="13" height="14" rx="1.5" fill={col} fillOpacity="0.82" />
        <rect x="18.5" y="11" width="7" height="5" rx="1" fill="#475569" />
        <path d="M19.5 11 L22 5 L24.5 11 Z" fill="#1e293b" stroke="#64748b" strokeWidth="0.8" />
      </>
    );
  } else if (cat === 'metal' || cat === 'catalyst') {
    // Watch glass with metallic granules/ribbon
    body = (
      <>
        <path d="M8 29 Q22 36 36 29" fill="none" stroke="#94a3b8" strokeWidth="1.6" />
        <circle cx="17" cy="27" r="3.5" fill={col} stroke="#334155" strokeWidth="0.7" />
        <circle cx="24" cy="25.5" r="4" fill={col} stroke="#334155" strokeWidth="0.7" />
        <circle cx="28" cy="28" r="2.8" fill={col} stroke="#334155" strokeWidth="0.7" />
        <circle cx="20" cy="29" r="2.4" fill={col} stroke="#334155" strokeWidth="0.7" />
      </>
    );
  } else if (cat === 'gas' || cat === 'smoke_former') {
    // Sealed gas/vapor vial
    body = (
      <>
        <rect x="13" y="10" width="18" height="26" rx="4" fill={col} fillOpacity="0.34" stroke="#94a3b8" strokeWidth="1.4" />
        <circle cx="19" cy="20" r="4" fill={col} fillOpacity="0.45" />
        <circle cx="25" cy="25" r="4.5" fill={col} fillOpacity="0.4" />
        <rect x="16" y="7" width="12" height="4" rx="1" fill="#475569" />
      </>
    );
  } else if (cat === 'salt' && !reagent.name.toLowerCase().includes('solution')) {
    // Reagent jar with crystalline powder pile
    body = (
      <>
        <rect x="11" y="13" width="22" height="24" rx="3" fill="#e6eff5" fillOpacity="0.16" stroke="#94a3b8" strokeWidth="1.3" />
        <path d="M12.5 35.5 L15 24 L22 22 L29 25 L31.5 35.5 Z" fill={col} fillOpacity="0.88" />
        <rect x="15" y="9" width="14" height="4.5" rx="1" fill="#475569" />
      </>
    );
  } else {
    // Standard reagent/solvent bottle with realistic meniscus
    body = (
      <>
        <path d="M17 7 L27 7 L27 13 L33 17 L33 36 L11 36 L11 17 L17 13 Z" fill="#e6eff5" fillOpacity="0.18" stroke="#94a3b8" strokeWidth="1.3" />
        <rect x="12.5" y="21" width="19" height="14" rx="1" fill={col} fillOpacity="0.72" />
        <path d="M12.5 21 Q22 23 31.5 21" fill="none" stroke="#f8fafc" strokeWidth="0.9" strokeOpacity="0.55" />
        <rect x="16" y="6" width="12" height="3.2" rx="1" fill={cat === 'acid' ? '#991b1b' : cat === 'base' ? '#1e40af' : '#475569'} />
      </>
    );
  }

  return (
    <svg
      viewBox="0 0 44 44"
      className="h-11 w-11 shrink-0 rounded-lg border border-slate-700/70 bg-slate-950/80 p-0.5"
      aria-hidden="true"
    >
      {body}
    </svg>
  );
}
