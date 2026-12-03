import { buildRecurringStartTimes } from './utils/bookingRecurrence';
import { loadRecurrenceLimit } from './lib/recurrenceLimits';
import { InstructorSetupDialog } from './components/Profile/InstructorSetupDialog';
import { lazyWithRecovery as lazy } from './lib/lazyWithRecovery';
import React, { Suspense, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate, useParams, Navigate } from 'react-router-dom';
import toast, { Toaster } from 'react-hot-toast';
import { RouteGuard } from './components/Layout/RouteGuard';
import { PortalRouteMessage } from './components/Layout/PortalRouteMessage';
import { AuthProvider, useAuth } from './context/AuthContext';
import { TrainingModulesProvider } from './context/TrainingModulesContext';
import { PageLoadGate } from './context/PageLoadContext';
import { useBookings } from './hooks/useBookings';
import { BusyBookingCancelled } from './utils/calendarDowntime';
import { Booking } from './types';
import { Header } from './components/Layout/Header';
import { Sidebar } from './components/Layout/Sidebar';
import { AppErrorBoundary } from './components/Layout/AppErrorBoundary';
import { PortalSectionLoader } from './components/Layout/PortalSectionLoader';
import { LoginForm } from './components/Auth/LoginForm';
import { format } from 'date-fns';
import { usePortalUxSettings, useUserPreferences } from './hooks/useSettings';
import { applyPortalTheme, getStoredPortalTheme, storePortalTheme } from './utils/theme';
import { KioskLoginForm } from './components/Kiosk/KioskLoginForm';
import { KioskCalendarShell } from './components/Kiosk/KioskCalendarShell';
import { supabase } from './lib/supabase';
import { getSupabaseFunctionErrorMessage } from './lib/supabaseFunctionErrors';
import { MfaGate } from './components/Auth/MfaSecurity';
import { FinancialProviderProvider } from './context/FinancialProviderContext';
import { StudentProfileSkeleton } from './components/Students/StudentProfileSkeleton';
import { loadStudentProfileModule } from './components/Students/studentProfileLoader';
import { syncExistingPwaPushSubscription } from './utils/pushNotifications';
import { PwaNotificationPermissionPrompt } from './components/Layout/PwaNotificationPermissionPrompt';
import { openOutstandingRecordPopup, OUTSTANDING_RECORD_POPUP_EVENT, type OutstandingRecordPopupRequest } from './utils/outstandingRecordPopup';
import type { RecurringBookingEditScope } from './utils/recurringBookingEdits';
import { CASA_CLASS_TWO_DUAL_LAST_DAY } from './utils/licenceMedicals';

