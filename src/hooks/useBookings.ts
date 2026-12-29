import { voucherExpired } from '../../supabase/functions/_shared/trialVoucherTerms.ts';
import { portalMessage } from '../utils/portalMessage';
import { requestBookingRulesSettings } from './useSettings';
import { bookingCancellationNoticeHours } from '../utils/bookingCancellationNotice';
import { loadPagedQuery } from '../utils/trainingRecordQueries';
import { BusyBookingCancelled, doesTemporaryDowntimeOverlapBooking, getSydneyDateTimeParts, type CalendarBookingPeriod } from '../utils/calendarDowntime';
import { aircraftResourcesConflict, normaliseAircraftRegistration, hasPrivateRegistrationOverlap, privateAircraftValidationError } from '../utils/privateAircraft';
import { useState, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { Booking, DutyAssessment, FlightLog, GroundSessionLog } from '../types';
import { useAuth } from '../context/AuthContext';
import { useBookingRulesSettings, useCalendarSettings, usePortalUxSettings } from './useSettings';
import toast from 'react-hot-toast';
import { useLatestEffect } from './useLatestEffect';
import { useFinancialProviders } from '../context/financialProviderState';
import { shouldCaptureFinancialDetails } from '../utils/financialProviderPresentation';
import {
  BOOKING_CALENDAR_REFRESH_EVENT,
  requestBookingCalendarRefresh,
  type BookingCalendarRefreshDetail,
} from '../utils/bookingCalendarRefresh';
import { normaliseGuestBookingPurpose } from '../utils/casualContacts';
import {
  buildRecurringBookingUpdatePlan,
  type RecurringBookingEditScope,
} from '../utils/recurringBookingEdits';

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return '';
};

const getMissingSchemaColumn = (error: unknown) => {
  const message = getErrorMessage(error);
  const match = message.match(/Could not find the '([^']+)' column/i);
  return match?.[1] || null;
};

const OPTIONAL_BOOKING_COLUMNS = new Set([
  'booking_kind', 'has_conflict', 'ground_session_logged', 'location', 'location_id',
  'duty_override_reason', 'duty_assessment', 'supervision_required',
  'supervision_status', 'supervising_instructor_id', 'membership_eligibility_status',
  'membership_warning_code', 'membership_override_reason', 'membership_overridden_by',
  'membership_overridden_at', 'membership_eligibility_snapshot', 'casual_contact_id',
  'booking_purpose', 'recurrence_series_id', 'recurrence_occurrence_index',
  'recurrence_occurrence_count', 'recurrence_notifications_finalised_at',
]);

interface AddBookingOptions {
  silent?: boolean;
  acceptedBusyPeriods?: ReadonlySet<string>;
  recurrence?: {
    seriesId: string;
    occurrenceIndex: number;
    occurrenceCount: number;
  };
}

export interface BookingCancellationInput {
  reasonId?: string;
  notes?: string;
  recurringScope?: RecurringBookingEditScope;
}

type BookingUpdate = Partial<Omit<Booking, 'id' | 'flightLog'>>;

