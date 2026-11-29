import React, { useEffect, useState } from 'react';
import { normaliseSafetyOccurrenceTimestamp } from '../../utils/safetyReportDateTime';
import { scholarshipApi, scholarshipLocalInput, scholarshipTime, type ScholarshipData, type ScholarshipSlot } from './scholarshipApi';

type Props = { bookingId: string; cancel: boolean; onClose: () => void; onSaved: () => void };
export default function ScholarshipCalendarEditor({ bookingId, cancel, onClose, onSaved }: Props) {
  const [data, setData] = useState<ScholarshipData>();
  const [slot, setSlot] = useState<ScholarshipSlot>();
  const [name, setName] = useState('');
  const [localStart, setLocalStart] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    scholarshipApi<ScholarshipData>('admin', { booking_id: bookingId }).then(result => {
      if (!active) return;
      const applicant = result.registrations.find(r => r.status === 'confirmed' && [r.ground_booking_id,r.flight_booking_id].includes(bookingId));
      const current = result.slots.find(s => s.id === applicant?.slot_id);
      if (!current || !applicant) throw new Error('The interview is no longer booked.');
      setData(result); setSlot(current); setName(applicant.name); setLocalStart(scholarshipLocalInput(current.start_time));
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [bookingId]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!slot || busy) return;
    setBusy(true); setError('');
    try {
      await scholarshipApi(cancel ? 'calendar-cancel' : 'calendar-edit', {
        booking_id: bookingId, year: data?.year, expected_revision: slot.updated_at,
        start_time: normaliseSafetyOccurrenceTimestamp(localStart, 'Australia/Sydney'),
        ground_instructor_id: slot.ground_instructor_id, flight_instructor_id: slot.flight_instructor_id, aircraft_id: slot.aircraft_id,
      });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the interview.'); }
    finally { setBusy(false); }
  };
  const field = 'mt-1 block w-full rounded border p-2 dark:bg-gray-800';
  let start: string | undefined;
  try { start = normaliseSafetyOccurrenceTimestamp(localStart, 'Australia/Sydney'); } catch { /* Date is incomplete while typing. */ }
  return <div className="fixed inset-0 z-[100] grid place-items-center overflow-auto bg-black/50 p-4">
    <form role="dialog" aria-modal="true" aria-labelledby="paired-interview-title" onSubmit={save} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 text-gray-900 shadow-lg dark:bg-gray-900 dark:text-gray-100">
      <h2 id="paired-interview-title" className="text-xl font-semibold">{cancel ? 'Cancel' : 'Edit'} scholarship interview</h2>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {data && slot ? <>
        <p>{data.year} scholarship · {name}</p>
        {cancel ? <p>This will cancel both sessions and email the applicant.</p> : <>
          <label className="block">Ground start (Bendigo time)<input autoFocus required type="datetime-local" className={field} value={localStart} onChange={e => setLocalStart(e.target.value)} /></label>
          {start && <p>Ground {scholarshipTime(start)} – {scholarshipTime(start,45)} · Flight {scholarshipTime(start,45)} – {scholarshipTime(start,105)}</p>}
          {(['ground_instructor_id','flight_instructor_id','aircraft_id'] as const).map((key,i) =>
            <label className="block" key={key}>{['Ground instructor','Flight instructor','Aircraft'][i]}
              <select required className={field} value={slot[key]} onChange={e => setSlot({...slot,[key]:e.target.value})}>
                {data[key==='aircraft_id'?'aircraft':'instructors'].map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select></label>)}
        </>}
      </> : !error && <p role="status">Loading interview…</p>}
      <div className="flex justify-end gap-3"><button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={onClose}>Close</button>
        <button disabled={busy || !slot || data?.settings.state==='archived'} className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">{busy ? 'Saving…' : cancel ? 'Cancel both sessions' : 'Save interview'}</button></div>
    </form>
  </div>;
}
