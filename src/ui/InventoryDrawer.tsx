import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Droplets,
  FlaskConical,
  Minus,
  Maximize2,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { GHSHazard, Reagent, VesselKind } from '@/engine/types';
import { useLabStore, type PresetDemoId } from '@/store/labStore';
import { ReagentThumbnail, ToolThumbnail } from './CatalogThumbnail';
import { FOCUS_INVENTORY_SEARCH_EVENT, useKeyboardUiStore } from '@/lib/keyboardControls';
import { cn, matchesSearchQuery } from '@/lib/utils';

interface ToolCatalogItem {
  id: string;
  name: string;
  category: string;
  kind?: VesselKind;
  capacityMl?: number;
  description?: string;
  spawnType?: 'vessel' | 'bench_item';
  itemModel?: string;
  colorHex?: string;
  actionHint?: string;
}

const GHS_COLORS: Record<GHSHazard, string> = {
  flammable: 'border-rose-500/60 bg-rose-500/20 text-rose-200',
  oxidizer: 'border-amber-500/60 bg-amber-500/20 text-amber-200',
  corrosive: 'border-orange-500/60 bg-orange-500/20 text-orange-200',
  toxic: 'border-red-600/70 bg-red-600/25 text-red-200',
  irritant: 'border-yellow-500/50 bg-yellow-500/20 text-yellow-200',
  health_hazard: 'border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-200',
  environmental: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200',
  compressed_gas: 'border-sky-500/50 bg-sky-500/20 text-sky-200',
  explosive: 'border-red-500/70 bg-red-500/30 text-red-100',
};

const REAGENT_FILTERS: Array<{ id: string; label: string; match: (cat: string) => boolean }> = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'solvent', label: 'Solvents', match: (c) => c === 'solvent' },
  { id: 'salt', label: 'Salts/Solutions', match: (c) => c === 'salt' || c === 'fluorophore' },
  { id: 'acid', label: 'Acids', match: (c) => c === 'acid' },
  { id: 'base', label: 'Bases', match: (c) => c === 'base' },
  { id: 'indicator', label: 'Indicators', match: (c) => c === 'indicator' },
  { id: 'metal', label: 'Metals/Solids', match: (c) => c === 'metal' || c === 'catalyst' },
  { id: 'organic', label: 'Organics', match: (c) => c === 'organic' },
  { id: 'oxidizer', label: 'Oxidizers', match: (c) => c === 'oxidizer' || c === 'reducer' },
  { id: 'gas', label: 'Gases/Smoke', match: (c) => c === 'gas' || c === 'smoke_former' },
  { id: 'biochem', label: 'Biochem', match: (c) => c === 'biochem' || c === 'enzyme' },
];

const TOOL_FILTERS: Array<{ id: string; label: string; match: (t: ToolCatalogItem) => boolean }> = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'glassware', label: 'Glassware', match: (t) => t.category === 'glassware' || t.spawnType === 'vessel' },
  { id: 'heating', label: 'Heating/Stir', match: (t) => /heat|stir|burn|plate|thermal/i.test(`${t.category} ${t.name}`) },
  { id: 'separation', label: 'Separation', match: (t) => /separat|funnel|filter|centri|condens|distil/i.test(`${t.category} ${t.name}`) },
  { id: 'probes', label: 'Probes/Lab', match: (t) => /probe|meter|sensor|spec|balance|strip|measure/i.test(`${t.category} ${t.name}`) },
  { id: 'play', label: 'Play Items', match: (t) => t.spawnType === 'bench_item' || Boolean(t.itemModel) },
];

const DOSE_PRESETS = [
  { id: 'drop', label: 'Drop', moles: 0.002 },
  { id: 'add', label: 'Add', moles: 0.02 },
  { id: 'pour', label: 'Pour', moles: 0.15 },
];

