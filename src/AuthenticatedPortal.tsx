import { buildRecurringStartTimes } from './utils/bookingRecurrence';
import { loadRecurrenceLimit } from './lib/recurrenceLimits';
import { InstructorSetupDialog } from './components/Profile/InstructorSetupDialog';
import { lazyWithRecovery as lazy } from './lib/lazyWithRecovery';
import React, { Suspense, useEffect, useState } from 'react';
import { Routes, Route, useLocation, useNavigate, useParams, Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { RouteGuard } from './components/Layout/RouteGuard';
import { useAuth } from './context/AuthContext';
import { TrainingModulesProvider } from './context/TrainingModulesContext';
import { PageLoadGate } from './context/PageLoadContext';
import { useBookings } from './hooks/useBookings';
import { BusyBookingCancelled } from './utils/calendarDowntime';
import type { Booking } from './types';
import { Header } from './components/Layout/Header';
import { Sidebar } from './components/Layout/Sidebar';
import { AppErrorBoundary } from './components/Layout/AppErrorBoundary';
import { PortalPageFallback as PageLoader } from './components/Layout/PortalPageFallback';
import { PortalActionLoader } from './components/Layout/PortalSectionLoader';
import { format } from 'date-fns';
import { usePortalUxSettings, useUserPreferences } from './hooks/useSettings';
import { applyPortalTheme, getStoredPortalTheme, storePortalTheme } from './utils/theme';
import { KioskCalendarShell } from './components/Kiosk/KioskCalendarShell';
import { supabase } from './lib/supabase';
import { MfaGate } from './components/Auth/MfaSecurity';
import { StudentProfileSkeleton } from './components/Students/StudentProfileSkeleton';
import { loadStudentProfileModule } from './components/Students/studentProfileLoader';
import { syncExistingPwaPushSubscription } from './utils/pushNotifications';
import { PwaNotificationPermissionPrompt } from './components/Layout/PwaNotificationPermissionPrompt';
import { openOutstandingRecordPopup, OUTSTANDING_RECORD_POPUP_EVENT, type OutstandingRecordPopupRequest } from './utils/outstandingRecordPopup';
import type { RecurringBookingEditScope } from './utils/recurringBookingEdits';
import { getPathForView, getViewForPath, KIOSK_SESSION_KEY } from './utils/portalRoutes';

const BookingForm = lazy(() => import('./components/Bookings/BookingForm'));
const ProfileDashboard = lazy(() => import('./components/Profile/ProfileDashboard').then(module => ({ default: module.ProfileDashboard })));
const Calendar = lazy(() => import('./components/Calendar/Calendar').then(module => ({ default: module.Calendar })));
const StudentList = lazy(() => import('./components/Students/StudentList').then(module => ({ default: module.StudentList })));
const StudentProfilePage = lazy(() => loadStudentProfileModule().then(module => ({ default: module.StudentProfilePage })));
const AircraftList = lazy(() => import('./components/Aircraft/AircraftList').then(module => ({ default: module.AircraftList })));
const AircraftFlightLogs = lazy(() => import('./components/Aircraft/AircraftFlightLogs').then(module => ({ default: module.AircraftFlightLogs })));
const AircraftProfilePage = lazy(() => import('./components/Aircraft/AircraftProfilePage').then(module => ({ default: module.AircraftProfilePage })));
const MaintenanceBoard = lazy(() => import('./components/Maintenance/MaintenanceBoard').then(module => ({ default: module.MaintenanceBoard })));
const BillingDashboard = lazy(() => import('./components/Billing/BillingDashboard').then(module => ({ default: module.BillingDashboard })));
const FinancialDashboard = lazy(() => import('./components/Billing/FinancialDashboard').then(module => ({ default: module.FinancialDashboard })));
const ReportsDashboard = lazy(() => import('./components/Reports/ReportsDashboard').then(module => ({ default: module.ReportsDashboard })));
const SafetyDashboard = lazy(() => import('./components/Safety/SafetyDashboard').then(module => ({ default: module.SafetyDashboard })));
const DutyDashboard = lazy(() => import('./components/Duty/DutyDashboard').then(module => ({ default: module.DutyDashboard })));
const MembershipDashboard = lazy(() => import('./components/Membership/MembershipDashboard').then(module => ({ default: module.MembershipDashboard })));
const SafetyLoginWarningModal = lazy(() => import('./components/Safety/SafetyLoginWarningModal').then(module => ({ default: module.SafetyLoginWarningModal })));
const PortalFeedbackButton = lazy(() => import('./components/Layout/PortalFeedbackButton').then(module => ({ default: module.PortalFeedbackButton })));
const TrainingRecordForm = lazy(() => import('./components/Training/TrainingRecordForm').then(module => ({ default: module.TrainingRecordForm })));
const TrainingWorkspacePage = lazy(() => import('./components/Training/TrainingWorkspacePage').then(module => ({ default: module.TrainingWorkspacePage })));
const OutstandingRecordsTab = lazy(() => import('./components/Training/OutstandingRecordsTab').then(module => ({ default: module.OutstandingRecordsTab })));
const LearningCentreDashboard = lazy(() => import('./components/LearningCentre/LearningCentreDashboard').then(module => ({ default: module.LearningCentreDashboard })));
const StudentAcknowledgementModal = lazy(() => import('./components/Training/StudentAcknowledgementModal').then(module => ({ default: module.StudentAcknowledgementModal })));
const SettingsDashboard = lazy(() => import('./components/Settings/SettingsDashboard').then(module => ({ default: module.SettingsDashboard })));
const TrialFlightVouchersPage = lazy(() => import('./components/Vouchers/TrialFlightVouchersPage').then(module => ({ default: module.TrialFlightVouchersPage })));
const ScholarshipAdminPage = lazy(() => import('./components/Scholarship/ScholarshipAdminPage'));

const checkAircraftMedicalSeries = async (
  booking: { preflightAircraftMedicalSeries?: boolean; aircraftId: string; studentId: string; instructorId?: string; privateAircraftRegistration?: string },
  starts: Date[],
  durationMs: number,
) => {
  if (!booking.preflightAircraftMedicalSeries || starts.length < 2) return;
  const { data, error } = await supabase.rpc('check_aircraft_series_medicals', {
    p_aircraft_id: booking.aircraftId,
    p_student_id: booking.studentId,
    p_instructor_id: booking.instructorId || null,
    p_starts: starts.map(start => start.toISOString()),
    p_duration_seconds: durationMs / 1000,
    p_private_aircraft_registration: booking.privateAircraftRegistration || null,
  });
  if (error) throw new Error('Could not check the licences and medicals for this series. Try again.');
  if (data !== true) {
    throw new Error('The required licences or medicals do not cover every flight in this series. Review the flight dates and the relevant medical requirements.');
  }
};

const buildCopiedBookingFormData = (booking: Booking) => ({
  bookingKind: booking.bookingKind || 'flight',
  date: format(new Date(booking.startTime), 'yyyy-MM-dd'),
  endDate: format(new Date(booking.endTime), 'yyyy-MM-dd'),
  startTime: format(new Date(booking.startTime), 'HH:mm'),
  endTime: format(new Date(booking.endTime), 'HH:mm'),
  studentId: booking.studentId || '',
  aircraftId: booking.aircraftId || '',
  privateAircraftType: booking.privateAircraftType || '',
  privateAircraftRegistration: booking.privateAircraftRegistration || '',
  instructorId: booking.instructorId || '',
  externalInstructorName: booking.externalInstructorName,
  paymentType: booking.paymentType || '',
  flightTypeId: booking.flightTypeId || '',
  notes: booking.notes || '',
  isGuestBooking: booking.isGuestBooking || false,
  guestName: booking.guestName || '',
  guestEmail: booking.guestEmail || '',
  guestPhone: booking.guestPhone || '',
  trialFlightVoucherId: booking.trialFlightVoucherId || '',
  casualContactId: booking.casualContactId || '',
  bookingPurpose: booking.bookingPurpose || (booking.isGuestBooking ? 'casual_flight' : 'standard'),
  location: booking.location || '',
  locationId: booking.locationId || '',
  copiedFromBookingId: booking.id,
});

const StudentProfileScreen: React.FC<{ portalSection?: 'training' | 'documents' }> = ({ portalSection }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { studentId } = useParams<{ studentId: string }>();
  const preview = (location.state as { studentPreview?: { id?: string; name?: string } } | null)?.studentPreview;

  return (
    <Suspense
      fallback={(
        <StudentProfileSkeleton
          studentName={preview?.id === studentId ? preview?.name : undefined}
          onBack={studentId ? () => navigate('/students') : undefined}
        />
      )}
    >
      <StudentProfilePage key={studentId || portalSection || 'own-profile'} portalSection={portalSection} />
    </Suspense>
  );
};

const OverdueTrainingRecordsLoginAlert = () => {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    const roles = user.roles?.length ? user.roles : [user.role];
    const isInstructor = roles.some((role) => ['admin', 'cfi', 'senior_instructor', 'instructor'].includes(role));
    if (!isInstructor) return;

    const todayKey = new Date().toISOString().slice(0, 10);
    const storageKey = `bfc_overdue_training_records_alert:${user.id}:${todayKey}`;
    if (localStorage.getItem(storageKey)) return;

    let cancelled = false;
    let alertToastId: string | undefined;

    const loadOutstandingCount = async () => {
      const { data: logs, error } = await supabase
        .from('flight_logs')
        .select('id, booking_id, start_time')
        .eq('instructor_id', user.id)
        .eq('training_record_status', 'pending')
        .lt('start_time', new Date().toISOString())
        .order('start_time', { ascending: true })
        .limit(100);

      if (error || cancelled || !logs?.length) return;

      const logIds = logs.map((log) => log.id).filter(Boolean);
      const bookingIds = logs.map((log) => log.booking_id).filter(Boolean);
      const { data: linkedRecords } =
        logIds.length > 0 || bookingIds.length > 0
          ? await supabase
              .from('training_records')
              .select('flight_log_id, booking_id')
              .or([
                logIds.length > 0 ? `flight_log_id.in.(${logIds.join(',')})` : '',
                bookingIds.length > 0 ? `booking_id.in.(${bookingIds.join(',')})` : '',
              ].filter(Boolean).join(','))
          : { data: [] };

      if (cancelled) return;
      const recordedFlightLogIds = new Set((linkedRecords ?? []).map((record: any) => record.flight_log_id).filter(Boolean));
      const recordedBookingIds = new Set((linkedRecords ?? []).map((record: any) => record.booking_id).filter(Boolean));
      const outstanding = logs.filter((log: any) =>
        !recordedFlightLogIds.has(log.id) &&
        !(log.booking_id && recordedBookingIds.has(log.booking_id))
      );

      if (outstanding.length === 0) return;
      localStorage.setItem(storageKey, 'shown');
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const olderThanSevenDays = outstanding.filter((log: any) => new Date(log.start_time).getTime() < sevenDaysAgo).length;
      alertToastId = toast.custom((toastInstance) => (
        <div className="max-w-sm rounded-xl border border-amber-200 bg-white p-4 shadow-xl">
          <p className="text-sm font-semibold text-gray-900">Outstanding training records</p>
          <p className="mt-1 text-sm text-gray-600">
            You have {outstanding.length} training {outstanding.length === 1 ? 'record' : 'records'} waiting to be submitted.
            {olderThanSevenDays > 0 ? ` ${olderThanSevenDays} are over 7 days old.` : ''}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => toast.dismiss(toastInstance.id)}
              className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => {
                toast.dismiss(toastInstance.id);
                openOutstandingRecordPopup({ flightLogId: outstanding[0]?.id });
              }}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Open records
            </button>
          </div>
        </div>
      ), { duration: 12000 });
    };

    void loadOutstandingCount();

    return () => {
      cancelled = true;
      if (alertToastId) toast.dismiss(alertToastId);
    };
  }, [user]);

  return null;
};

