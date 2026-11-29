import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { readXeroReference } from '../../lib/xeroReadCache';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { instructorRoles } from '../../lib/instructorSetupEvent';
import type { User } from '../../types';

type Mapping = { option_id: string; option_name: string };
type Area = { name: string; status: string; options: { trackingOptionId: string; name: string; status: string }[] };

export function InstructorXeroTracking({ instructor }: { instructor: Pick<User, 'id' | 'role' | 'roles' | 'isSeniorInstructor'> }) {
  const { user } = useAuth();
  const admin = Boolean(user?.roles?.includes('admin') || user?.role === 'admin');
  const eligible = (instructor.roles || [instructor.role]).some(role => instructorRoles.includes(role)) || instructor.isSeniorInstructor;
  if (!admin || !eligible) return null;
  return <TrackingEditor key={instructor.id} userId={instructor.id} />;
}

function TrackingEditor({ userId }: { userId: string }) {
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [option, setOption] = useState('');
  const [area, setArea] = useState<Area | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<any[] | null>(null);
  const load = async () => {
    setLoading(true); setError('');
    const result = await supabase.from('instructor_area_mappings').select('option_id,option_name').eq('user_id', userId).maybeSingle();
    if (result.error) setError('Unable to load the saved tracking category. Please try again.');
    else { setMapping(result.data); setOption(result.data?.option_id || ''); }
    setLoading(false);
  };
  useEffect(() => { void load(); }, [userId]);
  const loadOptions = async (force = false) => {
    const data = await readXeroReference<{ categories: Area[] }>('list-tracking-categories', force);
    const category = data.categories.find(c => c.name.toLowerCase() === 'area' && c.status === 'ACTIVE');
    if (!category) throw new Error('No active Area category was found in Xero.');
    setArea(category);
  };
  const action = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update Xero tracking.'); }
    finally { setBusy(false); }
  };
  const save = () => action(async () => {
    const result = await supabase.functions.invoke('xero-sync', { body: { action: 'save-instructor-area-mappings', mappings: [{ userId, optionId: option }] } });
    if (result.error) throw new Error(await getSupabaseFunctionErrorMessage(result.error, 'Unable to save tracking category'));
    await load(); setHistory(null); toast.success('Instructor Xero tracking saved');
  });
  const create = () => {
    const name = window.prompt('New Xero Area code (for example TP)')?.trim();
    if (!name || !window.confirm(`Create Area option "${name}" in Xero?`)) return;
    void action(async () => {
      const result = await supabase.functions.invoke('xero-sync', { body: { action: 'create-instructor-area-option', name, confirm: true } });
      if (result.error) throw new Error(await getSupabaseFunctionErrorMessage(result.error, 'Unable to create Area option'));
      await loadOptions(true); setOption(result.data.option.trackingOptionId);
      toast.success('Area option created. Save to link it to this instructor.');
    });
  };
  const options = area?.options.filter(o => o.status === 'ACTIVE') || [];
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-700 dark:bg-slate-900">
    <div><h2 className="font-semibold text-slate-900 dark:text-white">Instructor Xero Tracking</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Choose this instructor’s code in Xero’s Area category, such as LC or DG. For solo flights, the supervising instructor’s code is used. Flights without an instructor use Flying School. Changes apply to new invoices only.</p></div>
    {loading ? <p role="status">Loading tracking category…</p> : <>
      <label className="block text-sm font-medium">Xero Area<select disabled={busy || !area} className="mt-2 min-h-11 w-full rounded-lg border bg-transparent p-3 disabled:opacity-60" value={option} onChange={e => setOption(e.target.value)}>
        <option value="">Not linked — choose an Area option</option>
        {mapping && !options.some(o => o.trackingOptionId === mapping.option_id) && <option value={mapping.option_id}>{mapping.option_name} (saved)</option>}
        {options.map(o => <option key={o.trackingOptionId} value={o.trackingOptionId}>{o.name}</option>)}
      </select></label>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50" onClick={() => void action(() => loadOptions(Boolean(area)))}>{area ? 'Refresh Xero options' : 'Choose from Xero'}</button>
        <button type="button" disabled={busy || !option || option === mapping?.option_id} className="min-h-11 rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50" onClick={() => void save()}>Save tracking</button>
        <button type="button" disabled={busy} className="min-h-11 text-sm text-blue-700 underline dark:text-blue-300" onClick={create}>Add new Xero Area option</button>
      </div>
      <button type="button" disabled={busy} className="text-sm text-blue-700 underline dark:text-blue-300" onClick={() => history ? setHistory(null) : void action(async () => {
        const result = await supabase.from('instructor_setup_history').select('*').eq('table_name', 'instructor_area_mappings').eq('record_key', userId).order('changed_at', { ascending: false }).limit(30);
        if (result.error) throw result.error; setHistory(result.data || []);
      })}>{history ? 'Hide tracking history' : 'Show tracking history'}</button>
      {history && <div className="space-y-2 text-sm">{!history.length && <p>No tracking changes recorded.</p>}{history.map(row => <p key={row.id}>{new Date(row.changed_at).toLocaleString()} · {row.old_values?.option_name || 'Not linked'} → {row.new_values?.option_name || 'Not linked'}</p>)}</div>}
    </>}
    {error && <div role="alert" className="text-sm text-red-700">{error}{!mapping && <button type="button" className="ml-2 underline" onClick={() => void load()}>Retry</button>}</div>}
  </section>;
}
