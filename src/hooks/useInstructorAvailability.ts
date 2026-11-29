import { loadRecurrenceLimit } from '../lib/recurrenceLimits';
import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { hasAnyRole } from '../utils/rbac';
import {
  doesTemporaryDowntimeOverlapBooking,
  type TemporaryDowntimeDraft,
} from '../utils/calendarDowntime';
import { useLatestEffect } from './useLatestEffect';

const AVAILABILITY_UPDATED_EVENT = 'instructor-availability-updated';

const normalizeTime = (time?: string | null) => time ? time.slice(0, 5) : undefined;

type AvailabilityErrorLike = {
  code?: unknown;
  details?: unknown;
  hint?: unknown;
  message?: unknown;
};

const availabilityMutationErrorMessage = (
  action: 'add' | 'update' | 'delete',
  error: unknown
) => {
  const databaseError = error && typeof error === 'object' ? error as AvailabilityErrorLike : null;
  const message = error instanceof Error
    ? error.message.trim()
    : typeof databaseError?.message === 'string'
      ? databaseError.message.trim()
      : '';
  const details = typeof databaseError?.details === 'string' ? databaseError.details.trim() : '';
  const hint = typeof databaseError?.hint === 'string' ? databaseError.hint.trim() : '';
  const code = typeof databaseError?.code === 'string' ? databaseError.code : '';
  const diagnostic = [message, details, hint].filter(Boolean).join(' ');

  if (/updated_at|schema cache|column .* does not exist/i.test(diagnostic)) {
    return 'Absence editing is not available in the database yet. Refresh after the database update, then retry.';
  }
  if (code === '42501' || /row-level security|permission denied|not authorized|not authorised/i.test(diagnostic)) {
    return 'You do not have permission to change this instructor absence.';
  }
  if (/failed to fetch|network|connection|offline/i.test(diagnostic)) {
    return `The absence could not be ${action === 'add' ? 'added' : action === 'update' ? 'updated' : 'deleted'} because the portal lost its connection. Check your connection and retry.`;
  }
  if (code === '23514' || /check constraint|end date|end time/i.test(diagnostic)) {
    return 'The absence dates or times are invalid. Check the start and end values, then retry.';
  }
  if (message) return message;
  return `The absence could not be ${action === 'add' ? 'added' : action === 'update' ? 'updated' : 'deleted'}. Refresh and retry.`;
};

let weeklySchedulesCache: WeeklySchedule[] | null = null;
let absencesCache: Absence[] | null = null;
let scheduleChangesCache: ScheduleChange[] | null = null;

export interface WeeklySchedule {
  id: string;
  userId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  afternoonStartTime?: string;
  afternoonEndTime?: string;
  isAvailable: boolean;
  locationId?: string;
  supervisionLocationIds: string[];
}

export interface Absence {
  id: string;
  userId: string;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  reason?: string;
  availableForSupervision?: boolean;
}

export interface ScheduleChange {
  id: string;
  userId: string;
  effectiveFrom: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  afternoonStartTime?: string;
  afternoonEndTime?: string;
  isAvailable: boolean;
  locationId?: string;
  supervisionLocationIds: string[];
}

const mapWeeklyScheduleRow = (s: any): WeeklySchedule => ({
  id: s.id,
  userId: s.user_id || s.instructor_id,
  dayOfWeek: s.day_of_week,
  startTime: normalizeTime(s.start_time) || '09:00',
  endTime: normalizeTime(s.end_time) || '17:00',
  afternoonStartTime: normalizeTime(s.afternoon_start_time || s.start_time_2),
  afternoonEndTime: normalizeTime(s.afternoon_end_time || s.end_time_2),
  isAvailable: s.is_available,
  locationId: s.location_id || undefined,
  supervisionLocationIds: Array.isArray(s.supervision_location_ids) ? s.supervision_location_ids : [],
});

const mapAbsenceRow = (a: any): Absence => ({
  id: a.id,
  userId: a.user_id || a.instructor_id,
  startDate: a.start_date,
  endDate: a.end_date,
  startTime: normalizeTime(a.start_time),
  endTime: normalizeTime(a.end_time),
  availableForSupervision: a.available_for_supervision === true,
  reason: a.reason
});