const AppNotifications = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isKioskRoute = location.pathname.startsWith('/kiosk');
  const [outstandingPopup, setOutstandingPopup] = useState<{ key: number; flightLogId?: string; groundSessionLogId?: string } | null>(null);

  useEffect(() => {
    const openPopup = (event: Event) => {
      const detail = (event as CustomEvent<OutstandingRecordPopupRequest>).detail ?? {};
      toast.remove();
      setOutstandingPopup({ key: Date.now(), flightLogId: detail.flightLogId, groundSessionLogId: detail.groundSessionLogId });
    };
    window.addEventListener(OUTSTANDING_RECORD_POPUP_EVENT, openPopup);
    return () => window.removeEventListener(OUTSTANDING_RECORD_POPUP_EVENT, openPopup);
  }, []);

  useEffect(() => {
    if (!user?.id || isKioskRoute) return;
    const parameters = new URLSearchParams(location.search);
    const flightLogId = parameters.get('outstandingFlightLogId');
    if (!flightLogId || !/^[0-9a-f-]{36}$/i.test(flightLogId)) return;
    toast.remove();
    setOutstandingPopup({ key: Date.now(), flightLogId });
    parameters.delete('outstandingFlightLogId');
    navigate({
      pathname: location.pathname,
      search: parameters.toString() ? `?${parameters.toString()}` : '',
      hash: location.hash,
    }, { replace: true });
  }, [isKioskRoute, location.hash, location.pathname, location.search, navigate, user?.id]);

  useEffect(() => {
    if (!user?.id || isKioskRoute) return;
    void syncExistingPwaPushSubscription('portal').catch((syncError) => {
      console.warn('Existing phone notification subscription could not be refreshed', syncError);
    });
  }, [isKioskRoute, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const parameters = new URLSearchParams(location.search);
    const notificationId = parameters.get('pushNotificationId');
    if (!notificationId || !/^[0-9a-f-]{36}$/i.test(notificationId)) return;
    let cancelled = false;
    const markOpenedNotification = async () => {
      const { error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', notificationId)
        .eq('user_id', user.id);
      if (error) console.error('Failed to mark opened phone notification as read', error);
      if (cancelled) return;
      parameters.delete('pushNotificationId');
      navigate({
        pathname: location.pathname,
        search: parameters.toString() ? `?${parameters.toString()}` : '',
        hash: location.hash,
      }, { replace: true });
    };
    void markOpenedNotification();
    return () => {
      cancelled = true;
    };
  }, [location.hash, location.pathname, location.search, navigate, user?.id]);

  if (isKioskRoute) {
    return null;
  }

  return (
    <>
      {!outstandingPopup && <OverdueTrainingRecordsLoginAlert />}
      <PwaNotificationPermissionPrompt authenticated={Boolean(user?.id)} />
      {outstandingPopup && (
        <Suspense fallback={null}>
          <OutstandingRecordsTab
            key={outstandingPopup.key}
            popupOnly
            requestedFlightLogId={outstandingPopup.flightLogId}
            requestedGroundSessionLogId={outstandingPopup.groundSessionLogId}
            onPopupClose={() => setOutstandingPopup(null)}
          />
        </Suspense>
      )}
    </>
  );
};

