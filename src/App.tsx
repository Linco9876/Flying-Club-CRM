import React, { Suspense, useState } from 'react';
import { BrowserRouter as Router, Navigate, useLocation } from 'react-router-dom';
import { Toaster, ToastBar } from 'react-hot-toast';
import { portalMessage } from './utils/portalMessage';
import { AuthProvider, useAuth } from './context/AuthContext';
import { FinancialProviderProvider } from './context/FinancialProviderContext';
import { PageLoadGate } from './context/PageLoadContext';
import { AppErrorBoundary } from './components/Layout/AppErrorBoundary';
import { PortalRouteMessage } from './components/Layout/PortalRouteMessage';
import { PortalBootScreen } from './components/Layout/PortalSectionLoader';
import { PortalPageFallback as PageLoader } from './components/Layout/PortalPageFallback';
import { lazyWithRecovery as lazy } from './lib/lazyWithRecovery';
import { getViewForPath, KIOSK_SESSION_KEY } from './utils/portalRoutes';
import { supabase } from './lib/supabase';
import { getSupabaseFunctionErrorMessage } from './lib/supabaseFunctionErrors';
import type { Booking } from './types';

const MemberWelcomePage = lazy(() => import('./components/Auth/MemberWelcomePage').then(module => ({ default: module.MemberWelcomePage })));
const ResetPasswordPage = lazy(() => import('./components/Auth/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })));
const AcceptInvitationPage = lazy(() => import('./components/Auth/AcceptInvitationPage').then(module => ({ default: module.AcceptInvitationPage })));
const MembershipJoinPage = lazy(() => import('./components/Auth/MembershipJoinPage').then(module => ({ default: module.MembershipJoinPage })));
const PrivacyNoticePage = lazy(() => import('./components/Legal/PrivacyNoticePage'));
const DutyClockDownloadPage = lazy(() => import('./components/Duty/DutyClockDownloadPage').then(module => ({ default: module.DutyClockDownloadPage })));
const DeclarationSigningPage = lazy(() => import('./components/Training/DeclarationSigningPage').then(module => ({ default: module.DeclarationSigningPage })));
const LessonAcknowledgementPage = lazy(() => import('./components/Training/LessonAcknowledgementPage').then(module => ({ default: module.LessonAcknowledgementPage })));
const TrialVoucherRedeemPage = lazy(() => import('./components/Vouchers/TrialVoucherRedeemPage').then(module => ({ default: module.TrialVoucherRedeemPage })));
const TrialVoucherSalesPage = lazy(() => import('./components/Vouchers/TrialVoucherSalesPage').then(module => ({ default: module.TrialVoucherSalesPage })));
const CalendarBookingPage = lazy(() => import('./components/Calendar/CalendarBookingPage').then(module => ({ default: module.CalendarBookingPage })));
const RenewalPage = lazy(() => import('./components/Membership/RenewalPage'));
const ScholarshipPage = lazy(() => import('./components/Scholarship/ScholarshipPage'));
const LoginForm = lazy(() => import('./components/Auth/LoginForm').then(module => ({ default: module.LoginForm })));
const KioskLoginForm = lazy(() => import('./components/Kiosk/KioskLoginForm').then(module => ({ default: module.KioskLoginForm })));
const AuthenticatedPortal = lazy(() => import('./AuthenticatedPortal').then(module => ({ default: module.AuthenticatedPortal })));
const KioskAuthenticatedRoute = lazy(() => import('./AuthenticatedPortal').then(module => ({ default: module.KioskAuthenticatedRoute })));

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

  if (normalisedPathname === '/visitor-flight-payment') {
    const outcome = new URLSearchParams(location.search).get('checkout');
    return <PortalRouteMessage title="Visitor flight payment" detail={outcome === 'complete'
      ? 'Check your email for the Stripe receipt. The club will confirm the payment against your flight invoice.'
      : 'You can reopen the payment link in your email or contact the club for help.'} />;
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
    return <PortalBootScreen message="Checking your session" />;
  }

  if (user?.portalAccessScope === 'trial_voucher' && normalisedPathname !== '/trial-flight-voucher') {
    return <Navigate to={`/trial-flight-voucher${location.search || ''}`} replace />;
  }

  if (isKioskRoute) {
    return (
      <AppErrorBoundary key="kiosk">
        <Suspense fallback={<PortalBootScreen message="Opening the kiosk" />}>
          <KioskRoute
            user={user}
            showBookingForm={showBookingForm}
            setShowBookingForm={setShowBookingForm}
            editingBooking={editingBooking}
            setEditingBooking={setEditingBooking}
            bookingFormData={bookingFormData}
            setBookingFormData={setBookingFormData}
          />
        </Suspense>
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
    return <Suspense fallback={<PortalBootScreen message="Opening sign-in" />}><LoginForm /></Suspense>;
  }

  if (normalisedPathname === '/membership' && new URLSearchParams(location.search).has('renewal')) {
    return <Suspense fallback={<PageLoader />}><RenewalPage key={user.id + location.search} /></Suspense>;
  }

  return (
    <Suspense fallback={<PortalBootScreen message="Opening your portal" />}>
      <AuthenticatedPortal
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
    </Suspense>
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
    return <PortalBootScreen message="Checking kiosk access" />;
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

function App() {
  const basename = import.meta.env.BASE_URL === '/' ? undefined : import.meta.env.BASE_URL;
  return (
    <Router basename={basename}>
      <AuthProvider>
        <FinancialProviderProvider>
          <AppContent />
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
          >
            {notification => {
              if (notification.type !== 'error' || typeof notification.message !== 'string') {
                return <ToastBar toast={notification} />;
              }
              const message = portalMessage(notification.message, 'Something went wrong. Refresh and try again or contact support.');
              return <ToastBar toast={{ ...notification, message }} />;
            }}
          </Toaster>
        </FinancialProviderProvider>
      </AuthProvider>
    </Router>
  );
}

export default App;
