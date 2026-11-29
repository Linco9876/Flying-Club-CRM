import { loadBatchedQuery } from '../utils/trainingRecordQueries';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../lib/supabaseFunctionErrors';
import type { Booking, UserRole } from '../types';
import {
  canOfferCfiSupervisorAllocation,
  canOfferManualBookingSupervision,
  canAcknowledgeBookingSupervision,
  getSupervisionCoverageWindow,
  getAuthorisedSupervisorsForBooking,
  type InstructorSupervisionRequirement,
  type ManualSupervisorOption,
  type SeniorInstructorAuthorisation,
} from '../utils/manualBookingSupervision';
import { requestBookingCalendarRefresh } from '../utils/bookingCalendarRefresh';
import { hasRole } from '../utils/rbac';
import { getSupervisionDutyBlock } from '../utils/supervisionDutyOverride';
import type { SupervisionDutyOverrideRequest } from '../components/Bookings/SupervisionDutyOverrideModal';

interface AcceptedSupervisionResult {
  bookingId: string;
  supervisingInstructorId: string;
  supervisingInstructorName: string;
  supervisionStatus: 'acknowledged';
  bookingStatus: Booking['status'];
}

interface AssignedSupervisionResult {
  bookingId: string;
  supervisingInstructorId: string;
  supervisingInstructorName: string;
  supervisionStatus: 'assigned';
  bookingStatus: Booking['status'];
}

const AUTHORISATION_FIELDS = [
  'instructor_id',
  'is_active',
  'locations',
  'activity_types',
  'remote_supervision_allowed',
  'effective_from',
  'effective_to',
  'qualification_expires_on',
].join(',');

const REQUIREMENT_FIELDS = [
  'instructor_id',
  'supervision_required',
  'activity_types',
  'locations',
  'preflight_minutes',
  'postflight_minutes',
  'effective_from',
  'effective_to',
].join(',');

const STAFF_ROLES: UserRole[] = ['admin', 'cfi', 'senior_instructor', 'instructor'];

