import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import type { CalendarFilterOption } from './CalendarFilterBar';

type FilterSection = 'resources' | 'bookings' | 'display';

interface CalendarFilterBarProps {
  resources: ReactNode;
  resourceTabs?: { selected: string; controls: ReactNode };
  bookingOptions: CalendarFilterOption[];
  displayOptions: CalendarFilterOption[];
  displayControls?: ReactNode;
  daylight: ReactNode;
  chips: { label: string; clear: () => void }[];
  canReset: boolean;
  onReset: () => void;
  onRefresh?: () => void;
  onOpen: () => void;
  onApply: () => void;
  onClose: () => void;
}

const sections: { id: FilterSection; label: string }[] = [
  { id: 'resources', label: 'Resources' },
  { id: 'bookings', label: 'Bookings' },
  { id: 'display', label: 'Display' },
];

function FilterOption({ option }: { option: CalendarFilterOption }) {
  const Icon = option.icon;
  return (
    <label className={`flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5 ${option.disabled ? 'opacity-60' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
      {Icon && <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700 dark:bg-slate-800 dark:text-blue-300">
        <Icon className="h-4 w-4" />
      </span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">{option.label}</span>
        <span className="mt-0.5 block text-xs leading-4 text-slate-500 dark:text-slate-400">{option.description}</span>
      </span>
      <span className="relative shrink-0">
        <input type="checkbox" checked={option.checked} disabled={option.disabled}
          onChange={event => option.onChange(event.target.checked)} className="peer sr-only" />
        <span className="calendar-filter-switch-track block h-6 w-10 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2" />
        <span className="calendar-filter-switch-knob pointer-events-none absolute left-1 top-1 h-4 w-4 rounded-full shadow-sm transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

export function DesktopCalendarFilterBar({
  resources, resourceTabs, bookingOptions, displayOptions, displayControls, daylight,
  chips, canReset, onReset, onRefresh, onOpen, onApply, onClose,
}: CalendarFilterBarProps) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<FilterSection>('resources');
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const availableSections = sections.filter(({ id }) =>
    id === 'resources' ? Boolean(resources) : id === 'display' ? Boolean(displayOptions.length || displayControls || daylight) : true,
  );

  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [open]);

  const close = () => {
    dialog.current?.close();
    setOpen(false);
    onClose();
    trigger.current?.focus({ preventScroll: true });
  };

  return (
    <div className="calendar-filter-bar flex min-w-0 items-center gap-1.5">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          onOpen();
          setSection(resources ? 'resources' : 'bookings');
          setOpen(true);
        }}
        className="calendar-filter-trigger flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#171a21] dark:text-slate-100 dark:hover:bg-slate-800 md:flex-none"
      >
        <SlidersHorizontal className="h-4 w-4 shrink-0" />
        Filters &amp; display
        {chips.length > 0 && <span className="rounded-full bg-blue-600 px-1.5 text-xs text-white"
          aria-label={`${chips.length} active filters`}>{chips.length}</span>}
      </button>
      <div className="hidden min-w-0 flex-1 items-center gap-1.5 overflow-x-auto empty:hidden md:flex">
        {chips.map(chip => (
          <button key={chip.label} type="button" onClick={chip.clear} aria-label={`Clear ${chip.label}`}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-100">
            {chip.label}<X className="h-3 w-3" />
          </button>
        ))}
      </div>
      {onRefresh && <button type="button" onClick={onRefresh} aria-label="Refresh calendar" title="Refresh calendar"
        className="calendar-refresh-button ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#171a21] dark:text-slate-300 dark:hover:bg-slate-800">
        <RefreshCw className="h-4 w-4" />
      </button>}

      {open && <dialog
        ref={dialog}
        aria-labelledby={id}
        onCancel={event => { event.preventDefault(); close(); }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}
        className="desktop-calendar-filter-dialog fixed inset-x-0 bottom-0 top-auto m-0 h-[min(calc(var(--portal-viewport-height)*0.85),37rem)] max-h-none w-full max-w-none overflow-hidden rounded-t-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45 dark:bg-[#171a21] dark:text-slate-100 md:inset-0 md:m-auto md:max-w-xl md:rounded-2xl"
      >
        <div className="flex h-full min-h-0 flex-col">
          <div className="shrink-0 border-b border-slate-200 px-4 pb-3 pt-2 dark:border-slate-700 md:px-5">
            <div className="flex items-center justify-between">
              <h2 id={id} className="text-base font-bold">Filters &amp; display</h2>
              <button type="button" onClick={close} aria-label="Close filters"
                className="grid h-11 w-11 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-300 dark:hover:bg-slate-800">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div role="group" aria-label="Filter sections" className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {availableSections.map(item => (
                <button key={item.id} type="button" aria-pressed={section === item.id} onClick={() => setSection(item.id)}
                  className={`min-h-10 flex-1 rounded-md px-2 text-sm font-semibold ${section === item.id ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-600 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                  {item.label}
                </button>
              ))}
            </div>
            {resourceTabs && section === 'resources' && <div className="mt-3">{resourceTabs.controls}</div>}
          </div>
          <div key={section === 'resources' ? resourceTabs?.selected ?? section : section}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 md:px-5">
            {section === 'resources' && resources}
            {section === 'bookings' && bookingOptions.map(option => <FilterOption key={option.label} option={option} />)}
            {section === 'display' && <>
              {displayControls}
              {displayOptions.map(option => <FilterOption key={option.label} option={option} />)}
              {daylight}
            </>}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-700 md:px-5">
            <button type="button" onClick={onReset} disabled={!canReset}
              className="min-h-11 rounded-lg px-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800">Reset filters</button>
            <button type="button" onClick={() => { onApply(); close(); }}
              className="min-h-11 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700">Apply filters</button>
          </div>
        </div>
      </dialog>}
    </div>
  );
}