const AppShell = ({
  activeSidebarView,
  children,
  onViewChange,
  backgroundColor,
  mainClassName = 'min-w-0 flex-1 overflow-x-hidden lg:ml-0 ml-0',
}: {
  activeSidebarView: string;
  children: React.ReactNode;
  onViewChange: (view: string) => void;
  backgroundColor: string;
  mainClassName?: string;
}) => {
  const location = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
  <div className="portal-app-shell relative min-h-dvh bg-gray-50 dark:bg-[#0f1117]" style={{ backgroundColor }}>
    <div className="relative z-10 min-h-dvh">
      <Header />
      <div className="flex items-start lg:ml-0 ml-0">
        <Sidebar activeView={activeSidebarView} onViewChange={onViewChange} />
        <main className={`${mainClassName} portal-main relative`}>
          <PageLoadGate routeKey={activeSidebarView}>
            <Suspense fallback={<PageLoader />}>
              {children}
            </Suspense>
          </PageLoadGate>
        </main>
      </div>
      <Suspense fallback={null}>
        <SafetyLoginWarningModal />
        <PortalFeedbackButton />
      </Suspense>
    </div>
  </div>
  );
};

export const KioskAuthenticatedRoute: React.FC<{
  user: any;
  showBookingForm: boolean;
  setShowBookingForm: (show: boolean) => void;
  editingBooking: Booking | null;
  setEditingBooking: (booking: Booking | null) => void;
  bookingFormData: any;
  setBookingFormData: (data: any) => void;
}> = ({
  user,
  showBookingForm,
  setShowBookingForm,
  editingBooking,
  setEditingBooking,
  bookingFormData,
  setBookingFormData,
}) => {
  const { logout } = useAuth();
  const { bookings, loading: bookingsLoading, error: bookingsError, confirmRecurringInstructorAvailability, addBooking, finaliseRecurringBookingSeries, updateRecurringBookingSeries, updateBooking, deleteBooking, deleteRecurringBookingSeries, restoreBooking, approveBooking, refetch: refetchBookings } = useBookings(true, { includeCalendarNames: true, listenForTableChanges: false, loadFinancialProviders: false });
  const { settings: portalSettings } = usePortalUxSettings();
  const userRoles = user?.roles && user.roles.length > 0 ? user.roles : [user?.role];
  const isAdminUser = userRoles.includes('admin');

  React.useEffect(() => {
    if (!isAdminUser) {
      localStorage.removeItem(KIOSK_SESSION_KEY);
      toast.error('Kiosk mode is restricted to admin users.');
    }
  }, [isAdminUser]);

  if (!isAdminUser) {
    return <Navigate to="/" replace />;
  }

  const handleNewBooking = (date?: Date) => {
    if ((user.role === 'student' || user.role === 'pilot') && !portalSettings.allow_self_booking) {
      toast.error('Student self-booking is disabled. Please contact the club.');
      return;
    }
    setEditingBooking(null);
    setBookingFormData(date ? { date: format(date, 'yyyy-MM-dd') } : {});
    setShowBookingForm(true);
  };

  const handleNewBookingWithResource = (
    date: Date,
    startTime: string,
    endTime?: string,
    resourceId?: string,
    resourceType?: 'aircraft' | 'instructor',
    additionalData: {
      aircraftId?: string;
      instructorId?: string;
      location?: string;
      locationId?: string;
    } = {}
  ) => {
    if ((user.role === 'student' || user.role === 'pilot') && !portalSettings.allow_self_booking) {
      toast.error('Student self-booking is disabled. Please contact the club.');
      return;
    }

    const formData: any = {
      date: format(date, 'yyyy-MM-dd'),
      startTime,
      endTime,
      ...additionalData,
    };
    if (resourceType === 'aircraft') {
      formData.aircraftId = resourceId;
    } else if (resourceType === 'instructor') {
      formData.instructorId = resourceId;
    }
    setEditingBooking(null);
    setBookingFormData(formData);
    setShowBookingForm(true);
  };

  const handleBookingSubmit = async (bookingData: any, reinstate = false) => {
    const startTime = new Date(`${bookingData.date}T${bookingData.startTime}:00`);
    const endTime = new Date(`${bookingData.endDate}T${bookingData.endTime}:00`);
    const bookingKind: 'ground' | 'flight' = bookingData.bookingKind === 'ground' || !bookingData.aircraftId ? 'ground' : 'flight';

    if (editingBooking) {
        const bookingUpdates = {
          studentId: bookingData.studentId,
          instructorId: bookingData.instructorId || '',
          externalInstructorName: bookingData.externalInstructorName ?? '',
          aircraftId: bookingKind === 'ground' ? '' : bookingData.aircraftId,
          privateAircraftType: bookingData.privateAircraftType,
          privateAircraftRegistration: bookingData.privateAircraftRegistration,
          startTime,
          endTime,
          paymentType: bookingData.paymentType,
          notes: bookingData.notes,
          status: editingBooking.status,
          bookingKind,
          flightTypeId: bookingData.flightTypeId || undefined,
          isGuestBooking: bookingData.isGuestBooking || false,
          guestName: bookingData.guestName || undefined,
          guestEmail: bookingData.guestEmail || undefined,
          guestReviewConsent: Boolean(bookingData.isGuestBooking && bookingData.guestReviewConsent),
          guestPhone: bookingData.guestPhone || undefined,
          trialFlightVoucherId: bookingData.trialFlightVoucherId || undefined,
          casualContactId: bookingData.casualContactId || undefined,
          bookingPurpose: bookingData.bookingPurpose || undefined,
          location: bookingData.location || 'Bendigo',
          locationId: bookingData.locationId || undefined,
          dutyOverrideReason: bookingData.dutyOverrideReason || undefined,
          membershipOverrideReason: bookingData.membershipOverrideReason || undefined,
        };
        if (reinstate) {
          await restoreBooking(editingBooking.id, bookingUpdates);
        } else if (bookingData.recurringEditScope === 'future' && editingBooking.recurrenceSeriesId) {
          await updateRecurringBookingSeries(editingBooking.id, bookingUpdates);
        } else {
          await updateBooking(editingBooking.id, bookingUpdates);
        }
    } else {
      const recurrence = bookingData.recurrence;
      const occurrenceStarts = buildRecurringStartTimes(startTime, recurrence, recurrence?.enabled ? await loadRecurrenceLimit() : 12);
      const occurrenceCount = occurrenceStarts.length;
      const durationMs = endTime.getTime() - startTime.getTime();
      await checkAircraftMedicalSeries(bookingData, occurrenceStarts, durationMs);
      const recurrenceSeriesId = occurrenceCount > 1 ? crypto.randomUUID() : undefined;
      const acceptedBusyPeriods = recurrenceSeriesId
        ? await confirmRecurringInstructorAvailability(bookingData.instructorId, occurrenceStarts, durationMs)
        : undefined;

      for (const [occurrenceIndex, occurrenceStart] of occurrenceStarts.entries()) {
        const occurrenceEnd = new Date(occurrenceStart.getTime() + durationMs);
          await addBooking({
            studentId: bookingData.studentId,
            instructorId: bookingData.instructorId || undefined,
            externalInstructorName: bookingData.externalInstructorName || undefined,
            aircraftId: bookingKind === 'ground' ? undefined : bookingData.aircraftId,
            privateAircraftType: bookingData.privateAircraftType,
            privateAircraftRegistration: bookingData.privateAircraftRegistration,
            startTime: occurrenceStart,
            endTime: occurrenceEnd,
            paymentType: bookingData.paymentType,
            notes: bookingData.notes,
            status: bookingData.status || 'confirmed' as const,
            bookingKind,
            flightTypeId: bookingData.flightTypeId || undefined,
            isGuestBooking: bookingData.isGuestBooking || false,
            guestName: bookingData.guestName || undefined,
            guestEmail: bookingData.guestEmail || undefined,
            guestReviewConsent: Boolean(bookingData.isGuestBooking && bookingData.guestReviewConsent),
            guestPhone: bookingData.guestPhone || undefined,
            trialFlightVoucherId: bookingData.trialFlightVoucherId || undefined,
            casualContactId: bookingData.casualContactId || undefined,
            bookingPurpose: bookingData.bookingPurpose || undefined,
            location: bookingData.location || 'Bendigo',
            locationId: bookingData.locationId || undefined,
            dutyOverrideReason: bookingData.dutyOverrideReason || undefined,
            membershipOverrideReason: bookingData.membershipOverrideReason || undefined,
          }, {
            silent: occurrenceCount > 1,
            acceptedBusyPeriods,
            recurrence: recurrenceSeriesId ? {
              seriesId: recurrenceSeriesId,
              occurrenceIndex: occurrenceIndex + 1,
              occurrenceCount,
            } : undefined,
          });
        }

      if (occurrenceCount > 1) {
        try {
          await finaliseRecurringBookingSeries(recurrenceSeriesId!);
        } catch (notificationError) {
          console.error('Recurring booking notification summary could not be finalised:', notificationError);
          toast.error('Bookings were created, but their notification summary could not be confirmed. No per-booking alerts were sent.');
        }
        toast.success(`${occurrenceCount} recurring bookings created`);
      }
    }
  };

  const handleExit = async () => {
    const sessionGrant = localStorage.getItem(KIOSK_SESSION_KEY);
    if (sessionGrant) {
      await supabase.functions.invoke('kiosk-access', {
        body: { action: 'close-session', sessionGrant },
      }).catch(() => undefined);
    }
    localStorage.removeItem(KIOSK_SESSION_KEY);
    await logout();
  };

  return (
    <KioskCalendarShell onExit={handleExit} themePreference={portalSettings.kiosk_theme}>
      <PageLoadGate routeKey="kiosk-calendar">
        <Suspense fallback={<PageLoader />}>
          <Calendar
            bookings={bookings}
            bookingsLoading={bookingsLoading}
            bookingsError={bookingsError}
            onNewBooking={handleNewBooking}
            onNewBookingWithTime={handleNewBookingWithResource}
            onEditBooking={(booking) => {
              setEditingBooking(booking);
              setBookingFormData({});
              setShowBookingForm(true);
            }}
            onCopyBooking={(booking) => {
              setEditingBooking(null);
              setBookingFormData(buildCopiedBookingFormData(booking));
              setShowBookingForm(true);
            }}
            onUpdateBooking={async (bookingId, updates, silent, recurringScope) => {
              if (recurringScope === 'future') {
                await updateRecurringBookingSeries(bookingId, updates, silent);
              } else {
                await updateBooking(bookingId, updates, silent);
              }
            }}
            onDeleteBooking={async (bookingId, cancellation) => {
              try {
                if (cancellation?.recurringScope === 'future') {
                  await deleteRecurringBookingSeries(bookingId, cancellation);
                } else {
                  await deleteBooking(bookingId, cancellation);
                }
              } catch (error) {
                console.error('Error deleting booking:', error);
                throw error;
              }
            }}
            onRestoreBooking={async (bookingId) => {
              try {
                await restoreBooking(bookingId);
              } catch (error) {
                console.error('Error reinstating booking:', error);
                throw error;
              }
            }}
            onApproveBooking={async (bookingId) => {
              try {
                await approveBooking(bookingId);
              } catch (error) {
                console.error('Error approving booking:', error);
                throw error;
              }
            }}
            onRefresh={refetchBookings}
            isKioskMode
          />
        </Suspense>
      </PageLoadGate>

      {showBookingForm && (
        <Suspense fallback={<PortalActionLoader message="Opening the booking form" />}>
          <BookingForm
            isOpen={showBookingForm}
            onClose={() => {
              setShowBookingForm(false);
              setBookingFormData({});
              setEditingBooking(null);
            }}
            prefilledData={bookingFormData}
            onSubmit={handleBookingSubmit}
            onReinstate={editingBooking?.status === 'cancelled' ? data => handleBookingSubmit(data, true) : undefined}
            booking={editingBooking}
            isEdit={!!editingBooking}
            isKioskMode
          />
        </Suspense>
      )}
    </KioskCalendarShell>
  );
};

