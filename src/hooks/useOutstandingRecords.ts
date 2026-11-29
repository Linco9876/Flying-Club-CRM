import { loadBatchedQuery, loadPagedQuery } from '../utils/trainingRecordQueries';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import toast from 'react-hot-toast';
import { trainingLogTable, type TrainingLogKind } from '../utils/groundTrainingRecords';
import { usePageLoadState } from '../context/PageLoadContext';

export interface OutstandingFlightLog {
  id: string;
  log_kind?: TrainingLogKind;
  ground_minutes?: number;
  booking_id?: string;
  aircraft_id: string;
  private_aircraft_registration?: string;
  private_aircraft_type?: string;
  student_id: string;
  instructor_id: string;
  start_time: string;
  end_time: string;
  dual_time: number;
  solo_time: number;
  training_record_status: 'pending' | 'dismissed' | 'recorded';
  // joined fields
  student_name?: string;
  student_email?: string;
  instructor_name?: string;
  aircraft_registration?: string;
  aircraft_type?: string;
}

export function useOutstandingRecords(instructorId?: string, fetchAll?: boolean) {
  const [outstandingLogs, setOutstandingLogs] = useState<OutstandingFlightLog[]>([]);
  const [dismissedLogs, setDismissedLogs] = useState<OutstandingFlightLog[]>([]);
  const [loading, setLoading] = useState(true);
  usePageLoadState(
    loading,
    'Loading outstanding records',
    'Finding flights and ground sessions that need training records...'
  );

  const fetch = useCallback(async () => {
    if (!instructorId && !fetchAll) {
      setOutstandingLogs([]);
      setDismissedLogs([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);

      const enrichLogs = async (logs: OutstandingFlightLog[]): Promise<OutstandingFlightLog[]> => {
        if (!logs || logs.length === 0) return [];

        const studentIds = [...new Set(logs.map(l => l.student_id).filter(Boolean))];
        const instructorIds = [...new Set(logs.map(l => l.instructor_id).filter(Boolean))];
        const aircraftIds = [...new Set(logs.map(l => l.aircraft_id).filter(Boolean))];
        const allUserIds = [...new Set([...studentIds, ...instructorIds])];

        const [{ data: usersData }, { data: aircraftData }] = await Promise.all([
          allUserIds.length > 0
            ? loadBatchedQuery(allUserIds, (batchIds, from, to) => supabase.from('users').select('id, name, email').in('id', batchIds).order('id').range(from, to))
            : Promise.resolve({ data: [] }),
          aircraftIds.length > 0
            ? loadBatchedQuery(aircraftIds, (batchIds, from, to) => supabase.from('aircraft').select('id, registration, make, model, type').in('id', batchIds).order('id').range(from, to))
            : Promise.resolve({ data: [] }),
        ]);

        const userMap = new Map((usersData ?? []).map(u => [u.id, u]));
        const aircraftMap = new Map((aircraftData ?? []).map(a => [a.id, a]));

        return logs.map(log => ({
          ...log,
          training_record_status: log.training_record_status as OutstandingFlightLog['training_record_status'],
          student_name: userMap.get(log.student_id)?.name,
          student_email: userMap.get(log.student_id)?.email,
          instructor_name: userMap.get(log.instructor_id)?.name,
          aircraft_registration: log.aircraft_registration || log.private_aircraft_registration || aircraftMap.get(log.aircraft_id)?.registration,
          aircraft_type: log.aircraft_type || log.private_aircraft_type || [
            aircraftMap.get(log.aircraft_id)?.make,
            aircraftMap.get(log.aircraft_id)?.model,
          ].filter(Boolean).join(' ') || aircraftMap.get(log.aircraft_id)?.type,
        }));
      };

      const loadLogs = async (kind: TrainingLogKind, status: 'pending' | 'dismissed') => {
        let query = supabase.from(trainingLogTable(kind))
          .select(kind === 'ground'
            ? 'id,booking_id,student_id,instructor_id,start_time,end_time,training_record_status,description_text,description:ground_session_description_options!inner(requires_training_record)'
            : 'id,booking_id,aircraft_id,student_id,instructor_id,start_time,end_time,dual_time,solo_time,training_record_status')
          .not('instructor_id', 'is', null).eq('training_record_status', status)
          .order('start_time', { ascending: status === 'pending' }).order('id');
        if (kind === 'ground') query = query.eq('description.requires_training_record', true);
        if (!fetchAll && instructorId) query = query.eq('instructor_id', instructorId);
        const { data, error } = await loadPagedQuery((from, to) => query.range(from, to));
        if (error) throw error;
        return (data || []).map((row: any): OutstandingFlightLog => ({
          ...row, log_kind: kind,
          aircraft_id: kind === 'ground' ? '' : row.aircraft_id,
          aircraft_registration: kind === 'ground' ? 'Ground lesson' : undefined,
          aircraft_type: kind === 'ground' ? row.description_text || 'Ground session' : undefined,
          dual_time: kind === 'ground' ? 0 : row.dual_time,
          solo_time: kind === 'ground' ? 0 : row.solo_time,
          ground_minutes: kind === 'ground' ? Math.max(0, Math.round((new Date(row.end_time).getTime() - new Date(row.start_time).getTime()) / 60000)) : undefined,
        }));
      };
      const groups = await Promise.all([
        loadLogs('flight', 'pending'), loadLogs('ground', 'pending'),
        loadLogs('flight', 'dismissed'), loadLogs('ground', 'dismissed'),
      ]);
      const allLogs = groups.flat();
      const flightIds = allLogs.filter(l => l.log_kind !== 'ground').map(l => l.id);
      const groundIds = allLogs.filter(l => l.log_kind === 'ground').map(l => l.id);
      const bookingIds = [...new Set(allLogs.map(l => l.booking_id).filter(Boolean))];
      const filters = [
        flightIds.length ? `flight_log_id.in.(${flightIds.join(',')})` : '',
        groundIds.length ? `ground_session_log_id.in.(${groundIds.join(',')})` : '',
        bookingIds.length ? `booking_id.in.(${bookingIds.join(',')})` : '',
      ].filter(Boolean);
      const { data: linkedRecords, error: recordsError } = filters.length
        ? await supabase.from('training_records').select('flight_log_id,ground_session_log_id,booking_id').or(filters.join(','))
        : { data: [], error: null };
      if (recordsError) throw recordsError;
      const unrecorded = (log: OutstandingFlightLog) => !(linkedRecords || []).some(r =>
        (log.log_kind === 'ground' ? r.ground_session_log_id === log.id : r.flight_log_id === log.id)
        || (log.log_kind !== 'ground' && !r.ground_session_log_id && log.booking_id && r.booking_id === log.booking_id));
      const logs = [...groups[0], ...groups[1]].filter(unrecorded).sort((a,b) => a.start_time.localeCompare(b.start_time));
      const restoreCandidates = [...groups[2], ...groups[3]].filter(unrecorded).sort((a,b) => b.start_time.localeCompare(a.start_time));

      const [enriched, enrichedDismissed] = await Promise.all([
        enrichLogs(logs),
        enrichLogs(restoreCandidates),
      ]);

      setOutstandingLogs(enriched);
      setDismissedLogs(enrichedDismissed);
    } catch (err) {
      console.error('Error fetching outstanding records:', err);
    } finally {
      setLoading(false);
    }
  }, [instructorId, fetchAll]);

  useEffect(() => {
    fetch();
  }, [fetch]);

  const dismissRecord = async (flightLogId: string, kind?: TrainingLogKind) => {
    const logKind = kind || [...outstandingLogs, ...dismissedLogs].find(log => log.id === flightLogId)?.log_kind || 'flight';
    const { error } = await supabase
      .from(trainingLogTable(logKind))
      .update({ training_record_status: 'dismissed' })
      .eq('id', flightLogId);

    if (error) {
      toast.error('Failed to dismiss record');
      throw error;
    }

    setOutstandingLogs(prev => prev.filter(l => l.id !== flightLogId));
    setDismissedLogs(prev => prev.filter(l => l.id !== flightLogId));
    toast.success('Record dismissed');
    await fetch();
  };

  const restoreRecord = async (flightLogId: string, kind?: TrainingLogKind) => {
    const logKind = kind || [...outstandingLogs, ...dismissedLogs].find(log => log.id === flightLogId)?.log_kind || 'flight';
    const { error } = await supabase
      .from(trainingLogTable(logKind))
      .update({ training_record_status: 'pending' })
      .eq('id', flightLogId);

    if (error) {
      toast.error('Failed to restore record');
      throw error;
    }

    toast.success('Record restored to Outstanding Records');
    await fetch();
  };

  const markRecorded = async (flightLogId: string, kind?: TrainingLogKind) => {
    const logKind = kind || [...outstandingLogs, ...dismissedLogs].find(log => log.id === flightLogId)?.log_kind || 'flight';
    const { error } = await supabase
      .from(trainingLogTable(logKind))
      .update({ training_record_status: 'recorded' })
      .eq('id', flightLogId);

    if (error) {
      toast.error('Failed to mark as recorded');
      throw error;
    }

    setOutstandingLogs(prev => prev.filter(l => l.id !== flightLogId));
  };

  return { outstandingLogs, dismissedLogs, loading, refetch: fetch, dismissRecord, restoreRecord, markRecorded };
}
