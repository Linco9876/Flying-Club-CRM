import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

const scheduleFields = 'id,start_time,end_time,status,location,booking_kind,private_aircraft_registration,student_id,instructor_id,aircraft:aircraft_id(registration),student:student_id(name),instructor:instructor_id(name),supervisor:supervising_instructor_id(name)';

type RelatedName = { name: string };
type ScheduleRow = {
  id: string;
  start_time: string;
  end_time: string;
  status: string;
  location?: string;
  booking_kind?: string;
  student_id?: string;
  instructor_id?: string;
  private_aircraft_registration?: string;
  aircraft?: { registration: string } | null;
  instructor?: RelatedName | null;
  student?: RelatedName | null;
  supervisor?: RelatedName | null;
};

const toHomeBooking = (row: ScheduleRow, userId: string) => ({
  id: row.id,
  startTime: new Date(row.start_time),
  endTime: new Date(row.end_time),
  status: row.status,
  location: row.location,
  aircraftRegistration: row.booking_kind === 'ground' ? 'Ground session' : row.private_aircraft_registration || row.aircraft?.registration || 'Aircraft booking',
  instructorName: row.instructor_id === userId ? row.student?.name : row.instructor?.name,
  participantLabel: row.instructor_id === userId ? 'Student' : 'Instructor',
  supervisorName: row.supervisor?.name,
  isGround: row.booking_kind === 'ground',
});

export type HomeBooking = ReturnType<typeof toHomeBooking>;

export function useHomeSchedule(userId?: string, enabled = true) {
  const [schedule, setSchedule] = useState<{
    owner?: string;
    nextBooking?: HomeBooking;
    pendingBookings: HomeBooking[];
    recentBookingsToday: HomeBooking[];
  }>({ pendingBookings: [], recentBookingsToday: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef<AbortController>();
  const reload = useCallback(async () => {
    if (!userId || !enabled) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(false);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const own = () => supabase.from('bookings').select(scheduleFields)
      .or(`student_id.eq.${userId},instructor_id.eq.${userId},supervising_instructor_id.eq.${userId}`)
      .is('deleted_at', null).not('status', 'in', '("cancelled","no-show")')
      .order('start_time').abortSignal(controller.signal);
    const started = performance.now();
    try {
      const [next, todayRows, pending] = await Promise.all([
        own().gte('start_time', now.toISOString()).limit(1),
        own().gte('start_time', today.toISOString()).lt('start_time', tomorrow.toISOString()).limit(5),
        own().eq('student_id', userId).eq('status', 'pending_approval').gte('end_time', now.toISOString()).limit(3),
      ]);
      if (controller.signal.aborted) return;
      setError(Boolean(next.error || todayRows.error || pending.error));
      const nextRow = next.data?.[0] as unknown as ScheduleRow | undefined;
      setSchedule(previous => ({
        owner: userId,
        nextBooking: next.error && previous.owner === userId ? previous.nextBooking
          : nextRow ? toHomeBooking(nextRow, userId) : undefined,
        pendingBookings: pending.error && previous.owner === userId ? previous.pendingBookings
          : ((pending.data || []) as unknown as ScheduleRow[]).map(row => toHomeBooking(row, userId)),
        recentBookingsToday: todayRows.error && previous.owner === userId ? previous.recentBookingsToday
          : ((todayRows.data || []) as unknown as ScheduleRow[]).map(row => toHomeBooking(row, userId)),
      }));
      performance.measure('bfc.home.schedule', { start: started, end: performance.now() });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [enabled, userId]);

  useEffect(() => {
    void reload();
    const refresh = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      request.current?.abort();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [reload]);

  const stats = schedule.owner === userId ? schedule : { nextBooking: undefined, pendingBookings: [], recentBookingsToday: [] };
  return { stats, loading: enabled && loading, error, reload };
}
