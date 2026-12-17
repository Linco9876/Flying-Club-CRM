import { formatPhoneNumber, phoneSearchValues } from '../../utils/phoneNumbers';
import { useKeyboardDialog } from '../../hooks/useKeyboardDialog';
import { BusyBookingCancelled } from '../../utils/calendarDowntime';
import { bookingCredentialContext } from '../../utils/bookingCredentialContext';

import { VisitorContactPicker } from './VisitorContactPicker';

import { assessLicence, CASA_CLASS_TWO_DUAL_LAST_DAY, restrictedCasaMedicalsForWeight } from '../../utils/licenceMedicals';

import { FinancialStatusRetry } from '../common/FinancialStatusRetry';

import { useTrainingSettings } from '../../hooks/useTrainingSettings';

import { isPrivateAircraft, privateAircraftValidationError, normaliseAircraftRegistration } from '../../utils/privateAircraft';

import { SearchableSelect } from '../common/SearchableSelect';

import { BookingHistoryButton } from './BookingHistoryButton';

import React, { useMemo, useState } from 'react';

import { AlertTriangle, Loader2, X, Clock, Plane, User, CreditCard, Repeat2, MapPin, Info, Contact } from 'lucide-react';

import { useAuth } from '../../context/AuthContext';

import { useAircraft } from '../../hooks/useAircraft';

import { useUsers } from '../../hooks/useUsers';

import { useStudents } from '../../hooks/useStudents';

import { useFlightLogs } from '../../hooks/useFlightLogs';

import { useExternalLogbook } from '../../hooks/useExternalLogbook';

import { useSafetySettings } from '../../hooks/useSafetySettings';

import { useBookingFieldSettings } from '../../hooks/useBookingFieldSettings';

import { useBillingSettings } from '../../hooks/useBillingSettings';

import { useOrganisationLocations } from '../../hooks/useOrganisationLocations';

import { StudentFileLink } from '../Students/StudentFileLink';

import { useBookingRulesSettings, useOrganisationSettings, usePortalUxSettings } from '../../hooks/useSettings';

import { Booking, DutyAssessment, MembershipBookingAssessment, User as PortalUser } from '../../types';

import { SafetyConcern, buildSafetyComplianceSummary } from '../../utils/safetyCompliance';

import { resolveBookingBillingSelection } from '../../utils/groundSessionBilling';

import toast from 'react-hot-toast';

import { supabase } from '../../lib/supabase';

import { useFinancialProviders } from '../../context/financialProviderState';

import { shouldCaptureFinancialDetails } from '../../utils/financialProviderPresentation';

import { bookingDefaultTimes } from '../../utils/bookingDefaults';

import { isPaymentTypeAvailable } from '../../utils/paymentMethodAvailability';

import { bookingPurposeNeedsFormalProfile } from '../../utils/casualContacts';

import {

  getExpectedFutureOccurrenceCount,

  type RecurringBookingEditScope,

} from '../../utils/recurringBookingEdits';

import {

  canUseAircraftForBooking,

  isCompletedHistoricalWindow,

  shiftBookingDateRange,

} from '../../utils/historicalAircraftBooking';



const EXTERNAL_INSTRUCTOR_OPTION = 'external-instructor';

interface BookingFormProps {

  isOpen: boolean;

  onClose: () => void;

  onSubmit: (bookingData: any) => void | Promise<void>;

  onReinstate?: BookingFormProps['onSubmit'];

  booking?: Booking | null;

  isEdit?: boolean;

  isKioskMode?: boolean;

  prefilledData?: {

    bookingKind?: 'flight' | 'ground';

    date?: string;

    startTime?: string;

    endTime?: string;

    endDate?: string;

    studentId?: string;

    aircraftId?: string;


    privateAircraftType?: string;

    privateAircraftRegistration?: string;

    instructorId?: string;

    paymentType?: string;

    flightTypeId?: string;

    notes?: string;

    copiedFromBookingId?: string;

    isGuestBooking?: boolean;

    guestName?: string;

    guestEmail?: string;

    guestPhone?: string;

    guestReviewConsent?: boolean;

    trialFlightVoucherId?: string;

    casualContactId?: string;

    bookingPurpose?: Booking['bookingPurpose'];
    externalInstructorName?: string;

    location?: string;

    locationId?: string;

  };

}



interface GuestVoucherOption {

  id: string;

  code: string;

  status: string;

  bookedBookingId?: string | null;

  redeemedByUserId?: string | null;

  displayName: string;

  displayEmail: string;

  displayPhone?: string;

  productName: string;

  eligibleAircraftIds: string[];

}



type BookingPilotOption = Pick<PortalUser, 'id' | 'name'> & Partial<Pick<PortalUser, 'email' | 'phone' | 'mobilePhone' | 'homePhone' | 'workPhone' | 'isActive'>>;



interface PublicInstructorOption {

  id: string;

  name: string;

  email: string;

}