export const useManualBookingSupervision = () => {
  const { user } = useAuth();
  const [authorisations, setAuthorisations] = useState<SeniorInstructorAuthorisation[]>([]);
  const [authorisationsLoading, setAuthorisationsLoading] = useState(true);
  const [authorisedPeople, setAuthorisedPeople] = useState<ManualSupervisorOption[]>([]);
  const [requirements, setRequirements] = useState<InstructorSupervisionRequirement[]>([]);
  const [acceptingBookingId, setAcceptingBookingId] = useState<string | null>(null);
  const [assigningBookingId, setAssigningBookingId] = useState<string | null>(null);
  const [acknowledgingBookingId, setAcknowledgingBookingId] = useState<string | null>(null);
  const acceptingBookingIdRef = useRef<string | null>(null);
  const assigningBookingIdRef = useRef<string | null>(null);
  const [serverCfiAuthority, setServerCfiAuthority] = useState(false);
  const [cfiAuthorityLoading, setCfiAuthorityLoading] = useState(true);
  const isCfi = hasRole(user, 'cfi') || serverCfiAuthority;
  const isStaff = STAFF_ROLES.some(role => hasRole(user, role));
  const [dutyOverrideRequest, setDutyOverrideRequest] = useState<SupervisionDutyOverrideRequest | null>(null);
  const pendingOverrideRef = useRef<((reason: string | null) => void) | null>(null);
  useEffect(() => () => { pendingOverrideRef.current?.(null); }, []);

  const requestDutyOverride = useCallback((booking: Booking, supervisorId: string, reasons: string[]) =>
    new Promise<string | null>(resolve => {
      const finish = (reason: string | null) => {
        pendingOverrideRef.current = null;
        setDutyOverrideRequest(null);
        resolve(reason);
      };
      pendingOverrideRef.current = finish;
      setDutyOverrideRequest({
        reasons,
        supervisorName: authorisedPeople.find(person => person.id === supervisorId)?.name || 'Selected supervisor',
        bookingLabel: new Date(booking.startTime).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'medium', timeStyle: 'short' }),
        resolve: finish,
      });
    }), [authorisedPeople]);

  useEffect(() => {
    let mounted = true;

    const confirmCfiAuthority = async () => {
      if (!user?.id) {
        if (mounted) {
          setServerCfiAuthority(false);
          setCfiAuthorityLoading(false);
        }
        return;
      }

      setCfiAuthorityLoading(true);
      const { data, error } = await supabase.rpc('current_user_is_cfi');
      if (!mounted) return;

      if (error) {
        console.error('Unable to confirm CFI / DCFI authority:', error);
        setServerCfiAuthority(false);
      } else {
        setServerCfiAuthority(data === true);
      }
      setCfiAuthorityLoading(false);
    };

    void confirmCfiAuthority();
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  useEffect(() => {
    let mounted = true;

    const loadAuthorisations = async () => {
      if (!user?.id || !isStaff) {
        if (mounted) {
          setAuthorisations([]);
          setAuthorisedPeople([]);
          setRequirements([]);
          setAuthorisationsLoading(false);
        }
        return;
      }

      setAuthorisationsLoading(true);
      const { data: requirementData, error: requirementError } = await supabase
        .from('instructor_supervision_requirements')
        .select(REQUIREMENT_FIELDS)
        .eq('supervision_required', true);
      if (!mounted) return;
      if (requirementError) {
        console.error('Unable to load supervision requirements:', requirementError);
        setRequirements([]);
      } else {
        setRequirements((requirementData || []) as unknown as InstructorSupervisionRequirement[]);
      }

      let authorisationQuery = supabase
        .from('senior_instructor_authorisations')
        .select(AUTHORISATION_FIELDS)
        .eq('is_active', true);
      if (!isCfi && !hasRole(user, 'admin')) authorisationQuery = authorisationQuery.eq('instructor_id', user.id);

      const { data, error } = await authorisationQuery;

      if (!mounted) return;
      if (error) {
        console.error('Unable to load supervision authorisation:', error);
        setAuthorisations([]);
        setAuthorisedPeople([]);
      } else {
        const rows = (data || []) as unknown as SeniorInstructorAuthorisation[];
        setAuthorisations(rows);

        const authorisedIds = Array.from(new Set(rows.map(row => row.instructor_id)));
        if (authorisedIds.length === 0) {
          setAuthorisedPeople([]);
        } else {
          const { data: peopleData, error: peopleError } = await loadBatchedQuery(authorisedIds, (batchIds, from, to) => supabase
            .from('users')
            .select('id,name,is_active')
            .in('id', batchIds).order('id').range(from, to));
          if (!mounted) return;
          if (peopleError) {
            console.error('Unable to load authorised supervisors:', peopleError);
            setAuthorisedPeople([]);
          } else {
            setAuthorisedPeople((peopleData || [])
              .filter(person => person.is_active !== false)
              .map(person => ({ id: person.id, name: person.name || 'Senior instructor' })));
          }
        }
      }
      setAuthorisationsLoading(false);
    };

    void loadAuthorisations();
    return () => {
      mounted = false;
    };
  }, [isCfi, isStaff, user?.id]);

  const canAcceptBooking = useCallback((booking: Booking) =>
    canOfferManualBookingSupervision(booking, user?.id, authorisations),
  [authorisations, user?.id]);

  const canAssignBooking = useCallback((booking: Booking) =>
    canOfferCfiSupervisorAllocation(booking, isCfi),
  [isCfi]);

  const getAssignableSupervisors = useCallback((booking: Booking) =>
    getAuthorisedSupervisorsForBooking(booking, authorisations, authorisedPeople),
  [authorisations, authorisedPeople]);

  const getCoverageWindow = useCallback((booking: Booking) =>
    getSupervisionCoverageWindow(booking, requirements),
  [requirements]);

  const canAcknowledgeBooking = useCallback((booking: Booking) =>
    canAcknowledgeBookingSupervision(booking, user?.id),
  [user?.id]);

  const acceptBooking = useCallback(async (booking: Booking) => {
    if (!user?.id) throw new Error('Sign in again before accepting supervision.');
    if (acceptingBookingIdRef.current) {
      throw new Error('Another supervision request is still being processed.');
    }

    acceptingBookingIdRef.current = booking.id;
    setAcceptingBookingId(booking.id);
    try {
      let { data, error } = await supabase.rpc('accept_booking_supervision', {
        p_booking_id: booking.id,
      });
      const block = getSupervisionDutyBlock(error);
      if (block?.canOverrideDuty && isCfi) {
        const reason = await requestDutyOverride(booking, user.id, block.reasons);
        if (!reason) throw new Error('Supervision allocation cancelled.');
        ({ data, error } = await supabase.rpc('assign_booking_supervisor', {
          p_booking_id: booking.id, p_supervisor_id: user.id, p_duty_override_reason: reason,
        }));
        if (!error) {
          const acknowledgement = await supabase.rpc('acknowledge_booking_supervision', { p_booking_id: booking.id });
          error = acknowledgement.error;
          if (!error) data = { ...data, supervisionStatus: 'acknowledged' };
        }
      }
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(
          error,
          'The supervision commitment could not be saved. Refresh the calendar and try again.',
        ));
      }

      requestBookingCalendarRefresh({
        bookingId: booking.id,
        reason: 'supervision-accepted',
      });
      return data as AcceptedSupervisionResult;
    } finally {
      acceptingBookingIdRef.current = null;
      setAcceptingBookingId(null);
    }
  }, [user?.id, isCfi, requestDutyOverride]);

  const assignBooking = useCallback(async (booking: Booking, supervisorId: string, availabilityReason?: string) => {
    if (!user?.id || !isCfi) throw new Error('CFI / DCFI authority is required to allocate a supervisor.');
    if (assigningBookingIdRef.current) {
      throw new Error('Another supervisor allocation is still being processed.');
    }

    assigningBookingIdRef.current = booking.id;
    setAssigningBookingId(booking.id);
    try {
      if (supervisorId !== booking.supervisingInstructorId) {
        const { data: available, error: availabilityError } = await supabase.rpc('supervisor_roster_available_for_slot', {
          p_instructor_id: supervisorId,
          p_start_time: new Date(booking.startTime).toISOString(),
          p_end_time: new Date(booking.endTime).toISOString(),
        });
        if (availabilityError) throw new Error('Could not check supervisor availability. Refresh and try again.');
        if (!available && !availabilityReason?.trim()) {
          const reason = window.prompt('This instructor is off duty or outside rostered hours for this booking. To override this warning, explain why they can supervise (at least 10 characters). Cancel to leave the assignment unchanged.');
          if (reason === null) throw new Error('Supervision allocation cancelled.');
          if (reason.trim().length < 10) throw new Error('Enter an availability override reason of at least 10 characters.');
          availabilityReason = reason.trim();
        }
      }
      let { data, error } = await supabase.rpc('assign_booking_supervisor', {
        p_booking_id: booking.id,
        p_duty_override_reason: null,
        p_supervisor_id: supervisorId,
        p_availability_override_reason: availabilityReason || null,
      });
      const block = getSupervisionDutyBlock(error);
      if (block?.canOverrideDuty) {
        const reason = await requestDutyOverride(booking, supervisorId, block.reasons);
        if (!reason) throw new Error('Supervision allocation cancelled.');
        ({ data, error } = await supabase.rpc('assign_booking_supervisor', {
          p_booking_id: booking.id,
          p_supervisor_id: supervisorId,
        p_availability_override_reason: availabilityReason || null,
          p_duty_override_reason: reason,
        }));
      }
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(
          error,
          'The supervisor could not be allocated. Refresh the calendar and try again.',
        ));
      }

      requestBookingCalendarRefresh({
        bookingId: booking.id,
        reason: 'supervision-assigned',
      });
      return data as AssignedSupervisionResult;
    } finally {
      assigningBookingIdRef.current = null;
      setAssigningBookingId(null);
    }
  }, [isCfi, user?.id, requestDutyOverride]);

  const acknowledgeBooking = useCallback(async (booking: Booking) => {
    if (!user?.id || !canAcknowledgeBookingSupervision(booking, user.id)) {
      throw new Error('Only the allocated supervisor can acknowledge this assignment.');
    }
    if (acknowledgingBookingId) {
      throw new Error('Another supervision acknowledgement is still being processed.');
    }

    setAcknowledgingBookingId(booking.id);
    try {
      const { error } = await supabase.rpc('acknowledge_booking_supervision', {
        p_booking_id: booking.id,
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(
          error,
          'The supervision acknowledgement could not be saved. Refresh the calendar and try again.',
        ));
      }
      requestBookingCalendarRefresh({
        bookingId: booking.id,
        reason: 'supervision-acknowledged',
      });
    } finally {
      setAcknowledgingBookingId(null);
    }
  }, [acknowledgingBookingId, user?.id]);

  return {
    authorisations,
    dutyOverrideRequest,
    acceptBooking,
    assignBooking,
    acknowledgeBooking,
    acceptingBookingId,
    assigningBookingId,
    acknowledgingBookingId,
    authorisationsLoading,
    cfiAuthorityLoading,
    canAcceptBooking,
    canAssignBooking,
    canAcknowledgeBooking,
    getCoverageWindow,
    getAssignableSupervisors,
  };
};