const MemberWelcomePage = lazy(() => import('./components/Auth/MemberWelcomePage').then(module => ({ default: module.MemberWelcomePage })));
const ResetPasswordPage = lazy(() => import('./components/Auth/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })));
const AcceptInvitationPage = lazy(() => import('./components/Auth/AcceptInvitationPage').then(module => ({ default: module.AcceptInvitationPage })));
const MembershipJoinPage = lazy(() => import('./components/Auth/MembershipJoinPage').then(module => ({ default: module.MembershipJoinPage })));
const PrivacyNoticePage = lazy(() => import('./components/Legal/PrivacyNoticePage'));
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
const ReportsDashboard = lazy(() => import('./components/Reports/ReportsDashboard').then(module => ({ default: module.ReportsDashboard })));
const SafetyDashboard = lazy(() => import('./components/Safety/SafetyDashboard').then(module => ({ default: module.SafetyDashboard })));
const DutyDashboard = lazy(() => import('./components/Duty/DutyDashboard').then(module => ({ default: module.DutyDashboard })));
const DutyClockDownloadPage = lazy(() => import('./components/Duty/DutyClockDownloadPage').then(module => ({ default: module.DutyClockDownloadPage })));
const MembershipDashboard = lazy(() => import('./components/Membership/MembershipDashboard').then(module => ({ default: module.MembershipDashboard })));
const SafetyLoginWarningModal = lazy(() => import('./components/Safety/SafetyLoginWarningModal').then(module => ({ default: module.SafetyLoginWarningModal })));
const PortalFeedbackButton = lazy(() => import('./components/Layout/PortalFeedbackButton').then(module => ({ default: module.PortalFeedbackButton })));
const TrainingRecordForm = lazy(() => import('./components/Training/TrainingRecordForm').then(module => ({ default: module.TrainingRecordForm })));
const TrainingWorkspacePage = lazy(() => import('./components/Training/TrainingWorkspacePage').then(module => ({ default: module.TrainingWorkspacePage })));
const OutstandingRecordsTab = lazy(() => import('./components/Training/OutstandingRecordsTab').then(module => ({ default: module.OutstandingRecordsTab })));
const LearningCentreDashboard = lazy(() => import('./components/LearningCentre/LearningCentreDashboard').then(module => ({ default: module.LearningCentreDashboard })));
const StudentAcknowledgementModal = lazy(() => import('./components/Training/StudentAcknowledgementModal').then(module => ({ default: module.StudentAcknowledgementModal })));
const DeclarationSigningPage = lazy(() => import('./components/Training/DeclarationSigningPage').then(module => ({ default: module.DeclarationSigningPage })));
const LessonAcknowledgementPage = lazy(() => import('./components/Training/LessonAcknowledgementPage').then(module => ({ default: module.LessonAcknowledgementPage })));
const SettingsDashboard = lazy(() => import('./components/Settings/SettingsDashboard').then(module => ({ default: module.SettingsDashboard })));
const TrialFlightVouchersPage = lazy(() => import('./components/Vouchers/TrialFlightVouchersPage').then(module => ({ default: module.TrialFlightVouchersPage })));
const TrialVoucherRedeemPage = lazy(() => import('./components/Vouchers/TrialVoucherRedeemPage').then(module => ({ default: module.TrialVoucherRedeemPage })));
const TrialVoucherSalesPage = lazy(() => import('./components/Vouchers/TrialVoucherSalesPage').then(module => ({ default: module.TrialVoucherSalesPage })));
const CalendarBookingPage = lazy(() => import('./components/Calendar/CalendarBookingPage').then(module => ({ default: module.CalendarBookingPage })));
const KIOSK_SESSION_KEY = 'bfc_kiosk_access_grant';
const ScholarshipPage = lazy(() => import('./components/Scholarship/ScholarshipPage'));
const ScholarshipAdminPage = lazy(() => import('./components/Scholarship/ScholarshipAdminPage'));

const checkClass2DualBookingDates = (operation: Booking['medicalOperation'], starts: Date[], durationMs: number) => {
  if (operation !== 'casa_dual_class2') return;
  // The exemption ends at midnight in Bendigo, which is UTC+10 on 31 May.
  const cutoff = Date.parse(`${CASA_CLASS_TWO_DUAL_LAST_DAY}T14:00:00Z`);
  if (starts.some(start => start.getTime() + durationMs >= cutoff)) {
    throw new Error('The CASA Class 2 dual lesson exemption ends on 31 May 2027. Shorten the series or confirm the medical required for later lessons.');
  }
};

const checkAutomaticClass2Series = async (
  booking: { preflightClass2Series?: boolean; aircraftId: string; studentId: string; instructorId?: string },
  starts: Date[],
  durationMs: number,
) => {
  if (!booking.preflightClass2Series || starts.length < 2) return;
  const { data, error } = await supabase.rpc('check_vh_biu_series_medicals', {
    p_aircraft_id: booking.aircraftId,
    p_student_id: booking.studentId,
    p_instructor_id: booking.instructorId || null,
    p_starts: starts.map(start => start.toISOString()),
    p_duration_seconds: durationMs / 1000,
  });
  if (error) throw new Error('Could not check the licences and medicals for this series. Try again.');
  if (data !== true) {
    throw new Error('The required licences or medicals do not cover every flight in this series. Check the flight dates and the Class 2 dual lesson exemption end date of 31 May 2027.');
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
  medicalOperation: booking.medicalOperation || '',
  privateAircraftType: booking.privateAircraftType || '',
  privateAircraftRegistration: booking.privateAircraftRegistration || '',
  instructorId: booking.instructorId || '',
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

const PortalBootScreen = ({
  message = 'Preparing your flight desk',
  detail = 'Loading schedule, members and records...',
}: {
  message?: string;
  detail?: string;
}) => (
  <div role="status" className="portal-boot-screen fixed inset-0 z-[9999] grid place-items-center bg-slate-950 px-6 text-white">
    <div className="w-full max-w-md text-center">
      <img src="/favicon.svg" alt="" className="mx-auto mb-5 h-14 w-14" />
      <h1 className="text-2xl font-semibold tracking-tight">Bendigo Flying Club</h1>
      <p className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-blue-100">
        <span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-blue-100/25 border-t-blue-100 motion-safe:animate-spin" />
        {message}
      </p>
      <p className="mt-2 text-sm text-slate-300">{detail}</p>
    </div>
  </div>
);

const PageLoader = () => <PortalSectionLoader />;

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

const AppContent: React.FC = () => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [showTrainingRecordForm, setShowTrainingRecordForm] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [selectedBookingForRecord, setSelectedBookingForRecord] = useState<Booking | null>(null);
  const [bookingFormData, setBookingFormData] = useState<{
    date?: string;
    startTime?: string;
    endTime?: string;
  }>({});
  const isPasswordRecovery =
    location.pathname === '/reset-password' ||
    new URLSearchParams(location.hash.replace(/^#/, '')).get('type') === 'recovery' ||
    new URLSearchParams(location.search).get('type') === 'recovery' ||
    new URLSearchParams(location.hash.replace(/^#/, '')).get('type') === 'invite' ||
    new URLSearchParams(location.search).get('type') === 'invite';
  const normalisedPathname = location.pathname.replace(/\/+$/, '') || '/';
  const isKioskRoute = location.pathname.startsWith('/kiosk');

  if (normalisedPathname === '/scholarship') {
    return <Suspense fallback={<PageLoader />}><ScholarshipPage /></Suspense>;
  }

  if (normalisedPathname === '/declaration-sign') {
    return (
      <PageLoadGate routeKey="declaration-sign">
        <Suspense fallback={<PageLoader />}>
          <DeclarationSigningPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/lesson-acknowledgement' || normalisedPathname === '/review-acknowledgement' || normalisedPathname === '/instructor-acknowledgement') {
    return (
      <PageLoadGate routeKey="lesson-acknowledgement">
        <Suspense fallback={<PageLoader />}>
          <LessonAcknowledgementPage reviewMode={normalisedPathname !== '/lesson-acknowledgement'} instructorMode={normalisedPathname === '/instructor-acknowledgement'} />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/join') {
    if (user) return <Navigate to="/membership-join" replace />;
    return (
      <PageLoadGate routeKey="portal-account-signup">
        <Suspense fallback={<PageLoader />}>
          <MembershipJoinPage intent="portal" />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/membership-join') {
    return (
      <PageLoadGate routeKey="membership-join">
        <Suspense fallback={<PageLoader />}>
          <MembershipJoinPage intent={user ? "membership" : "portal"} />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/privacy') {
    return (
      <PageLoadGate routeKey="privacy">
        <Suspense fallback={<PageLoader />}>
          <PrivacyNoticePage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/accept-invitation') {
    return (
      <PageLoadGate routeKey="accept-invitation">
        <Suspense fallback={<PageLoader />}>
          <AcceptInvitationPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (isPasswordRecovery) {
    return (
      <PageLoadGate routeKey="reset-password">
        <Suspense fallback={<PageLoader />}>
          <ResetPasswordPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/trial-flight-voucher') {
    return (
      <PageLoadGate routeKey="trial-flight-voucher">
        <Suspense fallback={<PageLoader />}>
          <TrialVoucherRedeemPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/calendar-booking') {
    return (
      <PageLoadGate routeKey="calendar-booking">
        <Suspense fallback={<PageLoader />}>
          <CalendarBookingPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/trial-flight-gift-vouchers') {
    if (!isLoading && user?.portalAccessScope === 'trial_voucher') {
      return <Navigate to="/trial-flight-voucher" replace />;
    }

    return (
      <PageLoadGate routeKey="trial-flight-gift-vouchers">
        <Suspense fallback={<PageLoader />}>
          <TrialVoucherSalesPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (normalisedPathname === '/duty-clock') {
    return (
      <PageLoadGate routeKey="duty-clock-download">
        <Suspense fallback={<PageLoader />}>
          <DutyClockDownloadPage />
        </Suspense>
      </PageLoadGate>
    );
  }

  if (isLoading) {
    return <PortalBootScreen message="Checking your secure session" detail="Connecting to Bendigo Flying Club..." />;
  }

  if (user?.portalAccessScope === 'trial_voucher' && normalisedPathname !== '/trial-flight-voucher') {
    return <Navigate to={`/trial-flight-voucher${location.search || ''}`} replace />;
  }

  if (isKioskRoute) {
    return (
      <AppErrorBoundary key="kiosk">
        <KioskRoute
          user={user}
          showBookingForm={showBookingForm}
          setShowBookingForm={setShowBookingForm}
          editingBooking={editingBooking}
          setEditingBooking={setEditingBooking}
          bookingFormData={bookingFormData}
          setBookingFormData={setBookingFormData}
        />
      </AppErrorBoundary>
    );
  }

  if (user && localStorage.getItem(KIOSK_SESSION_KEY)) {
    const userRoles = user.roles && user.roles.length > 0 ? user.roles : [user.role];
    if (userRoles.includes('admin')) {
      return <Navigate to="/kiosk" replace />;
    }
    localStorage.removeItem(KIOSK_SESSION_KEY);
  }

  if (normalisedPathname === '/welcome') return <Suspense fallback={<PageLoader />}><MemberWelcomePage /></Suspense>;

  if (normalisedPathname !== '/' && getViewForPath(normalisedPathname) === 'dashboard') {
    return <PortalRouteMessage title="Page not found" detail="Check the link or open the portal to find the page you need." />;
  }

  if (!user) {
    return <LoginForm />;
  }

  return (
    <MfaGate>
      <AuthenticatedApp
        user={user}
        showBookingForm={showBookingForm}
        setShowBookingForm={setShowBookingForm}
        showTrainingRecordForm={showTrainingRecordForm}
        setShowTrainingRecordForm={setShowTrainingRecordForm}
        editingBooking={editingBooking}
        setEditingBooking={setEditingBooking}
        selectedBookingForRecord={selectedBookingForRecord}
        setSelectedBookingForRecord={setSelectedBookingForRecord}
        bookingFormData={bookingFormData}
        setBookingFormData={setBookingFormData}
      />
    </MfaGate>
  );
};

const KioskRoute: React.FC<{
  user: any;
  showBookingForm: boolean;
  setShowBookingForm: (show: boolean) => void;
  editingBooking: Booking | null;
  setEditingBooking: (booking: Booking | null) => void;
  bookingFormData: any;
  setBookingFormData: (data: any) => void;
}> = (props) => {
  const sessionGrant = localStorage.getItem(KIOSK_SESSION_KEY) || '';
  const [validationState, setValidationState] = React.useState<'missing' | 'checking' | 'valid' | 'error'>(
    props.user && sessionGrant ? 'checking' : 'missing',
  );
  const [validationError, setValidationError] = React.useState('');
  const [retryCount, setRetryCount] = React.useState(0);

  React.useEffect(() => {
    if (!props.user?.id || !sessionGrant) {
      setValidationState('missing');
      return undefined;
    }

    let disposed = false;
    const validate = async () => {
      try {
        const { data, error } = await supabase.functions.invoke('kiosk-access', {
          body: { action: 'validate-session', sessionGrant },
        });
        if (error) {
          const message = await getSupabaseFunctionErrorMessage(error, 'The kiosk session could not be checked');
          if (/expired|not valid|no longer active|rotated|disabled/i.test(message)) {
            localStorage.removeItem(KIOSK_SESSION_KEY);
            if (!disposed) setValidationState('missing');
            return;
          }
          throw new Error(message);
        }
        if (!data?.valid || data.userId !== props.user.id) {
          localStorage.removeItem(KIOSK_SESSION_KEY);
          if (!disposed) setValidationState('missing');
          return;
        }
        if (!disposed) {
          setValidationError('');
          setValidationState('valid');
        }
      } catch (error) {
        if (!disposed) {
          setValidationError(error instanceof Error ? error.message : 'The kiosk session could not be checked');
          setValidationState('error');
        }
      }
    };

    setValidationState('checking');
    void validate();
    const validationInterval = window.setInterval(() => void validate(), 5 * 60 * 1000);
    return () => {
      disposed = true;
      window.clearInterval(validationInterval);
    };
  }, [props.user?.id, retryCount, sessionGrant]);

  if (!props.user || validationState === 'missing') {
    return <KioskLoginForm sessionKey={KIOSK_SESSION_KEY} />;
  }

  if (validationState === 'checking') {
    return <PortalBootScreen message="Checking kiosk access" detail="Confirming this device's kiosk session…" />;
  }

  if (validationState === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 dark:bg-[#0f1117]">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-xl dark:border-red-900/70 dark:bg-[#171a21]">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Kiosk access could not be checked</h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{validationError}</p>
          <button
            type="button"
            onClick={() => setRetryCount((value) => value + 1)}
            className="mt-5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return <KioskAuthenticatedRoute {...props} user={props.user} />;
};

const KioskAuthenticatedRoute: React.FC<{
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
  const { bookings, loading: bookingsLoading, error: bookingsError, confirmRecurringInstructorAvailability, addBooking, finaliseRecurringBookingSeries, updateRecurringBookingSeries, updateBooking, deleteBooking, deleteRecurringBookingSeries, restoreBooking, approveBooking, refetch: refetchBookings } = useBookings(true, { includeCalendarNames: true, listenForTableChanges: false });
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

  const handleBookingSubmit = async (bookingData: any) => {
    const startTime = new Date(`${bookingData.date}T${bookingData.startTime}:00`);
    const endTime = new Date(`${bookingData.endDate}T${bookingData.endTime}:00`);
    const bookingKind: 'ground' | 'flight' = bookingData.bookingKind === 'ground' || !bookingData.aircraftId ? 'ground' : 'flight';

    if (editingBooking) {
        const bookingUpdates = {
          studentId: bookingData.studentId,
          instructorId: bookingData.instructorId || '',
          aircraftId: bookingKind === 'ground' ? '' : bookingData.aircraftId,
          medicalOperation: bookingData.medicalOperation,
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
        if (bookingData.recurringEditScope === 'future' && editingBooking.recurrenceSeriesId) {
          await updateRecurringBookingSeries(editingBooking.id, bookingUpdates);
        } else {
          await updateBooking(editingBooking.id, bookingUpdates);
        }
    } else {
      const recurrence = bookingData.recurrence;
      const occurrenceStarts = buildRecurringStartTimes(startTime, recurrence, recurrence?.enabled ? await loadRecurrenceLimit() : 12);
      const occurrenceCount = occurrenceStarts.length;
      const durationMs = endTime.getTime() - startTime.getTime();
      checkClass2DualBookingDates(bookingData.medicalOperation, occurrenceStarts, durationMs);
      await checkAutomaticClass2Series(bookingData, occurrenceStarts, durationMs);
      const recurrenceSeriesId = occurrenceCount > 1 ? crypto.randomUUID() : undefined;
      const acceptedBusyPeriods = recurrenceSeriesId
        ? await confirmRecurringInstructorAvailability(bookingData.instructorId, occurrenceStarts, durationMs)
        : undefined;

      for (const [occurrenceIndex, occurrenceStart] of occurrenceStarts.entries()) {
        const occurrenceEnd = new Date(occurrenceStart.getTime() + durationMs);
          await addBooking({
            studentId: bookingData.studentId,
            instructorId: bookingData.instructorId || undefined,
            aircraftId: bookingKind === 'ground' ? undefined : bookingData.aircraftId,
          medicalOperation: bookingData.medicalOperation,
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
        <Suspense fallback={null}>
          <BookingForm
            isOpen={showBookingForm}
            onClose={() => {
              setShowBookingForm(false);
              setBookingFormData({});
              setEditingBooking(null);
            }}
            prefilledData={bookingFormData}
            onSubmit={handleBookingSubmit}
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
  const { bookings, loading: bookingsLoading, error: bookingsError, confirmRecurringInstructorAvailability, addBooking, finaliseRecurringBookingSeries, updateRecurringBookingSeries, updateBooking, deleteBooking, deleteRecurringBookingSeries, restoreBooking, approveBooking, refetch: refetchBookings } = useBookings(bookingsEnabled, { listenForTableChanges: activeView !== 'calendar' });
  const { settings: portalSettings, loading: portalSettingsLoading } = usePortalUxSettings();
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

  const handleBookingSubmit = async (bookingData: any) => {
    try {
      // Parse as local time by appending seconds — avoids UTC date-shift
      const startTime = new Date(`${bookingData.date}T${bookingData.startTime}:00`);
      const endTime = new Date(`${bookingData.endDate}T${bookingData.endTime}:00`);
      const bookingKind: 'ground' | 'flight' = bookingData.bookingKind === 'ground' || !bookingData.aircraftId ? 'ground' : 'flight';

      if (editingBooking) {
        const bookingUpdates = {
          studentId: bookingData.studentId,
          instructorId: bookingData.instructorId || '',
          aircraftId: bookingKind === 'ground' ? '' : bookingData.aircraftId,
          medicalOperation: bookingData.medicalOperation,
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
        if (bookingData.recurringEditScope === 'future' && editingBooking.recurrenceSeriesId) {
          await updateRecurringBookingSeries(editingBooking.id, bookingUpdates);
        } else {
          await updateBooking(editingBooking.id, bookingUpdates);
        }
    } else {
      const recurrence = bookingData.recurrence;
      const occurrenceStarts = buildRecurringStartTimes(startTime, recurrence, recurrence?.enabled ? await loadRecurrenceLimit() : 12);
      const occurrenceCount = occurrenceStarts.length;
      const durationMs = endTime.getTime() - startTime.getTime();
      checkClass2DualBookingDates(bookingData.medicalOperation, occurrenceStarts, durationMs);
      await checkAutomaticClass2Series(bookingData, occurrenceStarts, durationMs);
      const recurrenceSeriesId = occurrenceCount > 1 ? crypto.randomUUID() : undefined;
      const acceptedBusyPeriods = recurrenceSeriesId
        ? await confirmRecurringInstructorAvailability(bookingData.instructorId, occurrenceStarts, durationMs)
        : undefined;

      for (const [occurrenceIndex, occurrenceStart] of occurrenceStarts.entries()) {
        const occurrenceEnd = new Date(occurrenceStart.getTime() + durationMs);
          await addBooking({
            studentId: bookingData.studentId,
            instructorId: bookingData.instructorId || undefined,
            aircraftId: bookingKind === 'ground' ? undefined : bookingData.aircraftId,
          medicalOperation: bookingData.medicalOperation,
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
        return <BillingDashboard mode="own" />;
      case 'financial-dashboard':
        return <BillingDashboard mode="financial" />;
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
      <Route path="/accept-invitation" element={<Suspense fallback={<PageLoader />}><AcceptInvitationPage /></Suspense>} />
      <Route path="/reset-password" element={<Suspense fallback={<PageLoader />}><ResetPasswordPage /></Suspense>} />
      <Route path="/trial-flight-voucher" element={<Suspense fallback={<PageLoader />}><TrialVoucherRedeemPage /></Suspense>} />
      <Route path="/trial-flight-gift-vouchers" element={<Suspense fallback={<PageLoader />}><TrialVoucherSalesPage /></Suspense>} />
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
              <Suspense fallback={null}>
                <BookingForm
                  isOpen={showBookingForm}
                  onClose={() => {
                    setShowBookingForm(false);
                    setBookingFormData({});
                    setEditingBooking(null);
                  }}
                  prefilledData={bookingFormData}
                  onSubmit={handleBookingSubmit}
                  booking={editingBooking}
                  isEdit={!!editingBooking}
                />
              </Suspense>
            )}
            
            {showTrainingRecordForm && (
              <Suspense fallback={null}>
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

const viewPathMap: Record<string, string> = {
  dashboard: '/',
  calendar: '/calendar',
  students: '/students',
  aircraft: '/aircraft',
  duty: '/duty',
  membership: '/membership',
  maintenance: '/maintenance',
  training: '/training',
  'learning-centre': '/learning-centre',
  'pilot-file': '/pilot-file',
  documents: '/documents',
  'outstanding-records': '/training/outstanding-records',
  billing: '/billing',
  'financial-dashboard': '/financial-dashboard',
  'gift-vouchers': '/gift-vouchers',
  'scholarship-admin': '/scholarship-admin',
  reports: '/reports',
  safety: '/safety',
  profile: '/profile',
  mylogbook: '/my-logbook',
  settings: '/settings'
};

const pathViewMap: Record<string, string> = Object.entries(viewPathMap).reduce(
  (acc, [view, path]) => ({ ...acc, [path]: view }),
  {} as Record<string, string>
);

const getPathForView = (view: string) => viewPathMap[view] || '/';

const getViewForPath = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (pathViewMap[path]) return pathViewMap[path];
  if (pathname.startsWith('/bookings')) return 'calendar';
  if (pathname.startsWith('/students')) return 'students';
  if (pathname.startsWith('/aircraft')) return 'aircraft';
  if (pathname.startsWith('/training/outstanding-records')) return 'outstanding-records';
  if (pathname.startsWith('/training')) return 'training';
  if (pathname.startsWith('/learning-centre')) return 'learning-centre';
  if (pathname.startsWith('/pilot-file')) return 'pilot-file';
  if (pathname.startsWith('/documents')) return 'documents';
  if (pathname.startsWith('/gift-vouchers')) return 'gift-vouchers';
  return 'dashboard';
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

function App() {
  const basename = import.meta.env.BASE_URL === '/' ? undefined : import.meta.env.BASE_URL;
  return (
    <Router basename={basename}>
      <AuthProvider>
        <FinancialProviderProvider>
          <TrainingModulesProvider>
            <AppContent />
            <AppNotifications />
            <InstructorSetupDialog />
            <Toaster
              position="top-right"
              toastOptions={{
                duration: 4000,
                style: {
                  background: '#fff',
                  color: '#374151',
                  boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                },
              }}
            />
          </TrainingModulesProvider>
        </FinancialProviderProvider>
      </AuthProvider>
    </Router>
  );
}

export default App;
