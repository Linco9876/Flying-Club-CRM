import { levyCharge, type AircraftLevy } from '../../utils/aircraftLevies';
import { useKeyboardDialog } from '../../hooks/useKeyboardDialog';
import { createStripeTopupCheckout } from '../../lib/stripeTopupCheckout';
import { toLocalDateTimeInputValue, localDateTimeInputToIso, validDateTimeRange } from '../../utils/logDateTime';
import { isPrivateAircraft, normaliseAircraftRegistration, privateAircraftValidationError } from '../../utils/privateAircraft';
import { SearchableSelect } from '../common/SearchableSelect';
import { BookingHistoryButton } from './BookingHistoryButton';
import { FinancialStatusRetry } from '../common/FinancialStatusRetry';
import { FlightLogPaymentDetails } from '../Billing/FlightLogPaymentDetails';
import { usesManualInvoiceReview } from '../../utils/flightInvoiceReviewDate';
import React, { useState, useEffect, useId, useRef } from 'react';
import { AlertTriangle, X, Lock, Copy, ExternalLink, Mail, QrCode, Loader2, Users, Split } from 'lucide-react';
import { CreateFlightLogData, FlightPaymentLinkResult, useFlightLogs } from '../../hooks/useFlightLogs';
import { useFlightLogSettings } from '../../hooks/useFlightLogSettings';
import { useBillingSettings } from '../../hooks/useBillingSettings';
import { useAircraftRates } from '../../hooks/useAircraftRates';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';
import { calculateFlightCost, isPrepaidPaymentMethod, isVoucherPaymentMethod } from '../../utils/billing';
import { FlightChargeSplitEditor } from './FlightChargeSplitEditor';
import { SharedFlightChargeEditor } from './SharedFlightChargeEditor';
import { sharedFlightAmounts, type SharedFlightChargeDraft } from '../../utils/sharedFlightCharge';
import { initialFlightChargeSplit, priceFlightChargeSplit, type FlightChargeSplit } from '../../utils/flightChargeSplit';
import { TachOverlapWarningModal } from './TachOverlapWarningModal';
import { fetchUserPrepaidLedgerBalance } from '../../lib/prepaidLedger';
import { useBookingParticipantNames } from '../../hooks/useBookingParticipantNames';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { useLatestEffect } from '../../hooks/useLatestEffect';
import { StripeTestModeBanner } from '../Billing/StripeTestModeBanner';
import { useFinancialProviders } from '../../context/financialProviderState';
import { shouldCaptureFlightFinancialDetails } from '../../utils/financialProviderPresentation';
import { isPaymentMethodAvailable, isPaymentTypeAvailable } from '../../utils/paymentMethodAvailability';
import { FLIGHT_LOG_ALREADY_EXISTS_MESSAGE } from '../../utils/flightLogBookingRules';
import { requestBookingCalendarRefresh } from '../../utils/bookingCalendarRefresh';
import {
  defaultFlightTimeAllocation,
  getFlightTimeAllocationLabel,
  updateFlightTimeAllocation,
  validateFlightTimeAllocation,
} from '../../utils/flightTimeAllocation';
import { bookingPurposeNeedsTrainingRecord } from '../../utils/casualContacts';
import type { Aircraft, BookingPurpose, User } from '../../types';

interface Booking {
  id: string;
  studentId: string;
  instructorId?: string;
  externalInstructorName?: string;
  aircraftId: string;
  privateAircraftType?: string;
  privateAircraftRegistration?: string;
  startTime: Date | string;
  endTime: Date | string;
  notes?: string;
  flightTypeId?: string;
  paymentType?: string;
  trialFlightVoucherId?: string;
  status?: string;
  isGuestBooking?: boolean;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  bookingPurpose?: BookingPurpose;
  hirerName?: string;
  instructorName?: string;
  supervisionRequired?: boolean;
  supervisionStatus?: 'not_required' | 'pending' | 'assigned' | 'acknowledged';
  supervisingInstructorId?: string;
}