const mapScheduleChangeRow = (c: any): ScheduleChange => ({
  id: c.id,
  userId: c.user_id || c.instructor_id,
  effectiveFrom: c.effective_from || c.change_date,
  dayOfWeek: c.day_of_week,
  startTime: normalizeTime(c.start_time) || '09:00',
  endTime: normalizeTime(c.end_time) || '17:00',
  afternoonStartTime: normalizeTime(c.afternoon_start_time || c.start_time_2),
  afternoonEndTime: normalizeTime(c.afternoon_end_time || c.end_time_2),
  isAvailable: c.is_available,
  locationId: c.location_id || undefined,
  supervisionLocationIds: Array.isArray(c.supervision_location_ids) ? c.supervision_location_ids : [],
});

export const useInstructorAvailability = (instructorId?: string) => {
  const { user } = useAuth();
  const [weeklySchedules, setWeeklySchedules] = useState<WeeklySchedule[]>(() => weeklySchedulesCache || []);
  const [absences, setAbsences] = useState<Absence[]>(() => absencesCache || []);
  const [scheduleChanges, setScheduleChanges] = useState<ScheduleChange[]>(() => scheduleChangesCache || []);
  const [loading, setLoading] = useState(() => !weeklySchedulesCache || !absencesCache || !scheduleChangesCache);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = hasAnyRole(user, ['admin']);
  const canManageAbsenceFor = (targetUserId?: string | null) =>
    Boolean(targetUserId && user?.id && (isAdmin || targetUserId === user.id));

  const requireAbsencePermission = (targetUserId?: string | null) => {
    if (canManageAbsenceFor(targetUserId)) return;
    const message = isAdmin
      ? 'Select an instructor before saving the absence'
      : 'Instructors can only manage temporary absences for themselves';
    throw new Error(message);
  };

  const confirmSupervisionImpact = async (
    targetUserId: string,
    context: string,
    downtimePeriods?: (Pick<TemporaryDowntimeDraft, 'startDate' | 'endDate' | 'startTime' | 'endTime'> & { availableForSupervision?: boolean })[],
  ) => {
    if (downtimePeriods?.length && downtimePeriods.every(period => period.availableForSupervision)) return;
    const { data, error } = await supabase
      .from('bookings')
      .select('id,start_time,end_time')
      .eq('supervising_instructor_id', targetUserId)
      .in('supervision_status', ['assigned', 'acknowledged'])
      .gte('end_time', new Date().toISOString());
    if (error || !data?.length) return;

    const affectedBookings = downtimePeriods?.length
      ? data.filter(booking => downtimePeriods.some(period =>
        !period.availableForSupervision && doesTemporaryDowntimeOverlapBooking(period, {
          startTime: booking.start_time,
          endTime: booking.end_time,
        })
      ))
      : data;
    if (affectedBookings.length === 0) return;

    const confirmed = window.confirm(`${context} overlaps ${affectedBookings.length} upcoming supervised ${affectedBookings.length === 1 ? 'booking' : 'bookings'}. The system will attempt reassignment; any booking without replacement coverage will return to pending supervision. Continue?`);
    if (!confirmed) throw new Error('Availability change cancelled');
  };

  const getAbsence = async (id: string) => {
    const existing = absences.find(item => item.id === id);
    if (existing) return existing;

    const { data, error } = await supabase
      .from('instructor_absences')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data ? mapAbsenceRow(data) : undefined;
  };

  const getAbsenceOwner = async (id: string) => {
    const existing = await getAbsence(id);
    return existing?.userId;
  };

  const notifyAvailabilityUpdated = () => {
    window.dispatchEvent(new Event(AVAILABILITY_UPDATED_EVENT));
  };

  const removeWeeklyScheduleFromState = (id: string) => {
    setWeeklySchedules(prev => {
      const next = prev.filter(schedule => schedule.id !== id);
      if (!instructorId) weeklySchedulesCache = next;
      return next;
    });
  };

  const removeAbsenceFromState = (id: string) => {
    setAbsences(prev => {
      const next = prev.filter(absence => absence.id !== id);
      if (!instructorId) absencesCache = next;
      return next;
    });
  };

  const removeScheduleChangeFromState = (id: string) => {
    setScheduleChanges(prev => {
      const next = prev.filter(change => change.id !== id);
      if (!instructorId) scheduleChangesCache = next;
      return next;
    });
  };

  const fetchWeeklySchedules = async (userId?: string) => {
    try {
      let query = supabase.from('instructor_weekly_schedules').select('*');

      if (userId) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query.order('day_of_week');

      if (error) throw error;

      const schedules = (data || []).map(mapWeeklyScheduleRow);

      if (!userId) {
        weeklySchedulesCache = schedules;
      }
      setWeeklySchedules(schedules);
    } catch (error) {
      console.error('Error fetching weekly schedules:', error);
      setError(error instanceof Error ? error.message : 'Weekly schedules could not be loaded');
      toast.error('Failed to fetch weekly schedules');
      throw error;
    }
  };

  const fetchAbsences = async (userId?: string) => {
    try {
      let query = supabase.from('instructor_absences').select('*');

      if (userId) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query.order('start_date', { ascending: false });

      if (error) throw error;

      const absencesList = (data || []).map(mapAbsenceRow);

      if (!userId) {
        absencesCache = absencesList;
      }
      setAbsences(absencesList);
    } catch (error) {
      console.error('Error fetching absences:', error);
      setError(error instanceof Error ? error.message : 'Instructor absences could not be loaded');
      toast.error('Failed to fetch absences');
      throw error;
    }
  };

  const fetchScheduleChanges = async (userId?: string) => {
    try {
      let query = supabase.from('instructor_schedule_changes').select('*');

      if (userId) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query.order('effective_from', { ascending: false });

      if (error) throw error;

      const changes = (data || []).map(mapScheduleChangeRow);

      if (!userId) {
        scheduleChangesCache = changes;
      }
      setScheduleChanges(changes);
    } catch (error) {
      console.error('Error fetching schedule changes:', error);
      setError(error instanceof Error ? error.message : 'Schedule changes could not be loaded');
      toast.error('Failed to fetch schedule changes');
      throw error;
    }
  };

  const upsertWeeklySchedule = async (schedule: Omit<WeeklySchedule, 'id'>) => {
    try {
      if (!schedule.isAvailable) await confirmSupervisionImpact(schedule.userId, 'This weekly availability change');
      const { error } = await supabase
        .from('instructor_weekly_schedules')
        .upsert({
          user_id: schedule.userId,
          instructor_id: schedule.userId,
          day_of_week: schedule.dayOfWeek,
          start_time: schedule.startTime,
          end_time: schedule.endTime,
          start_time_2: schedule.afternoonStartTime || null,
          end_time_2: schedule.afternoonEndTime || null,
          afternoon_start_time: schedule.afternoonStartTime || null,
          afternoon_end_time: schedule.afternoonEndTime || null,
          location_id: schedule.locationId || null,
          supervision_location_ids: schedule.supervisionLocationIds,
          is_available: schedule.isAvailable,
          updated_at: new Date().toISOString()
        }, {
          onConflict: 'instructor_id,day_of_week'
        });

      if (error) throw error;

      await fetchWeeklySchedules(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Weekly schedule updated');
    } catch (error) {
      console.error('Error updating weekly schedule:', error);
      toast.error('Failed to update weekly schedule');
      throw error;
    }
  };

  const upsertWeeklySchedules = async (schedules: Omit<WeeklySchedule, 'id'>[]) => {
    if (schedules.length === 0) return;

    try {
      const unavailable = schedules.find(schedule => !schedule.isAvailable);
      if (unavailable) await confirmSupervisionImpact(unavailable.userId, 'This weekly availability change');
      const rows = schedules.map(schedule => ({
        user_id: schedule.userId,
        instructor_id: schedule.userId,
        day_of_week: schedule.dayOfWeek,
        start_time: schedule.startTime,
        end_time: schedule.endTime,
        start_time_2: schedule.afternoonStartTime || null,
        end_time_2: schedule.afternoonEndTime || null,
        afternoon_start_time: schedule.afternoonStartTime || null,
        afternoon_end_time: schedule.afternoonEndTime || null,
        location_id: schedule.locationId || null,
        supervision_location_ids: schedule.supervisionLocationIds,
        is_available: schedule.isAvailable,
        updated_at: new Date().toISOString()
      }));

      const { error } = await supabase
        .from('instructor_weekly_schedules')
        .upsert(rows, { onConflict: 'instructor_id,day_of_week' });

      if (error) throw error;

      await fetchWeeklySchedules(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Weekly availability saved');
    } catch (error) {
      console.error('Error updating weekly schedules:', error);
      toast.error('Failed to update weekly availability');
      throw error;
    }
  };

  const deleteWeeklySchedule = async (id: string) => {
    try {
      const { error } = await supabase
        .from('instructor_weekly_schedules')
        .delete()
        .eq('id', id);

      if (error) throw error;

      removeWeeklyScheduleFromState(id);
      await fetchWeeklySchedules(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Schedule deleted');
    } catch (error) {
      console.error('Error deleting schedule:', error);
      toast.error('Failed to delete schedule');
      throw error;
    }
  };

  const addAbsence = async (absence: Omit<Absence, 'id'>) => {
    try {
      requireAbsencePermission(absence.userId);
      await confirmSupervisionImpact(absence.userId, 'This absence', [absence]);

      const { error } = await supabase
        .from('instructor_absences')
        .insert({
          user_id: absence.userId,
          instructor_id: absence.userId,
          start_date: absence.startDate,
          end_date: absence.endDate,
          start_time: absence.startTime || null,
          end_time: absence.endTime || null,
          available_for_supervision: absence.availableForSupervision ?? false,
          reason: absence.reason
        });

      if (error) throw error;

      await fetchAbsences(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Absence added');
    } catch (error) {
      console.error('Error adding absence:', error);
      toast.error(availabilityMutationErrorMessage('add', error), { duration: 8000 });
      throw error;
    }
  };

  const updateAbsenceWithCopies = async (
    id: string,
    absence: Partial<Omit<Absence, 'id' | 'userId'>>,
    copies: Omit<Absence, 'id'>[],
  ) => {
    const copyIds: string[] = [];
    let originalUpdated = false;

    try {
      const maxOccurrences = await loadRecurrenceLimit();
      if (copies.length + 1 > maxOccurrences) throw new Error(`Choose no more than ${maxOccurrences} total occurrences, including the original.`);
      const existingAbsence = await getAbsence(id);
      const ownerId = existingAbsence?.userId;
      requireAbsencePermission(ownerId);
      if (!ownerId) throw new Error('The downtime owner could not be found. Refresh and retry.');
      if (copies.length === 0) throw new Error('Choose a recurrence that creates at least one new downtime period.');
      if (copies.some(copy => copy.userId !== ownerId)) {
        throw new Error('Recurring downtime copies must belong to the same instructor.');
      }

      const updatedAbsence = existingAbsence
        ? { ...existingAbsence, ...absence }
        : absence;
      if (!updatedAbsence.startDate || !updatedAbsence.endDate) {
        throw new Error('The downtime dates could not be found. Refresh and retry.');
      }
      const updatedPeriod = {
        availableForSupervision: updatedAbsence.availableForSupervision,
        startDate: updatedAbsence.startDate,
        endDate: updatedAbsence.endDate,
        startTime: updatedAbsence.startTime,
        endTime: updatedAbsence.endTime,
      };
      await confirmSupervisionImpact(ownerId, 'This recurring absence', [
        updatedPeriod,
        ...copies,
      ]);

      const copyRows = copies.map(copy => {
        const copyId = crypto.randomUUID();
        copyIds.push(copyId);
        return {
          id: copyId,
          user_id: copy.userId,
          instructor_id: copy.userId,
          start_date: copy.startDate,
          end_date: copy.endDate,
          start_time: copy.startTime || null,
          end_time: copy.endTime || null,
          available_for_supervision: copy.availableForSupervision ?? false,
          reason: copy.reason,
        };
      });

      const { error: copyError } = await supabase
        .from('instructor_absences')
        .insert(copyRows);
      if (copyError) throw copyError;

      const updateData: any = { updated_at: new Date().toISOString() };
      if (absence.startDate) updateData.start_date = absence.startDate;
      if (absence.endDate) updateData.end_date = absence.endDate;
      if (absence.startTime !== undefined) updateData.start_time = absence.startTime || null;
      if (absence.endTime !== undefined) updateData.end_time = absence.endTime || null;
      if (absence.reason !== undefined) updateData.reason = absence.reason;
      if (absence.availableForSupervision !== undefined) updateData.available_for_supervision = absence.availableForSupervision;

      const { error: updateError } = await supabase
        .from('instructor_absences')
        .update(updateData)
        .eq('id', id);
      if (updateError) throw updateError;
      originalUpdated = true;

      await fetchAbsences(instructorId);
      notifyAvailabilityUpdated();
      toast.success(`Downtime updated and ${copies.length} recurring ${copies.length === 1 ? 'copy' : 'copies'} added`);
    } catch (error) {
      let reportedError = error;
      if (copyIds.length > 0 && !originalUpdated) {
        const { error: cleanupError } = await supabase
          .from('instructor_absences')
          .delete()
          .in('id', copyIds);
        if (cleanupError) {
          reportedError = new Error('The original downtime could not be updated and some recurring copies may remain. Refresh the calendar before retrying.');
        }
      }

      console.error('Error updating recurring absence:', reportedError);
      toast.error(availabilityMutationErrorMessage('update', reportedError), { duration: 8000 });
      throw reportedError;
    }
  };

  const updateAbsence = async (id: string, absence: Partial<Omit<Absence, 'id' | 'userId'>>) => {
    try {
      const existingAbsence = await getAbsence(id);
      const ownerId = existingAbsence?.userId;
      requireAbsencePermission(ownerId);
      if (ownerId && existingAbsence) {
        await confirmSupervisionImpact(ownerId, 'This absence change', [{
          ...existingAbsence,
          ...absence,
        }]);
      }

      const updateData: any = { updated_at: new Date().toISOString() };

      if (absence.startDate) updateData.start_date = absence.startDate;
      if (absence.endDate) updateData.end_date = absence.endDate;
      if (absence.startTime !== undefined) updateData.start_time = absence.startTime || null;
      if (absence.endTime !== undefined) updateData.end_time = absence.endTime || null;
      if (absence.reason !== undefined) updateData.reason = absence.reason;
      if (absence.availableForSupervision !== undefined) updateData.available_for_supervision = absence.availableForSupervision;

      const { error } = await supabase
        .from('instructor_absences')
        .update(updateData)
        .eq('id', id);

      if (error) throw error;

      await fetchAbsences(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Absence updated');
    } catch (error) {
      console.error('Error updating absence:', error);
      toast.error(availabilityMutationErrorMessage('update', error), { duration: 8000 });
      throw error;
    }
  };

  const deleteAbsence = async (id: string) => {
    try {
      const ownerId = await getAbsenceOwner(id);
      requireAbsencePermission(ownerId);

      const { error } = await supabase
        .from('instructor_absences')
        .delete()
        .eq('id', id);

      if (error) throw error;

      removeAbsenceFromState(id);
      await fetchAbsences(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Absence deleted');
    } catch (error) {
      console.error('Error deleting absence:', error);
      toast.error(availabilityMutationErrorMessage('delete', error), { duration: 8000 });
      throw error;
    }
  };

  const addScheduleChange = async (change: Omit<ScheduleChange, 'id'>) => {
    try {
      if (!change.isAvailable) await confirmSupervisionImpact(change.userId, 'This schedule change');
      const { error } = await supabase
        .from('instructor_schedule_changes')
        .insert({
          user_id: change.userId,
          instructor_id: change.userId,
          change_date: change.effectiveFrom,
          effective_from: change.effectiveFrom,
          day_of_week: change.dayOfWeek,
          start_time: change.startTime,
          end_time: change.endTime,
          start_time_2: change.afternoonStartTime || null,
          end_time_2: change.afternoonEndTime || null,
          afternoon_start_time: change.afternoonStartTime || null,
          afternoon_end_time: change.afternoonEndTime || null,
          location_id: change.locationId || null,
          supervision_location_ids: change.supervisionLocationIds,
          is_available: change.isAvailable
        });

      if (error) throw error;

      await fetchScheduleChanges(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Schedule change added');
    } catch (error) {
      console.error('Error adding schedule change:', error);
      toast.error('Failed to add schedule change');
      throw error;
    }
  };

  const deleteScheduleChange = async (id: string) => {
    try {
      const { error } = await supabase
        .from('instructor_schedule_changes')
        .delete()
        .eq('id', id);

      if (error) throw error;

      removeScheduleChangeFromState(id);
      await fetchScheduleChanges(instructorId);
      notifyAvailabilityUpdated();
      toast.success('Schedule change deleted');
    } catch (error) {
      console.error('Error deleting schedule change:', error);
      toast.error('Failed to delete schedule change');
      throw error;
    }
  };

  const refetch = async () => {
    setError(null);
    setLoading(true);
    try {
      await Promise.all([
        fetchWeeklySchedules(instructorId),
        fetchAbsences(instructorId),
        fetchScheduleChanges(instructorId)
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refetch().catch(() => undefined);
  }, [instructorId]);

  useEffect(() => {
    const refreshAvailability = () => {
      void refetch().catch(() => undefined);
    };

    window.addEventListener(AVAILABILITY_UPDATED_EVENT, refreshAvailability);
    return () => window.removeEventListener(AVAILABILITY_UPDATED_EVENT, refreshAvailability);
  }, [instructorId]);

  useLatestEffect(() => {
    const rowMatchesInstructor = (row: any) => {
      if (!instructorId) return true;
      return (row?.user_id || row?.instructor_id) === instructorId;
    };

    const channel = supabase
      .channel(`instructor_availability_${instructorId || 'all'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'instructor_weekly_schedules' },
        (payload) => {
          const row = (payload.new || payload.old) as any;

          if (payload.eventType === 'DELETE') {
            if (row?.id) {
              removeWeeklyScheduleFromState(row.id);
            } else {
              void fetchWeeklySchedules(instructorId);
            }
            return;
          }

          if (!row?.id) return;

          if (!rowMatchesInstructor(row)) {
            removeWeeklyScheduleFromState(row.id);
            return;
          }

          const schedule = mapWeeklyScheduleRow(row);
          setWeeklySchedules(prev => {
            const next = prev.some(existing => existing.id === schedule.id)
              ? prev.map(existing => existing.id === schedule.id ? schedule : existing)
              : [...prev, schedule];
            const sorted = next.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
            if (!instructorId) weeklySchedulesCache = sorted;
            return sorted;
          });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'instructor_absences' },
        (payload) => {
          const row = (payload.new || payload.old) as any;

          if (payload.eventType === 'DELETE') {
            if (row?.id) {
              removeAbsenceFromState(row.id);
            } else {
              void fetchAbsences(instructorId);
            }
            return;
          }

          if (!row?.id) return;

          if (!rowMatchesInstructor(row)) {
            removeAbsenceFromState(row.id);
            return;
          }

          const absence = mapAbsenceRow(row);
          setAbsences(prev => {
            const next = prev.some(existing => existing.id === absence.id)
              ? prev.map(existing => existing.id === absence.id ? absence : existing)
              : [...prev, absence];
            const sorted = next.sort((a, b) => b.startDate.localeCompare(a.startDate));
            if (!instructorId) absencesCache = sorted;
            return sorted;
          });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'instructor_schedule_changes' },
        (payload) => {
          const row = (payload.new || payload.old) as any;

          if (payload.eventType === 'DELETE') {
            if (row?.id) {
              removeScheduleChangeFromState(row.id);
            } else {
              void fetchScheduleChanges(instructorId);
            }
            return;
          }

          if (!row?.id) return;

          if (!rowMatchesInstructor(row)) {
            removeScheduleChangeFromState(row.id);
            return;
          }

          const change = mapScheduleChangeRow(row);
          setScheduleChanges(prev => {
            const next = prev.some(existing => existing.id === change.id)
              ? prev.map(existing => existing.id === change.id ? change : existing)
              : [...prev, change];
            const sorted = next.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
            if (!instructorId) scheduleChangesCache = sorted;
            return sorted;
          });
        }
      )
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, [instructorId]);

  return {
    weeklySchedules,
    absences,
    scheduleChanges,
    loading,
    error,
    upsertWeeklySchedule,
    upsertWeeklySchedules,
    deleteWeeklySchedule,
    addAbsence,
    updateAbsenceWithCopies,
    updateAbsence,
    deleteAbsence,
    addScheduleChange,
    deleteScheduleChange,
    refetch
  };
};