const BookingForm: React.FC<BookingFormProps> = ({ isOpen, onClose, onSubmit, onReinstate, booking, isEdit, isKioskMode = false, prefilledData }) => {
  const keyboardDialog = useKeyboardDialog(isOpen);

  const { user } = useAuth();

  const { aircraft, loading: aircraftLoading, error: aircraftError } = useAircraft({ participateInPageLoad: false, includePrivateOption: true });

  const { users, getInstructors, loading: usersLoading, error: usersError } = useUsers();

  const { students, loading: studentsLoading, error: studentsError } = useStudents({ participateInPageLoad: false });

  const { settings: trainingSettings, loading: trainingSettingsLoading, error: trainingSettingsError } = useTrainingSettings();

  const { settings: safetySettings, loading: safetySettingsLoading, error: safetySettingsError } = useSafetySettings({ participateInPageLoad: false });

  const { settings: bookingFieldSettings, isFieldRequired, isFieldVisible, loading: bookingFieldsLoading, error: bookingFieldsError } = useBookingFieldSettings();

  const { flightTypes, paymentMethods, loading: billingSettingsLoading, error: billingSettingsError } = useBillingSettings();

  const {

    capabilities: financialProviders,

    loading: financialProvidersLoading,

    error: financialProvidersError,

  } = useFinancialProviders();

  const financialCaptureEnabled = shouldCaptureFinancialDetails(financialProviders);

  const {

    activeLocations,

    primaryLocation,

    loading: locationsLoading,

    error: locationsError,

  } = useOrganisationLocations();

  const { settings: portalSettings, loading: portalSettingsLoading, error: portalSettingsError } = usePortalUxSettings();

  const { settings: bookingRules, loading: bookingRulesLoading, error: bookingRulesError } = useBookingRulesSettings();

  const { settings: organisationSettings, loading: organisationSettingsLoading, error: organisationSettingsError } = useOrganisationSettings();

  const isCopiedBooking = Boolean(prefilledData?.copiedFromBookingId && !isEdit);

  const isVoucherBookingEdit = Boolean(isEdit && booking?.trialFlightVoucherId);

  const buildInitialFormData = React.useCallback(() => {

    const today = format(new Date(), 'yyyy-MM-dd');

    const defaultLocation = primaryLocation || activeLocations[0];

    const defaultTimes = bookingDefaultTimes({

      bookingDayStart: organisationSettings?.booking_day_start,

      bookingDayEnd: organisationSettings?.booking_day_end,

      slotLengthMinutes: organisationSettings?.default_slot_length,

    });



    if (booking) {

      const matchedLocation = activeLocations.find((location) =>

        location.id === booking.locationId

        || location.name.toLocaleLowerCase() === booking.location?.toLocaleLowerCase()

      );

      return {

        bookingKind: booking.bookingKind || 'flight',

        studentId: booking.studentId || '',

        date: format(new Date(booking.startTime), 'yyyy-MM-dd'),

        endDate: format(new Date(booking.endTime), 'yyyy-MM-dd'),

        startTime: normalizeToQuarterHour(format(new Date(booking.startTime), 'HH:mm')) || '09:00',

        endTime: normalizeToQuarterHour(format(new Date(booking.endTime), 'HH:mm')) || '11:00',

        aircraftId: booking.aircraftId || '',


        privateAircraftType: booking.privateAircraftType || '',

        privateAircraftRegistration: booking.privateAircraftRegistration || '',

        instructorId: booking.instructorId || '',
        externalInstructorName: booking.externalInstructorName,

        paymentType: booking.paymentType || '',

        flightTypeId: booking.flightTypeId || '',

        notes: booking.notes || '',

        isGuestBooking: Boolean(booking.trialFlightVoucherId) || booking.isGuestBooking || false,

        guestName: booking.guestName || '',

        guestEmail: booking.guestEmail || '',

        guestPhone: formatPhoneNumber(booking.guestPhone),

        guestReviewConsent: booking.guestReviewConsent || false,

        trialFlightVoucherId: booking.trialFlightVoucherId || '',

        casualContactId: booking.casualContactId || '',

        bookingPurpose: booking.bookingPurpose || (booking.isGuestBooking ? 'casual_flight' : 'standard'),

        locationId: matchedLocation?.id || defaultLocation?.id || '',

        location: matchedLocation?.name || booking.location || defaultLocation?.name || 'Bendigo Airport',

      };

    }



    const matchedPrefillLocation = activeLocations.find((location) =>

      location.id === prefilledData?.locationId

      || location.name.toLocaleLowerCase() === prefilledData?.location?.toLocaleLowerCase()

    );

    return {

      bookingKind: prefilledData?.bookingKind || 'flight',

      studentId: prefilledData?.studentId || (isKioskMode ? '' : user?.id) || '',

      date: prefilledData?.date || today,

      endDate: prefilledData?.endDate || prefilledData?.date || today,

      startTime: normalizeToQuarterHour(prefilledData?.startTime) || defaultTimes.startTime,

      endTime: normalizeToQuarterHour(prefilledData?.endTime) || defaultTimes.endTime,

      aircraftId: prefilledData?.aircraftId || '',


      privateAircraftType: prefilledData?.privateAircraftType || '',

      privateAircraftRegistration: prefilledData?.privateAircraftRegistration || '',

      instructorId: prefilledData?.instructorId || '',
      externalInstructorName: prefilledData?.externalInstructorName,

      paymentType: prefilledData?.paymentType || '',

      flightTypeId: prefilledData?.flightTypeId || '',

      notes: prefilledData?.notes || '',

      isGuestBooking: prefilledData?.isGuestBooking || false,

      guestName: prefilledData?.guestName || '',

      guestEmail: prefilledData?.guestEmail || '',

      guestPhone: formatPhoneNumber(prefilledData?.guestPhone),

      guestReviewConsent: prefilledData?.guestReviewConsent || false,

      trialFlightVoucherId: prefilledData?.trialFlightVoucherId || '',

      casualContactId: prefilledData?.casualContactId || '',

      bookingPurpose: prefilledData?.bookingPurpose || (prefilledData?.isGuestBooking ? 'casual_flight' : 'standard'),

      locationId: matchedPrefillLocation?.id || defaultLocation?.id || '',

      location: matchedPrefillLocation?.name || prefilledData?.location || defaultLocation?.name || 'Bendigo Airport',

    };

  }, [

    activeLocations,

    booking,

    prefilledData?.privateAircraftType,

    prefilledData?.privateAircraftRegistration,

    prefilledData?.date,

    prefilledData?.bookingKind,

    prefilledData?.endDate,

    prefilledData?.startTime,

    prefilledData?.endTime,

    prefilledData?.studentId,

    prefilledData?.aircraftId,


    prefilledData?.copiedFromBookingId,

    prefilledData?.instructorId,

    prefilledData?.paymentType,

    prefilledData?.flightTypeId,

    prefilledData?.notes,

    prefilledData?.isGuestBooking,

    prefilledData?.guestName,

    prefilledData?.guestEmail,

    prefilledData?.guestPhone,

    prefilledData?.guestReviewConsent,

    prefilledData?.trialFlightVoucherId,

    prefilledData?.casualContactId,

    prefilledData?.bookingPurpose,
    prefilledData?.externalInstructorName,

    prefilledData?.location,

    prefilledData?.locationId,

    primaryLocation,

    isKioskMode,

    organisationSettings?.booking_day_end,

    organisationSettings?.booking_day_start,

    organisationSettings?.default_slot_length,

    user?.id,

  ]);



  const [formData, setFormData] = useState(buildInitialFormData);

  const safetyHistoryPilotId = isOpen && formData.studentId ? formData.studentId : undefined;
  const { flightLogs, loading: flightLogsLoading, error: flightLogsError } = useFlightLogs(safetyHistoryPilotId, {
    loadList: Boolean(safetyHistoryPilotId),
    loadFinancialProviders: false,
    participateInPageLoad: false,
  });
  const {
    baselines: logbookBaselines,
    entries: externalLogbookEntries,
    loading: externalLogbookLoading,
    error: externalLogbookError,
  } = useExternalLogbook(safetyHistoryPilotId, Boolean(safetyHistoryPilotId));
  const safetyHistoryLoading = flightLogsLoading || externalLogbookLoading;

  const guestEmailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.guestEmail.trim());

  const [guestVoucherOptions, setGuestVoucherOptions] = useState<GuestVoucherOption[]>([]);

  const [guestVoucherSearch, setGuestVoucherSearch] = useState('');


  const [showVisitorContacts, setShowVisitorContacts] = useState(false);

  const [kioskPilots, setKioskPilots] = useState<BookingPilotOption[]>([]);

  const [kioskPilotsLoading, setKioskPilotsLoading] = useState(isKioskMode);

  const [kioskPilotsError, setKioskPilotsError] = useState<string | null>(null);

  const pilotOptions: BookingPilotOption[] = isKioskMode ? kioskPilots : users;
  const existingBookingId = isEdit ? booking?.id : undefined;
  const existingBookingMemberId = isEdit ? booking?.studentId : undefined;



  React.useEffect(() => {

    if (!isOpen || !isKioskMode) return;

    let cancelled = false;

    const loadKioskPilots = async () => {

      setKioskPilotsLoading(true);

      setKioskPilotsError(null);

      try {

        const sessionGrant = localStorage.getItem('bfc_kiosk_access_grant');

        if (!sessionGrant) throw new Error('Kiosk session is missing. Sign in to the kiosk again.');

        const { data, error } = await supabase.functions.invoke('kiosk-access', {

          body: { action: 'booking-members', sessionGrant, bookingId: existingBookingId },

        });

        if (error || !Array.isArray(data?.members)) throw new Error(data?.error || 'Could not load the kiosk pilot/student list. Close and reopen this form to retry.');

        if (!cancelled) setKioskPilots(data.members);

      } catch (error) {

        if (!cancelled) {

          setKioskPilots([]);

          setKioskPilotsError(error instanceof Error ? error.message : 'Could not load the kiosk pilot/student list.');

        }

      } finally {

        if (!cancelled) setKioskPilotsLoading(false);

      }

    };

    void loadKioskPilots();

    return () => { cancelled = true; };

  }, [isOpen, isKioskMode, existingBookingId]);


  const [loadingGuestVouchers, setLoadingGuestVouchers] = useState(false);

  const [publicInstructors, setPublicInstructors] = useState<PublicInstructorOption[]>([]);

  type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly';

  const maxRecurrenceOccurrences = bookingRules?.max_recurrence_occurrences ?? 12;
  type RecurrenceEndMode = 'on' | 'after';

  const buildDefaultRecurrence = React.useCallback((): {

    enabled: boolean;

    frequency: RecurrenceFrequency;

    interval: number;

    weekdays: number[];

    endMode: RecurrenceEndMode;

    untilDate: string;

    count: number;

  } => ({

    enabled: false,

    frequency: 'weekly',

    interval: 1,

    weekdays: [],

    endMode: 'after',

    untilDate: '',

    count: 2,

  }), []);

  const [recurrence, setRecurrence] = useState<{

    enabled: boolean;

    frequency: RecurrenceFrequency;

    interval: number;

    weekdays: number[];

    endMode: RecurrenceEndMode;

    untilDate: string;

    count: number;

  }>(buildDefaultRecurrence);

  const [showRecurrenceModal, setShowRecurrenceModal] = useState(false);

  const [recurringEditScope, setRecurringEditScope] = useState<RecurringBookingEditScope>('single');

  const [pendingSafetySubmit, setPendingSafetySubmit] = useState<typeof formData | null>(null);

  const [safetyWarningState, setSafetyWarningState] = useState<{

    concerns: SafetyConcern[];

    blocking: boolean;

    pilotName: string;

    picHours: number;

  } | null>(null);

  const [endorsementWarningState, setEndorsementWarningState] = useState<{

    aircraftName: string;

    pilotName: string;

    endorsementType: string;

    needsStaffLicence: boolean;

    reasons: string[];

  } | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');

  const [dutyWarningState, setDutyWarningState] = useState<{ assessment: DutyAssessment; pendingData: typeof formData & { dutyOverrideReason?: string }; reason: string } | null>(null);

  const [membershipWarningState, setMembershipWarningState] = useState<{

    assessment: MembershipBookingAssessment;

    pendingData: typeof formData & { dutyOverrideReason?: string; membershipOverrideReason?: string };

    reason: string;

  } | null>(null);

  const roleBasedInstructors = getInstructors().map((instructor) => ({

    id: instructor.id,

    name: instructor.name,

    email: instructor.email,

  }));

  const userRole = user?.role || 'student';

  const isAdminUser = Boolean(user?.role === 'admin' || user?.roles?.includes('admin'));

  const isStaffUser = Boolean(isAdminUser || user?.role === 'cfi' || user?.role === 'instructor' || user?.role === 'senior_instructor' || user?.roles?.some(role => ['cfi', 'instructor', 'senior_instructor'].includes(role)));

  const canCreateGuestBooking = isStaffUser;

  const isGroundSessionBooking = formData.bookingKind === 'ground';

  const isPrivateBooking = isPrivateAircraft(formData.aircraftId);
  const isVisitorInstruction = formData.isGuestBooking && formData.bookingPurpose === 'visitor_instruction';
  const usesExternalInstructor = formData.externalInstructorName !== undefined;
  const canSelectExternalInstructor = isStaffUser && Boolean(formData.aircraftId) && !isGroundSessionBooking && !isPrivateBooking
    && !formData.isGuestBooking && !formData.trialFlightVoucherId;

  const bookingRegistration = (data: typeof formData) =>
    isPrivateAircraft(data.aircraftId)
      ? data.privateAircraftRegistration
      : aircraft.find(item => item.id === data.aircraftId)?.registration;

  const isStandardAircraftBooking = (data: typeof formData) =>
    data.bookingKind === 'flight' && Boolean(data.aircraftId && data.studentId)
    && !data.isGuestBooking && !data.trialFlightVoucherId && !data.externalInstructorName && data.bookingPurpose === 'standard';

  const isStandardVhBooking = (data: typeof formData) =>
    isStandardAircraftBooking(data) && /^VH[- ]/i.test(bookingRegistration(data)?.trim() || '');

  const selectedAircraftWeight = aircraft.find(item => item.id === formData.aircraftId)?.maxWeight || 0;
  const showClass2DualConditions = Boolean(formData.instructorId && formData.instructorId !== formData.studentId)
    && selectedAircraftWeight >= 0 && selectedAircraftWeight < 8618
    && (formData.endDate || formData.date) <= CASA_CLASS_TWO_DUAL_LAST_DAY;

  const displayUserRoles = user?.roles && user.roles.length > 0 ? user.roles : [userRole];

  const isStudentOnlyUser = displayUserRoles.includes('student') && !displayUserRoles.some(role => ['pilot', 'cfi', 'instructor', 'senior_instructor', 'admin'].includes(role));

  const isLimitedCalendarUser = displayUserRoles.some(role => role === 'student' || role === 'pilot')

    && !displayUserRoles.some(role => ['admin', 'cfi', 'instructor', 'senior_instructor'].includes(role));

  const isLoading = kioskPilotsLoading || aircraftLoading || usersLoading || studentsLoading || locationsLoading

    || trainingSettingsLoading || financialProvidersLoading || safetySettingsLoading || bookingFieldsLoading || billingSettingsLoading

    || portalSettingsLoading || bookingRulesLoading || organisationSettingsLoading;

  const bookingDataError = kioskPilotsError || aircraftError || usersError || studentsError || flightLogsError || externalLogbookError

    || trainingSettingsError || safetySettingsError || bookingFieldsError || billingSettingsError || locationsError

    || portalSettingsError || bookingRulesError || organisationSettingsError;

  const showModalLoader = isLoading || isSubmitting;

  const isRecurringSeriesEdit = Boolean(isEdit && booking?.recurrenceSeriesId && !onReinstate);

  const expectedFutureOccurrenceCount = getExpectedFutureOccurrenceCount(booking);

  const selectedGuestVoucher = guestVoucherOptions.find(option => option.id === formData.trialFlightVoucherId);


  const getPilotSearchLabel = (member: { name?: string; email?: string; id: string }) =>

    `${member.name || 'Unnamed member'}${member.email ? ` - ${member.email}` : ''}`;

  const guestEligibleAircraftIds = React.useMemo(

    () => selectedGuestVoucher?.eligibleAircraftIds ?? [],

    [selectedGuestVoucher?.eligibleAircraftIds],

  );

  const isPrepaidLikeFlightType = (name?: string | null) => {

    const normalised = (name || '').toLowerCase().replace(/[-_]/g, ' ');

    return normalised.includes('pilot account') || normalised.includes('prepaid') || normalised.includes('pre paid');

  };

  const getPilotAccountPaymentType = React.useCallback(() => {

    const method = paymentMethods.find((paymentMethod) => {

      if (!paymentMethod.active) return false;

      return isPrepaidLikeFlightType(paymentMethod.name);

    });

    return method?.name || 'Pilot Account';

  }, [paymentMethods]);

  const derivePaymentTypeForFlightType = React.useCallback((flightTypeId?: string) => {

    if (!flightTypeId) return '';

    const selectedFlightType = flightTypes.find(ft => ft.id === flightTypeId);

    if (!selectedFlightType) return '';

    return isPrepaidLikeFlightType(selectedFlightType.name)

      ? getPilotAccountPaymentType()

      : selectedFlightType.name;

  }, [flightTypes, getPilotAccountPaymentType]);

  const needsInstructor = isPrivateBooking || isStudentOnlyUser || isVisitorInstruction || Boolean(formData.trialFlightVoucherId);
  const shouldShowInstructorField = canSelectExternalInstructor || usesExternalInstructor || needsInstructor || isFieldVisible('instructor', userRole);

  const instructors = useMemo(() => {

    const merged = new Map<string, PublicInstructorOption>();

    roleBasedInstructors.forEach((instructor) => merged.set(instructor.id, instructor));

    publicInstructors.forEach((instructor) => {

      if (!merged.has(instructor.id)) merged.set(instructor.id, instructor);

    });

    return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));

  }, [publicInstructors, roleBasedInstructors]);



  const prospectiveBookingEnd = new Date(

    `${formData.endDate || formData.date}T${formData.endTime || formData.startTime}`

  );

  const isHistoricalAircraftEntry = isStaffUser

    && isCompletedHistoricalWindow(prospectiveBookingEnd);

  const availableAircraft = aircraft.filter((item) => {

    if (isPrivateAircraft(item.id) && !item.privateBookingEnabled && !(isEdit && booking?.aircraftId === item.id)) return false;

    if (!canUseAircraftForBooking({

      status: item.status,

      isArchived: item.isArchived,

      isStaff: isStaffUser,

      bookingEnd: prospectiveBookingEnd,

    })) return false;

    if (!formData.isGuestBooking || guestEligibleAircraftIds.length === 0) return true;

    return guestEligibleAircraftIds.includes(item.id);

  });

  const availableFlightTypes = flightTypes.filter((flightType) =>

    flightType.active

    && isPaymentTypeAvailable(flightType, paymentMethods, financialProviders)

    && (!formData.isGuestBooking || !isPrepaidLikeFlightType(flightType.name))

  );



  const filteredGuestVoucherOptions = guestVoucherOptions.filter((option) => {

    const query = guestVoucherSearch.trim().toLowerCase();

    if (!query) return true;

    return [

      option.code,

      option.displayName,

      option.displayEmail,

      option.productName,

    ].some(value => value.toLowerCase().includes(query));

  }).slice(0, 8);

  const selectablePilots = pilotOptions.filter(member => member.isActive !== false || member.id === existingBookingMemberId);

  React.useEffect(() => {

    // Kiosk sessions cannot read the full member directory. Like the calendar,

    // load the restricted instructor directory for new and existing bookings.

    if (!isOpen || (!isLimitedCalendarUser && !isKioskMode)) {

      setPublicInstructors([]);

      return;

    }



    let cancelled = false;



    const loadPublicInstructors = async () => {

      try {

        let directory: PublicInstructorOption[] = [];

        const { data, error } = await supabase.rpc('list_calendar_instructors');

        if (error) throw error;

        directory = Array.isArray(data)

          ? data.map((row: any) => ({

              id: row.id,

              name: row.name || row.email || 'Instructor',

              email: row.email || '',

            }))

          : [];



        if (directory.length === 0) {

          const [{ data: fallbackUsers }, { data: fallbackRoles }] = await Promise.all([

            supabase.from('users').select('id, name, email'),

            supabase.from('user_roles').select('user_id, role').in('role', ['instructor', 'senior_instructor']),

          ]);

          const instructorIds = new Set((fallbackRoles || []).map((row: any) => row.user_id));

          directory = (fallbackUsers || [])

            .filter((row: any) => instructorIds.has(row.id))

            .map((row: any) => ({

              id: row.id,

              name: row.name || row.email || 'Instructor',

              email: row.email || '',

            }));

        }



        if (cancelled) return;

        setPublicInstructors(directory);

      } catch (error) {

        console.error('Failed to load public instructors for booking form:', error);

        if (!cancelled) {

          setPublicInstructors([]);

        }

      }

    };



    void loadPublicInstructors();

    return () => {

      cancelled = true;

    };

  }, [isLimitedCalendarUser, isKioskMode, isOpen]);



  // Rebuild the whole form every time it opens so stale values cannot leak between bookings.

  React.useEffect(() => {

    if (!isOpen) return;

    const initialData = buildInitialFormData();


    setFormData(initialData);

    setPendingSafetySubmit(null);

    setSafetyWarningState(null);

    setEndorsementWarningState(null);

    setMembershipWarningState(null);

    setGuestVoucherSearch('');

    setShowVisitorContacts(false);



    setRecurrence(buildDefaultRecurrence());

    setRecurringEditScope('single');

    setIsSubmitting(false);
    setSubmissionError('');

  }, [buildDefaultRecurrence, buildInitialFormData, isOpen, users]);



  React.useEffect(() => {

    if (!isOpen || !canCreateGuestBooking || !formData.isGuestBooking) {

      setGuestVoucherOptions([]);

      setLoadingGuestVouchers(false);

      return;

    }



    let cancelled = false;

    const loadGuestVouchers = async () => {

      setLoadingGuestVouchers(true);

      const { data, error } = await supabase

        .from('trial_flight_vouchers')

        .select(`

          id,

          code,

          status,

          recipient_name,

          recipient_email,

          purchaser_name,

          purchaser_email,

          purchaser_phone,

          redeemed_by_user_id,

          booked_booking_id,

          trial_flight_voucher_products(name, aircraft_ids)

        `)

        .in('status', ['issued', 'redeemed', 'booked'])

        .order('created_at', { ascending: false })

        .limit(100);



      if (cancelled) return;

      if (error) {

        console.error('Failed to load guest voucher options:', error);

        setGuestVoucherOptions([]);

        setLoadingGuestVouchers(false);

        return;

      }



      const options = (data || [])

        .filter((voucher: any) => {

          if (voucher.booked_booking_id === booking?.id) return true;

          if (voucher.booked_booking_id) return false;

          return voucher.status === 'issued' || voucher.status === 'redeemed';

        })

        .map((voucher: any) => ({

          id: voucher.id,

          code: voucher.code || '',

          status: voucher.status || '',

          bookedBookingId: voucher.booked_booking_id || null,

          redeemedByUserId: voucher.redeemed_by_user_id || null,

          displayName: voucher.recipient_name || voucher.purchaser_name || 'Voucher holder',

          displayEmail: voucher.recipient_email || voucher.purchaser_email || '',

          displayPhone: formatPhoneNumber(voucher.purchaser_phone),

          productName: voucher.trial_flight_voucher_products?.name || 'Trial flight voucher',

          eligibleAircraftIds: voucher.trial_flight_voucher_products?.aircraft_ids || [],

        }));



      setGuestVoucherOptions(options);

      setLoadingGuestVouchers(false);

    };



    void loadGuestVouchers();

    return () => {

      cancelled = true;

    };

  }, [booking?.id, canCreateGuestBooking, formData.isGuestBooking, isOpen]);



  React.useEffect(() => {

    if (!formData.isGuestBooking || guestEligibleAircraftIds.length === 0 || !formData.aircraftId) return;

    if (!guestEligibleAircraftIds.includes(formData.aircraftId)) {

      setFormData(prev => ({ ...prev, aircraftId: '' }));

    }

  }, [formData.aircraftId, formData.isGuestBooking, guestEligibleAircraftIds]);



  React.useEffect(() => {

    if (!financialCaptureEnabled) return;

    if (!formData.isGuestBooking) return;

    if (recurrence.enabled) {

      setRecurrence(prev => ({ ...prev, enabled: false }));

    }



    const selectedFlightType = flightTypes.find(ft => ft.id === formData.flightTypeId);

    if (isPrepaidLikeFlightType(formData.paymentType) || isPrepaidLikeFlightType(selectedFlightType?.name)) {

      setFormData(prev => ({

        ...prev,

        paymentType: '',

        flightTypeId: '',

      }));

    }

  }, [financialCaptureEnabled, flightTypes, formData.flightTypeId, formData.isGuestBooking, formData.paymentType, recurrence.enabled]);



  React.useEffect(() => {

    if (!isGroundSessionBooking) return;

    if (!formData.isGuestBooking && !formData.trialFlightVoucherId && !formData.aircraftId) return;



    setFormData(prev => ({

      ...prev,

      isGuestBooking: false,

      guestName: '',

      guestEmail: '',

      guestPhone: '',

      guestReviewConsent: false,

      trialFlightVoucherId: '',

      casualContactId: '',

      bookingPurpose: 'standard',

      aircraftId: '',

    }));

  }, [formData.aircraftId, formData.isGuestBooking, formData.trialFlightVoucherId, isGroundSessionBooking]);



  React.useEffect(() => {

    if (!financialCaptureEnabled) return;

    if (!formData.flightTypeId || formData.trialFlightVoucherId) return;

    const selectedFlightType = flightTypes.find(ft => ft.id === formData.flightTypeId);

    if (!isPrepaidLikeFlightType(selectedFlightType?.name)) return;



    const forcedPaymentType = getPilotAccountPaymentType();

    if (formData.paymentType === forcedPaymentType) return;

    setFormData(prev => ({ ...prev, paymentType: forcedPaymentType }));

  }, [financialCaptureEnabled, flightTypes, formData.flightTypeId, formData.paymentType, formData.trialFlightVoucherId, getPilotAccountPaymentType]);



  React.useEffect(() => {

    if (financialProvidersLoading || financialProvidersError || financialCaptureEnabled || isEdit) return;

    setFormData(prev => prev.flightTypeId === '' && prev.paymentType === ''

      ? prev

      : { ...prev, flightTypeId: '', paymentType: '' });

  }, [financialCaptureEnabled, financialProvidersLoading, financialProvidersError, isEdit]);



  const validateFormData = () => {

    const userRole = user?.role || 'student';

    const privateError = privateAircraftValidationError(formData, 'booking');

    if (privateError) { toast.error(privateError); return; }

    const effectiveGroundSession = formData.bookingKind === 'ground' || (!formData.aircraftId && !formData.trialFlightVoucherId);



    if (financialProvidersError) {

      toast.error(isAdminUser ? 'Financial service status could not be confirmed. Try again before saving the booking.' : 'Try again before saving the booking.');

      return;

    }

    if (bookingDataError) {

      toast.error('Booking rules or operational data could not be loaded. Try again before saving the booking.');

      return;

    }



    if (usesExternalInstructor && (!formData.externalInstructorName?.trim() || effectiveGroundSession
      || !formData.studentId || formData.isGuestBooking || isPrivateBooking || formData.trialFlightVoucherId)) {
      toast.error('Enter the external instructor’s name for a member booking in a club aircraft.');
      return;
    }

    if (formData.isGuestBooking) {

      if (effectiveGroundSession) {

        toast.error('Ground sessions are for members only');

        return;

      }

      if (!canCreateGuestBooking) {

        toast.error('Only instructors or administrators can create guest or casual bookings');

        return;

      }

      if (!formData.guestName.trim()) {

        toast.error('Guest name is required');

        return;

      }

      if (formData.guestEmail.trim() && !guestEmailIsValid) {

        toast.error('Enter a valid guest email address or leave it blank');

        return;

      }

      if (!formData.trialFlightVoucherId && !formData.guestPhone.trim()) {

        toast.error('Guest phone number is required');

        return;

      }

      if (bookingPurposeNeedsFormalProfile(formData.bookingPurpose)) {

        toast.error('Flight reviews and tests require a real portal profile. Select or create the person as a member first.');

        return;

      }

      if (isVisitorInstruction && (!formData.instructorId || isPrivateBooking)) {
        toast.error('Select a club aircraft and an instructor for visitor instruction.');
        return;
      }

    } else if (
      (isFieldRequired('pilot', userRole) && !formData.studentId) ||
      (isCopiedBooking && !selectablePilots.some(member => member.id === formData.studentId))
    ) {

      toast.error('Select a pilot or student from the list before saving the booking.');

      return;

    }

    if (formData.isGuestBooking && formData.trialFlightVoucherId) {

      const selectedVoucher = guestVoucherOptions.find(option => option.id === formData.trialFlightVoucherId);

      if (!selectedVoucher) {

        toast.error('Select a valid unused voucher');

        return;

      }

      if (selectedVoucher.eligibleAircraftIds.length === 0) {

        toast.error('This voucher product needs aircraft configured before it can be linked');

        return;

      }

      if (selectedVoucher.eligibleAircraftIds.length > 0 && !selectedVoucher.eligibleAircraftIds.includes(formData.aircraftId)) {

        toast.error('This voucher is only valid for its configured aircraft type');

        return;

      }

      if (!formData.instructorId) {

        toast.error('Voucher flights need an instructor assigned');

        return;

      }

    }

    // A blank aircraft is treated as an instructor-only ground session.

    if (isFieldRequired('startDate', userRole) && !formData.date) {

      toast.error('Start date is required');

      return;

    }

    if (isFieldRequired('startTime', userRole) && !formData.startTime) {

      toast.error('Start time is required');

      return;

    }

    if (isFieldRequired('endDate', userRole) && !formData.endDate) {

      toast.error('End date is required');

      return;

    }

    if (isFieldRequired('endTime', userRole) && !formData.endTime) {

      toast.error('End time is required');

      return;

    }

    if (financialCaptureEnabled && isFieldRequired('paymentType', userRole) && !formData.trialFlightVoucherId && !formData.flightTypeId) {

      toast.error('Payment Type is required');

      return;

    }

    if (

      financialCaptureEnabled

      && formData.flightTypeId

      && !availableFlightTypes.some(type => type.id === formData.flightTypeId)

    ) {

      toast.error(isAdminUser ? 'The selected Payment Type needs a financial provider that is not connected. Select another Payment Type.' : 'Select another payment type.');

      return;

    }

    if (

      activeLocations.length > 1

      && isFieldVisible('location', userRole)

      && isFieldRequired('location', userRole)

      && !formData.locationId

    ) {

      toast.error('Location is required');

      return;

    }

    const userRoles = user?.roles && user.roles.length > 0 ? user.roles : [userRole];

    const isStudentOnlyUser = userRoles.includes('student') && !userRoles.some(role => ['pilot', 'instructor', 'senior_instructor', 'admin'].includes(role));

    if ((isStudentOnlyUser || effectiveGroundSession) && !formData.instructorId && !usesExternalInstructor) {

      toast.error(effectiveGroundSession ? 'Instructor is required for ground sessions.' : 'Students need an instructor assigned. Pilots can book aircraft solo.');

      return;

    }



    const startDateTime = new Date(`${formData.date}T${formData.startTime}`);

    const endDateTime = new Date(`${formData.endDate}T${formData.endTime}`);

    const selectedAircraft = aircraft.find(a => a.id === formData.aircraftId);

    if (!effectiveGroundSession) {

      if (selectedAircraft?.isArchived) {

        toast.error('This aircraft is archived and cannot be booked');

        return;

      }

      if (selectedAircraft && !canUseAircraftForBooking({

        status: selectedAircraft.status,

        isArchived: selectedAircraft.isArchived,

        isStaff: isStaffUser,

        bookingEnd: endDateTime,

      })) {

        toast.error(isStaffUser

          ? 'This aircraft is currently unserviceable and can only be selected for a booking that has already ended.'

          : 'Selected aircraft is not serviceable.');

        return;

      }

    }



    if (endDateTime <= startDateTime) {

      toast.error('End time must be after start time');

      return;

    }



    const durationHours = (endDateTime.getTime() - startDateTime.getTime()) / (60 * 60 * 1000);

    if (bookingRules?.enforce_max_duration && durationHours > bookingRules.max_booking_duration_hours) {

      toast.error(`Bookings cannot be longer than ${bookingRules.max_booking_duration_hours} hours`);

      return;

    }



    if (

      !isEdit &&

      (user?.role === 'student' || user?.role === 'pilot') &&

      startDateTime.getTime() > Date.now() + portalSettings.max_advance_booking_days * 24 * 60 * 60 * 1000

    ) {

      toast.error(`Bookings can only be made up to ${portalSettings.max_advance_booking_days} days in advance`);

      return;

    }



    return { startDateTime, endDateTime };

  };



  const submitBookingData = async (data: typeof formData & { status?: Booking['status']; dutyOverrideReason?: string; membershipOverrideReason?: string }) => {

    if (isSubmitting || isLoading || safetyHistoryLoading) return;

    setSubmissionError('');
    setIsSubmitting(true);

    try {

      const effectiveBookingKind = data.bookingKind === 'ground' || (!data.aircraftId && !data.trialFlightVoucherId) ? 'ground' : 'flight';

      const billingSelection = financialCaptureEnabled

        ? resolveBookingBillingSelection({

          paymentTypeId: data.flightTypeId,

          paymentTypeName: data.paymentType,

          derivedPaymentTypeName: derivePaymentTypeForFlightType(data.flightTypeId),

          isVoucherBooking: Boolean(data.trialFlightVoucherId),

        })

        : isEdit

          ? { paymentType: data.paymentType, flightTypeId: data.flightTypeId }

          : { paymentType: '', flightTypeId: '' };

      const normalisedBookingData = effectiveBookingKind === 'ground'

        ? {

            ...data,

            bookingKind: 'ground' as const,

            aircraftId: '',

            trialFlightVoucherId: '',

            ...billingSelection,

          }

        : data.trialFlightVoucherId

        ? { ...data, ...billingSelection }

          : {

            ...data,

            externalInstructorName: data.externalInstructorName?.trim(),

            ...billingSelection,

          };

      if (!normalisedBookingData.isGuestBooking && effectiveBookingKind === 'flight' && normalisedBookingData.aircraftId) {

        const bookingStart = new Date(`${normalisedBookingData.date}T${normalisedBookingData.startTime}:00`);

        const { data: membershipData, error: membershipError } = await supabase.rpc('assess_member_booking_eligibility', {

          p_user_id: normalisedBookingData.studentId,

          p_booking_start: bookingStart.toISOString(),

          p_is_guest: false,

          p_has_aircraft: true,

        });

        if (membershipError) throw new Error('BFC membership eligibility could not be checked. The booking has not been saved.');

        const assessment = membershipData as MembershipBookingAssessment;

        if (assessment?.blocked) {

          toast.error(assessment.message || 'BFC membership is not financially cleared for aircraft self-booking.');

          setIsSubmitting(false);

          return;

        }

        if (assessment?.requiresStaffOverride && !normalisedBookingData.membershipOverrideReason) {

          setMembershipWarningState({ assessment, pendingData: normalisedBookingData, reason: '' });

          setIsSubmitting(false);

          return;

        }

      }

      if (bookingRules?.fatigue_rules_enabled && normalisedBookingData.instructorId && !normalisedBookingData.dutyOverrideReason) {

        const assessmentStart = new Date(`${normalisedBookingData.date}T${normalisedBookingData.startTime}:00`);

        const assessmentEnd = new Date(`${normalisedBookingData.endDate}T${normalisedBookingData.endTime}:00`);

        const { data: assessmentData, error: assessmentError } = await supabase.rpc('assess_instructor_duty_booking', {

          p_instructor_id: normalisedBookingData.instructorId,

          p_start: assessmentStart.toISOString(),

          p_end: assessmentEnd.toISOString(),

          p_exclude_booking_id: booking?.id || null,

        });

        if (assessmentError) throw new Error('The duty assessment could not be completed. The booking has not been saved.');

        const assessment = assessmentData as DutyAssessment;

        if (assessment.result === 'warning') {

          setDutyWarningState({ assessment, pendingData: normalisedBookingData, reason: '' });

          setIsSubmitting(false);

          return;

        }

      }

      await (onReinstate ?? onSubmit)({

        ...normalisedBookingData,

        preflightAircraftMedicalSeries: isStandardAircraftBooking(data)
          && (!isPrivateAircraft(data.aircraftId) || /^(VH[- ]|\d{2}[- ]\d{3,4}$)/i.test(bookingRegistration(data)?.trim() || '')),
        recurrence: !isEdit && !normalisedBookingData.isGuestBooking && recurrence.enabled ? recurrence : undefined,

        recurringEditScope: isRecurringSeriesEdit ? recurringEditScope : 'single',

      });

      onClose();

    } catch (error) {
      if (error instanceof BusyBookingCancelled) return;
      const message = error instanceof Error ? error.message : '';
      setSubmissionError(/verified licences and endorsements required for solo hire/i.test(message)
        ? 'The selected pilot does not meet the verified licence or endorsement requirements for solo hire of this aircraft. Choose an eligible pilot, or add an instructor for a training flight.'
        : message || 'The booking could not be saved. Please try again.');
    } finally {
      setIsSubmitting(false);
    }

  };



  const getEndorsementWarning = (data: typeof formData) => {

    if (isKioskMode || data.instructorId || data.externalInstructorName || data.bookingKind === 'ground') return null;



    const selectedAircraft = aircraft.find(a => a.id === data.aircraftId);

    const requiredAnyEndorsements = (selectedAircraft?.requiredEndorsementTypes?.length

      ? selectedAircraft.requiredEndorsementTypes

      : selectedAircraft?.requiredEndorsementType

        ? [selectedAircraft.requiredEndorsementType]

        : []

    )

      .map(type => type.trim())

      .filter(Boolean);

    const requiredAllEndorsements = (selectedAircraft?.requiredAllEndorsementTypes || [])

      .map(type => type.trim())

      .filter(Boolean);

    const requiredAnyLicences = (selectedAircraft?.requiredLicenceTypes || []).map(type => type.trim()).filter(Boolean);

    const requiredAllLicences = (selectedAircraft?.requiredAllLicenceTypes || []).map(type => type.trim()).filter(Boolean);

    if (!selectedAircraft || (requiredAnyEndorsements.length === 0 && requiredAllEndorsements.length === 0 && requiredAnyLicences.length === 0 && requiredAllLicences.length === 0)) return null;



    if (data.isGuestBooking) return null;



    const selectedPerson = students.find((student) => student.id === data.studentId);

    const now = new Date(`${data.date}T${data.startTime}:00`);

    const through = new Date(`${data.endDate || data.date}T${data.endTime}:00`);

    const activeEndorsements = new Set(

      (selectedPerson?.endorsements || [])

        .filter((endorsement) => endorsement.isActive && (!endorsement.expiryDate || new Date(endorsement.expiryDate) >= now))

        .map((endorsement) => endorsement.type.trim().toLowerCase())

    );

    const licenceAssessments = (selectedPerson?.licences || []).map(licence => ({

      type: licence.type.trim().toLowerCase(),

      assessment: assessLicence(
        licence, selectedPerson?.medicalRecords, selectedPerson?.dateOfBirth, trainingSettings.licenceMedicalRequirements, now, through,
        false, isStandardVhBooking(data),
        isStandardVhBooking(data) ? restrictedCasaMedicalsForWeight(selectedAircraft.maxWeight) : [],
      ),

    }));

    const activeLicences = new Set(licenceAssessments.filter(item => item.assessment.valid).map(item => item.type));



    const meetsAllRequired = requiredAllEndorsements.every(type => activeEndorsements.has(type.toLowerCase()));

    const meetsAnyRequired = requiredAnyEndorsements.length === 0 || requiredAnyEndorsements.some(type => activeEndorsements.has(type.toLowerCase()));

    const meetsAllLicences = requiredAllLicences.every(type => activeLicences.has(type.toLowerCase()));

    const meetsAnyLicence = requiredAnyLicences.length === 0 || requiredAnyLicences.some(type => activeLicences.has(type.toLowerCase()));



    if (meetsAllRequired && meetsAnyRequired && meetsAllLicences && meetsAnyLicence) return null;



    const requirementParts = [

      requiredAllEndorsements.length > 0 ? `all of: ${requiredAllEndorsements.join(', ')}` : null,

      requiredAnyEndorsements.length > 0 ? `one of: ${requiredAnyEndorsements.join(', ')}` : null,

      requiredAllLicences.length > 0 ? `all licences: ${requiredAllLicences.join(', ')}` : null,

      requiredAnyLicences.length > 0 ? `one licence: ${requiredAnyLicences.join(', ')}` : null,

    ].filter(Boolean);



    const failedLicenceTypes = Array.from(new Set([

      ...requiredAllLicences.filter(type => !activeLicences.has(type.toLowerCase())),

      ...(!meetsAnyLicence ? requiredAnyLicences : []),

    ]));

    const reasons = failedLicenceTypes.map(type => {

      const matches = licenceAssessments.filter(item => item.type === type.toLowerCase());

      return `${type}: ${matches.length ? Array.from(new Set(matches.map(item => item.assessment.reason))).join(' ') : 'No licence is recorded. Ask an instructor or administrator to add and verify it.'}`;

    });

    if (!meetsAllRequired) reasons.push(`Missing or expired endorsements: ${requiredAllEndorsements.filter(type => !activeEndorsements.has(type.toLowerCase())).join(', ')}.`);

    if (!meetsAnyRequired) reasons.push(`At least one current endorsement is required: ${requiredAnyEndorsements.join(', ')}.`);

    return {

      reasons,

      aircraftName: `${selectedAircraft.registration} ${selectedAircraft.make} ${selectedAircraft.model}`.trim(),

      pilotName: selectedPerson?.name || users.find(u => u.id === data.studentId)?.name || 'This pilot',

      endorsementType: requirementParts.join(' and '),

      needsStaffLicence: !meetsAllLicences || !meetsAnyLicence,

    };

  };



  const openRecurrenceModal = (event?: React.MouseEvent<HTMLButtonElement>) => {

    event?.preventDefault();

    event?.stopPropagation();

    const selectedDate = formData.date ? new Date(`${formData.date}T12:00:00`) : new Date();

    const selectedWeekday = selectedDate.getDay();

    setRecurrence(prev => ({

      ...buildDefaultRecurrence(),

      ...prev,

      weekdays: Array.isArray(prev.weekdays) && prev.weekdays.length > 0 ? prev.weekdays : [selectedWeekday],

      untilDate: prev.untilDate || formData.endDate || formData.date || format(selectedDate, 'yyyy-MM-dd'),

    }));

    setShowRecurrenceModal(true);

  };



  const recurrenceSummary = recurrence.enabled

    ? recurrence.endMode === 'on'

      ? `Repeats until ${recurrence.untilDate || 'selected date'} (up to ${maxRecurrenceOccurrences} bookings)`

      : `Repeats ${recurrence.count} times`

    : 'Make this a recurring booking';



  const runSafetyCheckOrSubmit = (data: typeof formData & { status?: Booking['status'] }) => {

    const selectedPerson = students.find((student) => student.id === data.studentId);

    if (selectedPerson) {

      const flightAircraft = aircraft.find(item => item.id === data.aircraftId);

      const credentialContext = bookingCredentialContext(

        isPrivateAircraft(data.aircraftId) ? data.privateAircraftRegistration || '' : flightAircraft?.registration || '',

        flightAircraft?.requiredLicenceTypes,

        flightAircraft?.requiredAllLicenceTypes,

      );

      const compliance = buildSafetyComplianceSummary(selectedPerson, safetySettings, flightLogs, {

        ...credentialContext,

        hasInstructor: Boolean(data.instructorId || data.externalInstructorName),

        at: new Date(`${data.date}T${data.startTime}:00`),

        baselines: logbookBaselines,

        externalEntries: externalLogbookEntries,

        timeZone: organisationSettings?.timezone,

      });

      // Licence-specific medical checks run authoritatively on save for both participants.

      // A general medical warning could incorrectly block supervised training.

      const concerns = compliance.concerns.filter(concern => concern.type !== 'medical');



      if (concerns.length > 0) {

        setSafetyWarningState({

          concerns,

          blocking: concerns.some(concern => concern.severity === 'blocked'),

          pilotName: selectedPerson.name,

          picHours: compliance.picHours

        });

        setPendingSafetySubmit(data);

        return;

      }

    }



    void submitBookingData(data);

  };



  const handleSubmit = (e: React.FormEvent) => {

    e.preventDefault();

    const validation = validateFormData();

    if (!validation) return;



    if (!formData.isGuestBooking && user?.id

      && formData.studentId === user.id && formData.instructorId === user.id

      && !window.confirm('Are you sure you want to book yourself as the pilot?')) {

      return;

    }



    const endorsementWarning = getEndorsementWarning(formData);

    if (endorsementWarning) {

      setEndorsementWarningState(endorsementWarning);

      return;

    }



    runSafetyCheckOrSubmit(formData);

  };



  const parseHour = (time: string | undefined, fallback: number, roundUp = false) => {

    if (!time) return fallback;

    const [hour, minute] = time.split(':').map(Number);

    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return fallback;

    return roundUp && minute > 0 ? hour + 1 : hour;

  };

  const bookingDayStartHour = parseHour(organisationSettings?.booking_day_start, 6);

  const bookingDayEndHour = parseHour(organisationSettings?.booking_day_end, 22, true);

  const timeOptions = React.useMemo(

    () => generateTimeOptions(bookingDayStartHour, bookingDayEndHour),

    [bookingDayStartHour, bookingDayEndHour]

  );



  const handleConfirmSafetyWarning = () => {

    if (!pendingSafetySubmit || safetyWarningState?.blocking) return;

    void submitBookingData(pendingSafetySubmit);

    setPendingSafetySubmit(null);

    setSafetyWarningState(null);

  };



  const handleCloseSafetyWarning = () => {

    setSafetyWarningState(null);

    setPendingSafetySubmit(null);

  };



  const handleOpenEndorsementSettings = () => {

    const endorsementQuery = endorsementWarningState?.endorsementType

      ? `&endorsement=${encodeURIComponent(endorsementWarningState.endorsementType)}`

      : '';

    setEndorsementWarningState(null);

    onClose();

    window.location.assign(`/settings?tab=account-info&accountTab=info&focus=endorsements${endorsementQuery}`);

  };



  const handleCloseEndorsementWarning = () => {

    setEndorsementWarningState(null);

  };



  React.useEffect(() => {

    if (!isOpen) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {

      if (event.key !== 'Escape' || isSubmitting || showVisitorContacts) return;

      if (showRecurrenceModal) {

        setShowRecurrenceModal(false);

        return;

      }

      if (safetyWarningState || endorsementWarningState) return;

      onClose();

    };

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);

  }, [endorsementWarningState, isOpen, isSubmitting, onClose, safetyWarningState, showRecurrenceModal, showVisitorContacts]);



  if (!isOpen) return null;



  return (

    <>

    <div {...keyboardDialog} className="keyboard-dialog-overlay fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">

      <div className="keyboard-aware-dialog relative bg-white rounded-xl shadow-2xl max-w-md w-full max-h-[calc(var(--portal-viewport-height)*0.9)] overflow-hidden flex flex-col" role="dialog" aria-modal="true" aria-labelledby="booking-form-title">

        {showModalLoader && (

          <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/88 backdrop-blur-[1px]">

            <div className="flex flex-col items-center gap-3 rounded-xl border border-blue-100 bg-white px-5 py-4 text-center shadow-lg">

              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />

              <div>

                <p className="text-sm font-semibold text-gray-900">

                  {isSubmitting ? (isEdit ? 'Updating booking...' : 'Creating booking...') : 'Loading booking details...'}

                </p>

                <p className="mt-1 text-xs text-gray-500">

                  {isSubmitting

                    ? 'Please wait while we save the booking.'

                    : 'Preparing members, aircraft and safety checks for this booking.'}

                </p>

              </div>

            </div>

          </div>

        )}

        {safetyHistoryLoading && !showModalLoader && (
          <p role="status" className="order-last shrink-0 border-t border-blue-100 bg-blue-50 px-4 py-2 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200">
            Checking the selected pilot’s flight history…
          </p>
        )}

        <div className="shrink-0 flex justify-between items-center px-4 py-3 border-b border-gray-200 bg-gray-50">

          <h2 id="booking-form-title" className="text-base font-semibold text-gray-900">

            {isEdit ? 'Edit Booking' : isCopiedBooking ? 'Copy Booking' : 'New Booking'}

          </h2>

          <button

            type="button"

            onClick={onClose}

            className="p-1.5 hover:bg-gray-200 rounded-md transition-colors"

            aria-label="Close booking form"

          >

            <X className="h-4 w-4 text-gray-600" />

          </button>

        </div>



        <form onSubmit={handleSubmit} className="min-h-0 overflow-y-auto overscroll-contain flex-1">

          <div className="p-4 space-y-3">

          {!isLoading && (financialProvidersError || bookingDataError) && (

            <div className="flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">

              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />

              {financialProvidersError

                ? <FinancialStatusRetry />

                : 'Booking rules or operational data could not be loaded. This booking cannot be saved until they are available.'}

            </div>

          )}

          {!isLoading && isRecurringSeriesEdit && (

            <fieldset className="rounded-lg border border-blue-200 bg-blue-50/70 p-3">

              <legend className="px-1 text-xs font-semibold text-blue-950">Apply changes to</legend>

              <div className="grid grid-cols-2 gap-2">

                <button

                  type="button"

                  onClick={() => setRecurringEditScope('single')}

                  aria-pressed={recurringEditScope === 'single'}

                  className={`rounded-md border px-3 py-2 text-left text-xs font-semibold transition-colors ${

                    recurringEditScope === 'single'

                      ? 'border-blue-600 bg-white text-blue-800 shadow-sm'

                      : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-white'

                  }`}

                >

                  This booking only

                </button>

                <button

                  type="button"

                  onClick={() => setRecurringEditScope('future')}

                  aria-pressed={recurringEditScope === 'future'}

                  className={`rounded-md border px-3 py-2 text-left text-xs font-semibold transition-colors ${

                    recurringEditScope === 'future'

                      ? 'border-blue-600 bg-white text-blue-800 shadow-sm'

                      : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-white'

                  }`}

                >

                  This and all future

                </button>

              </div>

              <p className="mt-2 text-[11px] leading-4 text-blue-800">

                {recurringEditScope === 'future'

                  ? `Updates up to ${expectedFutureOccurrenceCount || 'all remaining'} active occurrences. Date and time changes shift each later booking by the same amount; past, cancelled and completed bookings stay unchanged.`

                  : 'Only this occurrence will change. The rest of the series stays unchanged.'}

              </p>

            </fieldset>

          )}

          {!isLoading && isFieldVisible('pilot', userRole) && (isStaffUser) && (

            <div>

              {canCreateGuestBooking && !isVoucherBookingEdit && (

                <>

                <div className="mb-2 grid grid-cols-2 gap-2">

                  <button

                    type="button"

                    onClick={() => {

                      setFormData(prev => ({

                        ...prev,

                        isGuestBooking: false,

                        guestName: '',

                        guestEmail: '',

                        guestPhone: '',

                        guestReviewConsent: false,

                        trialFlightVoucherId: '',

                        casualContactId: '',

                        bookingPurpose: 'standard',

                        paymentType: '',

                        flightTypeId: '',

                      }));

                    }}

                    className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${

                      !formData.isGuestBooking

                        ? 'border-blue-600 bg-blue-50 text-blue-700'

                        : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'

                    }`}

                    disabled={isGroundSessionBooking}

                  >

                    Member

                  </button>

                  <button

                    type="button"

                    onClick={() => {

                      if (formData.isGuestBooking) return;

                      setFormData(prev => ({

                        ...prev,

                        isGuestBooking: true,
                        externalInstructorName: undefined,

                        studentId: '',

                        casualContactId: '',

                        bookingPurpose: 'casual_flight',

                        paymentType: '',

                        flightTypeId: '',

                      }));

                    }}

                    className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${

                      formData.isGuestBooking

                        ? 'border-blue-600 bg-blue-50 text-blue-700'

                        : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'

                    }`}

                    disabled={isGroundSessionBooking}

                  >

                    Visitor

                  </button>

                </div>

                </>

              )}



              <label className="block text-xs font-medium text-gray-600 mb-1">

                <User className="h-3.5 w-3.5 inline mr-1" />

                {formData.isGuestBooking ? 'Visitor details' : 'Pilot'} {isFieldRequired('pilot', userRole) && !formData.isGuestBooking && <span className="text-red-500">*</span>}

              </label>

              {formData.isGuestBooking ? (

                <div className="space-y-2">

                  <div>

                    <label className="mb-1 block text-xs font-medium text-gray-600">

                      {isVoucherBookingEdit ? 'Linked trial flight voucher' : <>Link unused gift voucher <span className="text-gray-400">(optional)</span></>}

                    </label>

                    {isVoucherBookingEdit ? (

                      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">

                        <span className="block font-semibold">

                          {loadingGuestVouchers ? 'Loading voucher details...' : selectedGuestVoucher?.code || 'Trial flight voucher'}

                        </span>

                        <span className="block text-xs text-blue-700">

                          {selectedGuestVoucher

                            ? `${selectedGuestVoucher.displayName} - ${selectedGuestVoucher.productName}`

                            : 'This voucher remains linked to the booking.'}

                        </span>

                      </div>

                    ) : (

                    <>

                    <input

                      type="text"

                      value={guestVoucherSearch}

                      onChange={(event) => {

                        setGuestVoucherSearch(event.target.value);

                        setFormData(prev => ({

                          ...prev,

                          trialFlightVoucherId: '',

                          paymentType: '',

                          flightTypeId: '',

                        }));

                      }}

                      className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                      disabled={loadingGuestVouchers}

                      placeholder={loadingGuestVouchers ? 'Loading unused vouchers...' : 'Search voucher code, name or email'}

                    />

                    {formData.trialFlightVoucherId && selectedGuestVoucher && (

                      <div className="mt-1 rounded-md border border-blue-100 bg-blue-50 px-2 py-1 text-xs text-blue-700">

                        {selectedGuestVoucher.code} - {selectedGuestVoucher.displayName} - {selectedGuestVoucher.productName}

                      </div>

                    )}

                    {!formData.trialFlightVoucherId && guestVoucherSearch.trim() && (

                      <div className="mt-1 max-h-40 overflow-y-auto rounded-md border border-gray-200 bg-white shadow-sm">

                        {filteredGuestVoucherOptions.length > 0 ? (

                          filteredGuestVoucherOptions.map(option => (

                            <button

                              key={option.id}

                              type="button"

                              onClick={() => {

                                setGuestVoucherSearch(`${option.code} - ${option.displayName}`);

                                setFormData(prev => ({

                                  ...prev,

                                  trialFlightVoucherId: option.id,

                                  casualContactId: '',

                                  bookingPurpose: 'trial_flight',

                                  guestName: option.displayName || prev.guestName,

                                  guestEmail: option.displayEmail || prev.guestEmail,

                                  guestPhone: prev.guestPhone || option.displayPhone || '',

                                  paymentType: 'Gift Voucher',

                                  flightTypeId: '',

                                  aircraftId: option.eligibleAircraftIds.length === 1 ? option.eligibleAircraftIds[0] : prev.aircraftId,

                                }));

                              }}

                              className="block w-full px-2.5 py-2 text-left text-xs hover:bg-blue-50 focus:bg-blue-50 focus:outline-none"

                            >

                              <span className="block font-semibold text-gray-900">{option.code} - {option.displayName}</span>

                              <span className="block truncate text-gray-500">{option.productName}{option.displayEmail ? ` - ${option.displayEmail}` : ''}</span>

                            </button>

                          ))

                        ) : (

                          <p className="px-2.5 py-2 text-xs text-gray-500">No unused vouchers found.</p>

                        )}

                      </div>

                    )}

                    {formData.trialFlightVoucherId && (

                      <p className="mt-1 text-xs text-blue-600">

                        Aircraft choices are limited to the voucher setup.

                      </p>

                    )}

                    </>

                    )}

                  </div>

                  <input

                    type="text"

                    value={formData.guestName}

                    onChange={(e) => setFormData(prev => ({ ...prev, guestName: e.target.value, casualContactId: '' }))}

                    className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                    placeholder="Guest name"

                  />

                  <div className="flex items-center gap-2">

                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">

                      <input

                        type="email"

                        value={formData.guestEmail}

                        onChange={(e) => setFormData(prev => ({

                          ...prev,

                          guestEmail: e.target.value,

                          casualContactId: '',

                          guestReviewConsent: prev.guestEmail.trim().toLowerCase() === e.target.value.trim().toLowerCase()

                            ? prev.guestReviewConsent

                            : false,

                        }))}

                        className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                        placeholder="Guest email (optional)"

                      />

                      <input

                        type="tel"

                        value={formData.guestPhone}
                        onBlur={event => {
                          const guestPhone = formatPhoneNumber(event.currentTarget.value);
                          setFormData(prev => prev.guestPhone === guestPhone ? prev : { ...prev, guestPhone });
                        }}
                        onChange={(e) => setFormData(prev => ({ ...prev, guestPhone: e.target.value, casualContactId: '' }))}

                        className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                        placeholder="Guest phone"

                      />

                    </div>

                    <button

                      type="button"

                      className="shrink-0 rounded p-1 text-gray-500 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500"

                      onClick={() => setShowVisitorContacts(true)}

                      disabled={Boolean(formData.trialFlightVoucherId)}

                      title={formData.trialFlightVoucherId ? 'Visitor is linked to the selected voucher' : 'Choose a visitor contact'}

                      aria-label="Choose a visitor contact"

                    >

                      <Contact className="h-5 w-5" aria-hidden="true" />

                    </button>

                  </div>

                  {!formData.trialFlightVoucherId && (
                    <div>
                      <label htmlFor="visitor-flight-purpose" className="mb-1 block text-xs font-medium text-gray-700">
                        Visitor flight purpose
                      </label>
                      <select
                        id="visitor-flight-purpose"
                        value={isVisitorInstruction || formData.bookingPurpose === 'trial_flight' ? formData.bookingPurpose : 'casual_flight'}
                        onChange={(event) => {
                          const bookingPurpose = event.target.value === 'visitor_instruction' ? 'visitor_instruction' : 'casual_flight';
                          setFormData(prev => ({ ...prev, bookingPurpose }));
                        }}
                        aria-describedby={isVisitorInstruction ? 'visitor-instruction-details' : undefined}
                        className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="casual_flight">Casual flight</option>
                        <option value="visitor_instruction">Dual flight instruction</option>
                        {formData.bookingPurpose === 'trial_flight' && <option value="trial_flight">Trial flight</option>}
                      </select>
                      {isVisitorInstruction && (
                        <p id="visitor-instruction-details" className="mt-1 text-xs text-gray-600">
                          For instruction in Australia with no passengers, in a club aircraft under 8,618 kg maximum take-off weight.
                        </p>
                      )}
                    </div>
                  )}

                  {guestEmailIsValid && (

                    <label className="flex w-fit items-center gap-1.5 text-xs text-slate-700" title="Only select this after the visitor has agreed. They can leave an honest Google review, send private feedback or unsubscribe.">

                      <input

                        type="checkbox"

                        checked={formData.guestReviewConsent}

                        onChange={(event) => setFormData(prev => ({ ...prev, guestReviewConsent: event.target.checked }))}

                        className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"

                      />

                      <span>Visitor agreed to one post-flight feedback email.</span>

                      <Info className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden="true" />

                    </label>

                  )}

                </div>

              ) : (

                <div className="space-y-1">
                  <SearchableSelect
                    aria-label="Pilot / student"
                    value={formData.studentId}
                    onChange={event => setFormData(prev => ({ ...prev, studentId: event.target.value }))}
                    required={isFieldRequired('pilot', userRole)}
                    className="w-full rounded-md border border-gray-300 px-2.5 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Select a pilot or student</option>
                    {selectablePilots.map(member => (
                      <option key={member.id} value={member.id}
                        data-search-terms={[member.name, member.email, ...phoneSearchValues(member.phone, member.mobilePhone, member.homePhone, member.workPhone)].filter(Boolean).join('|')}>
                        {isKioskMode ? member.name || 'Unnamed member' : getPilotSearchLabel(member)}{member.isActive === false ? ' (Archived)' : ''}
                      </option>
                    ))}
                  </SearchableSelect>
                  <p className="text-xs text-gray-500">{isKioskMode
                    ? 'Search by name to find the member for this booking.'
                    : 'Search by name, email or phone, then select the member to link their booking.'}</p>
                </div>

              )}

            </div>

          )}



          {!isLoading && isFieldVisible('startDate', userRole) && (

          <div className="grid grid-cols-2 gap-2">

              <div>

                <label className="block text-xs font-medium text-gray-600 mb-1">

                  Start Date {isFieldRequired('startDate', userRole) && <span className="text-red-500">*</span>}

                </label>

                <input

                  type="date"

                  value={formData.date}

                  onChange={(e) => {

                    const nextStartDate = e.target.value;

                    setFormData((prev) => {

                      const shiftedRange = shiftBookingDateRange(prev.date, prev.endDate, nextStartDate);

                      return {

                        ...prev,

                        date: shiftedRange.startDate,

                        endDate: shiftedRange.endDate,

                      };

                    });

                  }}

                  className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                  required={isFieldRequired('startDate', userRole)}

                />

              </div>



              <div>

                <label className="block text-xs font-medium text-gray-600 mb-1">

                  <Clock className="h-3.5 w-3.5 inline mr-1" />

                  Start Time {isFieldRequired('startTime', userRole) && <span className="text-red-500">*</span>}

                </label>

                <SearchableSelect

                  value={formData.startTime}

                  onChange={(e) => setFormData(prev => ({ ...prev, startTime: e.target.value }))}

                  className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                  required={isFieldRequired('startTime', userRole)}

                >

                  <option value="">Select time</option>

                  {timeOptions.map((option) => (

                    <option key={option} value={option}>{option}</option>

                  ))}

                </SearchableSelect>

              </div>

            </div>

          )}



          {!isLoading && isFieldVisible('endDate', userRole) && (

          <div className="grid grid-cols-2 gap-2">

            <div>

              <label className="block text-xs font-medium text-gray-600 mb-1">

                End Date {isFieldRequired('endDate', userRole) && <span className="text-red-500">*</span>}

              </label>

              <input

                type="date"

                value={formData.endDate}

                onChange={(e) => setFormData(prev => ({ ...prev, endDate: e.target.value }))}

                className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                required={isFieldRequired('endDate', userRole)}

              />

            </div>



            <div>

              <label className="block text-xs font-medium text-gray-600 mb-1">

                End Time {isFieldRequired('endTime', userRole) && <span className="text-red-500">*</span>}

              </label>

              <SearchableSelect

                value={formData.endTime}

                onChange={(e) => setFormData(prev => ({ ...prev, endTime: e.target.value }))}

                className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                required={isFieldRequired('endTime', userRole)}

              >

                <option value="">Select time</option>

                {timeOptions.map((option) => (

                  <option key={option} value={option}>{option}</option>

                ))}

              </SearchableSelect>

            </div>

          </div>

          )}



          {!isLoading && isFieldVisible('aircraft', userRole) && (

          <div className="flex flex-col gap-2">

            <div>

              <label className="block text-xs font-medium text-gray-600 mb-1">

                <Plane className="h-3.5 w-3.5 inline mr-1" />

                Aircraft <span className="text-gray-400">(optional for ground sessions)</span>

              </label>

              <SearchableSelect

                value={formData.aircraftId}
                aria-label="Aircraft"

                onChange={(e) => setFormData(prev => ({
                  ...prev,
                  aircraftId: e.target.value,
                  bookingKind: e.target.value ? 'flight' : 'ground',
                  externalInstructorName: e.target.value && !isPrivateAircraft(e.target.value) ? prev.externalInstructorName : undefined,
                }))}

                className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

              >

                <option value="">No aircraft - ground session</option>

                {availableAircraft.map(a => (

                  <option key={a.id} value={a.id}>

                    {isPrivateAircraft(a.id) ? 'Private aircraft' : `${a.registration} — ${a.make} ${a.model}`}

                    {a.status !== 'serviceable' ? ' (currently unserviceable — historical record only)' : ''}

                  </option>

                ))}

              </SearchableSelect>

              {isGroundSessionBooking && (

                <p className="mt-1 text-xs text-gray-500">Select an aircraft to change this ground session into a flying lesson.</p>

              )}

              {isHistoricalAircraftEntry

                && aircraft.find(item => item.id === formData.aircraftId)?.status !== 'serviceable'

                && formData.aircraftId && (

                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium leading-5 text-amber-900">

                  Historical record only: this aircraft is currently unserviceable. Selecting it here records a flight that already occurred and does not return it to service for current or future bookings.

                </p>

              )}

            </div>



            {isPrivateBooking && (

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">

                <label className="text-xs font-medium text-gray-600">Aircraft type (optional)

                  <input maxLength={100} placeholder="e.g. Cessna 172" value={formData.privateAircraftType} onChange={e => setFormData(prev => ({ ...prev, privateAircraftType: e.target.value }))} className="mt-1 w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm" />

                </label>

                <label className="text-xs font-medium text-gray-600">Registration (optional)

                  <input maxLength={30} placeholder="e.g. VH-ABC or 24-1234" value={formData.privateAircraftRegistration} onChange={e => setFormData(prev => ({ ...prev, privateAircraftRegistration: normaliseAircraftRegistration(e.target.value) }))} className="mt-1 w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm" />

                </label>

                <p className="text-xs text-gray-500 sm:col-span-2">Reserves the instructor. Aircraft type and registration can be added now or when logging the flight. Both are required to save the flight log.</p>

              </div>

            )}

            {!isGroundSessionBooking && shouldShowInstructorField && (

            <div>

              <label className="block text-xs font-medium text-gray-600 mb-1">

                Instructor {(needsInstructor || isFieldRequired('instructor', userRole)) ? <span className="text-red-500">*</span> : <span className="text-gray-400">(optional)</span>}

              </label>

              <SearchableSelect

                value={usesExternalInstructor ? EXTERNAL_INSTRUCTOR_OPTION : formData.instructorId}
                aria-label="Instructor"
                disabled={usesExternalInstructor && !isStaffUser}

                onChange={event => {
                  const external = event.target.value === EXTERNAL_INSTRUCTOR_OPTION;
                  setFormData(previous => ({
                    ...previous,
                    instructorId: external ? '' : event.target.value,
                    externalInstructorName: external ? previous.externalInstructorName ?? '' : undefined,
                  }));
                }}

                className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                required={needsInstructor || isFieldRequired('instructor', userRole)}

              >

                <option value="">{needsInstructor ? 'Select instructor' : 'Solo flight'}</option>

                {(canSelectExternalInstructor || usesExternalInstructor) && <option value={EXTERNAL_INSTRUCTOR_OPTION}>External Instructor</option>}

                {instructors.map(instructor => (

                  <option key={instructor.id} value={instructor.id}>

                    {instructor.name}

                  </option>

                ))}

              </SearchableSelect>
              {usesExternalInstructor && (
                <label className="mt-2 block text-xs font-medium text-gray-600">
                  External instructor name
                  <input
                    value={formData.externalInstructorName}
                    onChange={event => setFormData(previous => ({ ...previous, externalInstructorName: event.target.value }))}
                    readOnly={!isStaffUser}
                    autoComplete="off"
                    className="mt-1 w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm"
                    required
                    maxLength={120}
                  />
                </label>
              )}


            </div>

            )}

          </div>

          )}



          {!isLoading && isStandardVhBooking(formData) && (!formData.instructorId || showClass2DualConditions) && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {formData.instructorId
                ? 'Class 2 instruction under the exemption must stay within Australia, use an aircraft under 8,618 kg MTOW and carry no passengers.'
                : 'Fly within your licence privileges and medical certificate limits.'}
            </p>
          )}

          {!isLoading && isGroundSessionBooking && shouldShowInstructorField && (

            <div>

              <label className="block text-xs font-medium text-gray-600 mb-1">

                Instructor <span className="text-red-500">*</span>

              </label>

              <SearchableSelect

                value={formData.instructorId}
                aria-label="Instructor"

                onChange={(e) => setFormData(prev => ({ ...prev, instructorId: e.target.value }))}

                className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

                required

              >

                <option value="">Select instructor</option>

                {instructors.map(instructor => (

                  <option key={instructor.id} value={instructor.id}>

                    {instructor.name}

                  </option>

                ))}

              </SearchableSelect>

              <p className="mt-1 text-xs text-gray-500">

                {financialCaptureEnabled

                  ? 'Ground sessions are scheduled against the instructor only. The selected Payment Type will pre-fill the ground-session log; its description and Payment Method can be confirmed when logging.'

                  : 'Ground sessions are scheduled against the instructor only.'}

              </p>

            </div>

          )}



          {!isLoading && financialCaptureEnabled && isFieldVisible('paymentType', userRole) && !formData.trialFlightVoucherId && (

          <div>

            <label className="block text-xs font-medium text-gray-600 mb-1">

              <CreditCard className="h-3.5 w-3.5 inline mr-1" />

              Payment Type {isFieldRequired('paymentType', userRole) && <span className="text-red-500">*</span>}

            </label>

            <SearchableSelect

              value={formData.flightTypeId}

              onChange={(e) => {

                const selectedFlightTypeId = e.target.value;

                setFormData(prev => ({

                  ...prev,

                  flightTypeId: selectedFlightTypeId,

                  paymentType: derivePaymentTypeForFlightType(selectedFlightTypeId),

                }));

              }}

              className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"

              required={isFieldRequired('paymentType', userRole)}

            >

              <option value="">Select payment type</option>

              {availableFlightTypes.map(ft => (

                <option key={ft.id} value={ft.id}>{ft.name}</option>

              ))}

            </SearchableSelect>

          </div>

          )}



          {!isLoading && isFieldVisible('notes', userRole) && (

          <div>

            <label className="block text-xs font-medium text-gray-600 mb-1">

              Notes {isFieldRequired('notes', userRole) && <span className="text-red-500">*</span>}

            </label>

            <textarea

              value={formData.notes}

              onChange={(e) => {

                setFormData(prev => ({ ...prev, notes: e.target.value }));

                e.target.style.height = 'auto';

                e.target.style.height = e.target.scrollHeight + 'px';

              }}

              className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none overflow-hidden"

              rows={2}

              placeholder="Lesson details, special requirements, etc."

              required={isFieldRequired('notes', userRole)}

            />

          </div>

          )}



          {!isLoading

            && activeLocations.length > 1

            && isFieldVisible('location', userRole)

            && (

            <div>

              <label className="mb-1 block text-xs font-medium text-gray-600">

                <MapPin className="mr-1 inline h-3.5 w-3.5" />

                {bookingFieldSettings.find((setting) => setting.fieldName === 'location')?.label || 'Location'}

                {isFieldRequired('location', userRole) && <span className="text-red-500"> *</span>}

              </label>

              <SearchableSelect

                value={formData.locationId}

                onChange={(event) => {

                  const selected = activeLocations.find((location) => location.id === event.target.value);

                  setFormData((current) => ({

                    ...current,

                    locationId: selected?.id || '',

                    location: selected?.name || '',

                  }));

                }}

                required={isFieldRequired('location', userRole)}

                className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"

              >

                <option value="">Select location</option>

                {activeLocations.map((location) => (

                  <option key={location.id} value={location.id}>

                    {location.name}{location.isPrimary ? ' (primary)' : ''}

                  </option>

                ))}

              </SearchableSelect>

              <p className="mt-1 text-[11px] text-gray-500">

                Instructor roster and supervision coverage are checked at this location.

              </p>

            </div>

          )}



          </div>



          {submissionError && (
            <div role="alert" className="mx-4 mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100">
              <p className="font-semibold">Booking could not be saved</p>
              <p className="mt-1">{submissionError}</p>
            </div>
          )}

          <div className="flex items-center gap-2 px-4 py-3 border-t border-gray-200 bg-gray-50">

            <div className="flex-1">

              {isEdit && booking?.id && <BookingHistoryButton bookingId={booking.id} iconOnly />}

            </div>

            <button

              type="button"

              onClick={onClose}

              className="px-4 py-1.5 text-sm text-gray-700 bg-white border border-gray-300 hover:bg-gray-100 rounded-md transition-colors font-medium"

            >

              Cancel

            </button>

            {!isLoading && !isEdit && !formData.isGuestBooking && (

              <button

                type="button"

                onClick={openRecurrenceModal}

                title="Create repeated bookings using this booking as the template"

                aria-label="Recurring booking options"

                className={`inline-flex h-8 w-8 items-center justify-center rounded-md border text-sm transition-colors ${

                  recurrence.enabled

                    ? 'border-blue-500 bg-blue-50 text-blue-700'

                    : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-100'

                }`}

              >

                <Repeat2 className="h-4 w-4" />

              </button>

            )}

            <button

              type="submit"

              disabled={isSubmitting || isLoading || safetyHistoryLoading || Boolean(financialProvidersError) || Boolean(bookingDataError)}

              className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors font-medium shadow-sm disabled:cursor-not-allowed disabled:opacity-60"

            >

              {onReinstate ? (isSubmitting ? 'Reinstating…' : 'Save & Reinstate') : isSubmitting

                ? (isEdit

                  ? recurringEditScope === 'future' && isRecurringSeriesEdit ? 'Updating series...' : 'Updating...'

                  : recurrence.enabled ? 'Creating series...' : 'Creating...')

                : (isEdit

                  ? recurringEditScope === 'future' && isRecurringSeriesEdit

                    ? `Update ${expectedFutureOccurrenceCount || 'Future'} Bookings`

                    : 'Update Booking'

                  : recurrence.enabled ? 'Create Series' : 'Create Booking')}

            </button>

          </div>

        </form>

        {showVisitorContacts && formData.isGuestBooking && (

          <VisitorContactPicker onClose={() => setShowVisitorContacts(false)} onSelect={visitor => {

            if (visitor.promotedToUserId) {

              setFormData(prev => ({ ...prev, isGuestBooking: false, studentId: visitor.promotedToUserId!, guestName: '', guestEmail: '', guestPhone: '', guestReviewConsent: false, casualContactId: '', trialFlightVoucherId: '', bookingPurpose: 'standard', paymentType: '', flightTypeId: '' }));


            } else {

              setFormData(prev => ({ ...prev, studentId: '', guestName: visitor.name, guestEmail: visitor.email || '', guestPhone: formatPhoneNumber(visitor.phone), casualContactId: visitor.id, guestReviewConsent: false }));

            }

            setShowVisitorContacts(false);

          }} />

        )}



        {showRecurrenceModal && (

          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4">

            <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="recurring-booking-title">

              <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">

                <div>

                  <h3 id="recurring-booking-title" className="text-lg font-bold text-gray-950">Recurring booking</h3>

                  <p className="text-xs text-gray-500">{recurrenceSummary}</p>

                </div>

                <button

                  type="button"

                  onClick={() => setShowRecurrenceModal(false)}

                  className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100"

                  aria-label="Close recurring booking options"

                >

                  <X className="h-4 w-4" />

                </button>

              </div>



              <div className="space-y-5 px-5 py-4">

                <section>

                  <h4 className="mb-2 text-sm font-bold text-gray-900">Repeats every</h4>

                  <div className="grid grid-cols-[110px_1fr] gap-3">

                    <input

                      type="number"

                      min={1}

                      max={12}

                      value={recurrence.interval}

                      onChange={(event) => setRecurrence(prev => ({

                        ...prev,

                        interval: Math.max(1, Math.min(12, Number(event.target.value) || 1)),

                      }))}

                      className="rounded-lg border border-gray-300 px-3 py-3 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"

                    />

                    <SearchableSelect

                      value={recurrence.frequency}

                      onChange={(event) => setRecurrence(prev => ({ ...prev, frequency: event.target.value as RecurrenceFrequency }))}

                      className="rounded-lg border border-gray-300 px-3 py-3 text-lg font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"

                    >

                      <option value="daily">day</option>

                      <option value="weekly">week</option>

                      <option value="monthly">month</option>

                    </SearchableSelect>

                  </div>

                </section>



                {recurrence.frequency === 'weekly' && (

                  <section>

                    <h4 className="mb-2 text-sm font-bold text-gray-900">Repeats on</h4>

                    <div className="flex flex-wrap gap-2">

                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, index) => {

                        const selected = recurrence.weekdays.includes(index);

                        return (

                          <button

                            key={`${label}-${index}`}

                            type="button"

                            onClick={() => setRecurrence(prev => {

                              const next = selected

                                ? prev.weekdays.filter(day => day !== index)

                                : [...prev.weekdays, index].sort((a, b) => a - b);

                              return { ...prev, weekdays: next.length > 0 ? next : [index] };

                            })}

                            className={`flex h-11 w-11 items-center justify-center rounded-full border text-sm font-bold ${

                              selected

                                ? 'border-blue-600 bg-blue-600 text-white'

                                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'

                            }`}

                          >

                            {label}

                          </button>

                        );

                      })}

                    </div>

                  </section>

                )}



                <section>

                  <h4 className="mb-2 text-sm font-bold text-gray-900">Ends</h4>

                  <div className="space-y-3">

                    {[


                      { value: 'on', label: 'On' },

                      { value: 'after', label: 'After' },

                    ].map(option => (

                      <label key={option.value} className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2">

                        <input

                          type="radio"

                          name="recurrence-end-mode"

                          checked={recurrence.endMode === option.value}

                          onChange={() => setRecurrence(prev => ({ ...prev, endMode: option.value as RecurrenceEndMode }))}

                          className="h-4 w-4 text-blue-600 focus:ring-blue-500"

                        />

                        <span className="min-w-14 text-sm font-semibold text-gray-800">{option.label}</span>

                        {option.value === 'on' && (

                          <input

                            type="date"

                            value={recurrence.untilDate}

                            onChange={(event) => setRecurrence(prev => ({ ...prev, untilDate: event.target.value }))}

                            className="min-w-0 flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm"

                          />

                        )}

                        {option.value === 'after' && (

                          <span className="flex flex-1 items-center gap-2">

                            <input

                              type="number"

                              min={2}

                              max={maxRecurrenceOccurrences}

                              value={recurrence.count}

                              onChange={(event) => setRecurrence(prev => ({

                                ...prev,

                                count: Math.max(2, Math.min(maxRecurrenceOccurrences, Number(event.target.value) || 2)),

                              }))}

                              className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm"

                            />

                            <span className="text-sm text-gray-600">occurrences</span>

                          </span>

                        )}

                      </label>

                    ))}

                  </div>

                <p className="mt-2 text-xs text-gray-500">Up to {maxRecurrenceOccurrences} total bookings per series, including the first. Change this in Settings → Booking Rules.</p>
                </section>

              </div>



              <div className="flex items-center justify-between border-t border-gray-200 px-5 py-4">

                <button

                  type="button"

                  onClick={() => {

                    setRecurrence(prev => ({ ...prev, enabled: false }));

                    setShowRecurrenceModal(false);

                  }}

                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"

                >

                  No repeat

                </button>

                <button

                  type="button"

                  onClick={() => {

                    setRecurrence(prev => ({ ...prev, enabled: true }));

                    setShowRecurrenceModal(false);

                  }}

                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"

                >

                  Apply

                </button>

              </div>

            </div>

          </div>

        )}

      </div>

    </div>

    {membershipWarningState && (

      <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4">

        <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">

          <div className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-4">

            <div className="rounded-full bg-amber-100 p-2 text-amber-700"><AlertTriangle className="h-5 w-5" /></div>

            <div><h3 className="font-bold text-amber-950">BFC membership warning</h3><p className="mt-1 text-sm text-amber-900">{membershipWarningState.assessment.message}</p></div>

          </div>

          <div className="space-y-4 px-5 py-4">

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">

              <div><p className="text-xs font-bold uppercase text-slate-500">Legal membership</p><p className="mt-1 font-semibold text-slate-900">{(membershipWarningState.assessment.legalStatus || 'not recorded').replace(/_/g, ' ')}</p></div>

              <div><p className="text-xs font-bold uppercase text-slate-500">Fee status</p><p className="mt-1 font-semibold text-slate-900">{(membershipWarningState.assessment.feeDisposition || 'not recorded').replace(/_/g, ' ')}</p></div>

            </div>

            <p className="text-sm text-slate-700">You may create this booking for the person, but the override applies only to this booking. It does not mark them as paid or bypass safety, licence, duty, grounding or supervision controls.</p>

            <label className="block text-sm font-bold text-gray-800">Reason for continuing <span className="text-red-600">*</span><textarea value={membershipWarningState.reason} onChange={event => setMembershipWarningState(current => current ? { ...current, reason: event.target.value } : current)} rows={3} placeholder="Explain why this aircraft booking is being made..." className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-100" /></label>

            <p className="text-xs text-gray-500">The warning, status snapshot, reason and staff member will be retained in the booking audit history.</p>

          </div>

          <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-4"><button type="button" onClick={() => setMembershipWarningState(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Go back</button><button type="button" disabled={membershipWarningState.reason.trim().length < 10} onClick={() => { const pending = membershipWarningState.pendingData; const reason = membershipWarningState.reason.trim(); setMembershipWarningState(null); void submitBookingData({ ...pending, membershipOverrideReason: reason }); }} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50">Continue with reason</button></div>

        </div>

      </div>

    )}

    {dutyWarningState && (

      <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4">

        <div className="max-h-[calc(var(--portal-viewport-height)*0.9)] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">

          <div className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-4">

            <div className="rounded-full bg-amber-100 p-2 text-amber-700"><AlertTriangle className="h-5 w-5" /></div>

            <div><h3 className="font-bold text-amber-950">Duty-limit warning</h3><p className="mt-1 text-sm text-amber-900">This forecast uses recorded Duty history plus bookings for the proposed day.</p></div>

          </div>

          <div className="space-y-4 px-5 py-4">

            <ul className="space-y-2">

              {dutyWarningState.assessment.warnings.map(warning => <li key={warning.code} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"><span className="font-bold">{warning.code.replaceAll('_', ' ')}:</span> {warning.message}</li>)}

            </ul>

            <label className="block text-sm font-bold text-gray-800">Reason for continuing <span className="text-red-600">*</span><textarea value={dutyWarningState.reason} onChange={event => setDutyWarningState(current => current ? { ...current, reason: event.target.value } : current)} rows={3} placeholder="Explain why this booking is being made despite the warning…" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-normal focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-100" /></label>

            <p className="text-xs text-gray-500">The reason, calculation and person continuing will be retained in the audit record.</p>

          </div>

          <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-4"><button type="button" onClick={() => setDutyWarningState(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Go back</button><button type="button" disabled={dutyWarningState.reason.trim().length < 10} onClick={() => { const pending = dutyWarningState.pendingData; const reason = dutyWarningState.reason.trim(); setDutyWarningState(null); void submitBookingData({ ...pending, dutyOverrideReason: reason }); }} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50">Continue with reason</button></div>

        </div>

      </div>

    )}

    {safetyWarningState && (

      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black bg-opacity-50 p-4">

        <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl">

          <div className="flex items-start gap-3 border-b border-gray-200 px-5 py-4">

            <div className="rounded-full bg-amber-100 p-2 text-amber-700">

              <AlertTriangle className="h-5 w-5" />

            </div>

            <div>

              <h3 className="text-base font-semibold text-gray-900">

                {safetyWarningState.blocking ? 'Booking blocked by safety rules' : 'Safety acknowledgement required'}

              </h3>

              <p className="mt-1 text-sm text-gray-600">

                <StudentFileLink studentId={formData.studentId} name={safetyWarningState.pilotName} /> has safety or currency items that need attention before this booking.

              </p>

            </div>

          </div>

          <div className="space-y-4 px-5 py-4">

            <ul className="space-y-2">

              {safetyWarningState.concerns.map((concern) => (

                <li key={`${concern.type}-${concern.label}`} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">

                  <p className="text-sm font-semibold text-amber-950">{concern.label}</p>

                  <p className="text-sm text-amber-900">{concern.message}</p>

                </li>

              ))}

            </ul>

            {safetyWarningState.concerns.some((concern) => concern.type === 'recency') && (

              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-950">

                <p>{safetySettings.recencyWarningMessage}</p>

                <p className="mt-2 text-xs font-semibold text-blue-800">

                  Recorded total PIC hours: {safetyWarningState.picHours.toFixed(1)}

                </p>

              </div>

            )}

            {safetyWarningState.blocking && (

              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">

                Resolve the blocked compliance item before creating this booking. A lapsed BFR can be addressed by adding an instructor; expired medical or RAAus membership records must be renewed or corrected.

              </p>

            )}

          </div>

          <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">

            <button

              type="button"

              onClick={handleCloseSafetyWarning}

              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"

            >

              Go back

            </button>

            {!safetyWarningState.blocking && (

              <button

                type="button"

                onClick={handleConfirmSafetyWarning}

                className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"

              >

                I acknowledge and continue

              </button>

            )}

          </div>

        </div>

      </div>

    )}

    {endorsementWarningState && (

      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black bg-opacity-50 p-4">

        <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl">

          <div className="flex items-start gap-3 border-b border-gray-200 px-5 py-4">

            <div className="rounded-full bg-amber-100 p-2 text-amber-700">

              <AlertTriangle className="h-5 w-5" />

            </div>

            <div>

              <h3 className="text-base font-semibold text-gray-900">

                Solo booking requirements

              </h3>

              <p className="mt-1 text-sm text-gray-600">

                {endorsementWarningState.aircraftName} requires {endorsementWarningState.endorsementType} for solo hire.

              </p>

            </div>

          </div>

          <div className="space-y-3 px-5 py-4 text-sm text-gray-700">

            <p>{endorsementWarningState.pilotName} cannot book this aircraft solo until the following is resolved:</p>

            <ul className="list-disc space-y-2 pl-5">

              {endorsementWarningState.reasons.map(reason => <li key={reason}>{reason}</li>)}

            </ul>

            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">

              Update the missing or out-of-date information, then try the booking again. Staff can help check medical/declaration records and verify licences.

            </div>

            <p className="text-xs text-gray-500">

              {endorsementWarningState.needsStaffLicence ? 'Ask an instructor or administrator to check your licence and its accepted medical requirements.' : 'You can add endorsements from Settings > Update My Info.'}

            </p>

          </div>

          <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">

            <button

              type="button"

              onClick={handleCloseEndorsementWarning}

              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"

            >

              Go back

            </button>

            {!endorsementWarningState.needsStaffLicence && <button

              type="button"

              onClick={handleOpenEndorsementSettings}

              className="rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"

            >

              Add endorsement in settings

            </button>

            }

          </div>

        </div>

      </div>

    )}

    </>

  );

};



