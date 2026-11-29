import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getBookingCalendarRoute } from '../../utils/notificationDestination';
import { supabase } from '../../lib/supabase';
import { loadRecordPages } from '../../utils/trainingRecordQueries';
import { normaliseSafetyOccurrenceTimestamp } from '../../utils/safetyReportDateTime';

type StudentBooking = {
  id: string;
  start_time: string;
  end_time: string;
  status: string;
  booking_kind: string;
  flight_logged: boolean;
  ground_session_logged: boolean;
  private_aircraft_registration: string | null;
  aircraft: { registration: string } | null;
  instructor: { name: string } | null;
};

const clubZone = 'Australia/Sydney';
const dateLabel = new Intl.DateTimeFormat('en-AU', {
  timeZone: clubZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});
const timeLabel = new Intl.DateTimeFormat('en-AU', {
  timeZone: clubZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function StudentBookingsPanel({ studentId }: { studentId: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState<StudentBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const range = Boolean(from || to);
  const invalid = Boolean(from && to && from > to);

  useEffect(() => {
    let current = true;
    setRows([]);
    setFailed(false);
    setLoading(!invalid);
    if (invalid) return;
    async function fetchBookings() {
      try {
        const since = from ? normaliseSafetyOccurrenceTimestamp(from + 'T00:00', clubZone)
          : to ? undefined : new Date().toISOString();
        // Use the next local midnight so the end date includes the whole club day, even across DST.
        const nextDay = to ? new Date(Date.parse(to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) : '';
        const until = nextDay ? normaliseSafetyOccurrenceTimestamp(nextDay + 'T00:00', clubZone) : undefined;
        const data = await loadRecordPages<StudentBooking>((first, last) => {
          let query = supabase.from('bookings')
            .select('id,start_time,end_time,status,booking_kind,flight_logged,ground_session_logged,private_aircraft_registration,aircraft:aircraft_id(registration),instructor:instructor_id(name)')
            .eq('student_id', studentId).or('deleted_at.is.null,status.in.(cancelled,no-show)');
          if (since) query = query.gte('start_time', since);
          if (until) query = query.lt('start_time', until);
          return query.order('start_time').order('id').range(first, last).returns<StudentBooking[]>();
        });
        if (current) setRows(data);
      } catch {
        if (current) setFailed(true);
      } finally {
        if (current) setLoading(false);
      }
    }
    void fetchBookings();
    return () => { current = false; };
  }, [studentId, from, to, invalid, retry]);

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-900" aria-label="Student bookings">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-semibold">{range ? 'Bookings by date' : 'Upcoming bookings'}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium">From<input type="date" value={from} onChange={e => setFrom(e.target.value)} className="mt-1 block rounded border px-2 py-1.5" /></label>
          <label className="text-xs font-medium">To<input type="date" value={to} onChange={e => setTo(e.target.value)} className="mt-1 block rounded border px-2 py-1.5" /></label>
          {range && <button type="button" onClick={() => { setFrom(''); setTo(''); }} className="rounded border px-2 py-1.5 text-sm">Show upcoming</button>}
        </div>
      </div>
      {invalid ? <p role="alert" className="mt-4 text-sm">Choose an end date on or after the start date.</p>
        : loading ? <p role="status" className="mt-4 text-sm">Loading bookings…</p>
        : failed ? <div className="mt-4 text-sm" role="alert">Couldn’t load bookings. <button onClick={() => setRetry(r => r + 1)} className="underline">Try again</button></div>
        : rows.length === 0 ? <p className="mt-4 text-sm">{range ? 'No bookings in this date range.' : 'No upcoming bookings.'}</p>
        : <div className="mt-4 max-h-96 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead><tr>{['Date and time', 'Booking', 'Instructor', 'Status'].map(title => <th key={title} className="border-b px-2 py-2">{title}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.id} className="relative hover:bg-blue-50 focus-within:bg-blue-50 dark:hover:bg-gray-800 dark:focus-within:bg-gray-800">
              <td className="border-b px-2 py-2">
                <Link to={getBookingCalendarRoute(row.id)} className="inline-block rounded py-1 text-blue-700 underline underline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300">
                  <span className="sr-only">Open calendar booking for </span>{dateLabel.format(new Date(row.start_time))}<br />{timeLabel.format(new Date(row.start_time))}–{timeLabel.format(new Date(row.end_time))}
                </Link>
              </td>
              <td className="border-b px-2 py-2">{row.booking_kind === 'ground' ? 'Ground session' : row.aircraft?.registration || row.private_aircraft_registration || 'Flight'}</td>
              <td className="border-b px-2 py-2">{row.instructor?.name || '—'}</td>
              <td className="border-b px-2 py-2 capitalize">{row.status.replaceAll('_', ' ')}{(row.flight_logged || row.ground_session_logged) && ' · Logged'}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
  );
}