export const useBookings = (enabled = true, {
  includeCalendarNames = false,
  listenForTableChanges = true,
  loadActionSettings = true,
  loadFinancialProviders = true,
}: { includeCalendarNames?: boolean; listenForTableChanges?: boolean; loadActionSettings?: boolean; loadFinancialProviders?: boolean } = {}) => {
  const { capabilities: financialProviders } = useFinancialProviders(loadFinancialProviders);
  const financialCaptureEnabled = shouldCaptureFinancialDetails(financialProviders);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const { settings: portalSettings } = usePortalUxSettings(loadActionSettings);
  const { settings: bookingRules } = useBookingRulesSettings(loadActionSettings);
  const { settings: calendarSettings } = useCalendarSettings(loadActionSettings);
  const bookingFetchSequenceRef = useRef(0);
  const latestFullBookingFetchRef = useRef(0);
  const appliedFullBookingFetchRef = useRef(0);
  const scopedBookingRequestsRef = useRef(new Map<string, number>());
  const appliedScopedBookingRequestsRef = useRef(new Map<string, number>());
  const missingOptionalBookingColumnsRef = useRef<Set<string>>(new Set());

  const isStudentOrPilot = user?.role === 'student' || user?.role === 'pilot';
  const userRoles = user?.roles && user.roles.length > 0 ? user.roles : (user?.role ? [user.role] : []);
  const isStudentOnlyUser = userRoles.includes('student') && !userRoles.some(role => ['pilot', 'cfi', 'instructor', 'senior_instructor', 'admin'].includes(role));
  const isStaffUser = userRoles.some(role => ['admin', 'cfi', 'senior_instructor', 'instructor'].includes(role));
  const shouldUsePublicCalendarView = isStudentOrPilot && !isStaffUser;
  const getBookingSelectFields = () => shouldUsePublicCalendarView
    ? '*'
    : [
        'id',
        'student_id',
        'instructor_id',
        'external_instructor_name',
        'aircraft_id',
        'medical_operation',
        'private_aircraft_type',
        'private_aircraft_registration',
        'start_time',
        'end_time',
        'payment_type',
        'notes',
        'status',
        'booking_kind',
        'has_conflict',
        'deleted_at',
        'flight_logged',
        'ground_session_logged',
        'flight_type_id',
        'trial_flight_voucher_id',
        'is_guest_booking',
        'guest_name',
        'guest_email',
        'guest_phone',
        'guest_review_consent',
        'guest_review_consent_at',
        'casual_contact_id',
        'booking_purpose',
        'cancellation_reason_id',
        'cancellation_reason_name',
        'cancellation_notes',
        'cancellation_fee_type',
        'cancellation_fee_amount',
        'cancelled_at',
        'cancelled_by',
        'waitlist_reason',
        'waitlisted_by_defect_id',
        'location',
        'location_id',
        'duty_override_reason',
        'duty_assessment',
        'supervision_required',
        'supervision_status',
        'supervising_instructor_id',
        'membership_eligibility_status',
        'membership_warning_code',
        'membership_override_reason',
        'membership_overridden_by',
        'membership_overridden_at',
        'membership_eligibility_snapshot',
        'recurrence_series_id',
        'recurrence_occurrence_index',
        'recurrence_occurrence_count',
        'recurrence_notifications_finalised_at',
      ].filter(field => !missingOptionalBookingColumnsRef.current.has(field)).join(',');
  const flightLogCalendarFields = [
    'id',
    'booking_id',
    'landings',
    'duration',
    'tach_start',
    'tach_end',
    'engine_start',
    'engine_end',
    'total_cost',
    'notes',
    'flight_duration',
    'start_tach',
    'end_tach',
    'calculated_cost',
  ].join(',');
  const groundLogCalendarFields = 'id,booking_id,student_id,instructor_id,start_time,end_time,duration_hours,flight_type_id,payment_type,description_option_id,description_text,notes,calculated_cost,payment_status,xero_invoice_id,xero_invoice_number,xero_invoice_status,xero_sync_status,xero_sync_error';
  const mapBookingRow = (row: any, flightLog?: FlightLog, groundSessionLog?: GroundSessionLog): Booking => ({
    id: row.id,
    studentId: row.student_id,
    pilotId: row.student_id,
    instructorId: row.instructor_id || undefined,
    aircraftId: row.aircraft_id || undefined,
    medicalOperation: row.medical_operation || undefined,
    privateAircraftType: row.private_aircraft_type || undefined,
    privateAircraftRegistration: row.private_aircraft_registration || undefined,
    startTime: new Date(row.start_time),
    endTime: new Date(row.end_time),
    paymentType: row.payment_type || '',
    notes: row.notes || undefined,
    status: row.deleted_at && row.status !== 'no-show' ? 'cancelled' : row.status,
    bookingKind: row.booking_kind || 'flight',
    hasConflict: row.has_conflict || false,
    deletedAt: row.deleted_at ? new Date(row.deleted_at) : undefined,
    flightLog,
    flight_logged: row.flight_logged || false,
    groundSessionLog,
    ground_session_logged: row.ground_session_logged || false,
    flightTypeId: row.flight_type_id || undefined,
    trialFlightVoucherId: row.trial_flight_voucher_id || undefined,
    hirerName: row.guest_name || row.hirer_name || undefined,
    instructorName: row.instructor_name || undefined,
    externalInstructorName: row.external_instructor_name || undefined,
    isGuestBooking: row.is_guest_booking || false,
    guestName: row.guest_name || undefined,
    guestEmail: row.guest_email || undefined,
    guestPhone: row.guest_phone || undefined,
    guestReviewConsent: Boolean(row.guest_review_consent),
    guestReviewConsentAt: row.guest_review_consent_at ? new Date(row.guest_review_consent_at) : undefined,
    casualContactId: row.casual_contact_id || undefined,
    bookingPurpose: row.booking_purpose || (row.is_guest_booking
      ? (row.trial_flight_voucher_id ? 'trial_flight' : 'casual_flight')
      : 'standard'),
    cancellationReasonId: row.cancellation_reason_id || undefined,
    cancellationReasonName: row.cancellation_reason_name || undefined,
    cancellationNotes: row.cancellation_notes || undefined,
    cancellationFeeType: row.cancellation_fee_type || undefined,
    cancellationFeeAmount: Number(row.cancellation_fee_amount || 0),
    cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : undefined,
    cancelledBy: row.cancelled_by || undefined,
    waitlistReason: row.waitlist_reason || undefined,
    waitlistedByDefectId: row.waitlisted_by_defect_id || undefined,
    location: row.location || 'Bendigo',
    locationId: row.location_id || undefined,
    dutyOverrideReason: row.duty_override_reason || undefined,
    dutyAssessment: row.duty_assessment || undefined,
    supervisionRequired: Boolean(row.supervision_required),
    supervisionStatus: row.supervision_status || 'not_required',
    supervisingInstructorId: row.supervising_instructor_id || undefined,
    membershipEligibilityStatus: row.membership_eligibility_status || undefined,
    membershipWarningCode: row.membership_warning_code || undefined,
    membershipOverrideReason: row.membership_override_reason || undefined,
    membershipOverriddenBy: row.membership_overridden_by || undefined,
    membershipOverriddenAt: row.membership_overridden_at ? new Date(row.membership_overridden_at) : undefined,
    membershipEligibilitySnapshot: row.membership_eligibility_snapshot || undefined,
    recurrenceSeriesId: row.recurrence_series_id || undefined,
    recurrenceOccurrenceIndex: row.recurrence_occurrence_index == null
      ? undefined
      : Number(row.recurrence_occurrence_index),
    recurrenceOccurrenceCount: row.recurrence_occurrence_count == null
      ? undefined
      : Number(row.recurrence_occurrence_count),
    recurrenceNotificationsFinalisedAt: row.recurrence_notifications_finalised_at
      ? new Date(row.recurrence_notifications_finalised_at)
      : undefined,
  });

  const retryWithoutMissingOptionalColumn = async <T,>(
    error: unknown,
    operation: () => Promise<T>
  ) => {
    const missingColumn = getMissingSchemaColumn(error);
    if (!missingColumn || !OPTIONAL_BOOKING_COLUMNS.has(missingColumn)) {
      throw error;
    }
    missingOptionalBookingColumnsRef.current.add(missingColumn);
    return operation();
  };

  const withoutKnownMissingOptionalColumns = <T extends Record<string, unknown>>(payload: T): T => {
    const next = { ...payload };
    missingOptionalBookingColumnsRef.current.forEach((column) => {
      delete next[column];
    });
    return next;
  };

  const runBookingMutationWithOptionalColumnRetry = async <
    TPayload extends Record<string, unknown>,
    TResult extends { error: unknown }
  >(
    payload: TPayload,
    operation: (payload: TPayload) => Promise<TResult>
  ): Promise<TResult> => {
    let currentPayload = withoutKnownMissingOptionalColumns(payload);

    for (let attempt = 0; attempt <= OPTIONAL_BOOKING_COLUMNS.size; attempt += 1) {
      const result = await operation(currentPayload);
      if (!result.error) return result;

      const missingColumn = getMissingSchemaColumn(result.error);
      if (!missingColumn || !OPTIONAL_BOOKING_COLUMNS.has(missingColumn)) {
        return result;
      }

      missingOptionalBookingColumnsRef.current.add(missingColumn);
      currentPayload = withoutKnownMissingOptionalColumns(currentPayload);
    }

    return operation(currentPayload);
  };

  const ensureGuestPlaceholderAccount = async () => {
    const { data, error } = await supabase.functions.invoke<{ userId?: string }>('ensure-guest-account', {
      body: {},
    });

    if (error) throw error;
    if (!data?.userId) throw new Error('Guest booking account could not be prepared.');
    return data.userId;
  };

  const resolveGuestVoucherHolder = async (
    voucherId: string,
    options: { allowUnredeemedGuest?: boolean } = {}
  ) => {
    const { data, error } = await supabase
      .from('trial_flight_vouchers')
      .select(`
        id,
        code,
        status,
        expires_at,
        redeemed_by_user_id,
        recipient_name,
        recipient_email,
        purchaser_name,
        purchaser_email,
        purchaser_phone
      `)
      .eq('id', voucherId)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Linked voucher could not be found.');
    if (data.status !== 'booked' && voucherExpired(data)) throw new Error('This voucher has expired.');
    if (!data.redeemed_by_user_id && !options.allowUnredeemedGuest) {
      throw new Error(`Voucher ${data.code || voucherId} has not been redeemed into a member account yet.`);
    }

    return {
      userId: data.redeemed_by_user_id as string | undefined,
      guestName: (data.recipient_name || data.purchaser_name || '').trim(),
      guestEmail: (data.recipient_email || data.purchaser_email || '').trim(),
      guestPhone: (data.purchaser_phone || '').trim(),
    };
  };

  const validateTimingRules = (
    startTime: Date,
    endTime: Date,
    options: { enforceMinNotice?: boolean } = { enforceMinNotice: true }
  ) => {
    const now = Date.now();
    const durationHours = (endTime.getTime() - startTime.getTime()) / (60 * 60 * 1000);
    const isPastBooking = startTime.getTime() < now;

    if (endTime <= startTime) throw new Error('End time must be after start time');
    if (
      bookingRules?.enforce_max_duration &&
      durationHours > bookingRules.max_booking_duration_hours
    ) {
      throw new Error(`Bookings cannot be longer than ${bookingRules.max_booking_duration_hours} hours`);
    }
    if (!isStudentOrPilot) return;
    if (
      !isPastBooking &&
      options.enforceMinNotice !== false &&
      bookingRules?.enforce_min_notice &&
      startTime.getTime() < now + bookingRules.min_booking_notice_hours * 60 * 60 * 1000
    ) {
      throw new Error(`Bookings must be made at least ${bookingRules.min_booking_notice_hours} hours in advance`);
    }
    if (
      bookingRules?.enforce_max_advance &&
      startTime.getTime() > now + bookingRules.max_booking_advance_days * 24 * 60 * 60 * 1000
    ) {
      throw new Error(`Bookings can only be made up to ${bookingRules.max_booking_advance_days} days in advance`);
    }
  };

  const assessDutyBooking = async (
    bookingData: Pick<Booking, 'instructorId' | 'startTime' | 'endTime' | 'dutyOverrideReason'>,
    excludingBookingId?: string
  ) => {
    if (bookingRules?.fatigue_rules_enabled === false || !bookingData.instructorId) {
      return { assessment: null as DutyAssessment | null, overrideReason: bookingData.dutyOverrideReason };
    }
    const { data, error: assessmentError } = await supabase.rpc('assess_instructor_duty_booking', {
      p_instructor_id: bookingData.instructorId,
      p_start: new Date(bookingData.startTime).toISOString(),
      p_end: new Date(bookingData.endTime).toISOString(),
      p_exclude_booking_id: excludingBookingId || null,
    });
    if (assessmentError) {
      console.error('Server duty assessment failed', assessmentError);
      throw new Error('The duty assessment could not be completed. The booking has not been saved.');
    }
    const assessment = data as DutyAssessment;
    if (assessment?.result !== 'warning') {
      return { assessment, overrideReason: undefined };
    }
    if (bookingData.dutyOverrideReason?.trim().length && bookingData.dutyOverrideReason.trim().length >= 10) {
      return { assessment, overrideReason: bookingData.dutyOverrideReason.trim() };
    }
    const warningText = (assessment.warnings || []).map(warning => `• ${warning.message}`).join('\n');
    const reason = window.prompt(`Duty-limit warning\n\n${warningText}\n\nYou may continue, but must provide a reason (at least 10 characters):`);
    if (!reason || reason.trim().length < 10) {
      throw new Error('Booking cancelled: a reason of at least 10 characters is required to continue after a duty warning.');
    }
    return { assessment, overrideReason: reason.trim() };
  };

  const fetchBookings = async ({ silent = false, bookingIds }: { silent?: boolean; bookingIds?: string[] } = {}) => {
    const fetchSequence = ++bookingFetchSequenceRef.current;
    if (bookingIds?.length === 0) return;
    if (bookingIds) {
      bookingIds.forEach(id => scopedBookingRequestsRef.current.set(id, fetchSequence));
    } else {
      latestFullBookingFetchRef.current = fetchSequence;
    }
    if (!enabled) {
      setBookings([]);
      setLoading(false);
      setError(null);
      return;
    }

    const isCurrentFullFetch = () => !bookingIds && fetchSequence === latestFullBookingFetchRef.current;
    const isCurrentScopedFetch = (id: string) =>
      fetchSequence > appliedFullBookingFetchRef.current && scopedBookingRequestsRef.current.get(id) === fetchSequence;

    try {
      if (!silent && !bookingIds) setLoading(true);

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Request timeout')), 15000)
      );

      const runBookingsQuery = async () => {
        let query = supabase
          .from(shouldUsePublicCalendarView ? 'calendar_booking_public' : 'bookings')
          // A left embed keeps every booking visible and applies each log table's existing RLS.
          .select(`${getBookingSelectFields()},flight_logs(${flightLogCalendarFields}),ground_session_logs(${groundLogCalendarFields})`);
        if (bookingIds?.length === 1) query = query.eq('id', bookingIds[0]);
        else if (bookingIds) query = query.in('id', bookingIds);
        const bookingsPromise = loadPagedQuery((from, to) => query
          .order('start_time', { ascending: false }).order('id').range(from, to));

        return Promise.race([
          bookingsPromise,
          timeoutPromise
        ]) as Promise<{ data: any[] | null; error: any }>;
      };

      let { data: bookingsData, error: bookingsError } = await runBookingsQuery();
      if (bookingsError) {
        try {
          ({ data: bookingsData, error: bookingsError } = await retryWithoutMissingOptionalColumn(
            bookingsError,
            runBookingsQuery
          ));
        } catch (retryError) {
          bookingsError = retryError;
        }
      }

      if (bookingsError) {
        console.error('Bookings error:', bookingsError);
        throw new Error(bookingsError.message || 'Failed to fetch bookings');
      }

      // Shared kiosk sessions cannot read the full member directory. The existing
      // calendar view supplies authorised display names without exposing profiles.
      if (includeCalendarNames && !shouldUsePublicCalendarView && bookingsData?.length) {
        const namesByBooking = new Map<string, { hirer_name: string | null; instructor_name: string | null }>();
        for (let offset = 0; offset < bookingsData.length; offset += 150) {
          const { data: names, error: namesError } = await supabase
            .from('calendar_booking_public')
            .select('id,hirer_name,instructor_name')
            .in('id', bookingsData.slice(offset, offset + 150).map(row => row.id));
          if (namesError) {
            console.error('Failed to load kiosk booking names:', namesError);
            break;
          }
          (names || []).forEach(row => namesByBooking.set(row.id, row));
        }
        bookingsData = bookingsData.map(row => ({ ...row, ...namesByBooking.get(row.id) }));
      }

      // PostgREST returns arrays or objects depending on relationship cardinality.
      const flightLogsData = (bookingsData || []).flatMap(row => row.flight_logs ?? []);
      const groundSessionLogsData = (bookingsData || []).flatMap(row => row.ground_session_logs ?? []);

      const flightLogsMap = new Map(flightLogsData?.map(fl => [fl.booking_id, {
        id: fl.id,
        bookingId: fl.booking_id,
        landings: fl.landings,
        duration: parseFloat(fl.duration ?? fl.flight_duration ?? 0),
        tachStart: parseFloat(fl.tach_start ?? fl.start_tach ?? 0),
        tachEnd: parseFloat(fl.tach_end ?? fl.end_tach ?? 0),
        engineStart: parseFloat(fl.engine_start),
        engineEnd: parseFloat(fl.engine_end),
        totalCost: parseFloat(fl.total_cost ?? fl.calculated_cost ?? 0),
        notes: fl.notes
      } as FlightLog]) || []);

      const groundSessionLogsMap = new Map(groundSessionLogsData?.map(log => [log.booking_id, {
        id: log.id,
        bookingId: log.booking_id,
        studentId: log.student_id,
        instructorId: log.instructor_id,
        startTime: log.start_time,
        endTime: log.end_time,
        durationHours: Number(log.duration_hours || 0),
        flightTypeId: log.flight_type_id || undefined,
        paymentType: log.payment_type || '',
        descriptionOptionId: log.description_option_id || undefined,
        descriptionText: log.description_text || undefined,
        notes: log.notes || undefined,
        calculatedCost: Number(log.calculated_cost || 0),
        paymentStatus: log.payment_status || 'pending',
        xeroInvoiceId: log.xero_invoice_id || null,
        xeroInvoiceNumber: log.xero_invoice_number || null,
        xeroInvoiceStatus: log.xero_invoice_status || null,
        xeroSyncStatus: log.xero_sync_status || null,
        xeroSyncError: log.xero_sync_error || null,
      } as GroundSessionLog]) || []);

      const combinedBookings: Booking[] = (bookingsData || []).map(b =>
        mapBookingRow(b, flightLogsMap.get(b.id), groundSessionLogsMap.get(b.id))
      );

      if (bookingIds) {
        // A later full refresh or a newer request for this row takes precedence.
        const refreshedIds = new Set(bookingIds.filter(isCurrentScopedFetch));
        if (!refreshedIds.size) return;
        refreshedIds.forEach(id => appliedScopedBookingRequestsRef.current.set(id, fetchSequence));
        setBookings(previous => [
          ...previous.filter(booking => !refreshedIds.has(booking.id)),
          ...combinedBookings.filter(booking => refreshedIds.has(booking.id)),
        ].sort((a, b) => b.startTime.getTime() - a.startTime.getTime() || a.id.localeCompare(b.id)));
      } else if (isCurrentFullFetch()) {
        appliedFullBookingFetchRef.current = fetchSequence;
        // Preserve scoped results received while this full refresh was in flight.
        const newerIds = new Set<string>();
        for (const [id, sequence] of appliedScopedBookingRequestsRef.current) {
          if (sequence > fetchSequence) newerIds.add(id);
          else appliedScopedBookingRequestsRef.current.delete(id);
        }
        setBookings(previous => newerIds.size ? [
          ...combinedBookings.filter(booking => !newerIds.has(booking.id)),
          ...previous.filter(booking => newerIds.has(booking.id)),
        ].sort((a, b) => b.startTime.getTime() - a.startTime.getTime() || a.id.localeCompare(b.id)) : combinedBookings);
        setError(null);
      }
    } catch (err) {
      console.error('Error fetching bookings:', err);
      if (isCurrentFullFetch() || bookingIds?.some(isCurrentScopedFetch)) {
        setError(err instanceof Error ? err.message : 'Failed to fetch bookings');
      }
    } finally {
      if (bookingIds) {
        bookingIds.forEach(id => {
          if (scopedBookingRequestsRef.current.get(id) === fetchSequence) scopedBookingRequestsRef.current.delete(id);
        });
      } else if (isCurrentFullFetch()) setLoading(false);
    }
  };

  const timeRangesOverlap = (
    aStart: Date | string,
    aEnd: Date | string,
    bStart: Date | string,
    bEnd: Date | string
  ) => new Date(aStart) < new Date(bEnd) && new Date(aEnd) > new Date(bStart);

  const checkInstructorBookingAvailability = async (
    instructorId: string | null | undefined,
    periods: CalendarBookingPeriod[],
    acceptedBusyPeriods: ReadonlySet<string> = new Set(),
  ) => {
    if (!instructorId || periods.length === 0) return acceptedBusyPeriods;

    const bookingStartDate = periods.map(period => getSydneyDateTimeParts(period.startTime).date).sort()[0];
    const bookingEndDate = periods.map(period => getSydneyDateTimeParts(period.endTime).date).sort().at(-1)!;

    const { data, error } = await supabase
      .from('instructor_absences')
      .select('id,start_date,end_date,start_time,end_time,reason,available_for_supervision,updated_at')
      .or(`user_id.eq.${instructorId},instructor_id.eq.${instructorId}`)
      .lte('start_date', bookingEndDate)
      .gte('end_date', bookingStartDate)
      .order('start_date');

    if (error) {
      console.error('Error checking instructor absences:', error);
      throw new Error('Could not check instructor availability');
    }

    const absences = (data || []).filter(absence =>
      periods.some(period => doesTemporaryDowntimeOverlapBooking({
        startDate: absence.start_date,
        endDate: absence.end_date,
        startTime: absence.start_time?.slice(0, 5),
        endTime: absence.end_time?.slice(0, 5),
      }, period))
    );
    const offDuty = absences.find(absence => absence.available_for_supervision !== true);
    if (offDuty) {
      const reason = offDuty.reason?.trim();
      throw new Error(`Instructor is off duty during that time${reason ? ` (${reason})` : ''}`);
    }

    const absenceKey = (absence: (typeof absences)[number]) => `${absence.id}:${absence.updated_at}`;
    const busy = absences.filter(absence => !acceptedBusyPeriods.has(absenceKey(absence)));
    if (!busy.length) return acceptedBusyPeriods;

    const formatter = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const describeDate = (date: string) => formatter.format(new Date(`${date}T00:00:00Z`));
    const details = busy.map(absence => {
      const date = absence.start_date === absence.end_date
        ? describeDate(absence.start_date)
        : `${describeDate(absence.start_date)} – ${describeDate(absence.end_date)}`;
      const time = absence.start_time && absence.end_time
        ? `${absence.start_time.slice(0, 5)}–${absence.end_time.slice(0, 5)}`
        : 'All day';
      return `${date}, ${time}${absence.reason?.trim() ? ` — ${absence.reason.trim()}` : ''}`;
    });
    const summary = periods.length === 1 ? 'This booking overlaps' : 'One or more bookings overlap';
    if (!window.confirm(`${summary} a period when the instructor is marked Busy.\n\n${details.join('\n')}\n\nContinue?`)) {
      throw new BusyBookingCancelled();
    }
    return new Set([...acceptedBusyPeriods, ...busy.map(absenceKey)]);
  };

  const confirmRecurringInstructorAvailability = async (
    instructorId: string | undefined,
    startTimes: Date[],
    durationMs: number,
  ) => {
    try {
      return await checkInstructorBookingAvailability(instructorId, startTimes.map(startTime => ({
        startTime,
        endTime: new Date(startTime.getTime() + durationMs),
      })));
    } catch (error) {
      if (!(error instanceof BusyBookingCancelled)) toast.error(getErrorMessage(error) || 'Could not check instructor availability');
      throw error;
    }
  };

  const findConfirmedConflicts = (
    bookingData: Pick<Booking, 'aircraftId' | 'instructorId' | 'startTime' | 'endTime'>,
    excludingBookingId?: string
  ) => bookings.filter(existing =>
    existing.id !== excludingBookingId &&
    !existing.hasConflict &&
    (existing.status === 'confirmed' || existing.status === 'pending_supervision') &&
    timeRangesOverlap(bookingData.startTime, bookingData.endTime, existing.startTime, existing.endTime) &&
    (
      aircraftResourcesConflict(existing.aircraftId, bookingData.aircraftId) ||
      Boolean(bookingData.instructorId && existing.instructorId === bookingData.instructorId)
    )
  );

  const addBooking = async (bookingData: Omit<Booking, 'id' | 'flightLog'>, options: AddBookingOptions = {}) => {
    try {
      const privateError = privateAircraftValidationError(bookingData, 'booking');
      if (privateError) throw new Error(privateError);
      if (hasPrivateRegistrationOverlap(bookingData, bookings)) {
        toast('Another booking uses this private aircraft registration at the same time. Check the aircraft arrangements.', { icon: '⚠️', duration: 8000 });
      }

      let resolvedStudentId = bookingData.studentId;
      let resolvedGuestName = bookingData.guestName?.trim() || '';
      let resolvedGuestEmail = bookingData.guestEmail?.trim() || '';
      let resolvedGuestPhone = bookingData.guestPhone?.trim() || '';
      if (bookingData.isGuestBooking && bookingData.trialFlightVoucherId) {
        const voucherHolder = await resolveGuestVoucherHolder(bookingData.trialFlightVoucherId, {
          allowUnredeemedGuest: true,
        });
        resolvedStudentId = voucherHolder.userId || resolvedStudentId;
        resolvedGuestName = resolvedGuestName || voucherHolder.guestName;
        resolvedGuestEmail = resolvedGuestEmail || voucherHolder.guestEmail;
        resolvedGuestPhone = resolvedGuestPhone || voucherHolder.guestPhone;
      }

      if (bookingData.isGuestBooking && !resolvedStudentId) {
        resolvedStudentId = await ensureGuestPlaceholderAccount();
      }

      if ((user?.role === 'student' || user?.role === 'pilot') && !portalSettings.allow_self_booking) {
        throw new Error('Student self-booking is disabled. Please contact the club.');
      }

      if (
        isStudentOrPilot &&
        bookingData.startTime.getTime() > Date.now() + portalSettings.max_advance_booking_days * 24 * 60 * 60 * 1000
      ) {
        throw new Error(`Bookings can only be made up to ${portalSettings.max_advance_booking_days} days in advance`);
      }

      // Student-only users need approval; pilots can hire without instructor approval unless the organisation rule says otherwise.
      let needsApproval = isStudentOnlyUser ||
        Boolean(bookingRules?.require_instructor_approval && !bookingData.instructorId && !bookingData.externalInstructorName);

      validateTimingRules(bookingData.startTime, bookingData.endTime, {
        enforceMinNotice: Boolean(bookingData.instructorId || bookingData.externalInstructorName),
      });
      if (!options.silent && bookingData.startTime.getTime() < Date.now()) {
        toast('Warning: this booking is being created in the past.');
      }

      // Validate required fields
      if (!resolvedStudentId || resolvedStudentId.trim() === '') {
        throw new Error('Student is required');
      }
      const effectiveKind = bookingData.bookingKind === 'ground' || !bookingData.aircraftId ? 'ground' : 'flight';
      if (effectiveKind !== 'ground' && (!bookingData.aircraftId || bookingData.aircraftId.trim() === '')) {
        throw new Error('Aircraft is required');
      }
      if (effectiveKind === 'ground' && (!bookingData.instructorId || bookingData.instructorId.trim() === '')) {
        throw new Error('Instructor is required for ground sessions');
      }
      if (bookingData.isGuestBooking) {
        if (!resolvedGuestName) throw new Error('Guest name is required');
        if (!bookingData.trialFlightVoucherId && !resolvedGuestPhone) throw new Error('Guest phone number is required');
        if (resolvedGuestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedGuestEmail)) throw new Error('Enter a valid guest email address or leave it blank');
      }

      if (isStudentOnlyUser && !bookingData.instructorId) {
        throw new Error('Students need an instructor assigned before booking an aircraft solo. Pilots can book solo.');
      }

      await checkInstructorBookingAvailability(bookingData.instructorId, [bookingData], options.acceptedBusyPeriods);
      const dutyResult = await assessDutyBooking(bookingData);

      const conflicts = findConfirmedConflicts(bookingData);
      const isWaitlisted = conflicts.length > 0;
      if (isWaitlisted && calendarSettings?.conflict_rules === 'block') {
        throw new Error('This booking conflicts with an existing confirmed booking');
      }

      if (isWaitlisted && calendarSettings?.conflict_rules === 'approval') needsApproval = true;

      const bookingStatus = needsApproval ? 'pending_approval' : bookingData.status;
      const bookingPurpose = bookingData.isGuestBooking
        ? normaliseGuestBookingPurpose(bookingData.bookingPurpose, Boolean(bookingData.trialFlightVoucherId))
        : bookingData.bookingPurpose || 'standard';

      const insertData = {
        student_id: resolvedStudentId,
        instructor_id: bookingData.instructorId && bookingData.instructorId.trim() !== '' ? bookingData.instructorId : null,
        aircraft_id: effectiveKind === 'ground' ? null : bookingData.aircraftId,
        medical_operation: bookingData.medicalOperation || null,
        ...(bookingData.externalInstructorName && { external_instructor_name: bookingData.externalInstructorName.trim() }),
        private_aircraft_type: bookingData.privateAircraftType?.trim() || null,
        private_aircraft_registration: normaliseAircraftRegistration(bookingData.privateAircraftRegistration) || null,
        start_time: bookingData.startTime.toISOString(),
        end_time: bookingData.endTime.toISOString(),
        payment_type: bookingData.paymentType,
        notes: bookingData.notes || null,
        status: bookingStatus,
        booking_kind: effectiveKind,
        has_conflict: isWaitlisted,
        flight_type_id: bookingData.flightTypeId || null,
        trial_flight_voucher_id: bookingData.trialFlightVoucherId || null,
        is_guest_booking: bookingData.isGuestBooking || false,
        guest_name: bookingData.isGuestBooking ? resolvedGuestName || null : null,
        guest_email: bookingData.isGuestBooking ? resolvedGuestEmail || null : null,
        guest_phone: bookingData.isGuestBooking ? resolvedGuestPhone || null : null,
        guest_review_consent: bookingData.isGuestBooking && Boolean(bookingData.guestReviewConsent),
        casual_contact_id: bookingData.casualContactId || null,
        booking_purpose: bookingPurpose,
        location: bookingData.location?.trim() || 'Bendigo',
        location_id: bookingData.locationId || null,
        duty_override_reason: dutyResult.overrideReason || null,
        membership_override_reason: bookingData.membershipOverrideReason?.trim() || null,
        recurrence_series_id: options.recurrence?.seriesId || null,
        recurrence_occurrence_index: options.recurrence?.occurrenceIndex || null,
        recurrence_occurrence_count: options.recurrence?.occurrenceCount || null,
      };

      console.log('Insert data:', insertData);

      const runInsert = async (payload: typeof insertData) => supabase
        .from('bookings')
        .insert(payload)
        .select(getBookingSelectFields());

      const { data, error } = await runBookingMutationWithOptionalColumnRetry(insertData, runInsert);

      if (error) {
        console.error('Supabase error details:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
          full: error
        });
        const errorMsg = portalMessage(error.message || error.details, 'Check the booking details and try again.');
        const createError = new Error(errorMsg) as Error & { alreadyToasted?: boolean };
        createError.alreadyToasted = true;
        toast.error(`Failed to create booking: ${errorMsg}`);
        throw createError;
      }

      console.log('Booking created:', data);
      const createdRows = data as unknown as Array<Record<string, unknown>> | null;
      const createdBooking = createdRows?.[0];
      if (typeof createdBooking?.id === 'string') {
        setBookings(prev => [mapBookingRow(createdBooking, undefined, undefined), ...prev]);
        requestBookingCalendarRefresh({
          bookingId: createdBooking.id,
          reason: 'booking-created',
        });
      }

      // Send approval notifications if needed
      if (needsApproval && typeof createdBooking?.id === 'string') {
        const { error: notifyError } = await supabase
          .rpc('notify_instructor_booking_request', {
            booking_id: createdBooking.id
          });

        if (notifyError) {
          console.error('Error sending approval notifications:', notifyError);
        }
      }

      if (options.silent) {
        return;
      }

      if (createdBooking?.has_conflict) {
        toast('This booking overlaps an existing booking, so it has been placed on the waiting list.');
      } else if (needsApproval) {
        toast.success('Booking request submitted - awaiting approval');
      } else {
        toast.success('Booking created successfully');
      }
    } catch (err: any) {
      if (err instanceof BusyBookingCancelled) throw err;
      console.error('Error adding booking:', err);
      console.error('Error details:', {
        message: err?.message,
        details: err?.details,
        hint: err?.hint,
        code: err?.code
      });

      const errorMessage = err?.message || err?.details || 'Unknown error occurred';
      if (!err?.alreadyToasted) {
        toast.error(`Failed to create booking: ${errorMessage}`);
      }
      throw err;
    }
  };

  const finaliseRecurringBookingSeries = async (seriesId: string) => {
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { error: finaliseError } = await supabase.rpc('finalise_recurring_booking_series', {
        p_series_id: seriesId,
      });
      if (!finaliseError) return;
      lastError = finaliseError;
      if (attempt < 2) {
        await new Promise(resolve => window.setTimeout(resolve, 200 * (attempt + 1)));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(getErrorMessage(lastError) || 'Recurring booking notifications could not be finalised');
  };

  const updateRecurringBookingSeries = async (
    id: string,
    bookingData: Partial<Omit<Booking, 'id' | 'flightLog'>>,
    silent = false,
  ) => {
    try {
      const currentBooking = bookings.find(booking => booking.id === id);
      if (!currentBooking) {
        throw new Error('The selected booking could not be found. Refresh the calendar and try again.');
      }
      if (!currentBooking.recurrenceSeriesId || currentBooking.recurrenceOccurrenceIndex == null) {
        throw new Error('This booking is not linked to a recurring series.');
      }
      const newStartTime = bookingData.startTime
        ? new Date(bookingData.startTime)
        : new Date(currentBooking.startTime);
      const newEndTime = bookingData.endTime
        ? new Date(bookingData.endTime)
        : new Date(currentBooking.endTime);
      const updatePlan = buildRecurringBookingUpdatePlan(
        bookings,
        currentBooking,
        newStartTime,
        newEndTime,
      );

      let resolvedStudentId = bookingData.studentId ?? currentBooking.studentId;
      let resolvedGuestName = bookingData.guestName?.trim() ?? currentBooking.guestName?.trim();
      let resolvedGuestEmail = bookingData.guestEmail?.trim() ?? currentBooking.guestEmail?.trim();
      let resolvedGuestPhone = bookingData.guestPhone?.trim() ?? currentBooking.guestPhone?.trim();
      const trialFlightVoucherId = bookingData.trialFlightVoucherId ?? currentBooking.trialFlightVoucherId;
      const isGuestBooking = bookingData.isGuestBooking ?? currentBooking.isGuestBooking ?? false;

      if (isGuestBooking && trialFlightVoucherId) {
        const voucherHolder = await resolveGuestVoucherHolder(trialFlightVoucherId, {
          allowUnredeemedGuest: true,
        });
        resolvedStudentId = voucherHolder.userId || resolvedStudentId;
        resolvedGuestName = resolvedGuestName || voucherHolder.guestName;
        resolvedGuestEmail = resolvedGuestEmail || voucherHolder.guestEmail;
        resolvedGuestPhone = resolvedGuestPhone || voucherHolder.guestPhone;
      }
      if (isGuestBooking && !resolvedStudentId) {
        resolvedStudentId = await ensureGuestPlaceholderAccount();
      }
      if (!resolvedStudentId) throw new Error('Student is required');

      const instructorId = bookingData.instructorId !== undefined
        ? bookingData.instructorId?.trim() || undefined
        : currentBooking.instructorId;
      const requestedExternalName = bookingData.externalInstructorName?.trim();
      const externalInstructorChange = requestedExternalName !== undefined
        && requestedExternalName !== (currentBooking.externalInstructorName || '')
        ? requestedExternalName : null;
      const requestedAircraftId = bookingData.aircraftId !== undefined
        ? bookingData.aircraftId?.trim() || undefined
        : currentBooking.aircraftId;
      const bookingKind = bookingData.bookingKind
        || (!requestedAircraftId ? 'ground' : currentBooking.bookingKind || 'flight');
      const aircraftId = bookingKind === 'ground' ? undefined : requestedAircraftId;

      if (bookingKind === 'flight' && !aircraftId) throw new Error('Aircraft is required');
      if (bookingKind === 'ground' && !instructorId) {
        throw new Error('Instructor is required for ground sessions');
      }
      if (isGuestBooking) {
        if (!resolvedGuestName) throw new Error('Guest name is required');
        if (!trialFlightVoucherId && !resolvedGuestPhone) throw new Error('Guest phone number is required');
        if (resolvedGuestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedGuestEmail)) throw new Error('Enter a valid guest email address or leave it blank');
      }

      for (const target of updatePlan) {
        validateTimingRules(target.startTime, target.endTime, {
          enforceMinNotice: Boolean(instructorId || (externalInstructorChange ?? currentBooking.externalInstructorName)),
        });
      }
      await checkInstructorBookingAvailability(instructorId, updatePlan);

      const bookingPurpose = isGuestBooking
        ? normaliseGuestBookingPurpose(
          bookingData.bookingPurpose ?? currentBooking.bookingPurpose,
          Boolean(trialFlightVoucherId),
        )
        : bookingData.bookingPurpose ?? currentBooking.bookingPurpose ?? 'standard';

      const runSeriesUpdate = async (dutyOverrideReason?: string) => supabase.rpc(
        'update_recurring_booking_series_with_medicals',
        {
          p_booking_id: id,
          p_new_start: newStartTime.toISOString(),
          p_new_end: newEndTime.toISOString(),
          p_student_id: resolvedStudentId,
          p_instructor_id: instructorId || null,
          p_external_instructor_name: externalInstructorChange,
          p_aircraft_id: aircraftId || null,
          p_medical_operation: bookingData.medicalOperation === undefined
            ? currentBooking.medicalOperation ?? null
            : bookingData.medicalOperation,
          p_private_aircraft_type: bookingData.privateAircraftType ?? currentBooking.privateAircraftType ?? null,
          p_private_aircraft_registration: bookingData.privateAircraftRegistration ?? currentBooking.privateAircraftRegistration ?? null,
          p_payment_type: bookingData.paymentType ?? currentBooking.paymentType ?? '',
          p_notes: bookingData.notes ?? currentBooking.notes ?? null,
          p_booking_kind: bookingKind,
          p_flight_type_id: bookingData.flightTypeId ?? currentBooking.flightTypeId ?? null,
          p_is_guest_booking: isGuestBooking,
          p_guest_name: resolvedGuestName || null,
          p_guest_email: resolvedGuestEmail || null,
          p_guest_phone: resolvedGuestPhone || null,
          p_trial_flight_voucher_id: trialFlightVoucherId || null,
          p_casual_contact_id: bookingData.casualContactId ?? currentBooking.casualContactId ?? null,
          p_booking_purpose: bookingPurpose,
          p_location: bookingData.location ?? currentBooking.location ?? 'Bendigo',
          p_location_id: bookingData.locationId ?? currentBooking.locationId ?? null,
          p_duty_override_reason: dutyOverrideReason || null,
          p_membership_override_reason: bookingData.membershipOverrideReason || null,
        },
      );

      let dutyOverrideReason = bookingData.dutyOverrideReason?.trim() || undefined;
      let response = await runSeriesUpdate(dutyOverrideReason);
      if (response.error) {
        const errorMessage = getErrorMessage(response.error);
        const dutyMarker = 'DUTY_OVERRIDE_REQUIRED|';
        const markerIndex = errorMessage.indexOf(dutyMarker);
        if (markerIndex >= 0 && !dutyOverrideReason) {
          let warningText = 'One or more future bookings would exceed a configured duty limit.';
          try {
            const assessment = JSON.parse(errorMessage.slice(markerIndex + dutyMarker.length)) as DutyAssessment;
            const messages = (assessment.warnings || []).map(warning => `• ${warning.message}`);
            if (messages.length > 0) warningText = messages.join('\n');
          } catch {
            // The database hint still supplies a useful fallback if a provider
            // wraps or truncates the structured assessment payload.
          }

          const reason = window.prompt(
            `Duty-limit warning for the recurring series\n\n${warningText}\n\n`
            + 'You may continue, but must provide one reason for the affected series (at least 10 characters):',
          );
          if (!reason || reason.trim().length < 10) {
            throw new Error('Series update cancelled: a reason of at least 10 characters is required after a duty warning.');
          }
          dutyOverrideReason = reason.trim();
          response = await runSeriesUpdate(dutyOverrideReason);
        }
      }
      if (response.error) throw response.error;

      const result = response.data as { updatedCount?: number } | null;
      const updatedCount = Number(result?.updatedCount || updatePlan.length);
      await fetchBookings({ silent: true });
      requestBookingCalendarRefresh({ bookingId: id, reason: 'recurring-bookings-updated' });
      if (!silent) {
        toast.success(`${updatedCount} recurring ${updatedCount === 1 ? 'booking' : 'bookings'} updated`);
      }
      return updatedCount;
    } catch (err) {
      if (err instanceof BusyBookingCancelled) throw err;
      console.error('Error updating recurring booking series:', err);
      if (!silent) {
        toast.error(getErrorMessage(err) || 'Failed to update recurring booking series');
      }
      throw err;
    }
  };

  const updateBooking = async (id: string, bookingData: BookingUpdate, silent = false, { reinstate = false } = {}) => {
    try {
      const updateData: any = {};
      if (bookingData.medicalOperation !== undefined) updateData.medical_operation = bookingData.medicalOperation || null;
      if (bookingData.privateAircraftType !== undefined) updateData.private_aircraft_type = bookingData.privateAircraftType.trim() || null;
      if (bookingData.privateAircraftRegistration !== undefined) updateData.private_aircraft_registration = normaliseAircraftRegistration(bookingData.privateAircraftRegistration) || null;
      const currentBooking = bookings.find(b => b.id === id);
      if (reinstate && (!currentBooking || currentBooking.status !== 'cancelled')) {
        throw new Error('This booking is no longer cancelled. Refresh the calendar and try again.');
      }
      if (bookingData.medicalOperation === undefined && currentBooking?.medicalOperation
        && ((bookingData.aircraftId !== undefined && bookingData.aircraftId !== currentBooking.aircraftId)
          || (bookingData.privateAircraftRegistration !== undefined && bookingData.privateAircraftRegistration !== currentBooking.privateAircraftRegistration))) {
        updateData.medical_operation = null;
      }
      if (currentBooking && hasPrivateRegistrationOverlap({ ...currentBooking, ...bookingData, id }, bookings)) {
        toast('Another booking uses this private aircraft registration at the same time. Check the aircraft arrangements.', { icon: '⚠️', duration: 8000 });
      }
      let resolvedStudentId = bookingData.studentId;
      let resolvedGuestName = bookingData.guestName?.trim();
      let resolvedGuestEmail = bookingData.guestEmail?.trim();
      let resolvedGuestPhone = bookingData.guestPhone?.trim();
      if (bookingData.isGuestBooking && bookingData.trialFlightVoucherId) {
        const voucherHolder = await resolveGuestVoucherHolder(bookingData.trialFlightVoucherId, {
          allowUnredeemedGuest: true,
        });
        resolvedStudentId = voucherHolder.userId || resolvedStudentId;
        resolvedGuestName = resolvedGuestName || voucherHolder.guestName;
        resolvedGuestEmail = resolvedGuestEmail || voucherHolder.guestEmail;
        resolvedGuestPhone = resolvedGuestPhone || voucherHolder.guestPhone;
      }

      if (bookingData.isGuestBooking && !resolvedStudentId) {
        resolvedStudentId = await ensureGuestPlaceholderAccount();
      }

      if (resolvedStudentId !== undefined) {
        if (!resolvedStudentId || resolvedStudentId.trim() === '') {
          throw new Error('Student is required');
        }
        updateData.student_id = resolvedStudentId;
      }
      // An omitted field leaves the assignment alone. A blank selection clears it.
      const effectiveInstructorId = bookingData.instructorId === undefined
        ? currentBooking?.instructorId
        : bookingData.instructorId?.trim() || undefined;
      if (bookingData.instructorId !== undefined) updateData.instructor_id = effectiveInstructorId ?? null;
      const externalInstructorName = effectiveInstructorId
        ? undefined
        : bookingData.externalInstructorName === undefined
          ? currentBooking?.externalInstructorName
          : bookingData.externalInstructorName.trim() || undefined;
      if (bookingData.externalInstructorName !== undefined || (effectiveInstructorId && currentBooking?.externalInstructorName)) {
        updateData.external_instructor_name = externalInstructorName ?? null;
      }
      const hasAircraftUpdate = bookingData.aircraftId !== undefined;
      const blankAircraftUpdate = hasAircraftUpdate && (!bookingData.aircraftId || bookingData.aircraftId.trim() === '');
      const effectiveKind = bookingData.bookingKind || (blankAircraftUpdate ? 'ground' : currentBooking?.bookingKind || 'flight');

      if (bookingData.aircraftId !== undefined) {
        if (effectiveKind !== 'ground' && (!bookingData.aircraftId || bookingData.aircraftId.trim() === '')) {
          throw new Error('Aircraft is required');
        }
        updateData.aircraft_id = effectiveKind === 'ground' ? null : bookingData.aircraftId || null;
      }
      if (bookingData.startTime !== undefined) updateData.start_time = bookingData.startTime.toISOString();
      if (bookingData.endTime !== undefined) updateData.end_time = bookingData.endTime.toISOString();
      if (bookingData.paymentType !== undefined) updateData.payment_type = bookingData.paymentType;
      if (bookingData.notes !== undefined) updateData.notes = bookingData.notes || null;
      if (reinstate) {
        updateData.status = 'confirmed';
        updateData.deleted_at = null;
      } else if (bookingData.status !== undefined) {
        updateData.status = bookingData.status;
      }
      if ((bookingData.bookingKind !== undefined || effectiveKind === 'ground') && !missingOptionalBookingColumnsRef.current.has('booking_kind')) {
        updateData.booking_kind = effectiveKind;
      }
      if (bookingData.flightTypeId !== undefined) updateData.flight_type_id = bookingData.flightTypeId || null;
      if (bookingData.trialFlightVoucherId !== undefined) updateData.trial_flight_voucher_id = bookingData.trialFlightVoucherId || null;
      if (bookingData.isGuestBooking !== undefined) updateData.is_guest_booking = bookingData.isGuestBooking;
      if (bookingData.guestName !== undefined || bookingData.trialFlightVoucherId) updateData.guest_name = resolvedGuestName || null;
      if (bookingData.guestEmail !== undefined || bookingData.trialFlightVoucherId) updateData.guest_email = resolvedGuestEmail || null;
      if (bookingData.guestPhone !== undefined || bookingData.trialFlightVoucherId) updateData.guest_phone = resolvedGuestPhone || null;
      if (bookingData.guestReviewConsent !== undefined) {
        updateData.guest_review_consent = Boolean(bookingData.isGuestBooking ?? currentBooking?.isGuestBooking) && Boolean(bookingData.guestReviewConsent);
      }
      if (bookingData.casualContactId !== undefined) updateData.casual_contact_id = bookingData.casualContactId || null;
      if (bookingData.bookingPurpose !== undefined || bookingData.isGuestBooking !== undefined || bookingData.trialFlightVoucherId !== undefined) {
        const nextIsGuest = bookingData.isGuestBooking ?? currentBooking?.isGuestBooking ?? false;
        updateData.booking_purpose = nextIsGuest
          ? normaliseGuestBookingPurpose(
            bookingData.bookingPurpose ?? currentBooking?.bookingPurpose,
            Boolean(bookingData.trialFlightVoucherId ?? currentBooking?.trialFlightVoucherId),
          )
          : bookingData.bookingPurpose ?? currentBooking?.bookingPurpose ?? 'standard';
      }
      if (bookingData.location !== undefined) updateData.location = bookingData.location?.trim() || null;
      if (bookingData.locationId !== undefined) updateData.location_id = bookingData.locationId || null;

      if (effectiveKind === 'ground') {
        updateData.aircraft_id = null;
        if (!effectiveInstructorId) {
          throw new Error('Instructor is required for ground sessions');
        }
      }

      if (bookingData.isGuestBooking) {
        if (!resolvedGuestName) throw new Error('Guest name is required');
        if (!bookingData.trialFlightVoucherId && !resolvedGuestPhone) throw new Error('Guest phone number is required');
        if (resolvedGuestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedGuestEmail)) throw new Error('Enter a valid guest email address or leave it blank');
      }

      const candidateBooking = currentBooking
        ? { ...currentBooking, ...bookingData, instructorId: effectiveInstructorId, externalInstructorName, ...(resolvedStudentId !== undefined ? { studentId: resolvedStudentId } : {}) }
        : null;
      const conflicts = candidateBooking ? findConfirmedConflicts(candidateBooking, id) : [];
      const isWaitlisted = conflicts.length > 0;
      if (candidateBooking && (
        bookingData.startTime !== undefined ||
        bookingData.endTime !== undefined
      )) {
        validateTimingRules(new Date(candidateBooking.startTime), new Date(candidateBooking.endTime), {
          enforceMinNotice: Boolean(candidateBooking.instructorId || candidateBooking.externalInstructorName),
        });
      }
      if (candidateBooking && (
        reinstate || bookingData.instructorId !== undefined ||
        bookingData.startTime !== undefined ||
        bookingData.endTime !== undefined
      )) {
        await checkInstructorBookingAvailability(candidateBooking.instructorId, [candidateBooking]);
        const dutyResult = await assessDutyBooking(candidateBooking, id);
        updateData.duty_override_reason = dutyResult.overrideReason || null;
      }
      if (bookingData.membershipOverrideReason !== undefined) {
        updateData.membership_override_reason = bookingData.membershipOverrideReason?.trim() || null;
      }
      if (isWaitlisted && calendarSettings?.conflict_rules === 'block') {
        throw new Error('This booking conflicts with an existing confirmed booking');
      }

      if (
        reinstate || bookingData.aircraftId !== undefined ||
        bookingData.instructorId !== undefined ||
        bookingData.startTime !== undefined ||
        bookingData.endTime !== undefined
      ) {
        if (!missingOptionalBookingColumnsRef.current.has('has_conflict')) {
          updateData.has_conflict = isWaitlisted;
        }
      }

      if (!reinstate) {
        setBookings(prev => prev.map(existing =>
          existing.id === id
            ? {
                ...existing,
                ...bookingData,
                instructorId: bookingData.instructorId === undefined ? existing.instructorId : effectiveInstructorId,
                externalInstructorName,
                instructorName: bookingData.instructorId !== undefined && existing.instructorId !== effectiveInstructorId
                  ? undefined : existing.instructorName,
                hirerName: resolvedStudentId && existing.studentId !== resolvedStudentId ? undefined : existing.hirerName,
                aircraftId: effectiveKind === 'ground' ? undefined : bookingData.aircraftId ?? existing.aircraftId,
                hasConflict: updateData.has_conflict ?? existing.hasConflict,
              }
            : existing
        ));
      }

      const runUpdate = async (payload: any) => {
        const query = supabase.from('bookings').update(payload).eq('id', id);
        if (!reinstate) return query.select('status,instructor_id,aircraft_id').single();

        query.or('status.eq.cancelled,and(deleted_at.not.is.null,status.neq.no-show)')
          .not('flight_logged', 'is', true);
        if (!missingOptionalBookingColumnsRef.current.has('ground_session_logged')) {
          query.not('ground_session_logged', 'is', true);
        }
        return query.select(getBookingSelectFields()).maybeSingle();
      };

      const { data: savedBooking, error } = await runBookingMutationWithOptionalColumnRetry(updateData, runUpdate);

      if (error) {
        if (reinstate) throw new Error(getErrorMessage(error) || 'Failed to reinstate booking');
        if (currentBooking) setBookings(previous => previous.map(booking => booking.id === id ? currentBooking : booking));
        throw error;
      }

      if (reinstate) {
        if (!savedBooking) throw new Error('This booking could not be reinstated. Refresh the calendar to check its current status.');
        const restored = mapBookingRow(savedBooking);
        bookingFetchSequenceRef.current += 1;
        setBookings(previous => previous.map(booking => booking.id !== id ? booking : {
          ...restored,
          hirerName: restored.hirerName ?? (restored.studentId === booking.studentId ? booking.hirerName : undefined),
          instructorName: restored.instructorId === booking.instructorId ? booking.instructorName : undefined,
        }));
        requestBookingCalendarRefresh({ bookingId: id, reason: 'booking-restored' });
        if (restored.hasConflict) {
          toast.success('Booking reinstated on the waiting list');
        } else if (restored.status === 'pending_approval') {
          toast.success('Booking reinstated and awaiting instructor approval');
        } else {
          toast.success('Booking reinstated');
        }
        return;
      }

      if (savedBooking && 'status' in savedBooking) {
        bookingFetchSequenceRef.current += 1;
        setBookings(previous => previous.map(booking => booking.id === id
          ? {
            ...booking,
            status: savedBooking.status as Booking['status'],
            instructorId: savedBooking.instructor_id || undefined,
            instructorName: booking.instructorId === (savedBooking.instructor_id || undefined) ? booking.instructorName : undefined,
            aircraftId: savedBooking.aircraft_id || undefined,
          }
          : booking));
        if (savedBooking.status === 'pending_approval' && !isStaffUser
          && currentBooking?.studentId === user?.id
          && (bookingData.startTime !== undefined || bookingData.endTime !== undefined || bookingData.instructorId !== undefined)) {
          toast.success('Booking change submitted — awaiting instructor approval');
        }
      }
      requestBookingCalendarRefresh({ bookingId: id, reason: 'booking-updated' });

      if (isWaitlisted) {
        toast('This booking overlaps an existing booking, so it has been placed on the waiting list.');
      }
    } catch (err) {
      if (err instanceof BusyBookingCancelled) throw err;
      console.error('Error updating booking:', err);
      if (!silent) {
        toast.error(getErrorMessage(err) || 'Failed to update booking');
      }
      throw err;
    }
  };

  const deleteBooking = async (id: string, cancellation: BookingCancellationInput = {}) => {
    try {
      const booking = bookings.find(existing => existing.id === id);
      if (booking && (booking.flight_logged || booking.flightLog || booking.ground_session_logged || booking.groundSessionLog)) {
        throw new Error('Delete the linked flight or ground session log before deleting this booking.');
      }
      if (
        isStudentOrPilot &&
        booking?.studentId === user.id &&
        !portalSettings.allow_booking_cancellation
      ) {
        throw new Error('Student booking cancellation is disabled. Please contact the club.');
      }
      const cancellationRules = await requestBookingRulesSettings();
      if (!cancellationRules) throw new Error('Cancellation rules could not be loaded. Please try again.');
      const noticeHours = bookingCancellationNoticeHours(booking, cancellationRules);
      const isInsideNoticePeriod = Boolean(
        booking &&
        cancellationRules.enforce_cancellation_notice &&
        new Date(booking.startTime).getTime() < Date.now() + noticeHours * 60 * 60 * 1000
      );
      if (isInsideNoticePeriod && !cancellation.reasonId) {
        throw new Error(`Select a cancellation reason because this booking is within ${noticeHours} hours of departure`);
      }

      let reason: any = null;
      if (cancellation.reasonId) {
        const { data: reasonData, error: reasonError } = await supabase
          .from('booking_cancellation_reasons')
          .select('id,name,fee_type,fee_amount,is_active')
          .eq('id', cancellation.reasonId)
          .maybeSingle();
        if (reasonError) throw reasonError;
        if (!reasonData) throw new Error('The selected cancellation reason is no longer available');
        reason = reasonData;
      }

      const cancelledAt = new Date();
      let cancellationFeeType = isInsideNoticePeriod ? reason?.fee_type || 'none' : 'none';
      let cancellationFeeAmount = 0;
      if (reason) {
        const { data: quote, error: quoteError } = await supabase.rpc('quote_booking_cancellation_fee', { p_booking_id: id, p_reason_id: reason.id });
        if (quoteError) throw quoteError;
        cancellationFeeType = quote.feeType;
        cancellationFeeAmount = Number(quote.amount);
      }
      const cancelledStatus = cancellationFeeType === 'no_show' ? 'no-show' : 'cancelled';

      const { data, error } = await supabase
        .from('bookings')
        .update({
          deleted_at: cancelledAt.toISOString(),
          status: cancelledStatus,
          cancellation_reason_id: reason?.id || null,
          cancellation_reason_name: reason?.name || null,
          cancellation_notes: cancellation.notes?.trim() || null,
          cancellation_fee_type: cancellationFeeType,
          cancellation_fee_amount: cancellationFeeAmount,
          cancelled_at: cancelledAt.toISOString(),
          cancelled_by: user?.id || null,
          has_conflict: false,
          waitlist_reason: null,
          waitlisted_by_defect_id: null,
        })
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        throw new Error('Booking could not be deleted. It may already be cancelled or you may not have permission to change it.');
      }

      setBookings(prev => prev.map(existing =>
        existing.id === id
          ? {
              ...existing,
              status: cancelledStatus,
              deletedAt: cancelledAt,
              cancelledAt,
              cancelledBy: user?.id,
              cancellationReasonId: reason?.id,
              cancellationReasonName: reason?.name,
              cancellationNotes: cancellation.notes?.trim() || undefined,
              cancellationFeeType,
              cancellationFeeAmount,
              hasConflict: false,
              waitlistReason: undefined,
              waitlistedByDefectId: undefined,
            }
          : existing
      ));
      requestBookingCalendarRefresh({ bookingId: id, reason: 'booking-deleted' });
      toast.success('Booking cancelled');
    } catch (err) {
      console.error('Error deleting booking:', err);
      const message = err instanceof Error && err.message
        ? err.message
        : 'Failed to delete booking';
      toast.error(message);
      throw err;
    }
  };

  const deleteRecurringBookingSeries = async (
    id: string,
    cancellation: BookingCancellationInput = {},
  ) => {
    try {
      const booking = bookings.find(existing => existing.id === id);
      if (!booking?.recurrenceSeriesId || booking.recurrenceOccurrenceIndex == null) {
        throw new Error('This booking is not linked to a recurring series.');
      }
      const { data, error: cancellationError } = await supabase.rpc(
        'cancel_recurring_booking_series_from_occurrence',
        {
          p_booking_id: id,
          p_cancellation_reason_id: cancellation.reasonId || null,
          p_cancellation_notes: cancellation.notes?.trim() || null,
        },
      );
      if (cancellationError) throw cancellationError;

      const result = data as { cancelledCount?: number } | null;
      const cancelledCount = Number(result?.cancelledCount || 0);
      await fetchBookings({ silent: true });
      requestBookingCalendarRefresh({ bookingId: id, reason: 'booking-deleted' });
      toast.success(`${cancelledCount || 'Recurring'} ${cancelledCount === 1 ? 'booking' : 'bookings'} cancelled`);
      return cancelledCount;
    } catch (err) {
      console.error('Error deleting recurring booking series:', err);
      toast.error(getErrorMessage(err) || 'Failed to cancel recurring booking series');
      throw err;
    }
  };

  const restoreBooking = async (id: string, changes?: BookingUpdate) => {
    if (changes) return updateBooking(id, changes, true, { reinstate: true });

    try {
      const booking = bookings.find(existing => existing.id === id);
      if (!booking) {
        throw new Error('Booking could not be found');
      }

      const candidateBooking = {
        ...booking,
        status: 'confirmed' as const,
        deletedAt: undefined,
      };

      await checkInstructorBookingAvailability(candidateBooking.instructorId, [candidateBooking]);
      const dutyResult = await assessDutyBooking(candidateBooking, id);

      const conflicts = findConfirmedConflicts(candidateBooking, id);
      const isWaitlisted = conflicts.length > 0;
      if (isWaitlisted && calendarSettings?.conflict_rules === 'block') {
        throw new Error('This booking conflicts with an existing confirmed booking');
      }

      const restorePayload: Record<string, unknown> = {
        deleted_at: null,
        status: isWaitlisted ? 'confirmed' : (booking.status === 'cancelled' ? 'confirmed' : booking.status),
      };
      if (!missingOptionalBookingColumnsRef.current.has('has_conflict')) {
        restorePayload.has_conflict = isWaitlisted;
      }
      if (!missingOptionalBookingColumnsRef.current.has('duty_override_reason')) {
        restorePayload.duty_override_reason = dutyResult.overrideReason || null;
      }

      const { data, error } = await supabase
        .from('bookings')
        .update(restorePayload)
        .eq('id', id)
        .select(getBookingSelectFields())
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        throw new Error('Booking could not be reinstated. It may no longer exist or you may not have permission.');
      }

      const restored = mapBookingRow(data, undefined, undefined);
      setBookings(prev => prev.map(existing => existing.id === id ? restored : existing));
      requestBookingCalendarRefresh({ bookingId: id, reason: 'booking-restored' });
      toast.success(isWaitlisted ? 'Booking reinstated on the waiting list' : 'Booking reinstated');
    } catch (err) {
      if (err instanceof BusyBookingCancelled) throw err;
      console.error('Error reinstating booking:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to reinstate booking');
      throw err;
    }
  };

  const addFlightLog = async (flightLogData: Omit<FlightLog, 'id'>) => {
    try {
      const { error } = await supabase
        .from('flight_logs')
        .insert({
          booking_id: flightLogData.bookingId,
          landings: flightLogData.landings,
          duration: flightLogData.duration,
          tach_start: flightLogData.tachStart,
          tach_end: flightLogData.tachEnd,
          engine_start: flightLogData.engineStart,
          engine_end: flightLogData.engineEnd,
          total_cost: financialCaptureEnabled ? flightLogData.totalCost : null,
          calculated_cost: financialCaptureEnabled ? flightLogData.totalCost : null,
          payment_status: financialCaptureEnabled
            ? flightLogData.totalCost > 0 ? 'pending' : 'free'
            : null,
          xero_sync_status: financialCaptureEnabled ? 'not_synced' : null,
          financial_capture_suppressed: !financialCaptureEnabled,
          notes: flightLogData.notes
        });

      if (error) throw error;

      setBookings(prev => prev.map(existing =>
        existing.id === flightLogData.bookingId
          ? {
              ...existing,
              flight_logged: true,
              flightLog: {
                id: crypto.randomUUID(),
                bookingId: flightLogData.bookingId,
                landings: flightLogData.landings,
                duration: flightLogData.duration,
                tachStart: flightLogData.tachStart,
                tachEnd: flightLogData.tachEnd,
                engineStart: flightLogData.engineStart,
                engineEnd: flightLogData.engineEnd,
                totalCost: flightLogData.totalCost,
                notes: flightLogData.notes,
              },
            }
          : existing
      ));
      requestBookingCalendarRefresh({
        bookingId: flightLogData.bookingId,
        reason: 'flight-log-created',
      });
      toast.success('Flight log added successfully');
    } catch (err) {
      console.error('Error adding flight log:', err);
      toast.error('Failed to add flight log');
      throw err;
    }
  };

  const approveBooking = async (bookingId: string) => {
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) {
        throw new Error('User not authenticated');
      }

      const { data: activeBookings, error: activeBookingsError } = await supabase
        .from('bookings')
        .select('*')
        .is('deleted_at', null);

      if (activeBookingsError) throw activeBookingsError;

      const bookingToApprove = activeBookings?.find((booking: any) => booking.id === bookingId);
      if (!bookingToApprove) {
        throw new Error('Booking could not be found');
      }

      await checkInstructorBookingAvailability(bookingToApprove.instructor_id, [{
        startTime: new Date(bookingToApprove.start_time),
        endTime: new Date(bookingToApprove.end_time),
      }]);

      const conflicts = (activeBookings || []).filter((existing: any) =>
        existing.id !== bookingId &&
        !existing.has_conflict &&
        (existing.status === 'confirmed' || existing.status === 'pending_supervision') &&
        timeRangesOverlap(
          bookingToApprove.start_time,
          bookingToApprove.end_time,
          existing.start_time,
          existing.end_time
        ) &&
        (
          aircraftResourcesConflict(existing.aircraft_id, bookingToApprove.aircraft_id) ||
          Boolean(bookingToApprove.instructor_id && existing.instructor_id === bookingToApprove.instructor_id)
        )
      );

      const isWaitlisted = conflicts.length > 0;
      if (isWaitlisted && calendarSettings?.conflict_rules === 'block') {
        throw new Error('This booking conflicts with an existing confirmed booking');
      }

      const approvePayload: Record<string, unknown> = {
        status: 'confirmed',
        approved_by: userData.user.id,
        approved_at: new Date().toISOString()
      };
      if (!missingOptionalBookingColumnsRef.current.has('has_conflict')) {
        approvePayload.has_conflict = isWaitlisted;
      }

      const { error } = await supabase
        .from('bookings')
        .update(approvePayload)
        .eq('id', bookingId);

      if (error) throw error;

      // Remove any pending booking_approval notifications for this booking
      await supabase
        .from('notifications')
        .delete()
        .eq('booking_id', bookingId)
        .eq('type', 'booking_approval');

      setBookings(prev => prev.map(existing =>
        existing.id === bookingId
          ? {
              ...existing,
              status: 'confirmed',
              hasConflict: isWaitlisted,
            }
          : existing
      ));
      requestBookingCalendarRefresh({ bookingId, reason: 'booking-approved' });
      if (isWaitlisted) {
        toast('Booking approved and placed on the waiting list because it overlaps an existing booking.');
      } else {
        toast.success('Booking approved successfully');
      }
    } catch (err) {
      if (err instanceof BusyBookingCancelled) throw err;
      console.error('Error approving booking:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to approve booking');
      throw err;
    }
  };

  const rejectBooking = async (bookingId: string, reason?: string) => {
    try {
      const { error } = await supabase
        .from('bookings')
        .update({
          status: 'cancelled',
          notes: reason ? `Rejected: ${reason}` : 'Rejected by instructor'
        })
        .eq('id', bookingId);

      if (error) throw error;

      // Remove any pending booking_approval notifications for this booking
      await supabase
        .from('notifications')
        .delete()
        .eq('booking_id', bookingId)
        .eq('type', 'booking_approval');

      setBookings(prev => prev.map(existing =>
        existing.id === bookingId
          ? {
              ...existing,
              status: 'cancelled',
              notes: reason ? `Rejected: ${reason}` : 'Rejected by instructor',
            }
          : existing
      ));
      requestBookingCalendarRefresh({ bookingId, reason: 'booking-rejected' });
      toast.success('Booking rejected');
    } catch (err) {
      console.error('Error rejecting booking:', err);
      toast.error('Failed to reject booking');
      throw err;
    }
  };

  useLatestEffect(() => {
    if (!enabled) {
      setBookings([]);
      setLoading(false);
      setError(null);
      return;
    }

    void fetchBookings();

    const channelId = `bookings_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshAll = false;
    const changedBookingIds = new Set<string>();
    const scheduleBookingsRefresh = (bookingId?: string) => {
      if (bookingId) changedBookingIds.add(bookingId);
      else refreshAll = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (refreshAll || changedBookingIds.size > 100) void fetchBookings({ silent: true });
        else void fetchBookings({ silent: true, bookingIds: [...changedBookingIds] });
        refreshAll = false;
        changedBookingIds.clear();
      }, 120);
    };
    const handleRequestedRefresh = (event: Event) => {
      const detail = (event as CustomEvent<BookingCalendarRefreshDetail>).detail;
      scheduleBookingsRefresh(detail?.reason.startsWith('flight-log-') ? detail.bookingId : undefined);
    };

    window.addEventListener(BOOKING_CALENDAR_REFRESH_EVENT, handleRequestedRefresh);

    const bookingsSubscription = listenForTableChanges ? supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bookings' },
        payload => scheduleBookingsRefresh(payload.eventType === 'DELETE' ? payload.old.id : payload.new.id)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'flight_logs' },
        payload => {
          const previousId = payload.eventType === 'INSERT' ? undefined : payload.old.booking_id;
          const bookingId = payload.eventType === 'DELETE' ? previousId : payload.new.booking_id;
          if (previousId && previousId !== bookingId) scheduleBookingsRefresh(previousId);
          if (bookingId) scheduleBookingsRefresh(bookingId);
          // Flight-log mutations also update the affected booking rows in the database.
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ground_session_logs' },
        () => scheduleBookingsRefresh()
      )
      .subscribe() : undefined;

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener(BOOKING_CALENDAR_REFRESH_EVENT, handleRequestedRefresh);
      latestFullBookingFetchRef.current = 0;
      appliedScopedBookingRequestsRef.current.clear();
      scopedBookingRequestsRef.current.clear();
      if (bookingsSubscription) void supabase.removeChannel(bookingsSubscription);
    };
  }, [enabled, includeCalendarNames, listenForTableChanges, user?.id]);

  return {
    bookings,
    loading,
    error,
    confirmRecurringInstructorAvailability,
    addBooking,
    finaliseRecurringBookingSeries,
    updateRecurringBookingSeries,
    updateBooking,
    deleteBooking,
    deleteRecurringBookingSeries,
    restoreBooking,
    addFlightLog,
    approveBooking,
    rejectBooking,
    refetch: fetchBookings
  };
};