// Helper function for date formatting

function format(date: Date | number, formatStr: string): string {

  const d = new Date(date);



  if (formatStr === 'yyyy-MM-dd') {

    // Use local date parts to avoid UTC date-shift in non-UTC timezones

    const year = d.getFullYear();

    const month = String(d.getMonth() + 1).padStart(2, '0');

    const day = String(d.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;

  }

  if (formatStr === 'HH:mm') {

    return d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' });

  }

  if (formatStr === 'EEEE, MMMM d, yyyy') {

    return d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  }

  if (formatStr === 'EEE') {

    return d.toLocaleDateString('en-US', { weekday: 'short' });

  }

  if (formatStr === 'd') {

    return d.getDate().toString();

  }

  if (formatStr === 'MMM d') {

    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  }

  if (formatStr === 'MMM d, yyyy') {

    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

  }

  

  return d.toLocaleDateString();

}



function normalizeToQuarterHour(time?: string): string {

  if (!time) return '';



  const [hourPart = '', minutePart = ''] = time.split(':');

  const hour = parseInt(hourPart, 10);

  const minute = parseInt(minutePart, 10);



  if (Number.isNaN(hour) || Number.isNaN(minute)) {

    return '';

  }



  const clampedHour = Math.min(Math.max(hour, 0), 23);

  const normalizedMinute = Math.floor(minute / 15) * 15;



  return `${clampedHour.toString().padStart(2, '0')}:${normalizedMinute

    .toString()

    .padStart(2, '0')}`;

}



function generateTimeOptions(startHour: number, endHour: number): string[] {

  const options: string[] = [];

  const normalizedStart = Math.max(0, Math.min(23, startHour));

  const normalizedEnd = Math.max(normalizedStart, Math.min(23, endHour));



  for (let hour = normalizedStart; hour < normalizedEnd; hour++) {

    for (let quarter = 0; quarter < 4; quarter++) {

      const minute = quarter * 15;

      const time = `${hour.toString().padStart(2, '0')}:${minute

        .toString()

        .padStart(2, '0')}`;

      options.push(time);

    }

  }

  options.push(`${normalizedEnd.toString().padStart(2, '0')}:00`);



  return options;

}



export default BookingForm;
