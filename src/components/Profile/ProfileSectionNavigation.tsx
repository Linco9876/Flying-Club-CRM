import React, { useId } from 'react';

interface Props {
  label: string;
  value: string;
  items: Array<{ id: string; label: string; icon?: React.ReactNode }>;
  onChange: (id: string) => void;
}

/** One section picker on phones; the same labelled destinations as tabs on larger screens. */
export function ProfileSectionNavigation({ label, value, items, onChange }: Props) {
  const id = useId();
  return <nav aria-label={label} className="mb-4 min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:mb-5">
    <div className="sm:hidden">
      <label htmlFor={id} className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25 dark:border-slate-600 dark:bg-slate-950 dark:text-white">
        {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </div>
    <div className="hidden flex-wrap gap-1 sm:flex">
      {items.map(item => <button key={item.id} type="button" onClick={() => onChange(item.id)} aria-current={value === item.id ? 'page' : undefined}
        className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${value === item.id ? 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950 dark:text-blue-200 dark:ring-blue-800' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
        {item.icon}{item.label}
      </button>)}
    </div>
  </nav>;
}
