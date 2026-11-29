import { endorsementDisplayName } from '../../utils/pilotStatus';
import { endorsementAuthority, relevantEndorsements, type EndorsementLicence } from '../../utils/endorsementVisibility';
import React, { useId, useState } from 'react';

export function EndorsementPicker({ options, licences, selected, existing = [], disabled = false, onToggle }: {
  options: string[];
  licences: EndorsementLicence[];
  selected: string[];
  existing?: string[];
  disabled?: boolean;
  onToggle: (type: string, checked: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  const id = useId();
  const key = (value: string) => value.trim().toLowerCase();
  const chosen = new Set(selected.map(key));
  const recorded = new Set(existing.map(key));
  const relevant = relevantEndorsements(options, licences);
  const visible = relevant.filter(option => key(endorsementDisplayName(option)).includes(key(search)));
  if (relevant.length === 0) return <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">Add your RAAus pilot certificate or CASA licence in Pilot licences first. The matching endorsement section will then appear. If you are creating your account, you can do this in your account settings after signing in.</p>;
  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="text-sm font-medium text-slate-900 dark:text-slate-100">Select your endorsements</legend>
      <p className="text-sm text-slate-500">Tick all endorsements you hold. No endorsement documents are required.</p>
      <label htmlFor={id} className="sr-only">Search endorsements</label>
      <input id={id} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search endorsements" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100" />
      <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
        {(['RAAus', 'CASA'] as const).map(authority => {
          const group = visible.filter(option => endorsementAuthority(option) === authority);
          if (!group.length) return null;
          return <section key={authority} aria-label={`${authority} endorsements`}>
            <h4 className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">{authority} endorsements</h4>
            {group.map(option => (
          <label key={option} className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0 hover:bg-blue-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800">
            <input type="checkbox" checked={chosen.has(key(option)) || recorded.has(key(option))} disabled={disabled || recorded.has(key(option))} onChange={event => onToggle(option, event.target.checked)} className="h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600" />
            <span className="min-w-0 flex-1">{endorsementDisplayName(option)}</span>
            {recorded.has(key(option)) && <span className="text-xs text-slate-500">Already recorded</span>}
          </label>
            ))}
          </section>;
        })}
        {visible.length === 0 && <p className="p-3 text-sm text-slate-500">No matching endorsements.</p>}
      </div>
      <p aria-live="polite" className="text-xs text-slate-500">{selected.length} selected to add</p>
    </fieldset>
  );
}