const FALLBACK_REAGENTS: Array<Pick<Reagent, 'id' | 'formula' | 'name' | 'category' | 'colorHex' | 'ghsHazards' | 'smiles'>> = [
  { id: 'h2o', formula: 'H₂O', name: 'Deionized Water', category: 'solvent', colorHex: '#e6eff5', ghsHazards: [], smiles: 'O' },
  { id: 'hcl', formula: 'HCl', name: 'Hydrochloric Acid (1M)', category: 'acid', colorHex: '#e6eff5', ghsHazards: ['corrosive', 'irritant'], smiles: 'Cl' },
  { id: 'naoh', formula: 'NaOH', name: 'Sodium Hydroxide (1M)', category: 'base', colorHex: '#e6eff5', ghsHazards: ['corrosive'], smiles: '[Na+].[OH-]' },
  { id: 'phenolphthalein', formula: 'C₂₀H₁₄O₄', name: 'Phenolphthalein', category: 'indicator', colorHex: '#c41e68', ghsHazards: ['health_hazard', 'flammable'], smiles: 'O=C1OC(c2ccc(O)cc2)(c2ccc(O)cc2)c2ccccc12' },
  { id: 'cuso4', formula: 'CuSO₄', name: 'Copper(II) Sulfate', category: 'salt', colorHex: '#1c7ca6', ghsHazards: ['irritant', 'environmental'] },
  { id: 'hexane', formula: 'C₆H₁₄', name: 'Hexane', category: 'solvent', colorHex: '#e8e4d8', ghsHazards: ['flammable', 'health_hazard', 'environmental'], smiles: 'CCCCCC' },
];

const FALLBACK_TOOLS: ToolCatalogItem[] = [
  { id: 'beaker-250', name: '250 mL Beaker', category: 'glassware', kind: 'beaker', capacityMl: 250, spawnType: 'vessel' },
  { id: 'erlenmeyer-250', name: '250 mL Erlenmeyer Flask', category: 'glassware', kind: 'erlenmeyer', capacityMl: 250, spawnType: 'vessel' },
  { id: 'wash-bottle', name: 'LDPE Wash Bottle', category: 'bench_item', spawnType: 'bench_item', itemModel: 'wash_bottle', actionHint: 'Add 15 mL H2O' },
  { id: 'ph-strip-pack', name: 'pH Strip Pack', category: 'probes', spawnType: 'bench_item', itemModel: 'ph_strip_pack', actionHint: 'Sample pH' },
];

const PRESET_DEMOS: Array<{ id: PresetDemoId; label: string; tag: string }> = [
  { id: 'titration_swirl', label: 'Titration Swirl', tag: 'Rose pH Plume' },
  { id: 'pbi2_precipitate', label: 'PbI₂ Precipitate', tag: 'Canary Rain' },
  { id: 'prussian_blue', label: 'Prussian Blue', tag: 'Fe₄[Fe(CN)₆]₃' },
  { id: 'blood_red_complex', label: 'Blood-Red Complex', tag: 'Fe(SCN)²⁺' },
  { id: 'chromate_dichromate', label: 'Chromate Shift', tag: 'CrO₄²⁻ ⇄ Cr₂O₇²⁻' },
  { id: 'copper_ammonia', label: 'Copper-Ammonia', tag: '[Cu(NH₃)₄]²⁺' },
  { id: 'blue_bottle', label: 'Blue Bottle', tag: 'Methylene Redox' },
  { id: 'chemical_chameleon', label: 'Chemical Chameleon', tag: 'Mn⁷⁺→Mn⁶⁺→Mn⁴⁺' },
  { id: 'red_cabbage_rainbow', label: 'Red Cabbage pH', tag: 'Anthocyanin' },
  { id: 'dry_ice_fog', label: 'Dry Ice Heavy Fog', tag: 'CO₂ Cascade' },
  { id: 'liquid_nitrogen_fog', label: 'Liquid N₂ Fog', tag: 'Cryo Mist' },
  { id: 'nh3_hcl_smoke', label: 'NH₃ + HCl Smoke', tag: 'White NH₄Cl' },
  { id: 'calcium_carbide_gas', label: 'CaC₂ + H₂O Gas', tag: 'Acetylene' },
  { id: 'luminol_glow', label: 'Luminol Glow', tag: 'UV Deep Blue' },
  { id: 'elephant_toothpaste', label: 'Elephant Toothpaste', tag: 'Matte Foam' },
  { id: 'iodine_clock', label: 'Iodine Clock', tag: 'Blue-Black Wave' },
  { id: 'hot_ice', label: 'Hot Ice Crystals', tag: 'NaOAc Needles' },
  { id: 'over_pressure_shatter', label: 'Over-Pressure Shatter', tag: 'Glass Burst' },
];

