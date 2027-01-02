import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import {
  focusInputWithoutTriggerSlash,
  SHORTCUT_GROUPS,
  useKeyboardUiStore,
  type ShortcutCategoryId,
} from '@/lib/keyboardControls';
import { useLabStore } from '@/store/labStore';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type CategoryFilter = 'all' | ShortcutCategoryId;

export function KeyFeedbackToast() {
  const lastToast = useKeyboardUiStore((s) => s.lastToast);
  const clearToast = useKeyboardUiStore((s) => s.clearToast);

  useEffect(() => {
    if (!lastToast) return;
    const id = window.setTimeout(() => {
      if (useKeyboardUiStore.getState().lastToast?.id === lastToast.id) {
        clearToast();
      }
    }, 1700);
    return () => window.clearTimeout(id);
  }, [lastToast, clearToast]);

  if (!lastToast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="key-feedback-toast"
      className="pointer-events-none fixed bottom-16 right-4 z-[70] flex items-center gap-2 rounded-full border border-cyan-400/45 lab-glass-strong px-3 py-1.5 text-xs shadow-2xl"
    >
      <kbd className="rounded-md border border-cyan-400/40 bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
        {lastToast.keys}
      </kbd>
      <span className="font-medium text-slate-100">{lastToast.label}</span>
    </div>
  );
}

export function KeyboardShortcutsModal() {
  const open = useKeyboardUiStore((s) => s.shortcutsOpen);
  const setOpen = useKeyboardUiStore((s) => s.setShortcutsOpen);
  const focusFilterNonce = useKeyboardUiStore((s) => s.focusShortcutsFilterNonce);
  const showLandingPage = useLabStore((s) => s.showLandingPage);
  const activeWorkspace = useLabStore((s) => s.activeWorkspace);

  const [category, setCategory] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const handledFilterNonceRef = useRef(focusFilterNonce);

  // Reset search & manage dialog focus when opening / closing
  useEffect(() => {
    if (open) {
      setQuery('');
      setCategory('all');
      prevFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const raf = window.requestAnimationFrame(() => {
        if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
          dialogRef.current.focus();
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
    const prev = prevFocusRef.current;
    if (prev && prev.isConnected) {
      prev.focus();
    }
    prevFocusRef.current = null;
    return undefined;
  }, [open]);

  // Press '/' while modal is open to jump straight into the shortcut filter input
  // without letting any stray '/' keypress/beforeinput from the triggering keystroke
  // leak into the filter box (and without dropping fast '/pour' follow-up keys).
  useEffect(() => {
    if (!open) {
      handledFilterNonceRef.current = focusFilterNonce;
      return undefined;
    }
    if (focusFilterNonce === handledFilterNonceRef.current) return undefined;
    handledFilterNonceRef.current = focusFilterNonce;
    return focusInputWithoutTriggerSlash(filterInputRef.current);
  }, [open, focusFilterNonce]);

  const activeContextId: ShortcutCategoryId = showLandingPage
    ? 'landing'
    : activeWorkspace === 'courses'
      ? 'courses'
      : activeWorkspace === 'electro' ||
          activeWorkspace === 'biolab' ||
          activeWorkspace === 'circuits'
        ? 'sandbox'
        : 'chem_lab';

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUT_GROUPS.filter((g) => category === 'all' || g.id === category)
      .map((g) => ({
        ...g,
        items: q
          ? g.items.filter(
              (item) =>
                item.keys.toLowerCase().includes(q) ||
                item.description.toLowerCase().includes(q) ||
                g.title.toLowerCase().includes(q)
            )
          : g.items,
      }))
      .filter((g) => g.items.length > 0);
  }, [category, query]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="keyboard-controls-title"
      data-testid="keyboard-shortcuts-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm sm:p-6"
      onClick={() => setOpen(false)}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="lab-glass-strong flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-cyan-500/35 shadow-2xl focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-700/60 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/20 ring-1 ring-cyan-400/45">
              <Keyboard className="h-4.5 w-4.5 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="keyboard-controls-title" className="text-sm font-bold text-white sm:text-base">
                  Keyboard Controls &amp; Shortcuts
                </h2>
                <Badge variant="default" className="text-[9px]">
                  Press ? anytime
                </Badge>
              </div>
              <p className="text-[11px] text-slate-400">
                Full keyboard control across Camera, Vessels, Pouring, Equipment, Circuits, Bio-Lab, Courses &amp; Replay.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close keyboard controls"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col gap-2 border-b border-slate-700/50 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition cursor-pointer',
                category === 'all'
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                  : 'border-slate-700/70 bg-slate-900/60 text-slate-400 hover:text-white'
              )}
            >
              All
            </button>
            {SHORTCUT_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setCategory(g.id)}
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition cursor-pointer',
                  category === g.id
                    ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                    : g.id === activeContextId
                      ? 'border-violet-400/45 bg-violet-500/15 text-violet-200 hover:text-white'
                      : 'border-slate-700/70 bg-slate-900/60 text-slate-400 hover:text-white'
                )}
              >
                {g.badge}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              ref={filterInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query.trim().length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery('');
                }
              }}
              placeholder="Filter shortcuts... (/)"
              aria-label="Filter keyboard shortcuts"
              className="w-full rounded-lg border border-slate-700 bg-slate-900/90 py-1 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Shortcut Groups Grid */}
        <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 md:grid-cols-2">
          {filteredGroups.map((group) => {
            const isCurrent = group.id === activeContextId;
            return (
              <section
                key={group.id}
                className={cn(
                  'rounded-2xl border p-3.5',
                  isCurrent
                    ? 'border-violet-400/45 bg-violet-950/20'
                    : 'border-slate-700/55 bg-slate-900/60'
                )}
              >
                <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-slate-700/45 pb-1.5">
                  <h3 className="text-xs font-bold text-white">{group.title}</h3>
                  <div className="flex items-center gap-1.5">
                    {isCurrent && (
                      <span className="rounded-full bg-violet-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-wide text-violet-200">
                        Active
                      </span>
                    )}
                    <Badge variant="secondary" className="text-[8.5px]">
                      {group.badge}
                    </Badge>
                  </div>
                </div>
                <dl className="space-y-1.5 text-[11px]">
                  {group.items.map((item) => (
                    <div
                      key={`${group.id}-${item.keys}`}
                      className="flex items-start justify-between gap-3"
                    >
                      <dt className="text-slate-300 leading-snug">{item.description}</dt>
                      <dd className="shrink-0">
                        <kbd className="inline-block rounded-md border border-slate-600/70 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300 whitespace-nowrap">
                          {item.keys}
                        </kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}

          {filteredGroups.length === 0 && (
            <div className="col-span-full py-10 text-center text-xs text-slate-400">
              No shortcuts match &ldquo;{query}&rdquo;.
            </div>
          )}
        </div>

        {/* Footer tip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/50 bg-slate-950/50 px-5 py-2.5 text-[10.5px] text-slate-400">
          <span>
            Shortcuts automatically pause while typing in search boxes or numeric inputs.
          </span>
          <span className="flex items-center gap-1.5">
            <span>Close</span>
            <kbd className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-200">
              Esc
            </kbd>
          </span>
        </div>
      </div>
    </div>
  );
}
