import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal, RotateCcw, RefreshCw, X, type LucideIcon } from 'lucide-react';

export interface CalendarFilterOption {
  label: string; description: string; checked: boolean; onChange: (checked: boolean) => void;
  icon?: LucideIcon;
  disabled?: boolean;
}
export function CalendarFilterBar({resources, resourceTabs, bookingOptions, displayOptions, displayControls, daylight, chips, onReset, onRefresh, mobile}: {
  resources: React.ReactNode; bookingOptions: CalendarFilterOption[]; displayOptions: CalendarFilterOption[];
  resourceTabs?: { selected: string; controls: React.ReactNode };
  displayControls?: React.ReactNode;
  daylight: React.ReactNode; chips: {label:string; clear:()=>void}[]; onReset:()=>void; onRefresh?:()=>void;
  mobile?: { activeCount: number; onOpen: () => void; onApply: () => void; onClose: () => void };
}) {
  const [open,setOpen]=useState(false);
  const [section, setSection] = useState<'resources' | 'display'>('resources');
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id=useId();
  const isMobile = Boolean(mobile);
  const hasDisplayOptions = Boolean(displayOptions.length || displayControls || daylight);
  useEffect(() => {
    if (!isMobile || !open) return;
    dialog.current?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [isMobile, open]);
  const option = (item: CalendarFilterOption) => {
    const Icon = isMobile ? item.icon : undefined;
    return <label key={item.label} className={`flex min-h-12 items-center gap-3 rounded-lg px-2 py-2 ${item.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
      {Icon && <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-slate-800 dark:text-blue-300">
        <Icon className="h-4 w-4" />
      </span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">{item.label}</span>
        <span className="mt-0.5 block text-xs leading-4 text-slate-500 dark:text-slate-400">{item.description}</span>
      </span>
      <span className="relative shrink-0">
        <input type="checkbox" checked={item.checked} disabled={item.disabled} onChange={event => item.onChange(event.target.checked)} className="peer sr-only" />
        <span className="block h-6 w-10 rounded-full bg-slate-300 transition peer-checked:bg-blue-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 dark:bg-slate-600" />
        <span className="pointer-events-none absolute left-1 top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
      </span>
    </label>;
  };

  if (mobile) {
    const close = () => {
      dialog.current?.close();
      setOpen(false);
      mobile.onClose();
      trigger.current?.focus({ preventScroll: true });
    };
    return <div className="flex min-w-0 items-center gap-1">
      <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { mobile.onOpen(); setSection(resources ? 'resources' : 'display'); setOpen(true); }}
        className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-slate-200 px-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-100">
        <SlidersHorizontal className="h-4 w-4 shrink-0" /> <span>Filters &amp; display</span>
        {mobile.activeCount > 0 && <span className="rounded-full bg-blue-600 px-1.5 text-xs text-white" aria-label={`${mobile.activeCount} active filters`}>{mobile.activeCount}</span>}
      </button>
      {onRefresh && <button type="button" onClick={onRefresh} aria-label="Refresh calendar" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-300"><RefreshCw className="h-4 w-4" /></button>}
      {open && <dialog ref={dialog} aria-labelledby={id} onCancel={event => { event.preventDefault(); close(); }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
        className={`fixed inset-x-0 bottom-0 top-auto m-0 max-h-[calc(var(--portal-viewport-height)*0.9)] w-full max-w-none overflow-hidden rounded-t-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45 dark:bg-[#171a21] dark:text-slate-100 ${resourceTabs ? 'h-[min(calc(var(--portal-viewport-height)*0.9),42rem)]' : ''}`}>
        <div className="flex h-full max-h-[calc(var(--portal-viewport-height)*0.9)] flex-col">
          <div className="shrink-0 border-b border-slate-200 px-4 pb-3 pt-2 dark:border-slate-700">
            <div className="flex items-center justify-between">
              <h2 id={id} className="text-base font-semibold">Filters &amp; display</h2>
              <button type="button" onClick={close} aria-label="Close filters" className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300"><X size={20} /></button>
            </div>
            {resources && <div role="group" aria-label="Filter sections" className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(['resources', 'display'] as const).map(value => <button key={value} type="button" aria-pressed={section === value}
                onClick={() => setSection(value)} className={`min-h-11 rounded-md text-sm font-semibold ${section === value ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-600 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                {value === 'resources' ? 'Resources' : 'Display'}
              </button>)}
            </div>}
            {resourceTabs && section === 'resources' && <div className="mt-3">{resourceTabs.controls}</div>}
          </div>
          <div key={section === 'resources' ? resourceTabs?.selected ?? section : section} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3">
            {resources && section === 'resources' ? resources : <>
              {hasDisplayOptions && <div><h3 className="mb-1 text-sm font-semibold">Calendar display</h3>{displayControls}{displayOptions.map(option)}{daylight}</div>}
              <div className={hasDisplayOptions ? 'border-t border-slate-200 pt-3 dark:border-slate-700' : ''}><h3 className="mb-1 text-sm font-semibold">Bookings</h3>{bookingOptions.map(option)}</div>
            </>}
          </div>
          <div className="flex shrink-0 items-center gap-3 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-700">
            <button type="button" onClick={onReset} className="min-h-11 px-3 text-sm font-semibold text-slate-700 dark:text-slate-200">Reset</button>
            <button type="button" onClick={() => { mobile.onApply(); close(); }} className="min-h-11 flex-1 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white">Apply filters</button>
          </div>
        </div>
      </dialog>}
    </div>;
  }

  return <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#171a21]">
    <div className="flex flex-wrap items-center gap-2 p-2 sm:px-3">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)} className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition ${open?'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200':'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'}`}><SlidersHorizontal className="h-4 w-4" />Filters & display{chips.length>0 && <span className="rounded-md bg-blue-600 px-1.5 py-0.5 text-xs text-white">{chips.length}</span>}<ChevronDown className={`h-4 w-4 transition-transform ${open?'rotate-180':''}`} /></button>
      <div className="order-3 flex w-full flex-wrap gap-1.5 empty:hidden sm:order-none sm:w-auto sm:flex-1">{chips.map(chip=><button type="button" key={chip.label} onClick={chip.clear} aria-label={`Clear ${chip.label}`} className="inline-flex items-center gap-1.5 rounded-full border border-blue-100 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100">{chip.label}<X className="h-3 w-3" /></button>)}</div>
      {!chips.length && <span className="hidden text-xs text-slate-400 sm:block sm:flex-1">Standard calendar view</span>}
      {chips.length>0 && <button type="button" onClick={onReset} className="ml-auto inline-flex min-h-10 items-center gap-1.5 px-2 text-xs font-medium text-slate-500 hover:text-blue-700 dark:text-slate-300"><RotateCcw className="h-3.5 w-3.5" />Reset</button>}
      {onRefresh && <button type="button" onClick={onRefresh} aria-label="Refresh calendar" title="Refresh calendar" className="ml-auto flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"><RefreshCw className="h-4 w-4" /></button>}
    </div>
    {open && <div id={id} className="border-t border-slate-100 dark:border-slate-700">
      <div className={`grid gap-6 p-4 sm:p-5 ${resources && hasDisplayOptions ? 'lg:grid-cols-3' : resources || hasDisplayOptions ? 'lg:grid-cols-2' : ''}`}>
        {resources && <div className="min-w-0 space-y-3"><h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Aircraft & instructors</h3><p className="text-xs text-slate-400">Choose which resources appear.</p>{resourceTabs?.controls}{resources}</div>}
        <div className="min-w-0"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Bookings</h3>{bookingOptions.map(option)}</div>
        {hasDisplayOptions && <div className="min-w-0"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Calendar display</h3>{displayControls}{displayOptions.map(option)}{daylight && <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-700">{daylight}</div>}</div>}
      </div>
      <div className="flex items-center justify-between rounded-b-xl border-t border-slate-100 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-900"><p className="text-xs text-slate-500">Changes apply immediately.</p><button type="button" onClick={()=>setOpen(false)} className="min-h-10 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700">Done</button></div>
    </div>}
  </section>;
}
