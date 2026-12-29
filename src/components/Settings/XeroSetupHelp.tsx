import React, { useId, useState } from 'react';
import { Info } from 'lucide-react';

/** Inline help expands in the layout, so it cannot cover another field or escape a table. */
export function XeroSettingHelp({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  return <div className="my-1 text-xs normal-case font-normal tracking-normal text-slate-600">
    <button type="button" aria-label={`Help: ${label}`} aria-expanded={open} aria-controls={id}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
      onClick={() => { setPinned(value => !value); setHovered(false); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setPinned(false); setHovered(false); } }}
      className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
      <Info className="h-4 w-4" aria-hidden="true" />What does this mean?
    </button>
    <div id={id} role="tooltip" hidden={!open} className="mt-1 rounded-lg border border-blue-100 bg-blue-50 p-3 leading-relaxed text-slate-700">{children}</div>
  </div>;
}
