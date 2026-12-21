import { loadBatchedQuery } from '../utils/trainingRecordQueries';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import type { FlightLog } from './useFlightLogs';
import { canEditLogbookNotes } from '../utils/logbookNotePermissions';
import {
  buildLogbookRecordComments,
  type LogbookComplianceRecord,
  type LogbookRecordComment,
  type LogbookReviewRecord,
  type LogbookTrainingRecord,
} from '../utils/logbookRecordComments';

export interface LogbookEntryContext {
  bookingDescription: string;
  flightTypeName: string;
  recordComments: LogbookRecordComment[];
}

interface BookingRow {
  id: string;
  notes: string | null;
  flight_types?: {
    name?: string | null;
    description?: string | null;
  } | null;
}

const EMPTY_CONTEXT: LogbookEntryContext = {
  bookingDescription: '',
  flightTypeName: '',
  recordComments: [],
};

const trainingSelect = 'id,student_id,booking_id,flight_log_id,course_id,lesson_id,is_flight_review,flight_review_record_id,flight_review_type,flight_review_result,training_courses:course_id(title),training_lessons:lesson_id(name,is_flight_test)';
// Only request the title from the review snapshot. Review contents stay in the linked record.
const reviewSelect = 'id,candidate_id,booking_id,flight_log_id,source_training_record_id,template_title:template_snapshot->>title,review_type,status';
const complianceSelect = 'id,candidate_instructor_id,booking_id,flight_log_id,check_type,status,outcome';

