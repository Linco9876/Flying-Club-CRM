import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { TrainingRecord, TrainingSequenceResult } from '../types';
import toast from 'react-hot-toast';
import { loadRecordPages, loadRelatedRecordRows } from '../utils/trainingRecordQueries';
import { cancelledReviewDraftIds } from '../utils/cancelledReviewDrafts';
import { useAuth } from '../context/AuthContext';

const toLocalDateOnly = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const fromDateOnly = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
};

interface UseTrainingRecordsOptions {
  requireStudentId?: boolean;
  pendingAcknowledgementOnly?: boolean;
}

export const useTrainingRecords = (studentId?: string, options: UseTrainingRecordsOptions = {}) => {
  const { user } = useAuth();
  const [trainingRecords, setTrainingRecords] = useState<TrainingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const realtimeRefetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestFetchIdRef = useRef(0);
  const pendingAcknowledgementOnly = options.pendingAcknowledgementOnly ?? false;
  const requireStudentId = Boolean(options.requireStudentId || pendingAcknowledgementOnly);
  const realtimeChannelIdRef = useRef(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  const fetchTrainingRecords = useCallback(async (silent = false) => {
    if (requireStudentId && !studentId) {
      setTrainingRecords([]);
      setError(null);
      setLoading(true);
      return;
    }

    const fetchId = latestFetchIdRef.current + 1;
    latestFetchIdRef.current = fetchId;

    try {
      setLoading(true);
      const fetchedRecords = await loadRecordPages((from, to) => {
        let query = supabase.from('training_records').select('*')
          .order('date', { ascending: false }).order('id');
        if (studentId) query = query.eq('student_id', studentId);
        if (pendingAcknowledgementOnly) {
          query = query.eq('status', 'submitted').is('flight_review_record_id', null)
            .or('student_ack.is.null,student_ack.eq.false');
        }
        return query.range(from, to);
      });

      if (fetchId !== latestFetchIdRef.current) return;

      // Review cancellation is stored on the assessment, not its draft training wrapper.
      // Keep audit rows intact, but exclude cancelled-only wrappers from active records.
      const reviewDraftIds = (fetchedRecords || []).filter(record => record.status === 'draft' && record.is_flight_review).map(record => record.id);
      const linkedReviews = await loadRelatedRecordRows(reviewDraftIds, (ids, from, to) =>
        supabase.from('flight_review_records').select('source_training_record_id,status')
          .in('source_training_record_id', ids).order('id').range(from, to));
      if (fetchId !== latestFetchIdRef.current) return;
      const cancelledIds = cancelledReviewDraftIds(linkedReviews);
      const recordsData = (fetchedRecords || []).filter(record => !cancelledIds.has(record.id));

      const reviewIds = [...new Set(recordsData.map(record => record.flight_review_record_id).filter(Boolean))];
      const recordIds = (recordsData || []).map(record => record.id);
      const flightLogIds = [...new Set((recordsData || []).map(record => record.flight_log_id).filter(Boolean))];
      const groundLogIds = [...new Set((recordsData || []).map(record => record.ground_session_log_id).filter(Boolean))];
      const bookingIds = [...new Set((recordsData || []).map(record => record.booking_id).filter(Boolean))];

      const [sequenceResultsData, flightLogRows, bookingRows, groundLogRows, reviewRows, reviewItemRows] = await Promise.all([
        loadRelatedRecordRows(recordIds, (ids, from, to) =>
          supabase.from('training_sequence_results').select('*')
            .in('training_record_id', ids).order('id').range(from, to)),
        loadRelatedRecordRows(flightLogIds, (ids, from, to) =>
          supabase.from('flight_logs').select('id, start_time').in('id', ids).order('id').range(from, to)),
        loadRelatedRecordRows(bookingIds, (ids, from, to) =>
          supabase.from('bookings').select('id, start_time, instructor_id, supervising_instructor_id').in('id', ids).order('id').range(from, to)),
        loadRelatedRecordRows(groundLogIds, (ids, from, to) =>
          supabase.from('ground_session_logs').select('id, start_time').in('id', ids).order('id').range(from, to)),
        loadRelatedRecordRows(reviewIds, (ids, from, to) =>
          supabase.from('flight_review_records').select('id,status,retest_of_id,flight_comments,reviewer_summary,remedial_plan').in('id', ids).order('id').range(from, to)),
        loadRelatedRecordRows(reviewIds, (ids, from, to) =>
          supabase.from('flight_review_record_items').select('id,review_record_id,code,title,result,notes,carried_from_item_id,sort_order')
            .in('review_record_id', ids).order('sort_order').order('id').range(from, to)),
      ]);
      if (fetchId !== latestFetchIdRef.current) return;

      const groundLogStartMap = new Map((groundLogRows || []).map(row => [row.id, row.start_time]));
      const flightLogStartMap = new Map((flightLogRows || []).map(row => [row.id, row.start_time]));
      const bookingStartMap = new Map((bookingRows || []).map(row => [row.id, row.start_time]));
      const bookingInstructorMap = new Map((bookingRows || []).map(row => [row.id, row.instructor_id || row.supervising_instructor_id || null]));

      const sequenceResultsMap = new Map<string, TrainingSequenceResult[]>();
      sequenceResultsData?.forEach(sr => {
        const results = sequenceResultsMap.get(sr.training_record_id) || [];
        results.push({
          id: sr.id,
          trainingRecordId: sr.training_record_id,
          sequenceId: sr.sequence_id,
          sequenceCode: sr.sequence_code,
          sequenceTitle: sr.sequence_title,
          competence: sr.competence
        });
        sequenceResultsMap.set(sr.training_record_id, results);
      });

      const reviewDetailsMap = new Map(reviewRows.map(review => [review.id, { status: review.status, continued: Boolean(review.retest_of_id), flightComments: review.flight_comments || '', findings: review.reviewer_summary || '', followUp: review.remedial_plan || '' }]));
      const reviewChecklistMap = new Map<string, NonNullable<TrainingRecord['reviewChecklist']>>();
      for (const item of reviewItemRows) {
        const entries = reviewChecklistMap.get(item.review_record_id) || [];
        entries.push({ id: item.id, code: item.code, title: item.title, result: item.result, notes: item.notes || '', carriedFromItemId: item.carried_from_item_id || undefined });
        reviewChecklistMap.set(item.review_record_id, entries);
      }
      const combinedRecords: TrainingRecord[] = (recordsData || []).map(r => {
        const bookingStart = (r.ground_session_log_id ? groundLogStartMap.get(r.ground_session_log_id) : null) || (r.flight_log_id ? flightLogStartMap.get(r.flight_log_id) : null)
          || (r.booking_id ? bookingStartMap.get(r.booking_id) : null);

        return {
          id: r.id,
          flightReviewRecordId: r.flight_review_record_id || undefined,
          reviewChecklist: reviewChecklistMap.get(r.flight_review_record_id),
          reviewDetails: reviewDetailsMap.get(r.flight_review_record_id),
          studentId: r.student_id,
          bookingId: r.booking_id,
          flightLogId: r.flight_log_id,
          groundSessionLogId: r.ground_session_log_id,
          groundTimeMin: r.ground_time_min ?? 0,
          courseId: r.course_id,
          lessonId: r.lesson_id,
          date: fromDateOnly(r.date),
          bookingStartTime: bookingStart ? new Date(bookingStart) : undefined,
          aircraftId: r.aircraft_id,
          aircraftType: r.aircraft_type,
          registration: r.registration,
          instructorId: r.instructor_id,
          bookingInstructorId: bookingInstructorMap.get(r.booking_id),
          dualTimeMin: r.dual_time_min,
          soloTimeMin: r.solo_time_min,
          comments: r.comments,
          briefingComments: r.briefing_comments || '',
          formalBriefing: r.formal_briefing,
          criteriaGrades: r.criteria_grades || {},
          lessonCodes: r.lesson_codes || [],
          nextLesson: r.next_lesson,
          instructorProgressionApproved: r.instructor_progression_approved === true,
          status: r.status,
          instructorSignatureUrl: r.instructor_signature_url,
          studentAck: r.student_ack,
          studentAckName: r.student_ack_name,
          studentComments: r.student_comments || '',
          instructorSignTimestamp: r.instructor_sign_timestamp ? new Date(r.instructor_sign_timestamp) : (r.created_at ? new Date(r.created_at) : undefined),
          studentAckTimestamp: r.student_ack_timestamp ? new Date(r.student_ack_timestamp) : undefined,
          attachments: r.attachments || [],
          auditLog: (r.audit_log || []).map((entry: any) => ({
            id: entry.id,
            timestamp: new Date(entry.timestamp),
            userId: entry.userId,
            userName: entry.userName,
            action: entry.action,
            changes: entry.changes
          })),
          isFlightReview: r.is_flight_review || false,
          flightReviewType: r.flight_review_type || undefined,
          flightReviewResult: r.flight_review_result || undefined,
          flightReviewNotes: r.flight_review_notes || undefined,
          pilotRoleGranted: r.pilot_role_granted || false,
          recordOrigin: r.record_origin || 'portal',
          importBatchId: r.import_batch_id || undefined,
          importedBy: r.imported_by || undefined,
          importSourceRow: r.import_source_row || undefined,
          sourceInstructorName: r.source_instructor_name || undefined,
          sourceOrganisation: r.source_organisation || undefined,
          sourceReference: r.source_reference || undefined,
          sequences: sequenceResultsMap.get(r.id) || []
        };
      });

      setTrainingRecords(combinedRecords);
      setError(null);
    } catch (err) {
      if (fetchId !== latestFetchIdRef.current) return;
      console.error('Error fetching training records:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch training records');
      if (!silent) {
        toast.error('Failed to load training records');
      }
    } finally {
      if (fetchId === latestFetchIdRef.current) {
        setLoading(false);
      }
    }
  }, [pendingAcknowledgementOnly, requireStudentId, studentId]);

  const queueRealtimeRefetch = useCallback(() => {
    if (realtimeRefetchTimeoutRef.current) {
      clearTimeout(realtimeRefetchTimeoutRef.current);
    }

    realtimeRefetchTimeoutRef.current = setTimeout(() => {
      void fetchTrainingRecords(true);
    }, 250);
  }, [fetchTrainingRecords]);

  const sendDeclarationLinksForEnrolment = async (enrolmentId?: string) => {
    if (!enrolmentId) return;

    const { error } = await supabase.functions.invoke('send-declaration-link', {
      body: {
        enrolmentId,
        recipientType: 'both',
        deliveryMethod: 'email',
        redirectOrigin: window.location.origin,
      },
    });

    if (error) {
      console.error('Failed to send declaration signing links:', error);
    }
  };

  const sendTrainingRecordAcknowledgementEmail = async (trainingRecordId?: string) => {
    if (!trainingRecordId) return false;

    const { data, error } = await supabase.functions.invoke('send-training-record-acknowledgement', {
      body: { trainingRecordId },
    });

    if (error) {
      console.error('Failed to send training record acknowledgement email:', error);
      return false;
    }

    return Boolean(data?.emailSent || data?.skipped);
  };

  const ensureStudentCourseEnrolment = async (studentId?: string, courseId?: string | null) => {
    if (!studentId || !courseId) return undefined;

    const { data: authData } = await supabase.auth.getUser();
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('student_course_enrolments')
      .upsert({
        student_id: studentId,
        course_id: courseId,
        enrolled_by: authData.user?.id || null,
        status: 'active',
        updated_at: now,
      }, { onConflict: 'student_id,course_id' })
      .select('id')
      .single();

    if (error) {
      console.error('Failed to ensure student course enrolment:', error);
      return undefined;
    }

    return data?.id as string | undefined;
  };

  const continueTrainingRecordFollowUps = ({
    trainingRecordId,
    studentId: followUpStudentId,
    courseId,
    ensureEnrolment,
    sendAcknowledgement,
  }: {
    trainingRecordId: string;
    studentId?: string;
    courseId?: string | null;
    ensureEnrolment: boolean;
    sendAcknowledgement: boolean;
  }) => {
    // The record write is the only operation that blocks the form. These follow-ups
    // are intentionally detached so users can keep working while email, enrolment
    // and UI refresh work finishes. Each operation is safe to repeat.
    void (async () => {
      const followUps: Promise<unknown>[] = [];

      if (ensureEnrolment && followUpStudentId && courseId) {
        followUps.push(
          ensureStudentCourseEnrolment(followUpStudentId, courseId)
            .then(enrolmentId => sendDeclarationLinksForEnrolment(enrolmentId))
        );
      }

      if (sendAcknowledgement) {
        followUps.push(sendTrainingRecordAcknowledgementEmail(trainingRecordId));
      }

      const results = await Promise.allSettled(followUps);
      results.forEach(result => {
        if (result.status === 'rejected') {
          console.error('A training record background follow-up failed:', result.reason);
        }
      });

      await fetchTrainingRecords(true);
    })().catch(error => {
      console.error('Training record background processing failed:', error);
    });
  };

  const addTrainingRecord = async (recordData: Omit<TrainingRecord, 'id' | 'sequences' | 'auditLog'> & { sequences?: TrainingSequenceResult[] }) => {
    try {
      const { data, error } = await supabase
        .from('training_records')
        .insert({
          student_id: recordData.studentId,
          booking_id: recordData.bookingId,
          flight_log_id: recordData.flightLogId,
          ground_session_log_id: recordData.groundSessionLogId,
          ground_time_min: recordData.groundTimeMin ?? 0,
          course_id: recordData.courseId,
          lesson_id: recordData.lessonId,
          date: toLocalDateOnly(recordData.date),
          aircraft_id: recordData.aircraftId || null,
          aircraft_type: recordData.aircraftType || '',
          registration: recordData.registration || '',
          instructor_id: recordData.instructorId,
          dual_time_min: recordData.dualTimeMin,
          solo_time_min: recordData.soloTimeMin,
          comments: recordData.comments,
          briefing_comments: recordData.briefingComments,
          formal_briefing: recordData.formalBriefing,
          criteria_grades: recordData.criteriaGrades,
          lesson_codes: recordData.lessonCodes,
          next_lesson: recordData.nextLesson,
          instructor_progression_approved: recordData.instructorProgressionApproved === true,
          status: recordData.status,
          audit_log: recordData.status !== 'draft' && user ? [{
            id: crypto.randomUUID(), timestamp: new Date().toISOString(),
            userId: user.id, userName: user.name, action: 'submitted', changes: {},
          }] : [],
          instructor_signature_url: recordData.instructorSignatureUrl,
          student_ack: recordData.studentAck,
          student_ack_name: recordData.studentAckName,
          instructor_sign_timestamp: recordData.instructorSignTimestamp?.toISOString()
            ?? (recordData.status === 'submitted' || recordData.status === 'locked' ? new Date().toISOString() : undefined),
          student_ack_timestamp: recordData.studentAckTimestamp?.toISOString(),
          attachments: recordData.attachments,
          is_flight_review: recordData.isFlightReview || false,
          flight_review_type: recordData.flightReviewType || null,
          flight_review_result: recordData.flightReviewResult || null,
          flight_review_notes: recordData.flightReviewNotes || null,
          pilot_role_granted: recordData.pilotRoleGranted || false,
        })
        .select()
        .single();

      if (error) throw error;

      const sequenceRows = recordData.sequences
        ?.filter(sequence => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sequence.sequenceId))
        .map(sequence => ({
          training_record_id: data.id,
          sequence_id: sequence.sequenceId,
          sequence_code: sequence.sequenceCode,
          sequence_title: sequence.sequenceTitle,
          competence: sequence.competence,
        })) ?? [];

      if (sequenceRows.length > 0) {
        const { error: sequenceError } = await supabase
          .from('training_sequence_results')
          .insert(sequenceRows);
        if (sequenceError) throw sequenceError;
      }

      continueTrainingRecordFollowUps({
        trainingRecordId: data.id,
        studentId: recordData.status === 'draft' ? undefined : recordData.studentId,
        courseId: recordData.courseId,
        ensureEnrolment: recordData.status !== 'draft',
        sendAcknowledgement: recordData.status === 'submitted' && !recordData.studentAck,
      });
      return data;
    } catch (err) {
      console.error('Error adding training record:', err);
      toast.error('Failed to create training record');
      throw err;
    }
  };

  const updateTrainingRecord = async (id: string, recordData: Partial<Omit<TrainingRecord, 'id' | 'sequences'>>) => {
    try {
      const updateData: any = {};
      if (recordData.studentId !== undefined) updateData.student_id = recordData.studentId;
      if (recordData.bookingId !== undefined) updateData.booking_id = recordData.bookingId;
      if (recordData.flightLogId !== undefined) updateData.flight_log_id = recordData.flightLogId;
      if (recordData.courseId !== undefined) updateData.course_id = recordData.courseId;
      if (recordData.lessonId !== undefined) updateData.lesson_id = recordData.lessonId;
      if (recordData.date !== undefined) updateData.date = toLocalDateOnly(recordData.date);
      if (recordData.aircraftId !== undefined) updateData.aircraft_id = recordData.aircraftId || null;
      if (recordData.aircraftType !== undefined) updateData.aircraft_type = recordData.aircraftType || '';
      if (recordData.registration !== undefined) updateData.registration = recordData.registration || '';
      if (recordData.instructorId !== undefined) updateData.instructor_id = recordData.instructorId;
      if (recordData.dualTimeMin !== undefined) updateData.dual_time_min = recordData.dualTimeMin;
      if (recordData.soloTimeMin !== undefined) updateData.solo_time_min = recordData.soloTimeMin;
      if (recordData.comments !== undefined) updateData.comments = recordData.comments;
      if (recordData.briefingComments !== undefined) updateData.briefing_comments = recordData.briefingComments;
      if (recordData.formalBriefing !== undefined) updateData.formal_briefing = recordData.formalBriefing;
      if (recordData.criteriaGrades !== undefined) updateData.criteria_grades = recordData.criteriaGrades;
      if (recordData.lessonCodes !== undefined) updateData.lesson_codes = recordData.lessonCodes;
      if (recordData.nextLesson !== undefined) updateData.next_lesson = recordData.nextLesson;
      if (recordData.instructorProgressionApproved !== undefined) updateData.instructor_progression_approved = recordData.instructorProgressionApproved;
      if (recordData.status !== undefined) updateData.status = recordData.status;
      if (recordData.instructorSignatureUrl !== undefined) updateData.instructor_signature_url = recordData.instructorSignatureUrl;
      if (recordData.studentAck !== undefined) updateData.student_ack = recordData.studentAck;
      if (recordData.studentAckName !== undefined) updateData.student_ack_name = recordData.studentAckName ?? null;
      if (recordData.studentComments !== undefined) updateData.student_comments = recordData.studentComments;
      if (recordData.instructorSignTimestamp !== undefined) updateData.instructor_sign_timestamp = recordData.instructorSignTimestamp?.toISOString();
      if (recordData.studentAckTimestamp !== undefined) updateData.student_ack_timestamp = recordData.studentAckTimestamp ? recordData.studentAckTimestamp.toISOString() : null;
      if (recordData.attachments !== undefined) updateData.attachments = recordData.attachments;
      if (recordData.groundSessionLogId !== undefined) updateData.ground_session_log_id = recordData.groundSessionLogId;
      if (recordData.groundTimeMin !== undefined) updateData.ground_time_min = recordData.groundTimeMin;
      if (recordData.isFlightReview !== undefined) updateData.is_flight_review = recordData.isFlightReview;
      if (recordData.flightReviewType !== undefined) updateData.flight_review_type = recordData.flightReviewType || null;
      if (recordData.flightReviewResult !== undefined) updateData.flight_review_result = recordData.flightReviewResult || null;
      if (recordData.flightReviewNotes !== undefined) updateData.flight_review_notes = recordData.flightReviewNotes || null;
      if (recordData.pilotRoleGranted !== undefined) updateData.pilot_role_granted = recordData.pilotRoleGranted;
      if (recordData.auditLog !== undefined) {
        updateData.audit_log = recordData.auditLog.map(entry => ({
          id: entry.id,
          timestamp: entry.timestamp.toISOString(),
          userId: entry.userId,
          userName: entry.userName,
          action: entry.action,
          changes: entry.changes,
        }));
      }

      if (recordData.status && recordData.status !== 'draft' && user) {
        const { data: previous, error: previousError } = await supabase.from('training_records')
          .select('status,audit_log').eq('id', id).single();
        if (previousError) throw previousError;
        if (previous.status === 'draft') {
          updateData.audit_log = [...(updateData.audit_log || previous.audit_log || []), {
            id: crypto.randomUUID(), timestamp: new Date().toISOString(),
            userId: user.id, userName: user.name, action: 'submitted', changes: {},
          }];
        }
      }

      const { error } = await supabase
        .from('training_records')
        .update(updateData)
        .eq('id', id);

      if (error) throw error;

      const existingRecord = trainingRecords.find(record => record.id === id);
      const nextStatus = recordData.status || existingRecord?.status;
      const shouldEnsureEnrolment = nextStatus !== 'draft'
        && (recordData.studentId !== undefined || recordData.courseId !== undefined || recordData.status !== undefined);
      const nextStudentAck = recordData.studentAck ?? existingRecord?.studentAck;
      continueTrainingRecordFollowUps({
        trainingRecordId: id,
        studentId: nextStatus === 'draft'
          ? undefined
          : (recordData.studentId || existingRecord?.studentId),
        courseId: recordData.courseId || existingRecord?.courseId,
        ensureEnrolment: shouldEnsureEnrolment,
        sendAcknowledgement: nextStatus === 'submitted' && !nextStudentAck,
      });
    } catch (err) {
      console.error('Error updating training record:', err);
      toast.error('Failed to update training record');
      throw err;
    }
  };

  const deleteTrainingRecord = async (id: string) => {
    try {
      const { error } = await supabase
        .from('training_records')
        .delete()
        .eq('id', id);

      if (error) throw error;

      await fetchTrainingRecords(true);
      toast.success('Training record deleted successfully');
    } catch (err) {
      console.error('Error deleting training record:', err);
      toast.error('Failed to delete training record');
      throw err;
    }
  };

  const deleteDraftTrainingRecord = async (id: string) => {
    try {
      const { error } = await supabase.rpc('delete_training_record_draft', {
        p_record_id: id,
      });

      if (error) throw error;

      await fetchTrainingRecords(true);
      toast.success('Draft lesson record deleted');
    } catch (err) {
      console.error('Error deleting draft training record:', err);
      toast.error('Failed to delete draft lesson record');
      throw err;
    }
  };

  useEffect(() => {
    void fetchTrainingRecords();
  }, [fetchTrainingRecords]);

  useEffect(() => {
    if (requireStudentId && !studentId) return;
    const channel = supabase
      .channel(`training-records-live-${studentId || 'all'}-${realtimeChannelIdRef.current}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'training_records' },
        queueRealtimeRefetch
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'training_sequence_results' },
        queueRealtimeRefetch
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'flight_review_records' },
        queueRealtimeRefetch
      )
      .subscribe();

    return () => {
      if (realtimeRefetchTimeoutRef.current) {
        clearTimeout(realtimeRefetchTimeoutRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [queueRealtimeRefetch, requireStudentId, studentId]);

  const refetch = useCallback(() => fetchTrainingRecords(false), [fetchTrainingRecords]);

  return {
    trainingRecords,
    loading,
    error,
    addTrainingRecord,
    updateTrainingRecord,
    deleteTrainingRecord,
    deleteDraftTrainingRecord,
    refetch
  };
};
