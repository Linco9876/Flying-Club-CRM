import { useState, useEffect } from 'react';
import { addDays, startOfDay } from 'date-fns';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { reportDateBounds, type ReportDateRange } from '../utils/reportDateRanges';
import { loadPagedQuery } from '../utils/trainingRecordQueries';

export interface ReportFlightLog {
  id: string;
  booking_id?: string;
  aircraft_id: string;
  student_id: string;
  instructor_id?: string;
  start_time: string;
  end_time: string;
  flight_duration: number;
  dual_time: number;
  solo_time: number;
  landings?: number;
  takeoffs?: number;
  payment_type?: string;
}

export interface ReportBooking {
  id: string;
  student_id: string;
  instructor_id?: string;
  aircraft_id: string;
  start_time: string;
  end_time: string;
  status: string;
  flight_logged: boolean;
  booking_kind: 'flight' | 'ground';
}

export interface ReportUser {
  id: string;
  name: string;
  email: string;
  role: string;
  roles: string[];
}

export interface ReportAircraft {
  id: string;
  registration: string;
  make: string;
  model: string;
  status: string;
  total_hours: number;
}

type ReportView = 'overview' | 'statistics' | 'duty';

const emptyDirectory = { users: [] as ReportUser[], aircraft: [] as ReportAircraft[] };
const emptyActivity = {
  flightLogs: [] as ReportFlightLog[],
  bookings: [] as ReportBooking[],
  pendingBookings: 0,
  unloggedPastBookings: 0,
};
const bookingFields = 'id,student_id,instructor_id,aircraft_id,start_time,end_time,status,flight_logged,booking_kind';
const logFields = 'id,booking_id,aircraft_id,student_id,instructor_id,start_time,end_time,flight_duration,dual_time,solo_time,landings,takeoffs,payment_type';

async function loadDirectory(view: ReportView, signal: AbortSignal) {
  const [users, roles, aircraft] = await Promise.all([
    loadPagedQuery<Pick<ReportUser, 'id' | 'name' | 'email' | 'role'>>((from, to) => supabase
      .from('users').select('id,name,email,role').order('name').order('id').range(from, to).abortSignal(signal)),
    loadPagedQuery<{ user_id: string; role: string }>((from, to) => supabase.from('user_roles')
      .select('user_id,role').order('user_id').order('role').range(from, to).abortSignal(signal)),
    view === 'duty' ? { data: [], error: null } : loadPagedQuery<ReportAircraft>((from, to) => supabase
      .from('aircraft').select('id,registration,make,model,status,total_hours').order('registration').order('id')
      .range(from, to).abortSignal(signal)),
  ]);

  const error = users.error || roles.error || aircraft.error;
  if (error) throw error;
  const rolesMap = new Map<string, string[]>();
  for (const role of roles.data ?? []) {
    const assigned = rolesMap.get(role.user_id) ?? [];
    assigned.push(role.role);
    rolesMap.set(role.user_id, assigned);
  }

  return {
    users: (users.data ?? []).map(user => ({ ...user, roles: rolesMap.get(user.id) || [user.role] })),
    aircraft: (aircraft.data ?? []).map(item => ({ ...item, total_hours: Number(item.total_hours ?? 0) })),
  };
}

async function loadActivity(view: ReportView, dates: ReportDateRange, signal: AbortSignal) {
  const now = new Date();
  const today = startOfDay(now);
  const bounds = reportDateBounds(dates);
  const logStart = view === 'overview' ? addDays(today, -29).toISOString() : bounds.start;
  const logEnd = view === 'overview' ? addDays(today, 1).toISOString() : bounds.end;
  const bookingStart = view === 'overview' ? today.toISOString() : bounds.start;
  const bookingEnd = view === 'overview' ? addDays(today, 7).toISOString() : bounds.end;
  const bookingCount = () => supabase.from('bookings').select('id', { count: 'exact', head: true })
    .is('deleted_at', null).abortSignal(signal);

  const [logs, bookings, pending, unlogged] = await Promise.all([
    loadPagedQuery<ReportFlightLog>((from, to) => {
      const query = supabase.from('flight_logs').select(logFields);
      if (logStart) query.gte('start_time', logStart);
      if (logEnd) query.lt('start_time', logEnd);
      return query.order('start_time', { ascending: false }).order('id').range(from, to).abortSignal(signal);
    }),
    loadPagedQuery<ReportBooking>((from, to) => {
      const query = supabase.from('bookings').select(bookingFields).is('deleted_at', null);
      if (bookingStart) query.gte('start_time', bookingStart);
      if (bookingEnd) query.lt('start_time', bookingEnd);
      return query.order('start_time', { ascending: false }).order('id').range(from, to).abortSignal(signal);
    }),
    view === 'overview' ? bookingCount().eq('status', 'pending_approval') : { count: 0, error: null },
    view === 'overview' ? bookingCount().eq('booking_kind', 'flight').neq('status', 'cancelled')
      .not('flight_logged', 'is', true).lt('end_time', now.toISOString()) : { count: 0, error: null },
  ]);

  const error = logs.error || bookings.error || pending.error || unlogged.error;
  if (error) throw error;
  return {
    flightLogs: logs.data ?? [],
    bookings: bookings.data ?? [],
    pendingBookings: pending.count ?? 0,
    unloggedPastBookings: unlogged.count ?? 0,
  };
}

export function useReportsData(view: ReportView, { start = '', end = '' }: Partial<ReportDateRange> = {}) {
  const { user } = useAuth();
  const [revision, setRevision] = useState(0);
  const directoryKey = `${user?.id ?? ''}:${view}:${revision}`;
  const activityKey = `${directoryKey}:${start}:${end}`;
  const [directory, setDirectory] = useState<{ key: string; data?: typeof emptyDirectory; error?: string }>();
  const [activity, setActivity] = useState<{ key: string; data?: typeof emptyActivity; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    void loadDirectory(view, controller.signal).then(data => {
      if (!controller.signal.aborted) setDirectory({ key: directoryKey, data });
    }).catch(() => {
      if (!controller.signal.aborted) setDirectory({ key: directoryKey, error: 'The report directory could not be loaded.' });
    });
    return () => controller.abort();
  }, [directoryKey, view]);

  useEffect(() => {
    if (view === 'duty') return;
    const controller = new AbortController();
    void loadActivity(view, { start, end }, controller.signal).then(data => {
      if (!controller.signal.aborted) setActivity({ key: activityKey, data });
    }).catch(error => {
      if (!controller.signal.aborted) setActivity({
        key: activityKey,
        error: error instanceof RangeError ? error.message : 'The report activity could not be loaded.',
      });
    });
    return () => controller.abort();
  }, [activityKey, end, start, view]);

  const currentDirectory = directory?.key === directoryKey ? directory : undefined;
  const currentActivity = activity?.key === activityKey ? activity : undefined;
  const error = currentDirectory?.error || currentActivity?.error || null;
  return {
    ...(currentDirectory?.data ?? emptyDirectory),
    ...(currentActivity?.data ?? emptyActivity),
    loading: !error && (!currentDirectory || (view !== 'duty' && !currentActivity)),
    error,
    refetch: () => setRevision(previous => previous + 1),
  };
}