export const useLogbookDetails = (flightLogs: FlightLog[], logbookOwnerId: string) => {
  const { user } = useAuth();
  const [contextByFlightId, setContextByFlightId] = useState<Record<string, LogbookEntryContext>>({});
  const [notesByFlightId, setNotesByFlightId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const flightIds = useMemo(() => [...new Set(flightLogs.map(log => log.id).filter(Boolean))], [flightLogs]);
  const bookingIds = useMemo(
    () => [...new Set(flightLogs.map(log => log.booking_id).filter((id): id is string => Boolean(id)))],
    [flightLogs],
  );
  const flightIdsKey = flightIds.join(',');
  const bookingIdsKey = bookingIds.join(',');
  const canEditNotes = canEditLogbookNotes(user?.id, logbookOwnerId);

  const refresh = useCallback(() => setRefreshToken(value => value + 1), []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (flightIds.length === 0) {
        setContextByFlightId({});
        setNotesByFlightId({});
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const directRecordsPromise = loadBatchedQuery(flightIds, (batchIds, from, to) => supabase
          .from('training_records')
          .select(trainingSelect)
          .in('flight_log_id', batchIds).is('ground_session_log_id', null).order('id').range(from, to));
        const bookingRecordsPromise = loadBatchedQuery(bookingIds, (batchIds, from, to) => supabase
          .from('training_records').select(trainingSelect).in('booking_id', batchIds)
          .is('flight_log_id', null).is('ground_session_log_id', null).order('id').range(from, to));
        const directReviewsPromise = loadBatchedQuery(flightIds, (batchIds, from, to) => supabase
          .from('flight_review_records').select(reviewSelect).in('flight_log_id', batchIds).order('id').range(from, to));
        const bookingReviewsPromise = loadBatchedQuery(bookingIds, (batchIds, from, to) => supabase
          .from('flight_review_records').select(reviewSelect).in('booking_id', batchIds).is('flight_log_id', null).order('id').range(from, to));
        const directCompliancePromise = loadBatchedQuery(flightIds, (batchIds, from, to) => supabase
          .from('instructor_compliance_records').select(complianceSelect).in('flight_log_id', batchIds).order('id').range(from, to));
        const bookingCompliancePromise = loadBatchedQuery(bookingIds, (batchIds, from, to) => supabase
          .from('instructor_compliance_records').select(complianceSelect).in('booking_id', batchIds).is('flight_log_id', null).order('id').range(from, to));
        const bookingsPromise = bookingIds.length > 0
          ? loadBatchedQuery(bookingIds, (batchIds, from, to) => supabase
            .from('bookings')
            .select('id,notes,flight_types:flight_type_id(name,description)')
            .in('id', batchIds).order('id').range(from, to))
          : Promise.resolve({ data: [], error: null });
        const notesPromise = user?.id && logbookOwnerId
          ? loadBatchedQuery(flightIds, (batchIds, from, to) => supabase
            .from('logbook_entry_notes')
            .select('flight_log_id,note')
            .eq('user_id', logbookOwnerId)
            .in('flight_log_id', batchIds).order('id').range(from, to))
          : Promise.resolve({ data: [], error: null });

        const [directResult, bookingRecordResult, bookingResult, notesResult, directReviews, bookingReviews, directCompliance, bookingCompliance] = await Promise.all([
          directRecordsPromise,
          bookingRecordsPromise,
          bookingsPromise,
          notesPromise,
          directReviewsPromise,
          bookingReviewsPromise,
          directCompliancePromise,
          bookingCompliancePromise,
        ]);

        const allRecords = [
          ...((directResult.data || []) as unknown as LogbookTrainingRecord[]),
          ...((bookingRecordResult.data || []) as unknown as LogbookTrainingRecord[]),
        ];
        const allReviews = [...(directReviews.data ?? []), ...(bookingReviews.data ?? [])] as unknown as LogbookReviewRecord[];
        const reviewIds = new Set(allReviews.map(review => review.id));
        const mappedTrainingIds = new Set(allReviews.map(review => review.source_training_record_id));
        // Older assessments can be linked only through the training record.
        const missingReviewIds = allRecords.flatMap(record =>
          record.flight_review_record_id && !reviewIds.has(record.flight_review_record_id) ? [record.flight_review_record_id] : []);
        const legacyTrainingIds = allRecords.filter(record => record.is_flight_review && !record.flight_review_record_id && !mappedTrainingIds.has(record.id))
          .map(record => record.id);
        const [reviewsById, reviewsBySource] = await Promise.all([
          loadBatchedQuery(missingReviewIds, (batchIds, from, to) => supabase.from('flight_review_records').select(reviewSelect)
            .in('id', batchIds).is('flight_log_id', null).is('booking_id', null).order('id').range(from, to)),
          loadBatchedQuery(legacyTrainingIds, (batchIds, from, to) => supabase.from('flight_review_records').select(reviewSelect)
            .in('source_training_record_id', batchIds).is('flight_log_id', null).is('booking_id', null).order('id').range(from, to)),
        ]);
        const recordComments = buildLogbookRecordComments(flightLogs, allRecords,
          [...allReviews, ...((reviewsById.data || []) as unknown as LogbookReviewRecord[]), ...((reviewsBySource.data || []) as unknown as LogbookReviewRecord[])],
          [...(directCompliance.data ?? []), ...(bookingCompliance.data ?? [])] as unknown as LogbookComplianceRecord[]);

        const bookingById = new Map(
          ((bookingResult.data || []) as unknown as BookingRow[]).map(booking => [booking.id, booking]),
        );
        const nextContexts: Record<string, LogbookEntryContext> = {};
        for (const log of flightLogs) {
          const booking = log.booking_id ? bookingById.get(log.booking_id) : undefined;
          const flightTypeName = String(booking?.flight_types?.name || '').trim();
          const bookingNotes = String(booking?.notes || '').trim();
          const flightTypeDescription = String(booking?.flight_types?.description || '').trim();
          nextContexts[log.id] = {
            bookingDescription: bookingNotes || flightTypeDescription || flightTypeName,
            flightTypeName,
            recordComments: recordComments[log.id],
          };
        }

        if (!cancelled) {
          setContextByFlightId(nextContexts);
          setNotesByFlightId(Object.fromEntries(
            ((notesResult.data || []) as Array<{ flight_log_id: string; note: string }>).map(row => [row.flight_log_id, row.note || '']),
          ));
          const firstError = [directResult, bookingRecordResult, bookingResult, notesResult, directReviews, bookingReviews,
            directCompliance, bookingCompliance, reviewsById, reviewsBySource].find(result => result.error)?.error;
          if (firstError) setError(firstError.message);
        }
      } catch (loadError) {
        if (!cancelled) {
          const message = loadError instanceof Error ? loadError.message : 'Could not load booking and linked record details';
          setError(message);
          console.error('Error loading logbook details:', loadError);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  // Stable ID keys deliberately control refetches without reloading as object identities change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingIdsKey, flightIdsKey, logbookOwnerId, refreshToken, user?.id]);

  const saveNote = useCallback(async (flightLogId: string, note: string) => {
    if (!canEditLogbookNotes(user?.id, logbookOwnerId)) {
      throw new Error('Only the logbook owner can change these notes.');
    }
    const nextNote = note.trim();

    if (!nextNote) {
      const { error: deleteError } = await supabase
        .from('logbook_entry_notes')
        .delete()
        .eq('user_id', logbookOwnerId)
        .eq('flight_log_id', flightLogId);
      if (deleteError) throw deleteError;
    } else {
      const { error: saveError } = await supabase
        .from('logbook_entry_notes')
        .upsert({
          user_id: logbookOwnerId,
          flight_log_id: flightLogId,
          note: nextNote,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,flight_log_id' });
      if (saveError) throw saveError;
    }

    setNotesByFlightId(current => ({ ...current, [flightLogId]: nextNote }));
  }, [logbookOwnerId, user?.id]);

  return {
    contextByFlightId,
    emptyContext: EMPTY_CONTEXT,
    notesByFlightId,
    saveNote,
    canEditNotes,
    loading,
    error,
    refresh,
  };
};