const AuthenticatedApp: React.FC<{
  user: any;
  showBookingForm: boolean;
  setShowBookingForm: (show: boolean) => void;
  showTrainingRecordForm: boolean;
  setShowTrainingRecordForm: (show: boolean) => void;
  editingBooking: Booking | null;
  setEditingBooking: (booking: Booking | null) => void;
  selectedBookingForRecord: Booking | null;
  setSelectedBookingForRecord: (booking: Booking | null) => void;
  bookingFormData: any;
  setBookingFormData: (data: any) => void;
}> = ({
  user,
  showBookingForm,
  setShowBookingForm,
  showTrainingRecordForm,
  setShowTrainingRecordForm,
  editingBooking,
  setEditingBooking,
  selectedBookingForRecord,
  setSelectedBookingForRecord,
  bookingFormData,
  setBookingFormData
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const activeView = getViewForPath(location.pathname);
  const bookingsEnabled = activeView === 'calendar' || showBookingForm || showTrainingRecordForm || Boolean(editingBooking || selectedBookingForRecord);
  const { bookings, loading: bookingsLoading, error: bookingsError, confirmRecurringInstructorAvailability, addBooking, finaliseRecurringBookingSeries, updateRecurringBookingSeries, updateBooking, deleteBooking, deleteRecurringBookingSeries, restoreBooking, approveBooking, refetch: refetchBookings } = useBookings(bookingsEnabled, { listenForTableChanges: activeView !== 'calendar', loadActionSettings: bookingsEnabled, loadFinancialProviders: false });
  const { settings: portalSettings, loading: portalSettingsLoading } = usePortalUxSettings(bookingsEnabled);
  const { preferences: userPreferences } = useUserPreferences(user?.id || '');
  const effectiveTheme = userPreferences?.theme || getStoredPortalTheme(user?.id) || 'auto';
  const backgroundColor = userPreferences?.background_color || '#f3f4f6';

  React.useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      applyPortalTheme(effectiveTheme, media);
    };
    applyTheme();
    storePortalTheme(effectiveTheme, user?.id);
    media.addEventListener('change', applyTheme);
    const dayNightTimer = window.setInterval(applyTheme, 60_000);
    return () => {
      media.removeEventListener('change', applyTheme);
      window.clearInterval(dayNightTimer);
    };
  }, [effectiveTheme, user?.id]);

  const handleViewChange = (view: string) => {
    navigate(getPathForView(view));
  };

  const handleNewBooking = (date?: Date) => {
    if ((user.role === 'student' || user.role === 'pilot') && portalSettingsLoading) {
      toast('Booking preferences are loading. Please try again in a moment.');
      return;
    }
    if ((user.role === 'student' || user.role === 'pilot') && !portalSettings.allow_self_booking) {
      toast.error('Student self-booking is disabled. Please contact the club.');
      return;
    }
    setEditingBooking(null);
    setBookingFormData(date ? { date: format(date, 'yyyy-MM-dd') } : {});
    setShowBookingForm(true);
  };

  const handleNewBookingWithResource = (
    date: Date,
    startTime: string,
    endTime?: string,
    resourceId?: string,
    resourceType?: 'aircraft' | 'instructor',
    additionalData: {
      aircraftId?: string;
      instructorId?: string;
      location?: string;
      locationId?: string;
    } = {}
  ) => {
    if ((user.role === 'student' || user.role === 'pilot') && portalSettingsLoading) {
      toast('Booking preferences are loading. Please try again in a moment.');
      return;
    }
    if ((user.role === 'student' || user.role === 'pilot') && !portalSettings.allow_self_booking) {
      toast.error('Student self-booking is disabled. Please contact the club.');
      return;
    }

    const formData: any = {
      date: format(date, 'yyyy-MM-dd'),
      startTime,
      endTime,
      ...additionalData,
    };
    if (resourceType === 'aircraft') {
      formData.aircraftId = resourceId;
    } else if (resourceType === 'instructor') {
      formData.instructorId = resourceId;
    }
    setBookingFormData(formData);
    setShowBookingForm(true);
  };

  const handleBookingSubmit = async (bookingData: any, reinstate = false) => {
    try {
      // Parse as local time by appending seconds — avoids UTC date-shift
      const startTime = new Date(`${bookingData.date}T${bookingData.startTime}:00`);
      const endTime = new Date(`${bookingData.endDate}T${bookingData.endTime}:00`);
      const bookingKind: 'ground' | 'flight' = bookingData.bookingKind === 'ground' || !bookingData.aircraftId ? 'ground' : 'flight';

      if (editingBooking) {
        const bookingUpdates = {
          studentId: bookingData.studentId,
          instructorId: bookingData.instructorId || '',
          externalInstructorName: bookingData.externalInstructorName ?? '',
          aircraftId: bookingKind === 'ground' ? '' : bookingData.aircraftId,
          privateAircraftType: bookingData.privateAircraftType,
          privateAircraftRegistration: bookingData.privateAircraftRegistration,
          startTime,
          endTime,
          paymentType: bookingData.paymentType,
          notes: bookingData.notes,
          status: editingBooking.status,
          bookingKind,
          flightTypeId: bookingData.flightTypeId || undefined,
          isGuestBooking: bookingData.isGuestBooking || false,
          guestName: bookingData.guestName || undefined,
          guestEmail: bookingData.guestEmail || undefined,
          guestReviewConsent: Boolean(bookingData.isGuestBooking && bookingData.guestReviewConsent),
          guestPhone: bookingData.guestPhone || undefined,
          trialFlightVoucherId: bookingData.trialFlightVoucherId || undefined,
          casualContactId: bookingData.casualContactId || undefined,
          bookingPurpose: bookingData.bookingPurpose || undefined,
          location: bookingData.location || 'Bendigo',
          locationId: bookingData.locationId || undefined,
          dutyOverrideReason: bookingData.dutyOverrideReason || undefined,
          membershipOverrideReason: bookingData.membershipOverrideReason || undefined,
        };
        if (reinstate) {
          await restoreBooking(editingBooking.id, bookingUpdates);
        } else if (bookingData.recurringEditScope === 'future' && editingBooking.recurrenceSeriesId) {
          await updateRecurringBookingSeries(editingBooking.id, bookingUpdates);
        } else {
          await updateBooking(editingBooking.id, bookingUpdates);
        }
    } else {
      const recurrence = bookingData.recurrence;
      const occurrenceStarts = buildRecurringStartTimes(startTime, recurrence, recurrence?.enabled ? await loadRecurrenceLimit() : 12);
      const occurrenceCount = occurrenceStarts.length;
      const durationMs = endTime.getTime() - startTime.getTime();
      await checkAircraftMedicalSeries(bookingData, occurrenceStarts, durationMs);
      const recurrenceSeriesId = occurrenceCount > 1 ? crypto.randomUUID() : undefined;
      const acceptedBusyPeriods = recurrenceSeriesId
        ? await confirmRecurringInstructorAvailability(bookingData.instructorId, occurrenceStarts, durationMs)
        : undefined;

      for (const [occurrenceIndex, occurrenceStart] of occurrenceStarts.entries()) {
        const occurrenceEnd = new Date(occurrenceStart.getTime() + durationMs);
          await addBooking({
            studentId: bookingData.studentId,
            instructorId: bookingData.instructorId || undefined,
            externalInstructorName: bookingData.externalInstructorName || undefined,
            aircraftId: bookingKind === 'ground' ? undefined : bookingData.aircraftId,
            privateAircraftType: bookingData.privateAircraftType,
            privateAircraftRegistration: bookingData.privateAircraftRegistration,
            startTime: occurrenceStart,
            endTime: occurrenceEnd,
            paymentType: bookingData.paymentType,
            notes: bookingData.notes,
            status: bookingData.status || 'confirmed' as const,
            bookingKind,
            flightTypeId: bookingData.flightTypeId || undefined,
            isGuestBooking: bookingData.isGuestBooking || false,
            guestName: bookingData.guestName || undefined,
            guestEmail: bookingData.guestEmail || undefined,
            guestReviewConsent: Boolean(bookingData.isGuestBooking && bookingData.guestReviewConsent),
            guestPhone: bookingData.guestPhone || undefined,
            trialFlightVoucherId: bookingData.trialFlightVoucherId || undefined,
            casualContactId: bookingData.casualContactId || undefined,
            bookingPurpose: bookingData.bookingPurpose || undefined,
            location: bookingData.location || 'Bendigo',
            locationId: bookingData.locationId || undefined,
            dutyOverrideReason: bookingData.dutyOverrideReason || undefined,
            membershipOverrideReason: bookingData.membershipOverrideReason || undefined,
          }, {
            silent: occurrenceCount > 1,
            acceptedBusyPeriods,
            recurrence: recurrenceSeriesId ? {
              seriesId: recurrenceSeriesId,
              occurrenceIndex: occurrenceIndex + 1,
              occurrenceCount,
            } : undefined,
          });
        }

        if (occurrenceCount > 1) {
          try {
            await finaliseRecurringBookingSeries(recurrenceSeriesId!);
          } catch (notificationError) {
            console.error('Recurring booking notification summary could not be finalised:', notificationError);
            toast.error('Bookings were created, but their notification summary could not be confirmed. No per-booking alerts were sent.');
          }
          toast.success(`${occurrenceCount} recurring bookings created`);
        }
      }
    } catch (error) {
      if (!(error instanceof BusyBookingCancelled)) console.error('Error saving booking:', error);
      throw error;
    }
  };

  const handleUpdateBooking = async (
    bookingId: string,
    updates: Partial<Booking>,
    silent?: boolean,
    recurringScope?: RecurringBookingEditScope,
  ) => {
    try {
      if (recurringScope === 'future') {
        await updateRecurringBookingSeries(bookingId, updates, silent);
      } else {
        await updateBooking(bookingId, updates, silent);
      }
    } catch (error) {
      if (!(error instanceof BusyBookingCancelled)) console.error('Error updating booking:', error);
      throw error;
    }
  };

  const handleTrainingRecordSubmit = async (recordData: any) => {
    console.log('Training record submitted:', recordData);

    if (selectedBookingForRecord) {
      try {
        await updateBooking(selectedBookingForRecord.id, { status: 'completed' as const });
      } catch (error) {
        console.error('Error updating booking status:', error);
      }
    }

    setShowTrainingRecordForm(false);
    setSelectedBookingForRecord(null);
  };

  const requiredAction = getRequiredActionForView(activeView);
  const requiredResource = getRequiredResourceForView(activeView);

  React.useEffect(() => {
    if (location.pathname.startsWith('/bookings')) {
      navigate('/calendar?view=list', { replace: true });
    } else if (location.pathname.startsWith('/training/syllabus')) {
      navigate('/training', { replace: true });
    }
  }, [location.pathname, navigate]);

  const renderActiveView = (view: string) => {
    switch (view) {
      case 'dashboard':
        return <ProfileDashboard />;
      case 'calendar':
        return (
          <div className="bg-transparent p-3 sm:p-6 md:p-2 xl:p-4">
            <Calendar
              bookings={bookings}
              bookingsLoading={bookingsLoading}
              bookingsError={bookingsError}
              onNewBooking={handleNewBooking}
              onNewBookingWithTime={handleNewBookingWithResource}
              onEditBooking={(booking) => {
                setEditingBooking(booking);
                setBookingFormData({});
                setShowBookingForm(true);
              }}
              onCopyBooking={(booking) => {
                setEditingBooking(null);
                setBookingFormData(buildCopiedBookingFormData(booking));
                setShowBookingForm(true);
              }}
              onUpdateBooking={handleUpdateBooking}
              onDeleteBooking={async (bookingId, cancellation) => {
                try {
                  if (cancellation?.recurringScope === 'future') {
                    await deleteRecurringBookingSeries(bookingId, cancellation);
                  } else {
                    await deleteBooking(bookingId, cancellation);
                  }
                } catch (error) {
                  console.error('Error deleting booking:', error);
                  throw error;
                }
              }}
              onRestoreBooking={async (bookingId) => {
                try {
                  await restoreBooking(bookingId);
                } catch (error) {
                  console.error('Error reinstating booking:', error);
                  throw error;
                }
              }}
              onApproveBooking={async (bookingId) => {
                try {
                  await approveBooking(bookingId);
                } catch (error) {
                  console.error('Error approving booking:', error);
                  throw error;
                }
              }}
              onRefresh={refetchBookings}
            />
          </div>
        );
      case 'students':
        return <StudentList />;
      case 'aircraft':
        return <AircraftList />;
      case 'duty':
        return <DutyDashboard />;
      case 'membership':
        return <MembershipDashboard />;
      case 'maintenance':
        return <MaintenanceBoard />;
      case 'billing':
        return <BillingDashboard />;
      case 'financial-dashboard':
        return <FinancialDashboard />;
      case 'gift-vouchers':
        return <TrialFlightVouchersPage />;
      case 'scholarship-admin':
        return <ScholarshipAdminPage />;
      case 'reports':
        return <ReportsDashboard />;
      case 'safety':
        return <SafetyDashboard />;
      case 'training':
        if (user?.role === 'student' || user?.role === 'pilot') {
          return <StudentProfileScreen portalSection="training" />;
        }
        return <TrainingWorkspacePage />;
      case 'learning-centre':
        return <LearningCentreDashboard />;
      case 'pilot-file':
        return <StudentProfileScreen portalSection="training" />;
      case 'documents':
        return <Navigate to="/pilot-file?tab=documents" replace />;
      case 'outstanding-records':
        return <OutstandingRecordsTab />;
      case 'profile':
        return <ProfileDashboard />;
      case 'mylogbook':
        return <Navigate to="/pilot-file?tab=logbook" replace />;
      case 'settings':
        return <SettingsDashboard />;
      default:
        return <ProfileDashboard />;
    }
  };

  return (
    <Routes>
      <Route path="/students/:studentId" element={
        <RouteGuard requiredAction="view-students">
          <AppShell activeSidebarView="students" onViewChange={handleViewChange} backgroundColor={backgroundColor}>
            <StudentProfileScreen />
          </AppShell>
        </RouteGuard>
      } />
      <Route path="/aircraft/:aircraftId/logs" element={
        <RouteGuard requiredAction="view-maintenance">
          <AppShell activeSidebarView="aircraft" onViewChange={handleViewChange} backgroundColor={backgroundColor} mainClassName="min-w-0 flex-1 overflow-x-hidden p-3 sm:p-6 lg:ml-0 ml-0">
            <AircraftFlightLogs />
          </AppShell>
        </RouteGuard>
      } />
      <Route path="/aircraft/:aircraftId" element={
        <RouteGuard requiredAction="view-aircraft">
          <AppShell activeSidebarView="aircraft" onViewChange={handleViewChange} backgroundColor={backgroundColor}>
            <AircraftProfilePage />
          </AppShell>
        </RouteGuard>
      } />
      <Route path="*" element={
        <RouteGuard requiredAction={requiredAction} resource={requiredResource}>
          <AppShell activeSidebarView={activeView} onViewChange={handleViewChange} backgroundColor={backgroundColor}>
            <AppErrorBoundary key={activeView}>
              {renderActiveView(activeView)}
            </AppErrorBoundary>

            {showBookingForm && (
              <Suspense fallback={<PortalActionLoader message="Opening the booking form" />}>
                <BookingForm
                  isOpen={showBookingForm}
                  onClose={() => {
                    setShowBookingForm(false);
                    setBookingFormData({});
                    setEditingBooking(null);
                  }}
                  prefilledData={bookingFormData}
                  onSubmit={handleBookingSubmit}
                  onReinstate={editingBooking?.status === 'cancelled' ? data => handleBookingSubmit(data, true) : undefined}
                  booking={editingBooking}
                  isEdit={!!editingBooking}
                />
              </Suspense>
            )}

            {showTrainingRecordForm && (
              <Suspense fallback={<PortalActionLoader message="Opening the training record form" />}>
                <TrainingRecordForm
                  isOpen={showTrainingRecordForm}
                  onClose={() => {
                    setShowTrainingRecordForm(false);
                    setSelectedBookingForRecord(null);
                  }}
                  onSubmit={handleTrainingRecordSubmit}
                  booking={selectedBookingForRecord || undefined}
                />
              </Suspense>
            )}

            <Suspense fallback={null}>
              <StudentAcknowledgementModal />
            </Suspense>
          </AppShell>
        </RouteGuard>
      } />
    </Routes>
  );
};

