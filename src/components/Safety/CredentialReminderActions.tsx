import React from 'react';

export function CredentialReminderActions({ disabled, onChoose }: {
  disabled: boolean;
  onChoose: (choice: 'later' | 'dismiss') => void;
}) {
  return <div className="mt-3 flex flex-wrap gap-2">
    <button type="button" disabled={disabled} onClick={() => onChoose('later')} className="rounded-md border border-amber-300 bg-white px-3 py-2 text-sm font-medium text-amber-950 disabled:opacity-50">Remind me in 7 days</button>
    <button type="button" disabled={disabled} onClick={() => onChoose('dismiss')} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">Don’t remind again</button>
  </div>;
}
