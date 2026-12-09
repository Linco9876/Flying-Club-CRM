import { PhoneLink } from '../common/PhoneNumber';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Copy, Plus, Settings, CalendarDays, Users, Mail } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { normaliseSafetyOccurrenceTimestamp } from '../../utils/safetyReportDateTime';
import { scholarshipApi, scholarshipDate, scholarshipTime, scholarshipLocalInput, type ScholarshipData, type ScholarshipSettings, type ScholarshipSlot, type ScholarshipRegistration } from './scholarshipApi';

import ScholarshipEmailActivity from './ScholarshipEmailActivity';
import ScholarshipProgramAdmin from './ScholarshipProgramAdmin';

const field = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white p-2.5 text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100';
const button = 'rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700';
const emptySlot = { id: '', start_time: '', ground_instructor_id: '', flight_instructor_id: '', aircraft_id: '', enabled: true };
export default function ScholarshipAdminPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.roles?.includes('admin');
  const [data, setData] = useState<ScholarshipData | null>(null);
  const [settings, setSettings] = useState<ScholarshipSettings | null>(null);
  const [tab, setTab] = useState<'slots' | 'applicants' | 'settings' | 'journey' | 'emails'>('slots');
  const [edit, setEdit] = useState<typeof emptySlot | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState<{ registration: ScholarshipRegistration; action: 'cancel' | 'reschedule' } | null>(null);
  const [destination, setDestination] = useState('');
  const [year, setYear] = useState<number>();
  const [newYear, setNewYear] = useState('');
  const [dayMode, setDayMode] = useState(false);
  const [times, setTimes] = useState('');
  const sequence = useRef(0);
  const archived = data?.settings.state === 'archived';
  const link = `${window.location.origin}/scholarship`;
  const load = useCallback(async () => {
    const request = ++sequence.current;
    try { const result = await scholarshipApi<ScholarshipData>('admin', { year }); if (request !== sequence.current) return; setData(result); setSettings(result.settings); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load scholarship administration.'); }
  }, [year]);
  useEffect(() => { setData(null); setEdit(null); setChange(null); setError(''); setNotice(''); if (isAdmin) void load(); return () => { sequence.current++; }; }, [isAdmin, load]);
  useEffect(() => {
    if (!isAdmin || edit || change || busy || (tab === 'settings' || tab === 'journey' || tab === 'emails')) return;
    const refresh = () => { if (!document.hidden) void load(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [isAdmin, edit, change, busy, tab, load]);
  const mutate = async (action: string, payload: object) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await scholarshipApi<{ problem?: string; problems?: unknown[] }>(action, { year: data?.year, ...payload });
      setEdit(null); setChange(null); if (action === 'create-round') { setNewYear(''); setYear(Number(newYear)); } else await load();
      if (action === 'add-day') setNotice(result.problems?.length ? `Interview day saved. ${result.problems.length} slots have conflicts shown below.` : 'Interview day saved.');
      if (result.problem) setNotice(`Slot saved. It will stay hidden from applicants until this is resolved: ${result.problem}`);
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save.'); return false; }
    finally { setBusy(false); }
  };
  const saveSlot = async (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return;
    try {
      if (dayMode) {
        const starts = times.trim().split(/[\s,]+/).map(time => {
          if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Use 24-hour start times, for example 09:45, 13:15.');
          return normaliseSafetyOccurrenceTimestamp(edit.start_time + 'T' + time.padStart(5, '0'), 'Australia/Sydney');
        });
        if (new Set(starts).size !== starts.length) throw new Error('Each start time must be different.');
        await mutate('add-day', { ...edit, starts }); return;
      }
      await mutate('save-slot', { ...edit, start_time: normaliseSafetyOccurrenceTimestamp(edit.start_time, 'Australia/Sydney') }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Choose a valid interview time.'); }
  };
  const startEditor = (day: boolean) => {
    setDayMode(day); setTimes(''); setEdit({ ...emptySlot, ground_instructor_id: settings?.default_ground || '', flight_instructor_id: settings?.default_flight || '', aircraft_id: settings?.default_aircraft || '' });
  };
  const resourceName = (type: 'instructors' | 'aircraft', id: string) => data?.[type].find(x => x.id === id)?.name || 'Unavailable resource';
  const label = (s: ScholarshipSlot) => `${scholarshipDate(s.start_time)} · ${scholarshipTime(s.start_time)} – ${scholarshipTime(s.start_time, 105)}`;
  if (!isAdmin) return <div className="p-8">Administrator access is required.</div>;
  return <div className="mx-auto max-w-6xl space-y-6 p-4 text-gray-900 sm:p-6 dark:text-gray-100">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-bold">Bendigo Flying Club Scholarship</h1><p className="mt-2 text-gray-600 dark:text-gray-400">Manage interview times, applicants and this page’s settings.</p></div><a className={`${button} flex items-center gap-2`} href={link} target="_blank" rel="noreferrer"><ExternalLink size={16} />Open public page</a></header>
    {data && <div className="flex flex-wrap items-end gap-3">
      <label>Scholarship round<select className={field} value={data.year} disabled={busy} onChange={e => setYear(Number(e.target.value))}>{data.rounds.map(r => <option key={r.year} value={r.year}>{r.year} Scholarship · {r.state}</option>)}</select></label>
      {!newYear ? <button className={button} onClick={() => setNewYear(String(Math.max(...data.rounds.map(r => r.year)) + 1))}>Create new year</button> : <form className="flex items-end gap-2" onSubmit={e => { e.preventDefault(); void mutate('create-round', { year: Number(newYear), copy_year: data.year }); }}>
        <label>New year<input required type="number" min="2000" max="2200" className={field} value={newYear} onChange={e => setNewYear(e.target.value)} /></label>
        <button disabled={busy} className={button}>Copy {data.year} settings into draft</button><button type="button" className={button} onClick={() => setNewYear('')}>Cancel</button>
      </form>}
      <a className={button} href={link + '?year=' + data.year + '&preview=1'} target="_blank" rel="noreferrer">Test candidate dates · {data.year}</a>
    </div>}
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"><span className={`rounded-full px-3 py-1 text-xs font-semibold ${data?.settings.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{data?.settings.state || 'Loading'}</span><a href={link} target="_blank" rel="noreferrer" className="min-w-0 break-all text-sm text-blue-600 dark:text-blue-400">{link}</a><button className={`${button} ml-auto flex items-center gap-2`} onClick={async () => { try { await navigator.clipboard.writeText(link); setNotice('Link copied.'); } catch { setError('Copy the link shown above.'); } }}><Copy size={15} />Copy link</button></div>
    <nav aria-label="Scholarship administration" className="flex flex-wrap gap-2 border-b border-gray-200 pb-3 dark:border-gray-700">{([['journey', Users, 'Scholarship process'], ['emails', Mail, 'Email activity'], ['slots', CalendarDays, 'Interview slots'], ['applicants', Users, 'Interview bookings'], ['settings', Settings, 'Round settings']] as const).map(([id, Icon, title]) => <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm ${tab === id ? 'bg-blue-700 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-800'}`}><Icon size={16} />{title}</button>)}</nav>
    {error && <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">{error}</div>}{notice && <div role="status" className="rounded-lg bg-blue-50 p-4 text-blue-900">{notice}</div>}
    {!data ? <button className={button} onClick={() => void load()}>Load scholarship administration</button> : <>
      {tab === 'emails' && <ScholarshipEmailActivity key={data.year} year={data.year} />}
      {tab === 'journey' && <ScholarshipProgramAdmin key={data.year} year={data.year} archived={archived} />}
      {tab === 'settings' && settings && <form className="max-w-2xl space-y-5 rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800" onSubmit={async e => { e.preventDefault(); if (settings.state === 'archived' && !archived && !window.confirm('Archive this scholarship round? Its records will become read-only.')) return; await mutate('settings', settings); }}>
        <fieldset disabled={archived || busy} className="space-y-4"><h2 className="text-xl font-semibold">{data.year} round settings</h2>
        <label className="block">Round status<select className={field} value={settings.state} onChange={e => setSettings({ ...settings, state: e.target.value as ScholarshipSettings['state'] })}>{['draft','open','closed','archived'].map(state => <option key={state}>{state}</option>)}</select></label>
        {settings.state === 'archived' && !archived && <p>Archiving makes this round read-only.</p>}
        <div className="grid gap-4 sm:grid-cols-2">{(['booking_from','booking_until'] as const).map((key,i) => <label key={key}>{i ? 'Bookings close (inclusive)' : 'Bookings open from'}<input type="date" className={field} value={settings[key] || ''} onChange={e => setSettings({...settings,[key]:e.target.value || null})} /></label>)}</div>
        {(['default_ground','default_flight','default_aircraft'] as const).map((key,i) => <label className="block" key={key}>{['Default ground instructor','Default flight instructor','Default aircraft'][i]}<select className={field} value={settings[key] || ''} onChange={e => setSettings({...settings,[key]:e.target.value || null})}><option value="">Select when adding slots</option>{data[key==='default_aircraft'?'aircraft':'instructors'].map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>)}
        <label className="block">Cancellation and rescheduling email<input type="email" required value={settings.contact_email} className={field} onChange={e => setSettings({ ...settings, contact_email: e.target.value })} /></label>
        <label className="block">Page introduction<textarea rows={4} required maxLength={4000} value={settings.introduction} className={field} onChange={e => setSettings({ ...settings, introduction: e.target.value })} /></label>
        <label className="block">Arrival instructions (included in confirmation emails)<textarea rows={3} required maxLength={2000} value={settings.arrival_information} className={field} onChange={e => setSettings({ ...settings, arrival_information: e.target.value })} /></label>
        <p className="text-sm text-gray-500">Each interview has one applicant, 45 minutes of ground time and a one-hour flight immediately afterwards. All times use Australia/Sydney.</p><button disabled={busy} className="rounded-lg bg-blue-700 px-5 py-2.5 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save round settings'}</button></fieldset>
      </form>}
      {tab === 'slots' && <section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-gray-600 dark:text-gray-400">Resources are booked when an applicant confirms. Conflicting slots are hidden automatically.</p><button className="flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-white" disabled={archived || busy} onClick={() => startEditor(false)}><Plus size={16} />Add time slot</button><button className={button} disabled={archived || busy} onClick={() => startEditor(true)}>Add interview day</button></div>
        {edit && <form onSubmit={saveSlot} className="grid gap-4 rounded-xl border border-blue-200 bg-white p-5 sm:grid-cols-2 dark:border-blue-900 dark:bg-gray-800"><h2 className="font-semibold sm:col-span-2">{dayMode ? 'Add interview day' : edit.id ? 'Edit interview slot' : 'New interview slot'}</h2>
          <label className="sm:col-span-2">Ground session starts (Bendigo time)<input className={field} type={dayMode ? 'date' : 'datetime-local'} required value={edit.start_time} onChange={e => setEdit({ ...edit, start_time: e.target.value })} /></label>
          {dayMode && <div className="space-y-3 sm:col-span-2">
            {data.patterns.length > 0 && <label className="block">Reuse start times from another day<select className={field} defaultValue="" onChange={e => setTimes(e.target.value)}><option value="">Choose a previous day</option>{data.patterns.map(p => <option key={p.round_year + p.day} value={p.times}>{p.round_year} scholarship · {p.day} · {p.times}</option>)}</select></label>}
            <label className="block">Ground start times (24-hour)<input className={field} required placeholder="09:45, 10:45, 13:15" value={times} onChange={e => setTimes(e.target.value)} /></label>
          </div>}
          <label>Ground instructor · 45 minutes<select className={field} required value={edit.ground_instructor_id} onChange={e => setEdit({ ...edit, ground_instructor_id: e.target.value, flight_instructor_id: edit.flight_instructor_id || e.target.value })}><option value="">Select instructor</option>{data.instructors.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Flight instructor · 1 hour<select className={field} required value={edit.flight_instructor_id} onChange={e => setEdit({ ...edit, flight_instructor_id: e.target.value })}><option value="">Select instructor</option>{data.instructors.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Aircraft<select className={field} required value={edit.aircraft_id} onChange={e => setEdit({ ...edit, aircraft_id: e.target.value })}><option value="">Select aircraft</option>{data.aircraft.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label className="flex items-center gap-3"><input type="checkbox" checked={edit.enabled} onChange={e => setEdit({ ...edit, enabled: e.target.checked })} />Offer this slot to applicants</label>
          <div className="flex gap-3 sm:col-span-2"><button disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50">{busy ? 'Saving…' : dayMode ? 'Save interview day' : 'Save time slot'}</button><button type="button" disabled={busy} className={button} onClick={() => setEdit(null)}>Close</button></div>
        </form>}
        {!data.slots.length && <div className="rounded-xl border border-dashed border-gray-300 p-8 text-center">Add your first interview time, assign both instructors and choose the aircraft.</div>}
        {data.slots.map((s,i) => { const applicant = data.registrations.find(r => r.slot_id === s.id && r.status === 'confirmed'); return <React.Fragment key={s.id}>{(!i || scholarshipDate(data.slots[i-1].start_time) !== scholarshipDate(s.start_time)) && <h3 className="pt-3 text-lg font-semibold">{scholarshipDate(s.start_time)}</h3>}<article className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"><div className="flex flex-wrap justify-between gap-4"><div><h3 className="font-semibold">{label(s)}</h3><p className="mt-2 text-sm">Ground: {resourceName('instructors', s.ground_instructor_id)} · {scholarshipTime(s.start_time)} – {scholarshipTime(s.start_time, 45)}</p><p className="mt-1 text-sm">Flight: {resourceName('instructors', s.flight_instructor_id)} · {resourceName('aircraft', s.aircraft_id)} · {scholarshipTime(s.start_time, 45)} – {scholarshipTime(s.start_time, 105)}</p>{applicant ? <p className="mt-3 font-medium text-emerald-700 dark:text-emerald-400">Booked: {applicant.name}</p> : <p className={`mt-3 text-sm ${s.problem ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}`}>{s.problem || (s.enabled ? 'Available' : 'Disabled')}</p>}</div><div className="flex items-start gap-2">{!archived && !applicant && <><button className={button} disabled={busy} onClick={() => { setDayMode(false); setEdit({ ...s, start_time: scholarshipLocalInput(s.start_time) }); }}>Edit</button><button className={button} disabled={busy} onClick={() => void mutate('save-slot', { ...s, enabled: !s.enabled })}>{s.enabled ? 'Disable' : 'Enable'}</button>{!data.registrations.some(r => r.slot_id === s.id) && <button className={button} disabled={busy} onClick={() => void mutate('delete-slot', { id: s.id })}>Remove</button>}</>}</div></div></article></React.Fragment>; })}
      </section>}
      {tab === 'applicants' && <section className="space-y-4"><h2 className="text-xl font-semibold">Applicants ({data.registrations.filter(r => r.status === 'confirmed').length} booked)</h2>{!data.registrations.length && <p>No applicants have booked yet.</p>}
        {change && <form className="space-y-4 rounded-xl border border-amber-300 bg-white p-5 dark:bg-gray-800" onSubmit={async e => { e.preventDefault(); await mutate(change.action, { id: change.registration.id, slot_id: destination }); }}><h3 className="font-semibold">{change.action === 'cancel' ? 'Cancel' : 'Reschedule'} {change.registration.name}’s interview</h3><p>Both the ground session and flight will be {change.action === 'cancel' ? 'cancelled' : 'moved together'}. The applicant will receive an email.</p>{change.action === 'reschedule' && <label className="block">New interview slot<select required className={field} value={destination} onChange={e => setDestination(e.target.value)}><option value="">Choose a time</option>{data.slots.filter(s => !s.problem && s.id !== change.registration.slot_id && !data.registrations.some(r => r.slot_id === s.id && r.status === 'confirmed')).map(s => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></label>}<div className="flex gap-3"><button disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50">{busy ? 'Saving…' : change.action === 'cancel' ? 'Cancel both sessions' : 'Confirm reschedule'}</button><button className={button} type="button" disabled={busy} onClick={() => setChange(null)}>Keep current booking</button></div></form>}
        {data.registrations.map(r => { const s = data.slots.find(x => x.id === r.slot_id); const delivery = data.emails.find(x => x.registration_id === r.id); return <article key={r.id} className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"><div className="flex flex-wrap justify-between gap-4"><div><h3 className="font-semibold">{r.name} <span className="ml-2 text-xs font-normal">{r.status}</span></h3><p className="mt-2 text-sm"><a className="underline" href={`mailto:${r.email}`}>{r.email}</a> · <PhoneLink value={r.phone} /></p>{s && <p className="mt-2 text-sm">{label(s)}</p>}<p className="mt-2 text-sm text-gray-500">Email: {delivery?.status || 'Pending'}{delivery?.last_error ? ` — ${delivery.last_error}` : ''}</p></div><div className="flex flex-wrap items-start gap-2">{!archived && r.status === 'confirmed' && <><button className={button} disabled={busy} onClick={() => { setChange({ registration: r, action: 'reschedule' }); setDestination(''); }}>Reschedule</button><button className={button} disabled={busy} onClick={() => setChange({ registration: r, action: 'cancel' })}>Cancel interview</button></>}{!archived && delivery?.status === 'failed' && <button className={button} disabled={busy} onClick={() => void mutate('retry-email', { id: delivery.id })}>Retry email</button>}</div></div></article>; })}
      </section>}
    </>}
  </div>;
}
