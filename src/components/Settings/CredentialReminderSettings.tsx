import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { useCredentialReminders } from '../../hooks/useCredentialReminders';

export function CredentialReminderSettings({ userId }: { userId?: string }) {
  const { preferences, loading, error, save } = useCredentialReminders(userId);
  const [busy, setBusy] = useState<string | null>(null);
  const paused = preferences.filter(item => item.dismissed || item.remind_after);
  return <section className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <h3 className="font-semibold text-slate-900 dark:text-slate-100">Credential expiry reminders</h3>
    <p className="text-sm text-slate-500">Manage reminders you paused or turned off for flight reviews, RAAus membership and medicals. Booking requirements still apply.</p>
    {loading ? <p className="text-sm">Loading reminders…</p> : error ? <p role="alert" className="text-sm text-red-600">Could not load reminder preferences: {error}</p> : paused.length === 0 ? <p className="text-sm text-slate-500">No reminders are paused or turned off.</p> : paused.map(item => <div key={item.notice_key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-800">
      <div><p className="text-sm font-medium">{item.label}</p><p className="text-xs text-slate-500">{item.dismissed ? 'Reminders off' : `Remind on a portal visit from ${new Date(item.remind_after!).toLocaleDateString('en-AU')}`}</p></div>
      <button type="button" disabled={busy !== null} className="rounded-md border border-blue-200 px-3 py-2 text-sm font-medium text-blue-700 disabled:opacity-50" onClick={async () => {
        setBusy(item.notice_key);
        try { await save(item.notice_key, item.label, 'enable'); toast.success('Reminders enabled'); }
        catch (failure) { toast.error(failure instanceof Error ? failure.message : 'Could not update reminders'); }
        finally { setBusy(null); }
      }}>Enable reminders</button>
    </div>)}
  </section>;
}