export function InventoryDrawer() {
  const open = useLabStore((s) => s.inventoryOpen);
  const setOpen = useLabStore((s) => s.setInventoryOpen);
  const mobileMode = useLabStore((s) => s.mobileMode);
  const selectedVesselId = useLabStore((s) => s.selectedVesselId);
  const lastVesselId = useLabStore((s) => s.lastVesselId);
  const vessels = useLabStore((s) => s.vessels);
  const addReagent = useLabStore((s) => s.addReagent);
  const stageStandaloneBottle = useLabStore((s) => s.stageStandaloneBottle);
  const quickGetSolvent = useLabStore((s) => s.quickGetSolvent);
  const fillBurette = useLabStore((s) => s.fillBurette);
  const spawnVessel = useLabStore((s) => s.spawnVessel);
  const spawnBenchItem = useLabStore((s) => s.spawnBenchItem);
  const focusCameraOnPoint = useLabStore((s) => s.focusCameraOnPoint);
  const triggerPresetDemo = useLabStore((s) => s.triggerPresetDemo);
  const setMolecularModalOpen = useLabStore((s) => s.setMolecularModalOpen);

  const [tab, setTab] = useState<'reagents' | 'tools' | 'demos'>('reagents');
  const [reagentTarget, setReagentTarget] = useState<'vessel' | 'burette'>('vessel');
  const [reagentCat, setReagentCat] = useState('all');
  const [toolCat, setToolCat] = useState('all');
  const [query, setQuery] = useState('');
  const [doseMol, setDoseMol] = useState(0.02);
  const [minimized, setMinimized] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearchNonce = useKeyboardUiStore((s) => s.focusInventorySearchNonce);
  const handledFocusNonceRef = useRef(focusSearchNonce);
  const [reagents, setReagents] = useState<Array<Pick<Reagent, 'id' | 'formula' | 'name' | 'category' | 'colorHex' | 'ghsHazards' | 'smiles'>>>(FALLBACK_REAGENTS);
  const [tools, setTools] = useState<ToolCatalogItem[]>(FALLBACK_TOOLS);

  useEffect(() => {
    const focusSearch = () => {
      setMinimized(false);
      setTab((prev) => (prev === 'demos' ? 'reagents' : prev));
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };
    window.addEventListener(FOCUS_INVENTORY_SEARCH_EVENT, focusSearch);
    return () => window.removeEventListener(FOCUS_INVENTORY_SEARCH_EVENT, focusSearch);
  }, []);

  // Deterministic store-backed trigger (works even when mounting after Zen mode or mobile sheet)
  useEffect(() => {
    if (!open || focusSearchNonce === handledFocusNonceRef.current) return;
    handledFocusNonceRef.current = focusSearchNonce;
    setMinimized(false);
    setTab((prev) => (prev === 'demos' ? 'reagents' : prev));
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, focusSearchNonce]);

  useEffect(() => {
    let active = true;
    const loadCatalogs = async () => {
      try {
        const wc = await import('@/engine/workerClient');
        if (!active) return;
        const loadedReagents = wc.getReagents();
        if (Array.isArray(loadedReagents) && loadedReagents.length > 0) {
          setReagents(loadedReagents);
        }
        const loadedTools = wc.getToolsCatalog() as Array<
          ToolCatalogItem & { vesselKind?: VesselKind }
        >;
        if (Array.isArray(loadedTools) && loadedTools.length > 0) {
          setTools(
            loadedTools.map((t) => ({
              id: t.id,
              name: t.name,
              category: t.category,
              kind: t.vesselKind ?? t.kind,
              capacityMl: t.capacityMl,
              description: t.description,
              spawnType: t.spawnType,
              itemModel: t.itemModel,
              colorHex: t.colorHex,
              actionHint: t.actionHint,
            }))
          );
        }
      } catch {
        // fallback already loaded
      }
    };
    void loadCatalogs();
    return () => {
      active = false;
    };
  }, []);

  const targetVessel =
    vessels.find((v) => v.id === (selectedVesselId ?? lastVesselId)) ?? vessels[0] ?? null;

  const filteredReagents = useMemo(() => {
    const filterObj = REAGENT_FILTERS.find((f) => f.id === reagentCat);
    return reagents.filter((r) => {
      if (filterObj && !filterObj.match(r.category)) return false;
      return matchesSearchQuery(query, [r.name, r.formula, r.id, r.category]);
    });
  }, [query, reagents, reagentCat]);

  const filteredTools = useMemo(() => {
    const filterObj = TOOL_FILTERS.find((f) => f.id === toolCat);
    return tools.filter((t) => {
      if (filterObj && !filterObj.match(t)) return false;
      return matchesSearchQuery(query, [
        t.name,
        t.category,
        t.id,
        t.description,
        t.actionHint,
      ]);
    });
  }, [query, tools, toolCat]);

  if (!open) return null;

  if (minimized && !mobileMode) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="lab-glass-strong pointer-events-auto flex items-center gap-2 rounded-xl border border-cyan-500/40 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 cursor-pointer hover:border-cyan-400"
      >
        <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
        <span>Inventory ({reagents.length})</span>
        <Maximize2 className="h-3 w-3 text-slate-400" />
      </button>
    );
  }

  const handleSpawnAndFocus = (t: ToolCatalogItem) => {
    const isVessel = t.spawnType === 'vessel' || (Boolean(t.kind) && t.spawnType !== 'bench_item');
    const st = useLabStore.getState();
    if (isVessel) {
      const existing = st.vessels.find((v) => v.label === t.name);
      const id = existing ? existing.id : spawnVessel(t.kind ?? 'beaker', t.name, t.capacityMl ?? 250);
      const after = useLabStore.getState().vessels.find((v) => v.id === id);
      if (after) focusCameraOnPoint([after.position[0], after.position[1] + 0.1, after.position[2]], after.label, 0.52);
    } else {
      const existing = st.benchItems.find((it) => it.toolId === t.id || it.name === t.name);
      const id = existing
        ? existing.id
        : spawnBenchItem({
            id: t.id,
            name: t.name,
            category: t.category,
            itemModel: t.itemModel,
            colorHex: t.colorHex,
            actionHint: t.actionHint,
          });
      const after = useLabStore.getState().benchItems.find((it) => it.id === id);
      if (after) focusCameraOnPoint([after.position[0], after.position[1] + 0.08, after.position[2]], after.name, 0.46);
    }
  };

  const handleSpawnTool = (t: ToolCatalogItem) => {
    if (t.spawnType === 'vessel' || (t.kind && t.spawnType !== 'bench_item')) {
      spawnVessel(t.kind ?? 'beaker', t.name, t.capacityMl ?? 250);
    } else {
      spawnBenchItem({
        id: t.id,
        name: t.name,
        category: t.category,
        itemModel: t.itemModel,
        colorHex: t.colorHex,
        actionHint: t.actionHint,
      });
    }
  };

  return (
    <aside
      className={cn(
        'lab-glass-strong pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-slate-600/50',
        mobileMode ? 'max-h-[54vh] w-full' : 'max-h-[calc(100vh-140px)] w-80'
      )}
    >
      <div className="flex items-center justify-between border-b border-slate-700/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-cyan-400" />
          <div>
            <h3 className="text-xs font-bold text-white">Lab Inventory</h3>
            <p className="text-[10px] text-slate-400">
              {reagents.length} reagents &bull; {tools.length} tools
            </p>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          {!mobileMode && (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              title="Minimize Inventory"
              aria-label="Minimize inventory"
              onClick={() => setMinimized(true)}
            >
              <Minus className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Close inventory" onClick={() => setOpen(false)}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-slate-700/50 p-2">
        <button
          onClick={() => setTab('reagents')}
          className={cn(
            'flex-1 rounded-lg py-1 text-[11px] font-medium cursor-pointer',
            tab === 'reagents'
              ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
              : 'text-slate-400 hover:text-white'
          )}
        >
          Reagents
        </button>
        <button
          onClick={() => setTab('tools')}
          className={cn(
            'flex-1 rounded-lg py-1 text-[11px] font-medium cursor-pointer',
            tab === 'tools'
              ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
              : 'text-slate-400 hover:text-white'
          )}
        >
          Tools
        </button>
        <button
          onClick={() => setTab('demos')}
          className={cn(
            'flex-1 rounded-lg py-1 text-[11px] font-medium cursor-pointer',
            tab === 'demos'
              ? 'bg-violet-500/25 text-violet-200 ring-1 ring-violet-400/40'
              : 'text-slate-400 hover:text-white'
          )}
        >
          Demos ({PRESET_DEMOS.length})
        </button>
      </div>

      {tab !== 'demos' && (
        <div className="border-b border-slate-700/40 px-2.5 py-2 space-y-1.5">
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${tab}... (/)`}
              className="w-full rounded-lg border border-slate-700 bg-slate-900/85 py-1.5 pl-8 pr-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
          </div>

          {/* Category filter pills */}
          <div className="flex flex-wrap gap-1">
            {(tab === 'reagents' ? REAGENT_FILTERS : TOOL_FILTERS).map((f) => {
              const active = (tab === 'reagents' ? reagentCat : toolCat) === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() =>
                    tab === 'reagents' ? setReagentCat(f.id) : setToolCat(f.id)
                  }
                  className={cn(
                    'rounded-full border px-1.5 py-0.5 text-[9px] font-medium cursor-pointer transition',
                    active
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                      : 'border-slate-700/70 bg-slate-900/50 text-slate-400 hover:text-slate-200'
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {tab === 'reagents' && (
            <div className="space-y-1.5 pt-0.5">
              {/* Quick 1-click Solvents (works even with ZERO containers on bench!) */}
              <div className="space-y-1 rounded-lg border border-sky-500/30 bg-sky-950/30 p-1.5">
                <div className="flex items-center justify-between text-[9px] font-semibold text-sky-200">
                  <span>Quick Solvents (No Container Needed)</span>
                  <span className="text-[8.5px] font-normal text-slate-400">1-click fill or bottle</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {([
                    { id: 'h2o', label: 'H₂O' },
                    { id: 'ethanol', label: 'EtOH' },
                    { id: 'acetone', label: 'Acetone' },
                    { id: 'hexane', label: 'Hexane' },
                    { id: 'hcl', label: 'HCl' },
                    { id: 'naoh', label: 'NaOH' },
                  ] as const).map((sol) => (
                    <button
                      key={sol.id}
                      type="button"
                      title={`Get ${sol.label} right away (spawns filled beaker if bench has no container)`}
                      onClick={() => quickGetSolvent(sol.id)}
                      className="rounded-md border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-100 hover:bg-sky-500/30 cursor-pointer transition"
                    >
                      +{sol.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-900/90 p-0.5 border border-slate-700/70">
                <button
                  onClick={() => setReagentTarget('vessel')}
                  className={cn(
                    'flex-1 rounded-md py-1 text-[9.5px] font-medium cursor-pointer',
                    reagentTarget === 'vessel'
                      ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400/40'
                      : 'text-slate-400 hover:text-white'
                  )}
                >
                  Target: {targetVessel ? targetVessel.label.replace(/^\d+\s*mL\s*/i, '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] : 'Auto Beaker'}
                </button>
                <button
                  onClick={() => setReagentTarget('burette')}
                  className={cn(
                    'flex-1 rounded-md py-1 text-[9.5px] font-medium cursor-pointer',
                    reagentTarget === 'burette'
                      ? 'bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/40'
                      : 'text-slate-400 hover:text-white'
                  )}
                >
                  Long Tube (Burette)
                </button>
              </div>
              <div className="flex items-center justify-end gap-1">
                {DOSE_PRESETS.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => setDoseMol(d.moles)}
                    title={`${d.moles} mol`}
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[9px] font-medium cursor-pointer',
                      doseMol === d.moles
                        ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/40'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'tools' && (
            <p className="rounded-lg border border-cyan-500/25 bg-cyan-950/25 px-2 py-1 text-[9px] leading-snug text-cyan-200/90">
              Click any 2 objects on the bench to pour or interact. Click any 3D tool directly for full controls.
            </p>
          )}
        </div>
      )}

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {tab === 'reagents' &&
          filteredReagents.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-slate-700/50 bg-slate-900/60 p-2 transition hover:border-cyan-500/40"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ReagentThumbnail reagent={r} />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold text-white">
                      {r.name}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                      <span className="font-mono text-cyan-300">{r.formula}</span>
                      <span>&bull;</span>
                      <span className="capitalize">{r.category.replace('_', ' ')}</span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {r.smiles && (
                    <button
                      title="Inspect 3D Molecule"
                      onClick={() => setMolecularModalOpen(true, r.smiles)}
                      className="rounded bg-slate-800 px-1.5 py-1 text-[9px] text-cyan-300 hover:bg-slate-700 cursor-pointer"
                    >
                      3D
                    </button>
                  )}
                  {reagentTarget === 'burette' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[10px]"
                      onClick={() => {
                        const addMl = doseMol < 0.01 ? 1 : doseMol < 0.05 ? 10 : 25;
                        fillBurette(r.id, addMl, r.name, r.colorHex);
                      }}
                    >
                      <Droplets className="h-3 w-3" />
                      Fill
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[10px]"
                        title="Place standalone 3D reagent/solvent bottle on bench (no container required)"
                        onClick={() => stageStandaloneBottle(r.id)}
                      >
                        <Droplets className="h-3 w-3" />
                        Bottle
                      </Button>
                      <Button
                        size="icon"
                        variant="secondary"
                        className="h-6 w-6 text-[10px]"
                        title={
                          targetVessel
                            ? `Add ${r.name} into ${targetVessel.label}`
                            : `Get ${r.name} immediately (auto-spawns clean beaker)`
                        }
                        aria-label={`Get or add ${r.name}`}
                        onClick={() => {
                          if (targetVessel) {
                            addReagent(targetVessel.id, r.id, doseMol);
                          } else {
                            quickGetSolvent(r.id);
                          }
                        }}
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {r.ghsHazards.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {r.ghsHazards.map((h) => (
                    <span
                      key={h}
                      className={cn(
                        'inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[8px] font-semibold uppercase',
                        GHS_COLORS[h] ?? 'border-slate-600 text-slate-300'
                      )}
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {h.replace('_', ' ')}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}

        {tab === 'tools' &&
          filteredTools.map((t) => {
            const isVessel = t.spawnType === 'vessel' || (Boolean(t.kind) && t.spawnType !== 'bench_item');
            return (
              <div
                key={t.id}
                onDoubleClick={() => handleSpawnAndFocus(t)}
                title="Double-click to spawn & focus camera"
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-700/50 bg-slate-900/60 p-2 cursor-pointer hover:border-cyan-500/45"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ToolThumbnail tool={t} />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-semibold text-white">
                      {t.name}
                    </div>
                    <div className="truncate text-[10px] capitalize text-slate-400">
                      {isVessel ? 'vessel' : t.category}
                      {t.capacityMl ? ` • ${t.capacityMl} mL` : ''}
                      {t.actionHint ? ` • ${t.actionHint}` : ''}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-[10px] shrink-0"
                  onClick={() => handleSpawnTool(t)}
                >
                  <Plus className="h-3 w-3" />
                  Spawn
                </Button>
              </div>
            );
          })}

        {tab === 'demos' && (
          <div className="grid grid-cols-1 gap-1.5">
            {PRESET_DEMOS.map((d) => (
              <button
                key={d.id}
                onClick={() => triggerPresetDemo(d.id)}
                className="flex items-center justify-between rounded-xl border border-slate-700/60 bg-slate-900/70 px-3 py-2 text-left transition hover:border-violet-400/60 hover:bg-violet-500/10 cursor-pointer"
              >
                <div>
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white">
                    <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                    {d.label}
                  </div>
                  <div className="text-[10px] text-slate-400">{d.tag}</div>
                </div>
                <Badge variant="accent">Run</Badge>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