function ChargeToolButton({ label, pressed, disabled, disabledReason, onClick, children }: {
  label: string;
  pressed: boolean;
  disabled: boolean;
  disabledReason?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const tooltipId = useId();
  return (
    <span className="group relative inline-flex">
      <button type="button" aria-label={label} aria-pressed={pressed} aria-disabled={disabled}
        aria-describedby={disabledReason ? tooltipId : undefined} onClick={disabled ? undefined : onClick}
        className={`peer grid size-14 shrink-0 place-items-center rounded-lg border outline-none sm:size-11 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-45 ${pressed
          ? 'border-blue-300 bg-blue-100 text-blue-800 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'}`}>
        {children}
      </button>
      <span id={tooltipId} role="tooltip" className="pointer-events-none absolute bottom-full left-0 z-20 mb-2 hidden w-max max-w-44 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs leading-4 text-white shadow-md group-hover:block peer-focus-visible:block dark:bg-slate-100 dark:text-slate-900">
        {disabledReason || label}
      </span>
    </span>
  );
}

interface FlightLogModalProps {
  booking: Booking;
  onClose: () => void;
  onSuccess: () => void;
  aircraft?: Aircraft;
  users: User[];
  onApproveBooking?: (bookingId: string) => Promise<void> | void;
  mode?: 'create' | 'edit';
  flightLogId?: string;
  isKioskMode?: boolean;
}

const generateQrDataUrl = async (checkoutUrl: string) => {
  const qrCodeModule = await import('qrcode');
  const qrCode = qrCodeModule.default ?? qrCodeModule;

  return qrCode.toDataURL(checkoutUrl, {
    margin: 1,
    width: 256,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
};

export const FlightLogModal: React.FC<FlightLogModalProps> = ({
  booking,
  onClose,
  onSuccess,
  aircraft,
  users,
  onApproveBooking,
  mode = 'create',
  flightLogId,
  isKioskMode = false,
}) => {
  const keyboardDialog = useKeyboardDialog();
  const { createFlightLog, updateFlightLog, checkTachOverlap } = useFlightLogs(undefined, { loadList: false, loadFinancialProviders: false });
  const { user: currentUser } = useAuth();
  const [chargeSplit, setChargeSplit] = useState<FlightChargeSplit | null>(null);
  const [sharedCharge, setSharedCharge] = useState<SharedFlightChargeDraft | null>(null);
  const chargeDetailsRef = useRef<HTMLDivElement>(null);
  const chargeDetailsOpen = Boolean(sharedCharge || chargeSplit);
  useEffect(() => {
    if (!chargeDetailsOpen) return;
    chargeDetailsRef.current?.focus({ preventScroll: true });
    chargeDetailsRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [chargeDetailsOpen]);
  const [savedSharedCharge, setSavedSharedCharge] = useState(false);
  const [editRecordReady, setEditRecordReady] = useState(mode !== 'edit');
  const [savedPaymentFlight, setSavedPaymentFlight] = useState<{ id: string; startTime: string; studentId: string }>();
  const {
    effectiveSettings: settings,
    error: flightLogSettingsError,
  } = useFlightLogSettings(booking.aircraftId);
  const {
    capabilities: financialProviders,
    loading: financialProvidersLoading,
    error: financialProvidersError,
  } = useFinancialProviders();
  const isVoucherBooking = !!booking.trialFlightVoucherId || isVoucherPaymentMethod(booking.paymentType);
  const bookingStart = booking.startTime instanceof Date ? booking.startTime.toISOString() : booking.startTime;
  const manualInvoiceReview = !isVoucherBooking && usesManualInvoiceReview(savedPaymentFlight?.startTime ?? bookingStart);
  const captureAvailable = shouldCaptureFlightFinancialDetails(financialProviders);
  const financialCaptureEnabled = !manualInvoiceReview && captureAvailable;
  const splitChargesAvailable = mode === 'create' && captureAvailable && !isVoucherBooking;
  const canRecordSplit = splitChargesAvailable && !sharedCharge;
  const suggestInvoiceRate = mode === 'create' && !sharedCharge && !chargeSplit &&
    manualInvoiceReview && financialProviders.xero.accountingAvailable;
  const priceFlight = financialCaptureEnabled || Boolean(sharedCharge || chargeSplit) || suggestInvoiceRate;
  const loadPricing = priceFlight && !isVoucherBooking && !savedSharedCharge && editRecordReady;
  const {
    flightTypes,
    paymentMethods,
    loading: billingSettingsLoading,
    error: billingSettingsError,
  } = useBillingSettings({ enabled: loadPricing, flightTypesOnly: suggestInvoiceRate && !canRecordSplit });
  const { rates: aircraftRates, error: aircraftRatesError, loading: aircraftRatesLoading } = useAircraftRates(booking.aircraftId, loadPricing);
  const pricingLoading = loadPricing && (billingSettingsLoading || aircraftRatesLoading);
  const pricingError = loadPricing ? billingSettingsError || aircraftRatesError : null;
  const { pilotName, instructorName } = useBookingParticipantNames(booking, users, isKioskMode);
  // This copy only controls choices in the flight form, never payment API permissions.
  const flightPaymentCapabilities = { ...financialProviders, billingActionsEnabled: financialProviders.billingActionsEnabled === true || financialProviders.flightInvoicingEnabled === true };
  const [usePaygCredit, setUsePaygCredit] = useState(false);
  const [invoiceDelivery, setInvoiceDelivery] = useState<'xero_email' | 'stripe_link'>('xero_email');
  const [showTopupDetails, setShowTopupDetails] = useState(false);
  const canRequestStripeLink = financialProviders.stripe.connected &&
    financialProviders.stripe.mode === 'live' && !booking.isGuestBooking
    && financialProviders.flightInvoicePolicy?.deliveryEnabled !== false
    && financialProviders.flightInvoicePolicy?.stripeDeliveryConfigured !== false;
  const [savedBilling, setSavedBilling] = useState<{ flight_billing_choice?: CreateFlightLogData["flight_billing_choice"]; declared_topup?: CreateFlightLogData["declared_topup"] }>({});
  const [topupDeclaration, setTopupDeclaration] = useState({ amount: '', method: 'Clubhouse EFTPOS', reference: '', paidOn: new Date().toLocaleDateString('en-CA') });


  const isPrivateFlight = isPrivateAircraft(booking.aircraftId);
  const currentTach = isPrivateFlight ? 0 : aircraft?.totalHours || 0;

  const startTimeValue = booking.startTime instanceof Date
    ? booking.startTime.getTime()
    : Date.parse(booking.startTime);
  const startTime = new Date(startTimeValue);
  const startTimeIso = Number.isFinite(startTimeValue) ? startTime.toISOString() : '';
  const endTime = booking.endTime instanceof Date ? booking.endTime : new Date(booking.endTime);
  const isDualFlight = Boolean(booking.instructorId || booking.externalInstructorName);
  const voucherPaymentType = 'Gift Voucher';
  const defaultFlightTypeId = isVoucherBooking ? '' : (booking.flightTypeId || '');
  const currentRoles = currentUser?.roles?.length ? currentUser.roles : [currentUser?.role];
  const canShareCharge = mode === 'create' && !isKioskMode && !isVoucherBooking && !booking.isGuestBooking
    && Boolean(booking.studentId) && currentRoles.some(role => role === 'admin' || role === 'instructor' || role === 'senior_instructor');
  const secondPayers = canShareCharge ? users.filter(member =>
    member.id !== booking.studentId && member.isActive !== false && member.portalAccessScope === 'full') : [];
  const hobbsStartEnabled = settings.some(setting => setting.field_name === 'hobbs_start' && setting.is_enabled);
  const tachStartEnabled = settings.some(setting => setting.field_name === 'start_tach' && setting.is_enabled);
  const fieldClass = 'min-h-14 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-slate-900 sm:min-h-11 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';
  const labelClass = 'mb-1 block text-sm font-medium text-gray-700 dark:text-slate-300';

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [tachAutoFilled, setTachAutoFilled] = useState(false);
  const [hobbsAutoFilled, setHobbsAutoFilled] = useState(false);
  const [savedLevies, setSavedLevies] = useState<AircraftLevy[]>([]);
  const [savedPrivateRate, setSavedPrivateRate] = useState<typeof aircraftRates[number] | null>(null);
  const [loadedFlightLogId, setLoadedFlightLogId] = useState<string>(flightLogId || '');
  const [showOverlapWarning, setShowOverlapWarning] = useState(false);
  const [adminChargeOverride, setAdminChargeOverride] = useState<number | ''>('');
  const [adminChargeTouched, setAdminChargeTouched] = useState(false);
  const [overlappingLogs, setOverlappingLogs] = useState<Array<{
    id: string;
    start_tach: number;
    end_tach: number;
    start_time: string;
    end_time: string;
  }>>([]);
  const [pendingLogData, setPendingLogData] = useState<any>(null);
  const [paymentLinkResult, setPaymentLinkResult] = useState<FlightPaymentLinkResult | null>(null);
  const [paymentQrDataUrl, setPaymentQrDataUrl] = useState('');
  const [topUpLinkResult, setTopUpLinkResult] = useState<(FlightPaymentLinkResult & { amount?: number; shortfall?: number }) | null>(null);
  const [topUpQrDataUrl, setTopUpQrDataUrl] = useState('');
  const [topUpLoading, setTopUpLoading] = useState(false);
  const [pendingPrepaidLogData, setPendingPrepaidLogData] = useState<any>(null);
  const [submissionMessage, setSubmissionMessage] = useState('');
  const roundFlightDecimal = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;
  const isPrepaidFlightType = (name?: string | null) => {
    const value = (name || '').toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
    return value === 'pre paid' || value === 'prepaid' || value.includes('pre paid');
  };
  const findPilotAccountPaymentMethod = () =>
    paymentMethods.find(method => isPrepaidPaymentMethod(method.name));

  // Derive the Payment Method from the pre-filled Payment Type.
  const derivePaymentType = (flightTypeId: string) => {
    if (isVoucherBooking) return voucherPaymentType;
    if (!flightTypeId) return '';
    const ft = flightTypes.find(f => f.id === flightTypeId);
    if (!ft) return '';
    if (isPrepaidFlightType(ft.name)) {
      return findPilotAccountPaymentMethod()?.name || 'Pilot Account';
    }
    const rate = aircraftRates.find(r => r.flightTypeId === flightTypeId);
    const free = rate?.chargeType === 'free' || rate?.chargeType === 'not_used';
    if (free) return '';
    if (ft.forcedPaymentMethodId) {
      const pm = paymentMethods.find(p => p.id === ft.forcedPaymentMethodId);
      return pm?.name ?? '';
    }
    if (rate?.defaultPaymentMethodId) {
      const pm = paymentMethods.find(p => p.id === rate.defaultPaymentMethodId);
      return pm?.name ?? '';
    }
    return '';
  };

  const buildDefaultFormData = () => ({
    start_time: startTime.toISOString(),
    end_time: endTime.toISOString(),
    private_aircraft_type: booking.privateAircraftType || '',
    private_aircraft_registration: booking.privateAircraftRegistration || '',
    start_tach: currentTach,
    end_tach: '' as number | '',
    flight_duration: '' as number | '',
    dual_time: 0,
    solo_time: 0,
    takeoffs: undefined as number | undefined,
    landings: undefined as number | undefined,
    comments: '',
    flight_type_id: defaultFlightTypeId,
    payment_type: derivePaymentType(defaultFlightTypeId),
    observations: '',
    hobbs_start: undefined as number | undefined,
    hobbs_end: undefined as number | undefined,
    fuel_start: undefined as number | undefined,
    fuel_end: undefined as number | undefined,
    oil_added: undefined as number | undefined,
    oil_start: undefined as number | undefined,
    oil_end: undefined as number | undefined,
    fuel_added: undefined as number | undefined,
    fuel_type: '',
    aircraft_condition: '',
    maintenance_notes: '',
    passengers: undefined as number | undefined,
  });

  const [formData, setFormData] = useState(buildDefaultFormData);

  const selectedFlightType = flightTypes.find(ft => ft.id === formData.flight_type_id) ?? null;
  const selectedRate = isPrivateFlight && savedPrivateRate?.flightTypeId === formData.flight_type_id
    ? savedPrivateRate
    : aircraftRates.find(r => r.flightTypeId === formData.flight_type_id) ?? null;
  const isFree = selectedRate?.chargeType === 'free' || selectedRate?.chargeType === 'not_used';
  useEffect(() => {
    if (!canRecordSplit || isFree) setChargeSplit(null);
  }, [canRecordSplit, isFree]);
  const isPrepaidSelectedFlightType = isPrepaidFlightType(selectedFlightType?.name);
  const isPaymentForced = isVoucherBooking || isPrepaidSelectedFlightType || (!isFree && !!selectedFlightType?.forcedPaymentMethodId);
  const isAdmin = currentUser?.role === 'admin' || currentUser?.roles?.includes('admin');
  // Each segment needs at least one tenth of an hour at the form's precision.
  const canSplitFlightTime = !savedSharedCharge && Boolean(booking.instructorId) && !isPrivateFlight && roundFlightDecimal(Number(formData.flight_duration)) >= 0.2;
  const flightTimeAllocationLabel = getFlightTimeAllocationLabel({
    dualTime: formData.dual_time,
    soloTime: formData.solo_time,
  });
  const quotedLevies = isVoucherBooking || isFree ? [] : mode === 'edit' ? savedLevies : selectedRate?.levies || [];
  const quotedLevyAmount = levyCharge(quotedLevies, formData.start_time, Number(formData.flight_duration));
  const estimatedCost = calculateFlightCost({
    rate: selectedRate ? {...selectedRate, levies: quotedLevies} : null,
    durationHours: formData.flight_duration === '' ? 0 : formData.flight_duration,
    isDual: isDualFlight,
    externalInstructorName: booking.externalInstructorName,
    legacyLoggedHours: mode === 'edit' && !manualInvoiceReview
      ? { solo: formData.solo_time, dual: formData.dual_time } : undefined,
    passengerCount: formData.passengers,
    startTime: formData.start_time,
    timeZone: sharedCharge || isPrivateFlight || booking.externalInstructorName ? 'Australia/Sydney' : undefined,
  });
  const showAdminChargeOverride = !booking.externalInstructorName && !sharedCharge && !financialProviders.flightInvoicingEnabled && !isPrivateFlight && financialCaptureEnabled && mode === 'create' && isAdmin && !!formData.flight_type_id && formData.flight_duration !== '' && !isVoucherBooking;
  const finalCharge = showAdminChargeOverride && adminChargeOverride !== ''
    ? Number(adminChargeOverride)
    : estimatedCost;
  const payerAmounts = sharedFlightAmounts(finalCharge, sharedCharge?.editedAmount);

  useLatestEffect(() => {
    setIsSubmitting(false);
    setChargeSplit(null);
    setTachAutoFilled(false);
    setHobbsAutoFilled(false);
    setLoadedFlightLogId(flightLogId || '');
    setEditRecordReady(mode !== 'edit');
    setSavedPaymentFlight(undefined);
    setShowOverlapWarning(false);
    setAdminChargeOverride('');
    setAdminChargeTouched(false);
    setOverlappingLogs([]);
    setPendingLogData(null);
    setPaymentLinkResult(null);
    setPaymentQrDataUrl('');
    setTopUpLinkResult(null);
    setTopUpQrDataUrl('');
    setTopUpLoading(false);
    setShowTopupDetails(false);
    setInvoiceDelivery('xero_email');
    setPendingPrepaidLogData(null);
    setSubmissionMessage('');
    setFormData(buildDefaultFormData());
  }, [booking.id, flightLogId, mode]);

  useEffect(() => {
    let cancelled = false;

    const buildQrCode = async () => {
      if (!paymentLinkResult?.checkoutUrl) {
        setPaymentQrDataUrl('');
        return;
      }

      try {
        const dataUrl = await generateQrDataUrl(paymentLinkResult.checkoutUrl);

        if (!cancelled) {
          setPaymentQrDataUrl(dataUrl);
        }
      } catch (error) {
        console.error('Failed to generate QR code:', error);
        if (!cancelled) {
          setPaymentQrDataUrl('');
        }
      }
    };

    void buildQrCode();
    return () => {
      cancelled = true;
    };
  }, [paymentLinkResult]);

  useEffect(() => {
    let cancelled = false;

    const buildQrCode = async () => {
      if (!topUpLinkResult?.checkoutUrl) {
        setTopUpQrDataUrl('');
        return;
      }

      try {
        const dataUrl = await generateQrDataUrl(topUpLinkResult.checkoutUrl);

        if (!cancelled) {
          setTopUpQrDataUrl(dataUrl);
        }
      } catch (error) {
        console.error('Failed to generate top-up QR code:', error);
        if (!cancelled) {
          setTopUpQrDataUrl('');
        }
      }
    };

    void buildQrCode();
    return () => {
      cancelled = true;
    };
  }, [topUpLinkResult]);

  // Re-derive the Payment Method when billing data loads or the Payment Type changes.
  useLatestEffect(() => {
    if (financialProvidersLoading || financialProvidersError) return;
    if (!priceFlight) {
      if (mode === 'create') {
        setFormData(prev => prev.flight_type_id === '' && prev.payment_type === ''
          ? prev
          : { ...prev, flight_type_id: '', payment_type: '' });
      }
      return;
    }
    if (isVoucherBooking) {
      setFormData(prev => (
        prev.flight_type_id === '' && prev.payment_type === voucherPaymentType
          ? prev
          : { ...prev, flight_type_id: '', payment_type: voucherPaymentType }
      ));
      return;
    }

    if (suggestInvoiceRate || !flightTypes.length || !formData.flight_type_id) return;
    const derived = derivePaymentType(formData.flight_type_id);
    setFormData(prev => ({ ...prev, payment_type: derived }));
  }, [formData.flight_type_id, flightTypes.length, aircraftRates.length, paymentMethods.length, isVoucherBooking, priceFlight, suggestInvoiceRate, financialProvidersLoading, financialProvidersError, mode]);

  useEffect(() => {
    if (!showAdminChargeOverride || adminChargeTouched) return;
    setAdminChargeOverride(Number(estimatedCost.toFixed(2)));
  }, [showAdminChargeOverride, adminChargeTouched, estimatedCost]);

  useLatestEffect(() => {
    if (mode !== 'edit') return;
    const request = new AbortController();

    const loadExistingFlightLog = async () => {
      const query = supabase
        .from('flight_logs')
        .select('*')
        .limit(1)
        .abortSignal(request.signal);

      const { data, error } = flightLogId
        ? await query.eq('id', flightLogId).maybeSingle()
        : await query.eq('booking_id', booking.id).maybeSingle();

      if (request.signal.aborted) return;
      if (error) {
        toast.error('Failed to load flight log');
        return;
      }

      if (!data) {
        toast.error('Flight log could not be found');
        return;
      }

      const defaults = buildDefaultFormData();
      setLoadedFlightLogId(data.id);
      setSavedPaymentFlight({ id: data.id, startTime: data.start_time, studentId: data.student_id });
      setSavedSharedCharge(Boolean(data.has_shared_charge));
      setSavedLevies(data.aircraft_levy_snapshot || []);
      const savedRate = data.private_aircraft_rate_snapshot;
      setSavedPrivateRate(savedRate ? {
        id: savedRate.id, aircraftId: data.aircraft_id, flightTypeId: data.flight_type_id,
        chargeType: savedRate.charge_type, soloRate: Number(savedRate.solo_rate || 0), dualRate: Number(savedRate.dual_rate || 0),
        flatSurcharge: Number(savedRate.flat_surcharge || 0), weekendSurcharge: Number(savedRate.weekend_surcharge || 0),
        defaultPaymentMethodId: savedRate.default_payment_method_id, includedTaxes: Number(savedRate.included_taxes || 0),
      } : null);
      setTachAutoFilled(false);
      setSavedBilling({ flight_billing_choice: data.flight_billing_choice || undefined, declared_topup: data.declared_topup || undefined });
      setUsePaygCredit(data.flight_billing_choice === "payg_credit");
      setFormData({
        ...defaults,
        start_time: data.start_time ?? defaults.start_time,
        end_time: data.end_time ?? defaults.end_time,
        private_aircraft_type: data.private_aircraft_type || defaults.private_aircraft_type,
        private_aircraft_registration: data.private_aircraft_registration || defaults.private_aircraft_registration,
        start_tach: Number(data.start_tach ?? data.tach_start ?? defaults.start_tach),
        end_tach: data.end_tach ?? data.tach_end ?? '',
        flight_duration: data.flight_duration ?? data.duration ?? '',
        dual_time: Number(data.dual_time ?? 0),
        solo_time: Number(data.solo_time ?? 0),
        takeoffs: data.takeoffs ?? undefined,
        landings: data.landings ?? undefined,
        comments: data.comments ?? data.notes ?? '',
        flight_type_id: data.flight_type_id ?? defaults.flight_type_id,
        payment_type: data.payment_type ?? defaults.payment_type,
        observations: data.observations ?? '',
        hobbs_start: data.hobbs_start ?? undefined,
        hobbs_end: data.hobbs_end ?? undefined,
        fuel_start: data.fuel_start ?? undefined,
        fuel_end: data.fuel_end ?? undefined,
        oil_added: data.oil_added ?? undefined,
        oil_start: data.oil_start ?? undefined,
        oil_end: data.oil_end ?? undefined,
        fuel_added: data.fuel_added ?? undefined,
        fuel_type: data.fuel_type ?? '',
        aircraft_condition: data.aircraft_condition ?? '',
        maintenance_notes: data.maintenance_notes ?? '',
        passengers: data.passengers ?? undefined,
      });
      setEditRecordReady(true);
    };

    loadExistingFlightLog();
    return () => request.abort();
  }, [booking.id, flightLogId, mode]);

  useEffect(() => {
    const calculateAutoFilledMeterStarts = async () => {
      if (mode === 'edit') return;
      if (!booking.aircraftId || isPrivateAircraft(booking.aircraftId)) return;
      if (!startTimeIso) return;

      if (!hobbsStartEnabled && !tachStartEnabled) return;

      try {
        const { data: previousLog, error } = await supabase
          .from('flight_logs')
          .select('start_time, end_time, start_tach, end_tach, hobbs_start, hobbs_end')
          .eq('aircraft_id', booking.aircraftId)
          .lte('end_time', startTimeIso)
          .order('end_time', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error || !previousLog) return;

        const nextState: Partial<typeof formData> = {};

        if (tachStartEnabled && previousLog.end_tach != null && previousLog.end_tach !== '') {
          const startTach = parseFloat(previousLog.end_tach);
          if (Number.isFinite(startTach)) {
            nextState.start_tach = startTach;
            setTachAutoFilled(true);
          }
        }

        if (hobbsStartEnabled && previousLog.hobbs_end != null && previousLog.hobbs_end !== '') {
          const startHobbs = parseFloat(previousLog.hobbs_end);
          if (Number.isFinite(startHobbs)) {
            nextState.hobbs_start = startHobbs;
            setHobbsAutoFilled(true);
          }
        }

        if (Object.keys(nextState).length > 0) {
          setFormData(prev => ({
            ...prev,
            ...nextState,
          }));
        }
      } catch (err) {
        console.error('Error calculating log meter start values:', err);
      }
    };
    calculateAutoFilledMeterStarts();
  }, [booking.aircraftId, hobbsStartEnabled, mode, startTimeIso, tachStartEnabled]);

  const handleTachChange = (field: 'start_tach' | 'end_tach', value: string) => {
    const numValue = value === '' ? '' : parseFloat(value);
    const newData = { ...formData, [field]: numValue };

    if (numValue === '' || Number.isNaN(numValue)) {
      if (field === 'end_tach') {
        newData.flight_duration = '';
        newData.dual_time = 0;
        newData.solo_time = 0;
      }
      setFormData(newData);
      return;
    }

    if (field === 'start_tach' && formData.end_tach !== '') {
      const duration = roundFlightDecimal(Math.max(0, formData.end_tach - numValue));
      const allocation = defaultFlightTimeAllocation(duration, isDualFlight);
      newData.flight_duration = duration;
      newData.dual_time = allocation.dualTime;
      newData.solo_time = allocation.soloTime;
    } else if (field === 'end_tach') {
      const duration = roundFlightDecimal(Math.max(0, numValue - formData.start_tach));
      const allocation = defaultFlightTimeAllocation(duration, isDualFlight);
      newData.flight_duration = duration;
      newData.dual_time = allocation.dualTime;
      newData.solo_time = allocation.soloTime;
    }
    setFormData(newData);
  };

  const handleDurationChange = (value: string) => {
    const duration = value === '' ? '' : roundFlightDecimal(parseFloat(value));
    if (duration === '' || Number.isNaN(duration)) {
      setFormData({
        ...formData,
        flight_duration: '',
        dual_time: 0,
        solo_time: 0,
      });
      return;
    }

    const allocation = defaultFlightTimeAllocation(duration, isDualFlight);
    setFormData({
      ...formData,
      flight_duration: duration,
      end_tach: roundFlightDecimal(formData.start_tach + duration),
      dual_time: allocation.dualTime,
      solo_time: allocation.soloTime,
    });
  };

  const handleAllocatedTimeChange = (
    changedField: 'dualTime' | 'soloTime',
    value: string,
  ) => {
    setFormData(current => {
      const duration = current.flight_duration === '' ? 0 : Number(current.flight_duration);
      const allocation = updateFlightTimeAllocation({
        durationHours: duration,
        changedField,
        value: value === '' ? 0 : Number(value),
      });
      return {
        ...current,
        dual_time: allocation.dualTime,
        solo_time: allocation.soloTime,
      };
    });
  };

  const getFieldSetting = (fieldName: string) => settings.find((s) => s.field_name === fieldName);
  const fieldDefaultEnabled: Record<string, boolean> = {
    start_time: true,
    end_time: true,
    start_tach: true,
    end_tach: true,
    flight_duration: true,
    flight_type: true,
    payment_type: true,
    takeoffs_landings: true,
    comments: true,
  };
  const fieldDefaultMandatory: Record<string, boolean> = {
    start_time: true,
    end_time: true,
    start_tach: true,
    end_tach: true,
    flight_duration: true,
    flight_type: true,
    payment_type: true,
  };
  const isFieldEnabled = (fieldName: string) => getFieldSetting(fieldName)?.is_enabled ?? fieldDefaultEnabled[fieldName] ?? false;
  const isFieldMandatory = (fieldName: string) => getFieldSetting(fieldName)?.is_mandatory ?? fieldDefaultMandatory[fieldName] ?? false;
  const isTakeoffsLandingsEnabled = isFieldEnabled('takeoffs_landings') || isFieldEnabled('landings');
  const isTakeoffsLandingsMandatory = isFieldMandatory('takeoffs_landings') || isFieldMandatory('landings');
  const isPaymentSelectorEnabled = financialCaptureEnabled && isFieldEnabled('payment_type');
  const showAirswitchStart = isFieldEnabled('hobbs_start');
  const showAirswitchEnd = isFieldEnabled('hobbs_end');
  const { hobbs_start: airswitchStart, hobbs_end: airswitchEnd } = formData;
  const airswitchHours = airswitchStart != null && airswitchEnd != null && airswitchEnd >= airswitchStart
    ? roundFlightDecimal(airswitchEnd - airswitchStart)
    : null;
  const airswitchOrderError = showAirswitchStart && showAirswitchEnd
    && airswitchStart != null && airswitchEnd != null && airswitchEnd < airswitchStart;
  const enabledNotes = ([
    { name: 'comments', label: 'Comments', placeholder: 'Flight notes or debrief summary' },
    { name: 'observations', label: 'Observations', placeholder: 'Anything worth recording about the flight' },
    { name: 'maintenance_notes', label: 'Maintenance notes', placeholder: 'Aircraft items for maintenance to follow up' },
  ] as const).filter(field => isFieldEnabled(field.name));
  const aircraftReadings = ([
    { name: 'fuel_start', label: 'Fuel before' },
    { name: 'fuel_end', label: 'Fuel after' },
    { name: 'fuel_added', label: 'Fuel added (gallons)' },
    { name: 'oil_start', label: 'Oil before' },
    { name: 'oil_end', label: 'Oil after' },
    { name: 'oil_added', label: 'Oil added (quarts)' },
    { name: 'passengers', label: 'Passengers' },
  ] as const).filter(field => isFieldEnabled(field.name));
  const showAircraftDetails = aircraftReadings.length > 0 || isFieldEnabled('fuel_type') || isFieldEnabled('aircraft_condition');

  const validateForm = (): string | null => {
    const privateError = privateAircraftValidationError({ aircraftId: booking.aircraftId, instructorId: booking.instructorId, privateAircraftType: formData.private_aircraft_type, privateAircraftRegistration: formData.private_aircraft_registration });
    if (privateError) return privateError;
    if (isPrivateFlight && formData.solo_time > 0) return 'Private aircraft instruction must be logged as dual time.';
    if (!isPrivateFlight && formData.end_tach === '') return 'Please enter end tach';
    if (formData.flight_duration === '') return 'Please enter flight duration';
    if (!validDateTimeRange(formData.start_time, formData.end_time)) return 'Enter valid start and end times, with the end after the start';
    if (!isPrivateFlight && formData.start_tach >= Number(formData.end_tach)) return 'End tach must be greater than start tach';
    if (formData.flight_duration <= 0) return 'Flight duration must be positive';
    const allocationError = validateFlightTimeAllocation({
      durationHours: Number(formData.flight_duration),
      dualTime: formData.dual_time,
      soloTime: formData.solo_time,
      hasInstructor: isDualFlight,
    });
    if (allocationError) return allocationError;
    if (!suggestInvoiceRate && priceFlight && isPrivateFlight && (!selectedRate || selectedRate.chargeType === 'not_used')) return 'Select a Payment Type with a configured private aircraft instruction rate.';
    if (!suggestInvoiceRate && priceFlight && !isVoucherBooking && !formData.flight_type_id) return 'Please select a Payment Type';
    if (
      financialCaptureEnabled
      && !sharedCharge && !savedSharedCharge
      && !isVoucherBooking
      && formData.flight_type_id
      && !isPaymentTypeAvailable(
        flightTypes.find(type => type.id === formData.flight_type_id) || {},
        paymentMethods,
        flightPaymentCapabilities,
      )
    ) return isAdmin ? 'The selected Payment Type needs a financial provider that is not connected' : 'Select another payment type';
    if (showAdminChargeOverride && adminChargeOverride !== '' && (!Number.isFinite(adminChargeOverride) || adminChargeOverride < 0)) return 'Flight charge cannot be negative';
    if (chargeSplit) {
      try { priceFlightChargeSplit(chargeSplit, Number(formData.flight_duration), finalCharge); }
      catch (error) { return (error as Error).message; }
    }
    if (sharedCharge) {
      if (!secondPayers.some(payer => payer.id === sharedCharge.payerId)) return 'Select an active second payer.';
      if (payerAmounts.secondCents === null) return 'Enter a valid amount for each flight payer.';
    }
    if (!chargeSplit && !sharedCharge && !savedSharedCharge && financialCaptureEnabled && !isFree && isPaymentSelectorEnabled && isFieldMandatory('payment_type') && !formData.payment_type) return 'Please select a Payment Method';
    if (
      financialCaptureEnabled
      && formData.payment_type
      && !chargeSplit && !sharedCharge && !savedSharedCharge
      && !isVoucherBooking
      && !paymentMethods.some(method =>
        method.name === formData.payment_type && isPaymentMethodAvailable(method, flightPaymentCapabilities)
      )
    ) return 'Select another payment method';
    if (isTakeoffsLandingsMandatory && (formData.takeoffs === undefined || formData.landings === undefined)) return 'Please enter takeoffs and landings';
    if (isFieldMandatory('comments') && !formData.comments.trim()) return 'Please enter debrief comments';
    if (isFieldMandatory('observations') && !formData.observations.trim()) return 'Please enter observations';
    if (isFieldMandatory('hobbs_start') && formData.hobbs_start === undefined) return 'Please enter the Airswitch start reading';
    if (isFieldMandatory('hobbs_end') && formData.hobbs_end === undefined) return 'Please enter the Airswitch end reading';
    if (formData.hobbs_start !== undefined && formData.hobbs_end !== undefined && formData.hobbs_end < formData.hobbs_start) return 'The Airswitch end reading must be at least the start reading';
    if (isFieldMandatory('fuel_start') && formData.fuel_start === undefined) return 'Please enter fuel before flight';
    if (isFieldMandatory('fuel_end') && formData.fuel_end === undefined) return 'Please enter fuel after flight';
    if (isFieldMandatory('oil_added') && formData.oil_added === undefined) return 'Please enter oil added';
    if (isFieldMandatory('oil_start') && formData.oil_start === undefined) return 'Please enter oil before flight';
    if (isFieldMandatory('oil_end') && formData.oil_end === undefined) return 'Please enter oil after flight';
    if (isFieldMandatory('fuel_added') && formData.fuel_added === undefined) return 'Please enter fuel added';
    if (isFieldMandatory('fuel_type') && !formData.fuel_type.trim()) return 'Please enter fuel type';
    if (isFieldMandatory('aircraft_condition') && !formData.aircraft_condition.trim()) return 'Please enter aircraft condition';
    if (isFieldMandatory('maintenance_notes') && !formData.maintenance_notes.trim()) return 'Please enter maintenance notes';
    if (isFieldMandatory('passengers') && formData.passengers === undefined) return 'Please enter passenger count';
    return null;
  };

  const saveFlightLog = async (logData: CreateFlightLogData) => {
    if (booking.supervisionRequired && (booking.supervisionStatus === 'pending' || !booking.supervisingInstructorId)) {
      toast.error('This flight is pending supervision and cannot be logged until an authorised senior instructor is available.');
      return;
    }
    setSubmissionMessage(financialCaptureEnabled && !sharedCharge && !savedSharedCharge
      ? mode === 'edit'
        ? 'Saving the flight log and updating linked billing records...'
        : 'Logging the flight and syncing billing, Xero and payment records...'
      : mode === 'edit'
        ? 'Saving the flight log...'
        : 'Logging the flight...');

    if (booking.status === 'pending_approval' && onApproveBooking) {
      await onApproveBooking(booking.id);
    }

    const targetFlightLogId = loadedFlightLogId || flightLogId;
    if (mode === 'edit' && !targetFlightLogId) {
      toast.error('Flight log could not be found');
      return;
    }

    const editData: Partial<CreateFlightLogData> = { ...logData };
    if (savedSharedCharge) {
      // Keep the saved pricing inputs exactly as recorded, including timestamp precision.
      delete editData.student_id;
      delete editData.instructor_id;
      delete editData.aircraft_id;
      delete editData.private_aircraft_type;
      delete editData.private_aircraft_registration;
      delete editData.start_time;
      delete editData.end_time;
      delete editData.start_tach;
      delete editData.end_tach;
      delete editData.flight_duration;
      delete editData.dual_time;
      delete editData.solo_time;
      delete editData.passengers;
    }
    const result = mode === 'edit'
      ? await updateFlightLog(targetFlightLogId as string, editData)
      : await createFlightLog(logData);
    const { error } = result;
    if (error) {
      toast.error(error);
      if (error === FLIGHT_LOG_ALREADY_EXISTS_MESSAGE) {
        requestBookingCalendarRefresh({ bookingId: booking.id, reason: 'flight-log-created' });
        onClose();
      }
      return;
    }

    const createdData = mode === 'create' && 'data' in result
      ? result.data as { paymentLink?: FlightPaymentLinkResult | null } | null
      : null;
    const paymentLink = createdData?.paymentLink;
    if (mode === 'create' && paymentLink?.checkoutUrl) {
      toast.success(financialProviders.flightInvoicingEnabled ? 'Flight logged. Xero invoicing is queued; payment remains pending until confirmed.' : 'Flight logged successfully');
      setPaymentLinkResult(paymentLink);
      if (paymentLink.emailSent) {
        toast.success(`Payment link emailed${paymentLink.emailTo ? ` to ${paymentLink.emailTo}` : ''}`);
      } else if (paymentLink.emailError) {
        toast(`Payment link ready${paymentLink.emailTo ? ` for ${paymentLink.emailTo}` : ''}. Email was not sent automatically.`, {
          icon: '!',
        });
      }
      return;
    }

    if (suggestInvoiceRate && logData.invoice_rate_type_id && isPrepaidFlightType(selectedFlightType?.name)) {
      toast.success('Flight logged. Pre-Paid rate sent for admin review.');
    } else {
      toast.success(sharedCharge ? 'Flight logged. Both payer shares are ready for manual invoicing.' : chargeSplit ? 'Flight logged. Split charges are awaiting admin approval; nothing has been charged.' : mode === 'edit' ? 'Flight log updated successfully' : suggestInvoiceRate ? 'Flight logged for invoice review.' : financialProviders.flightInvoicingEnabled && !isVoucherBooking ? 'Flight logged. Xero invoicing is queued; payment remains pending until confirmed.' : 'Flight logged successfully');
    }
    onSuccess();
    onClose();
  };

  const canSaveWithSelectedBillingRate = async (logData: Pick<CreateFlightLogData, 'student_id' | 'flight_type_id' | 'invoice_rate_type_id' | 'payment_type'>) => {
    if ((!financialCaptureEnabled && !suggestInvoiceRate) || isVoucherBooking) return true;
    const selectedType = flightTypes.find(type => type.id === (logData.invoice_rate_type_id ?? logData.flight_type_id));
    const usesPrepaid = isPrepaidFlightType(selectedType?.name) || (selectedType?.name?.toLowerCase() !== 'payg' && isPrepaidPaymentMethod(logData.payment_type));
    if (!usesPrepaid || !logData.student_id) return true;

    setSubmissionMessage('Checking Xero credit before prepaid is used...');
    const credit = suggestInvoiceRate
      ? await supabase.functions.invoke('member-xero-balance', { body: {
        action: 'flight-prepaid-credit', userId: logData.student_id, forceRefresh: true,
      } }).catch(() => null)
      : null;
    if (credit && !credit.error && credit.data?.creditCheck === 'rate_limited') return true;

    const balance = suggestInvoiceRate ? {
      xeroConnected: credit?.error === null && credit.data?.connected === true && credit.data?.linked === true && Number.isFinite(credit.data?.availableCredit),
      verifiedBalance: credit?.data?.availableCredit ?? 0,
    } : await fetchUserPrepaidLedgerBalance(logData.student_id);
    const availableCredit = balance.xeroConnected ? Number(balance.verifiedBalance ?? 0) : 0;
    const topUpIncrement = 1000;
    const chargeAmount = Number(finalCharge || estimatedCost || 0);
    const requiredTopUp = Math.max(topUpIncrement, Math.ceil(Math.max(0, chargeAmount - availableCredit) / topUpIncrement) * topUpIncrement);

    if (!suggestInvoiceRate && isAdmin && !balance.xeroConnected) {
      toast('Xero credit could not be confirmed. You can declare an offline top-up or choose PAYG.', { icon: '!' });
    }

    if (balance.xeroConnected && availableCredit > 0.005 && availableCredit + 0.005 >= chargeAmount) return true;

    setTopUpLinkResult({
      checkoutUrl: '',
      sessionId: '',
      emailSent: false,
      emailError: null,
      emailTo: users.find(item => item.id === logData.student_id)?.email || null,
      amount: requiredTopUp,
      shortfall: balance.xeroConnected ? Math.max(0, chargeAmount - availableCredit) : undefined,
    });
    setShowTopupDetails(false);
    setPendingPrepaidLogData(logData);
    return false;
  };

  const createTopUpPaymentLink = async () => {
    if (!booking.studentId || topUpLoading) return;
    setTopUpLoading(true);
    try {
      const { data, error } = await createStripeTopupCheckout({
        body: {
          userId: booking.studentId,
          amount: topUpLinkResult?.amount || 1000,
          sendEmail: true,
          successUrl: `${window.location.origin}/billing?topup=success`,
          cancelUrl: `${window.location.origin}/billing?topup=cancelled`,
        },
      });

      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create top-up payment link'));
      }
      if (!data?.checkoutUrl) throw new Error('Stripe did not return a top-up payment link');

      setTopUpLinkResult({
        checkoutUrl: data.checkoutUrl,
        sessionId: data.sessionId,
        emailSent: data.emailSent,
        emailError: data.emailError,
        emailTo: data.emailTo,
        amount: Number(data.amount || topUpLinkResult?.amount || 1000),
        shortfall: topUpLinkResult?.shortfall,
      });
      if (data.emailSent) {
        toast.success(`Top-up link emailed${data.emailTo ? ` to ${data.emailTo}` : ''}`);
      } else {
        toast('Top-up payment link ready. Use the QR code or copy the link.', { icon: '$' });
      }
    } catch (error) {
      console.error('Failed to create member top-up checkout:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to create top-up payment link');
    } finally {
      setTopUpLoading(false);
    }
  };

  const continueWithTachCheckAndSave = async (logData: any) => {
    setSubmissionMessage('Checking tach history before saving...');
    const { overlaps, error: overlapError } = await checkTachOverlap(
      booking.aircraftId,
      Number(logData.start_tach),
      Number(logData.end_tach),
      mode === 'edit' ? (loadedFlightLogId || flightLogId) : undefined
    );

    if (overlapError) {
      toast.error(overlapError);
      return;
    }

    if (overlaps.length > 0) {
      setOverlappingLogs(overlaps);
      setPendingLogData(logData);
      setShowOverlapWarning(true);
      return;
    }

    await saveFlightLog(logData);
  };

  const handlePrepaidPaymentMade = async () => {
    if (!pendingPrepaidLogData || isSubmitting) return;
    if (!Number.isFinite(Number(topupDeclaration.amount)) || !(Number(topupDeclaration.amount) > 0) || topupDeclaration.reference.trim().length < 3 || !topupDeclaration.paidOn) {
      toast.error('Enter the amount, date and how you added funds.'); return;
    }
    try {
      setIsSubmitting(true);
      setTopUpLinkResult(null);
      setTopUpQrDataUrl('');
      const logData = {
        ...(chargeSplit && {
          charge_split: chargeSplit,
          flight_type_id: formData.flight_type_id,
          aircraft_levy_amount: quotedLevyAmount,
        }),
        ...pendingPrepaidLogData,
        ...(!suggestInvoiceRate && {
          prepaid_payment_acknowledged: true,
          flight_billing_choice: 'pending_topup' as const,
        }),
        declared_topup: { ...topupDeclaration, reference: topupDeclaration.reference.trim(), amount: Number(topupDeclaration.amount) },
      };
      setPendingPrepaidLogData(null);
      await continueWithTachCheckAndSave(logData);
    } catch (error) {
      console.error('Failed to proceed with acknowledged prepaid payment:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to log flight');
    } finally {
      setIsSubmitting(false);
      setSubmissionMessage('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !editRecordReady || financialProvidersLoading || pricingLoading) return;
    try {
      if (financialProvidersError) {
        toast.error(isAdmin ? 'Financial service status could not be confirmed. Try again before saving the flight log.' : 'Try again before saving the flight log.');
        return;
      }
      if (flightLogSettingsError || pricingError) {
        toast.error('Flight log settings could not be loaded. Try again before saving the flight log.');
        return;
      }
      const validationError = validateForm();
      if (validationError) {
        toast.error(validationError);
        return;
      }
      setIsSubmitting(true);
      setSubmissionMessage('Preparing the flight log...');

      const logData = {
        ...(suggestInvoiceRate && availableFlightTypes.some(type => type.id === formData.flight_type_id) && {
          invoice_rate_type_id: formData.flight_type_id,
          ...(selectedFlightType?.name.toLowerCase() === 'payg' && {
            invoice_delivery_preference: canRequestStripeLink ? invoiceDelivery : 'xero_email',
          }),
        }),
        ...(chargeSplit && {
          charge_split: chargeSplit,
          flight_type_id: formData.flight_type_id,
          aircraft_levy_amount: quotedLevyAmount,
        }),
        ...(sharedCharge && payerAmounts.secondCents !== null && {
          shared_charge_request: {
            payerId: sharedCharge.payerId, amountCents: payerAmounts.secondCents, totalCents: payerAmounts.totalCents,
          },
          flight_type_id: formData.flight_type_id,
          aircraft_levy_amount: quotedLevyAmount,
        }),
        booking_id: booking.id,
        aircraft_id: booking.aircraftId,
        private_aircraft_type: isPrivateFlight ? formData.private_aircraft_type.trim() : undefined,
        private_aircraft_registration: isPrivateFlight ? normaliseAircraftRegistration(formData.private_aircraft_registration) : undefined,
        student_id: booking.studentId,
        instructor_id: booking.instructorId,
        external_instructor_name: booking.externalInstructorName,
        start_time: formData.start_time,
        end_time: formData.end_time,
        start_tach: isPrivateFlight ? 0 : formData.start_tach,
        end_tach: isPrivateFlight ? Number(formData.flight_duration) : formData.end_tach,
        flight_duration: roundFlightDecimal(Number(formData.flight_duration)),
        dual_time: roundFlightDecimal(formData.dual_time),
        solo_time: roundFlightDecimal(formData.solo_time),
        takeoffs: isTakeoffsLandingsEnabled ? formData.takeoffs : undefined,
        comments: isFieldEnabled('comments') ? formData.comments || undefined : undefined,
        ...(mode === 'create' && {
          training_record_status: !booking.externalInstructorName && bookingPurposeNeedsTrainingRecord(booking.bookingPurpose, Boolean(booking.isGuestBooking))
            ? 'pending' as const
            : 'dismissed' as const,
        }),
        ...(financialCaptureEnabled && !sharedCharge && !savedSharedCharge && {
          flight_type_id: isVoucherBooking ? undefined : formData.flight_type_id || undefined,
          payment_type: isVoucherBooking ? voucherPaymentType : formData.payment_type || undefined,
          ...(mode === 'create' && { aircraft_levy_amount: quotedLevyAmount }),
          ...(financialProviders.flightInvoicingEnabled && !isVoucherBooking && { flight_billing_choice: selectedFlightType?.name?.toLowerCase() === 'payg'
            ? (usePaygCredit ? 'payg_credit' as const : 'payg_no_credit' as const)
            : isPrepaidFlightType(selectedFlightType?.name) ? 'prepaid' as const : 'other' as const }),
          ...(showAdminChargeOverride && { calculated_cost: Number(finalCharge.toFixed(2)) }),
        }),
        ...(mode === "edit" && !savedSharedCharge && savedBilling.flight_billing_choice && savedBilling),
        ...(isTakeoffsLandingsEnabled && { landings: formData.landings }),
        ...(isFieldEnabled('observations') && { observations: formData.observations }),
        ...(isFieldEnabled('hobbs_start') && { hobbs_start: formData.hobbs_start }),
        ...(isFieldEnabled('hobbs_end') && { hobbs_end: formData.hobbs_end }),
        ...(isFieldEnabled('fuel_start') && { fuel_start: formData.fuel_start }),
        ...(isFieldEnabled('fuel_end') && { fuel_end: formData.fuel_end }),
        ...(isFieldEnabled('oil_added') && { oil_added: formData.oil_added }),
        ...(isFieldEnabled('oil_start') && { oil_start: formData.oil_start }),
        ...(isFieldEnabled('oil_end') && { oil_end: formData.oil_end }),
        ...(isFieldEnabled('fuel_added') && { fuel_added: formData.fuel_added }),
        ...(isFieldEnabled('fuel_type') && { fuel_type: formData.fuel_type || undefined }),
        ...(isFieldEnabled('aircraft_condition') && { aircraft_condition: formData.aircraft_condition || undefined }),
        ...(isFieldEnabled('maintenance_notes') && { maintenance_notes: formData.maintenance_notes || undefined }),
        ...(isFieldEnabled('passengers') && { passengers: formData.passengers }),
      };

      const prepaidReady = chargeSplit || sharedCharge || savedSharedCharge ? true : await canSaveWithSelectedBillingRate(logData);
      if (!prepaidReady) {
        setIsSubmitting(false);
        return;
      }

      await continueWithTachCheckAndSave(logData);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to log flight');
    } finally {
      setIsSubmitting(false);
      setSubmissionMessage('');
    }
  };

  const handleConfirmOverlap = async () => {
    if (!pendingLogData) return;
    try {
      setIsSubmitting(true);
      setSubmissionMessage('Saving the flight log after tach warning confirmation...');
      await saveFlightLog(pendingLogData);
      setShowOverlapWarning(false);
      setPendingLogData(null);
      setOverlappingLogs([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to log flight');
    } finally {
      setIsSubmitting(false);
      setSubmissionMessage('');
    }
  };

  const handleCancelOverlap = () => {
    setShowOverlapWarning(false);
    setPendingLogData(null);
    setOverlappingLogs([]);
  };

  const hasMixedAllocation = formData.dual_time > 0 && formData.solo_time > 0;
  const pilotInCommand = instructorName && hasMixedAllocation
    ? `${instructorName} (dual) / ${pilotName} (solo)`
    : instructorName && formData.solo_time <= 0 ? instructorName : pilotName;
  const availablePaymentMethods = paymentMethods.filter((pm) => {
    if (!isPaymentMethodAvailable(pm, flightPaymentCapabilities)) return false;
    if (!booking.isGuestBooking) return true;
    const name = String(pm.name || '').toLowerCase();
    return !name.includes('pilot account') && !name.includes('prepaid') && !name.includes('pre-paid');
  });
  const splitPaymentMethods = paymentMethods.filter(method => isPaymentMethodAvailable(method, flightPaymentCapabilities));
  const toggleSharedCharge = () => {
    if (!sharedCharge && !formData.flight_type_id && defaultFlightTypeId) {
      setFormData(prev => ({ ...prev, flight_type_id: defaultFlightTypeId }));
    }
    setSharedCharge(sharedCharge ? null : { payerId: '' });
  };
  const availableFlightTypes = flightTypes.filter(ft =>
    (!isPrivateFlight || ft.id === savedPrivateRate?.flightTypeId || aircraftRates.some(rate => rate.flightTypeId === ft.id && rate.chargeType !== 'not_used')) &&
    ft.active && (sharedCharge || suggestInvoiceRate
      ? aircraftRates.some(rate => rate.flightTypeId === ft.id && rate.chargeType !== 'free' && rate.chargeType !== 'not_used')
        && !/\b(tif|trial|voucher)\b/i.test(ft.name)
      : isPaymentTypeAvailable(ft, paymentMethods, flightPaymentCapabilities))
  );

  return (
    <>
    <div {...keyboardDialog} className="keyboard-dialog-overlay fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="flight-log-title" className="keyboard-aware-dialog flex min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl dark:bg-slate-900">
        <div className="z-10 flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-700 dark:bg-slate-900">
          <h2 id="flight-log-title" className="text-lg font-semibold text-gray-900">{mode === 'edit' ? 'Edit Flight Log' : 'Log Flight'}</h2>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close flight log"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain scroll-pt-3 p-3 sm:space-y-4 sm:p-4">
            {(financialProvidersError || flightLogSettingsError || pricingError) && (
              <div className="flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {financialProvidersError
                  ? <FinancialStatusRetry />
                  : 'Flight log settings could not be loaded. This record cannot be saved until they are available.'}
              </div>
            )}
            {/* Flight Summary */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs md:grid-cols-4 dark:border-slate-700 dark:bg-slate-800">
              <div>
                <span className="text-xs font-medium text-gray-500 uppercase">Aircraft</span>
                <p className="font-medium text-gray-900">
                  {isPrivateFlight
                    ? [formData.private_aircraft_registration, formData.private_aircraft_type].filter(Boolean).join(' · ') || 'Private aircraft'
                    : aircraft ? `${aircraft.registration} – ${aircraft.make} ${aircraft.model}` : 'Unknown'}
                </p>
              </div>
              <div>
                <span className="text-xs font-medium text-gray-500 uppercase">Pilot / student</span>
                <p className="font-medium text-gray-900">{pilotName}</p>
              </div>
              <div>
                <span className="text-xs font-medium text-gray-500 uppercase">Instructor</span>
                <p className="font-medium text-gray-900">{instructorName || 'No instructor assigned'}</p>
              </div>
              <div>
                <span className="text-xs font-medium text-gray-500 uppercase">Flight Mode</span>
                <p className="font-medium text-gray-900">{flightTimeAllocationLabel}</p>
              </div>
              {instructorName && <p className="col-span-full border-t border-slate-200 pt-2 text-slate-600 dark:border-slate-700 dark:text-slate-300">
                Pilot in command <span className="font-semibold">{pilotInCommand}</span>
              </p>}
            </div>

            {isPrivateFlight && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className={labelClass}>Aircraft type *<input required maxLength={100} value={formData.private_aircraft_type} onChange={e => setFormData(prev => ({ ...prev, private_aircraft_type: e.target.value }))} className={fieldClass} /></label>
                <label className={labelClass}>Registration *<input required maxLength={30} value={formData.private_aircraft_registration} onChange={e => setFormData(prev => ({ ...prev, private_aircraft_registration: normaliseAircraftRegistration(e.target.value) }))} className={fieldClass} /></label>
                <p className="text-xs text-gray-500 md:col-span-2">Enter actual flying hours. The configured rate covers instruction only. Record separately charged ground briefing using a ground session.</p>
              </div>
            )}
            <section aria-labelledby="flight-log-time-heading" className="space-y-3">
            <h3 id="flight-log-time-heading" className="text-sm font-semibold text-slate-900">Flight times and readings</h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="flight-log-start-time" className={labelClass}>Start time</label>
                <input
                  id="flight-log-start-time"
                  disabled={savedSharedCharge}
                  type="datetime-local"
                  value={toLocalDateTimeInputValue(formData.start_time)}
                  onChange={(e) => setFormData({ ...formData, start_time: localDateTimeInputToIso(e.target.value) })}
                  className={fieldClass}
                  required
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="flight-log-end-time" className={labelClass}>End time</label>
                <input
                  id="flight-log-end-time"
                  disabled={savedSharedCharge}
                  type="datetime-local"
                  value={toLocalDateTimeInputValue(formData.end_time)}
                  onChange={(e) => setFormData({ ...formData, end_time: localDateTimeInputToIso(e.target.value) })}
                  className={fieldClass}
                  required
                />
              </div>
            </div>

            {/* Tach / Duration */}
            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-2.5 md:grid-cols-4">
              <div hidden={isPrivateFlight}>
                <label htmlFor="flight-log-start-tach" className={labelClass}>
                  Start tach <span className="text-red-500">*</span>
                </label>
                <input
                  id="flight-log-start-tach"
                  disabled={savedSharedCharge}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={formData.start_tach}
                  onChange={(e) => handleTachChange('start_tach', e.target.value)}
                  className={fieldClass}
                  required
                />
                {tachAutoFilled && <p className="text-xs text-green-600 mt-1">Auto-filled from previous log</p>}
              </div>
              <div hidden={isPrivateFlight}>
                <label htmlFor="flight-log-end-tach" className={labelClass}>
                  End tach <span className="text-red-500">*</span>
                </label>
                <input
                  id="flight-log-end-tach"
                  disabled={savedSharedCharge}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={formData.end_tach}
                  onChange={(e) => handleTachChange('end_tach', e.target.value)}
                  className={fieldClass}
                  required
                />
              </div>
              <div>
                <label htmlFor="flight-log-duration" className={labelClass}>
                  {isPrivateFlight ? 'Flying time (hours)' : 'Duration (hours)'} <span className="text-red-500">*</span>
                </label>
                <input
                  id="flight-log-duration"
                  disabled={savedSharedCharge}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={formData.flight_duration}
                  onChange={(e) => handleDurationChange(e.target.value)}
                  className={fieldClass}
                  required
                />
              </div>
              {isTakeoffsLandingsEnabled && (
                <div>
                  <label htmlFor="flight-log-takeoffs-landings" className={labelClass}>
                    Take-offs &amp; landings {isTakeoffsLandingsMandatory && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="flight-log-takeoffs-landings"
                    type="number"
                    min="0"
                    value={formData.takeoffs ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? parseInt(e.target.value) : undefined;
                      setFormData({ ...formData, takeoffs: val, landings: val });
                    }}
                    className={fieldClass}
                    required={isTakeoffsLandingsMandatory}
                  />
                </div>
              )}
            </div>

            {(showAirswitchStart || showAirswitchEnd) && (
              <div className="grid grid-cols-2 items-start gap-x-3 gap-y-2.5 md:grid-cols-4">
              {showAirswitchStart && (
                <div>
                  <label htmlFor="flight-log-airswitch-start" className={labelClass}>
                    Airswitch start {isFieldMandatory('hobbs_start') && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="flight-log-airswitch-start"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    value={formData.hobbs_start ?? ''}
                    onChange={(e) => setFormData({ ...formData, hobbs_start: e.target.value ? parseFloat(e.target.value) : undefined })}
                    className={fieldClass}
                    required={isFieldMandatory('hobbs_start')}
                  />
                  {hobbsAutoFilled && <p className="text-xs text-green-600 mt-1">Auto-filled from previous log</p>}
                </div>
              )}
              {showAirswitchEnd && (
                <div>
                  <label htmlFor="flight-log-airswitch-end" className={labelClass}>
                    Airswitch end {isFieldMandatory('hobbs_end') && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="flight-log-airswitch-end"
                    type="number"
                    inputMode="decimal"
                  aria-invalid={airswitchOrderError || undefined}
                  aria-describedby={airswitchOrderError ? 'flight-log-airswitch-error' : undefined}
                    step="0.1"
                    value={formData.hobbs_end ?? ''}
                    onChange={(e) => setFormData({ ...formData, hobbs_end: e.target.value ? parseFloat(e.target.value) : undefined })}
                    className={fieldClass}
                    required={isFieldMandatory('hobbs_end')}
                  />
                {airswitchOrderError && <p id="flight-log-airswitch-error" className="mt-1 text-xs text-red-700 dark:text-red-300">End must be at least the start reading.</p>}
                </div>
              )}
                {showAirswitchStart && showAirswitchEnd && (
                  <div className="col-span-2 md:col-span-1">
                    <span id="flight-log-airswitch-total-label" className={labelClass}>Airswitch total (hours)</span>
                    <output
                      aria-labelledby="flight-log-airswitch-total-label"
                      htmlFor="flight-log-airswitch-start flight-log-airswitch-end"
                      className="flex min-h-14 items-center rounded-lg border border-slate-200 sm:min-h-11 bg-slate-50 px-3 text-sm font-semibold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {airswitchHours == null ? '—' : airswitchHours.toFixed(1)}
                    </output>
                  </div>
                )}
              </div>
            )}
            </section>

            {showAircraftDetails && (
              <section aria-labelledby="flight-log-aircraft-heading" className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-700">
                <h3 id="flight-log-aircraft-heading" className="text-sm font-semibold text-slate-900">Aircraft checks</h3>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  {aircraftReadings.map(({name, label}) => {
                    const isCount = name === 'passengers';
                    return (
                      <label key={name} className="min-w-0">
                        <span className={labelClass}>{label} {isFieldMandatory(name) && <span className="text-red-500">*</span>}</span>
                        <input
                          type="number"
                          step={isCount ? '1' : '0.1'}
                          inputMode={isCount ? 'numeric' : 'decimal'}
                          value={formData[name] ?? ''}
                          onChange={event => setFormData(prev => ({
                            ...prev,
                            [name]: event.target.value === '' ? undefined : Number(event.target.value),
                          }))}
                          className={fieldClass}
                          required={isFieldMandatory(name)}
                        />
                      </label>
                    );
                  })}
                  {isFieldEnabled('fuel_type') && (
                    <div className="min-w-0">
                      <span className={labelClass}>Fuel type {isFieldMandatory('fuel_type') && <span className="text-red-500">*</span>}</span>
                      <SearchableSelect
                        aria-label="Fuel type"
                        value={formData.fuel_type}
                        onChange={event => setFormData(prev => ({ ...prev, fuel_type: event.target.value }))}
                        className={fieldClass}
                        required={isFieldMandatory('fuel_type')}
                      >
                        <option value="">Select fuel type</option>
                        <option value="Avgas">Avgas</option>
                        <option value="Mogas">Mogas</option>
                        <option value="Jet A-1">Jet A-1</option>
                        <option value="Other">Other</option>
                      </SearchableSelect>
                    </div>
                  )}
                  {isFieldEnabled('aircraft_condition') && (
                    <div className="col-span-2 min-w-0 md:col-span-1">
                      <span className={labelClass}>Aircraft condition {isFieldMandatory('aircraft_condition') && <span className="text-red-500">*</span>}</span>
                      <SearchableSelect
                        aria-label="Aircraft condition"
                        value={formData.aircraft_condition}
                        onChange={event => setFormData(prev => ({ ...prev, aircraft_condition: event.target.value }))}
                        className={fieldClass}
                        required={isFieldMandatory('aircraft_condition')}
                      >
                        <option value="">Select condition</option>
                        <option value="Serviceable">Serviceable</option>
                        <option value="Monitor">Monitor</option>
                        <option value="Attention required">Attention required</option>
                        <option value="Defect reported">Defect reported</option>
                      </SearchableSelect>
                    </div>
                  )}
                </div>
              </section>
            )}

            {enabledNotes.length > 0 && (
              <section aria-labelledby="flight-log-notes-heading" className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-700">
                <h3 id="flight-log-notes-heading" className="text-sm font-semibold text-slate-900">Notes</h3>
                <div className={`grid gap-3 ${enabledNotes.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                  {enabledNotes.map(({ name, label, placeholder }) => (
                    <label key={name} className="min-w-0">
                      <span className={labelClass}>{label} {isFieldMandatory(name) && <span className="text-red-500">*</span>}</span>
                      <textarea
                        value={formData[name]}
                        onChange={event => setFormData(prev => ({ ...prev, [name]: event.target.value }))}
                        rows={2}
                        placeholder={placeholder}
                        className={fieldClass + ' block min-h-20 resize-y'}
                        required={isFieldMandatory(name)}
                      />
                    </label>
                  ))}
                </div>
              </section>
            )}

            {savedSharedCharge && <p className="rounded-lg bg-blue-50 p-3 text-sm dark:bg-blue-950/40">
              The saved shares lock the flight’s pricing fields. Administrators manage the invoices and prepaid credit in Financial Dashboard → Shared flight charges.
            </p>}
            {financialCaptureEnabled && !sharedCharge && !savedSharedCharge && <StripeTestModeBanner compact />}
            {mode === 'edit' && editRecordReady && savedPaymentFlight && <FlightLogPaymentDetails
              key={savedPaymentFlight.id} flightLogId={savedPaymentFlight.id} startTime={savedPaymentFlight.startTime}
              studentId={savedPaymentFlight.studentId} voucherBooking={isVoucherBooking} />}
            {isAdmin && !financialProvidersLoading && !financialProvidersError && !priceFlight && !savedSharedCharge &&
              !(mode === 'edit' && savedPaymentFlight && usesManualInvoiceReview(savedPaymentFlight.startTime)) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                This flight will be saved without payment details.
              </div>
            )}
            {financialCaptureEnabled && isVoucherBooking && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <p className="font-semibold">Covered by linked gift voucher</p>
                <p className="mt-1 text-xs text-amber-800">
                  Payment Type and Payment Method are not required because this booking is already voucher-paid.
                </p>
              </div>
            )}

            {/* Payment Type + Payment Method */}
            {pricingLoading && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">Loading aircraft pricing…</p>}
            {loadPricing && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>
                  {suggestInvoiceRate ? 'Billing rate' : <>Payment Type <span className="text-red-500">*</span></>}
                </label>
                <SearchableSelect
                  value={suggestInvoiceRate && !availableFlightTypes.some(type => type.id === formData.flight_type_id) ? '' : formData.flight_type_id}
                  aria-label={suggestInvoiceRate ? 'Billing rate' : 'Payment type'}
                  onChange={(e) => {
                    if (!isVoucherBooking) {
                      const nextFlightTypeId = e.target.value;
                      setFormData(prev => ({
                        ...prev,
                        flight_type_id: nextFlightTypeId,
                        payment_type: suggestInvoiceRate ? '' : derivePaymentType(nextFlightTypeId),
                      }));
                    }
                  }}
                  className={`${fieldClass} ${
                    isVoucherBooking
                      ? 'border-amber-300 bg-amber-50 text-amber-900 cursor-not-allowed'
                      : ''
                  }`}
                  required={!suggestInvoiceRate}
                  disabled={pricingLoading}
                >
                  <option value="">{suggestInvoiceRate ? 'Choose a rate or leave for admin review' : 'Select payment type'}</option>
                  {availableFlightTypes.map(ft => (
                    <option key={ft.id} value={ft.id}>{ft.name}</option>
                  ))}
                </SearchableSelect>
                {suggestInvoiceRate && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  An admin confirms the rate and amount before an invoice is created.
                </p>}
                {isFree && formData.flight_type_id && (
                  <p className="mt-1.5 text-xs text-green-700 bg-green-50 border border-green-200 rounded px-2 py-0.5 inline-block">
                    No charge — payment not required
                  </p>
                )}
              </div>

              {!chargeSplit && !sharedCharge && !isFree && isPaymentSelectorEnabled && (
                <div>
                  <label className={labelClass}>
                    Payment Method {isFieldMandatory('payment_type') && <span className="text-red-500">*</span>}
                  </label>
                  <SearchableSelect
                    value={formData.payment_type}
                    onChange={(e) => {
                      if (!isPaymentForced) setFormData(prev => ({ ...prev, payment_type: e.target.value }));
                    }}
                    className={`w-full px-2 py-1.5 text-sm border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                      isPaymentForced
                        ? 'border-amber-300 bg-amber-50 text-amber-900 cursor-not-allowed'
                        : 'border-gray-300'
                    }`}
                    required={isFieldMandatory('payment_type')}
                    disabled={isPaymentForced}
                  >
                    <option value="">Select payment method</option>
                    {isVoucherBooking && (
                      <option value={formData.payment_type || 'Gift Voucher'}>
                        {formData.payment_type || 'Gift Voucher'}
                      </option>
                    )}
                    {availablePaymentMethods.map(pm => (
                      <option key={pm.id} value={pm.name}>{pm.name}</option>
                    ))}
                  </SearchableSelect>
                  {isPaymentForced && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">
                      <Lock className="h-3 w-3" />
                      {isVoucherBooking ? 'Covered by voucher' : isPrepaidSelectedFlightType ? 'Pilot Account required' : 'Required by Payment Type'}
                    </p>
                  )}
                </div>
              )}
            </div>
            )}

            {suggestInvoiceRate && financialProviders.flightInvoicePolicy?.deliveryEnabled !== false &&
              selectedFlightType?.name?.toLowerCase() === 'payg' && (
              canRequestStripeLink ? <label className={labelClass}>
                How would you like to pay?
                <select className={fieldClass} value={invoiceDelivery}
                  onChange={event => setInvoiceDelivery(event.target.value === 'stripe_link' ? 'stripe_link' : 'xero_email')}>
                  <option value="xero_email">Email the Xero invoice</option>
                  <option value="stripe_link">Email a Stripe payment link</option>
                </select>
              </label> : <p className="text-sm text-slate-600 dark:text-slate-300">Once approved, the invoice can be emailed for card payment. You can also pay by EFTPOS at the clubhouse.</p>
            )}
            {financialCaptureEnabled && !chargeSplit && !sharedCharge && !savedSharedCharge && selectedFlightType?.name?.toLowerCase() === 'payg' && (
              <label className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
                <input type="checkbox" checked={usePaygCredit} onChange={e=>setUsePaygCredit(e.target.checked)} className="mt-1" />
                <span><strong>Use my available prepaid credit</strong><span className="block text-gray-600">The whole flight is charged at PAYG rates. Verified credit reduces the invoice balance; the remainder stays payable. Untick to keep your credit.</span></span>
              </label>
            )}
            {priceFlight && !savedSharedCharge && !isVoucherBooking && formData.flight_type_id && formData.flight_duration !== '' &&
              (!suggestInvoiceRate || availableFlightTypes.some(type => type.id === formData.flight_type_id)) && (
              <div className="rounded-lg border border-gray-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                  <div>
                    {isVoucherBooking ? 'Voucher value used for this flight: ' : 'Estimated charge (incl. GST): '}
                    <span className="font-semibold">${estimatedCost.toFixed(2)}</span>
                    {quotedLevyAmount > 0 && <span className="mt-1 block text-xs">Includes temporary aircraft levies: ${quotedLevyAmount.toFixed(2)}. These are added to the base aircraft rate.</span>}
                    {selectedRate && (
                      <span className="ml-2 text-xs text-blue-700">
                        {booking.externalInstructorName
                          ? 'Aircraft hire rate'
                          : isPrivateFlight && selectedRate.chargeType === 'tach'
                          ? 'Flying instruction rate'
                          : selectedRate.chargeType === 'tach'
                          ? flightTimeAllocationLabel === 'Mixed dual / solo'
                            ? 'Mixed dual / solo tach rates'
                            : `${flightTimeAllocationLabel} tach rate`
                          : selectedRate.chargeType.replace('_', ' ')}
                      </span>
                    )}
                  </div>
                  {showAdminChargeOverride && (
                    <div className="flex flex-col gap-1 md:min-w-[220px]">
                      <label className="text-xs font-semibold text-blue-900">Admin final charge (incl. GST)</label>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-blue-700">$</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={adminChargeOverride}
                            onChange={(event) => {
                              setAdminChargeTouched(true);
                              const nextValue = event.target.value;
                              if (nextValue === '') {
                                setAdminChargeOverride('');
                                return;
                              }
                              const parsedValue = Number(nextValue);
                              setAdminChargeOverride(Number.isFinite(parsedValue) ? parsedValue : '');
                            }}
                            className={`${fieldClass} pl-6 font-semibold tabular-nums`}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setAdminChargeOverride(Number(estimatedCost.toFixed(2)));
                            setAdminChargeTouched(false);
                          }}
                          className="min-h-11 shrink-0 rounded-lg border border-blue-200 bg-white px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          Use rate
                        </button>
                      </div>
                      {Number(finalCharge.toFixed(2)) !== Number(estimatedCost.toFixed(2)) && (
                        <p className="text-xs text-blue-700">This log will charge ${finalCharge.toFixed(2)} instead of the rate price.</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Student flight-time allocation */}
            {canSplitFlightTime && <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2.5 dark:border-blue-900 dark:bg-blue-950/40">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-blue-950 dark:text-blue-100">Dual / solo split</h3>
                  <p className="text-xs leading-4 text-blue-800 dark:text-blue-200">
                    Changing either value updates the other.
                  </p>
                </div>
                <span className="inline-flex shrink-0 rounded-full border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                  {flightTimeAllocationLabel}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="flight-log-dual" className={labelClass}>Dual (hours)</label>
                  <input
                    id="flight-log-dual"
                    type="number"
                    min="0"
                    max={formData.flight_duration === '' ? undefined : formData.flight_duration}
                    step="0.1"
                    inputMode="decimal"
                    value={formData.dual_time}
                    onChange={(event) => handleAllocatedTimeChange('dualTime', event.target.value)}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label htmlFor="flight-log-solo" className={labelClass}>Solo (hours)</label>
                  <input
                    id="flight-log-solo"
                    type="number"
                    min="0"
                    max={formData.flight_duration === '' ? undefined : formData.flight_duration}
                    step="0.1"
                    inputMode="decimal"
                    value={formData.solo_time}
                    onChange={(event) => handleAllocatedTimeChange('soloTime', event.target.value)}
                    className={fieldClass}
                  />
                </div>
              </div>
              <p className="mt-1 text-xs font-medium leading-4 text-blue-900 dark:text-blue-200">
                {(formData.dual_time + formData.solo_time).toFixed(1)} / {Number(formData.flight_duration || 0).toFixed(1)} hours allocated
              </p>
            </div>}

            {chargeDetailsOpen && (
              <div ref={chargeDetailsRef} tabIndex={-1} role="group" aria-label="Charge details" className="outline-none">
                {sharedCharge && <SharedFlightChargeEditor draft={sharedCharge} onChange={setSharedCharge}
                  pilotName={pilotName} members={secondPayers} total={finalCharge} />}
                {canRecordSplit && chargeSplit && !isFree && (
                  <FlightChargeSplitEditor value={chargeSplit} onChange={setChargeSplit} hours={Number(formData.flight_duration)}
                    gross={finalCharge} methods={splitPaymentMethods} showToggle={false} />
                )}
              </div>
            )}
          </div>

          <footer className="relative z-10 flex shrink-0 items-center gap-1.5 border-t border-slate-200 bg-white px-2.5 pt-2.5 pb-[max(0.625rem,var(--portal-safe-area-bottom))] sm:gap-2 sm:px-4 dark:border-slate-700 dark:bg-slate-900">
            <div className="mr-auto flex items-center gap-1 sm:gap-2">
              {mode === 'edit' && <BookingHistoryButton bookingId={booking.id} flightLogId={loadedFlightLogId || flightLogId} iconOnly />}
              {canShareCharge && (
                <ChargeToolButton label="Shared flight" pressed={Boolean(sharedCharge)}
                  disabled={isSubmitting || Boolean(chargeSplit)}
                  disabledReason={chargeSplit ? 'Remove split charges to share this flight' : undefined}
                  onClick={toggleSharedCharge}>
                  <Users className="size-5 sm:size-[1.125rem]" aria-hidden="true" />
                </ChargeToolButton>
              )}
              {splitChargesAvailable && !isFree && (
                <ChargeToolButton label="Split charges" pressed={Boolean(chargeSplit)}
                  disabled={isSubmitting || Boolean(sharedCharge)}
                  disabledReason={sharedCharge ? 'Remove the second payer to split charges' : undefined}
                  onClick={() => setChargeSplit(chargeSplit ? null : initialFlightChargeSplit(Number(formData.flight_duration), splitPaymentMethods[0]?.id))}>
                  <Split className="size-5 sm:size-[1.125rem]" aria-hidden="true" />
                </ChargeToolButton>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-14 shrink-0 whitespace-nowrap rounded-lg border border-gray-300 sm:min-h-11 bg-white px-2.5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:px-4 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !editRecordReady || financialProvidersLoading || pricingLoading || Boolean(financialProvidersError) || Boolean(flightLogSettingsError) || Boolean(pricingError)}
              className="inline-flex min-h-14 shrink-0 items-center justify-center gap-1.5 sm:min-h-11 whitespace-nowrap rounded-lg bg-blue-600 px-2.5 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSubmitting ? (mode === 'edit' ? 'Saving...' : 'Logging...') : (mode === 'edit' ? 'Save Flight Log' : 'Log Flight')}
            </button>
          </footer>
        </form>
      </div>
    </div>
    {isSubmitting && (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm">
        <div className="w-full max-w-md overflow-hidden rounded-2xl border border-blue-100 bg-white shadow-2xl">
          <div className="bg-gradient-to-r from-blue-700 to-slate-900 px-5 py-4 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-semibold">
                  {mode === 'edit' ? 'Updating flight log' : 'Logging flight'}
                </h3>
                <p className="text-sm text-blue-100">Please keep this window open.</p>
              </div>
            </div>
          </div>
          <div className="space-y-4 px-5 py-5">
            <p className="text-sm font-medium text-gray-900">
              {submissionMessage || 'Finishing the flight workflow...'}
            </p>
            <div className={`grid gap-2 text-center text-xs text-gray-600 ${financialCaptureEnabled ? 'grid-cols-3' : 'grid-cols-1'}`}>
              <div className="rounded-xl border border-blue-100 bg-blue-50 px-2 py-2">
                <p className="font-semibold text-blue-900">Flight log</p>
                <p>Saving</p>
              </div>
              {financialCaptureEnabled && (
                <>
                  <div className="rounded-xl border border-amber-100 bg-amber-50 px-2 py-2">
                    <p className="font-semibold text-amber-900">Billing</p>
                    <p>Checking</p>
                  </div>
                  <div className="rounded-xl border border-emerald-100 bg-emerald-50 px-2 py-2">
                    <p className="font-semibold text-emerald-900">Xero</p>
                    <p>Syncing</p>
                  </div>
                </>
              )}
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-blue-600" />
            </div>
          </div>
        </div>
      </div>
    )}
    {paymentLinkResult && (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
            <div>
              <h3 className="text-base font-semibold text-gray-900">Payment link ready</h3>
              <p className="text-xs text-gray-500">The flight has been logged and is ready for payment.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPaymentLinkResult(null);
                setPaymentQrDataUrl('');
                onSuccess();
                onClose();
              }}
              className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-4 px-4 py-4">
            <div className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-sm text-blue-900">
              <div className="flex items-start gap-2">
                <Mail className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">
                    {paymentLinkResult.emailSent
                      ? `Email sent${paymentLinkResult.emailTo ? ` to ${paymentLinkResult.emailTo}` : ''}`
                      : 'Use the QR code or copy the link below'}
                  </p>
                  {paymentLinkResult.emailError && (
                    <p className="mt-1 text-xs text-blue-800">{paymentLinkResult.emailError}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center rounded-2xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-gray-700">
                <QrCode className="h-4 w-4" />
                <span>Scan to pay</span>
              </div>
              {paymentQrDataUrl ? (
                <img src={paymentQrDataUrl} alt="Stripe payment QR code" className="h-40 w-40 rounded-xl bg-white p-2 shadow-sm" />
              ) : (
                <div className="flex h-40 w-40 items-center justify-center rounded-xl bg-white text-sm text-gray-500 shadow-sm">
                  Preparing QR code...
                </div>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(paymentLinkResult.checkoutUrl);
                    toast.success('Payment link copied');
                  } catch (error) {
                    console.error('Failed to copy payment link:', error);
                    toast.error('Could not copy the payment link');
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-300 px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <Copy className="h-4 w-4" />
                <span>Copy payment link</span>
              </button>
              <button
                type="button"
                onClick={() => window.open(paymentLinkResult.checkoutUrl, '_blank', 'noopener,noreferrer')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <ExternalLink className="h-4 w-4" />
                <span>Open payment page</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    {topUpLinkResult && (
      <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/60 p-4">
        <section role="dialog" aria-modal="true" aria-labelledby="flight-topup-heading"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-4 shadow-xl dark:bg-slate-900">
          <div className="flex justify-between gap-3">
            <div>
              <h3 id="flight-topup-heading" className="font-semibold">Add prepaid funds</h3>
              <p className="mt-1 text-sm">{topUpLinkResult.shortfall != null
                ? <>This flight needs ${topUpLinkResult.shortfall.toFixed(2)} more credit.</>
                : 'We could not verify enough credit for this flight.'}</p>
            </div>
            <button type="button" aria-label="Close top-up" onClick={() => {
              setTopUpLinkResult(null); setTopUpQrDataUrl(''); setPendingPrepaidLogData(null);
            }}><X className="h-5 w-5" /></button>
          </div>
          {topUpLinkResult.checkoutUrl ? (
            <div className="flex items-center justify-center gap-3">
              {topUpQrDataUrl && <img src={topUpQrDataUrl} alt="Scan to add prepaid funds" className="size-28 rounded-lg bg-white p-1" />}
              <a href={topUpLinkResult.checkoutUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-700 dark:text-blue-300">Open top-up page</a>
            </div>
          ) : financialProviders.stripe.paymentsAvailable && (
            <button type="button" disabled={topUpLoading} onClick={createTopUpPaymentLink} className="text-sm font-medium text-blue-700 dark:text-blue-300">
              {topUpLoading ? 'Preparing…' : 'Get top-up link and QR code'}
            </button>
          )}
          {showTopupDetails ? (
            <div className="space-y-3">
              <p className="text-sm">Your top-up will be checked in Xero before credit is used.</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-sm">Amount paid ($)<input aria-label="Top-up amount paid" type="number" min="0.01" step="0.01"
                  value={topupDeclaration.amount} onChange={e => setTopupDeclaration(v => ({ ...v, amount: e.target.value }))} className={fieldClass} /></label>
                <label className="text-sm">Payment date<input aria-label="Top-up payment date" type="date"
                  value={topupDeclaration.paidOn} onChange={e => setTopupDeclaration(v => ({ ...v, paidOn: e.target.value }))} className={fieldClass} /></label>
              </div>
              <label className="block text-sm">Payment method<select aria-label="Top-up payment method" value={topupDeclaration.method}
                onChange={e => setTopupDeclaration(v => ({ ...v, method: e.target.value }))} className={fieldClass}>
                {['Clubhouse EFTPOS', 'Bank transfer', 'Cash', 'Stripe', 'Other'].map(method => <option key={method}>{method}</option>)}
              </select></label>
              <label className="block text-sm">How did you add funds?<textarea value={topupDeclaration.reference} maxLength={500}
                onChange={e => setTopupDeclaration(v => ({ ...v, reference: e.target.value }))} className={fieldClass} /></label>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="min-h-11 rounded-lg border px-3 text-sm" onClick={() => {
              const payg = flightTypes.find(type => type.active && type.name.toLowerCase() === 'payg');
              if (!payg || !aircraftRates.some(rate => rate.flightTypeId === payg.id && !['free', 'not_used'].includes(rate.chargeType))) {
                toast.error('No PAYG rate is configured for this aircraft.');
                return;
              }
              setFormData(v => ({ ...v, flight_type_id: payg.id, payment_type: suggestInvoiceRate ? '' : derivePaymentType(payg.id) }));
              setUsePaygCredit(false); setTopUpLinkResult(null); setPendingPrepaidLogData(null);
            }}>Use PAYG</button>
            <button type="button" disabled={isSubmitting} className="min-h-11 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white"
              onClick={showTopupDetails ? handlePrepaidPaymentMade : () => setShowTopupDetails(true)}>
              {showTopupDetails ? 'Continue with prepaid' : 'I have added funds'}
            </button>
          </div>
        </section>
      </div>
    )}
    <TachOverlapWarningModal
      isOpen={showOverlapWarning}
      onClose={handleCancelOverlap}
      onConfirm={handleConfirmOverlap}
      overlappingLogs={overlappingLogs}
      tachStart={Number(pendingLogData?.start_tach ?? formData.start_tach)}
      tachEnd={Number(pendingLogData?.end_tach ?? formData.end_tach)}
    />
    </>
  );
};