// Helper functions for route guards
const getRequiredActionForView = (view: string) => {
  const actionMap: Record<string, any> = {
    'dashboard': 'view-dashboard',
    'calendar': 'view-calendar',
    'students': 'view-students',
    'aircraft': 'view-aircraft',
    'duty': 'view-duty',
    'membership': 'view-membership',
    'maintenance': 'view-maintenance',
    'training': 'view-training',
    'learning-centre': 'view-learning-centre',
    'pilot-file': 'view-training',
    'outstanding-records': 'view-outstanding-records',
    'documents': 'view-training',
    'billing': 'view-billing',
    'financial-dashboard': 'view-billing',
    'gift-vouchers': 'view-billing',
    'scholarship-admin': 'view-settings',
    'reports': 'view-reports',
    'safety': 'view-safety',
    'profile': 'edit-personal-settings',
    'mylogbook': 'view-logbook',
    'settings': 'view-settings'
  };
  return actionMap[view] || 'view-dashboard';
};

const getRequiredResourceForView = (view: string) => {
  const resourceMap: Record<string, 'all' | 'own'> = {
    'billing': 'own',
    'membership': 'own',
    'financial-dashboard': 'all',
    'profile': 'own',
    'learning-centre': 'own',
    'documents': 'own',
    'pilot-file': 'own',
    'training': 'own',
    'mylogbook': 'own',
    'safety': 'own',
    'settings': 'own'
  };
  return resourceMap[view] || 'all';
};


export function AuthenticatedPortal(props: React.ComponentProps<typeof AuthenticatedApp>) {
  return (
    <MfaGate>
      <TrainingModulesProvider>
        <AuthenticatedApp {...props} />
        <AppNotifications />
        <InstructorSetupDialog />
      </TrainingModulesProvider>
    </MfaGate>
  );
}
