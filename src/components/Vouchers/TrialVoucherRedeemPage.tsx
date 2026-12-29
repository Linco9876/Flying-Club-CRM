import { voucherExpiryLabel } from '../../../supabase/functions/_shared/trialVoucherTerms.ts';
import { PhoneInput } from '../common/PhoneNumber';
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle, ChevronLeft, ChevronRight, Gift, Loader2, Ticket } from 'lucide-react';
import toast from 'react-hot-toast';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { useAuth } from '../../context/AuthContext';
import { useVoucherShopContent } from '../../hooks/useVoucherShopContent';
import {
  PublicVoucherPage,
  VoucherPageIntro,
  VoucherPagePhoto,
  voucherPageActionClass,
  voucherPageFieldClass,
  voucherPagePanelClass,
  voucherPagePrimaryClass,
} from './PublicVoucherPage';
import {
  availabilityMonthKeys,
  isAvailabilityWindow,
  isDateInAvailabilityWindow,
  type VoucherAvailabilityWindow,
} from '../../utils/voucherAvailability';

interface SetupResult {
  setupEmailSent?: boolean;
  setupComplete?: boolean;
  retryAfterSeconds?: number;
}

interface PublicVoucher {
  expiresAt?: string;
  isTest?: boolean;
  code: string;
  status: string;
  recipientName?: string;
  recipientEmail?: string;
  product: {
    name: string;
    description: string;
    aircraftMode: string;
    durationMinutes: number;
    bookingBlockMinutes: number;
    bookingInstructions: string;
  };
}

interface VoucherSlot {
  bookingId?: string;
  startTime: string;
  endTime: string;
  localDateKey?: string;
  localDateLabel?: string;
  localDateShortLabel?: string;
  localTimeLabel?: string;
  timeZone?: string;
  aircraftId: string;
  aircraftLabel: string;
  instructorId: string;
  instructorName: string;
  rescheduleAllowed?: boolean;
  rescheduleDeadline?: string;
}

const VOUCHER_TIME_ZONE = 'Australia/Sydney';
const CALENDAR_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// The SDK wraps voucher validation messages in the HTTP response. Keep server
// failures and non-JSON gateway responses off the public page.
const voucherErrorMessage = async (error: unknown, fallback: string) => {
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response;
    if (![400, 403, 404, 409, 410].includes(response.status) ||
        !response.headers.get('content-type')?.includes('application/json')) return fallback;
  }
  return getSupabaseFunctionErrorMessage(error, fallback);
};

const getInitialCode = () => {
  const params = new URLSearchParams(window.location.search);
  return (params.get('voucherCode') || params.get('code') || '').trim().toUpperCase();
};

export const TrialVoucherRedeemPage: React.FC = () => {
  const { user, logout } = useAuth();
  const shop = useVoucherShopContent();
  const [code, setCode] = useState(getInitialCode);
  const [verificationError, setVerificationError] = useState('');
  const [voucher, setVoucher] = useState<PublicVoucher | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [redeemed, setRedeemed] = useState<SetupResult | null>(null);
  const [retryAt, setRetryAt] = useState<Date | null>(null);
  useEffect(() => {
    if (!redeemed?.retryAfterSeconds) {
      setRetryAt(null);
      return;
    }
    const wait = redeemed.retryAfterSeconds * 1000;
    setRetryAt(new Date(Date.now() + wait));
    const timer = window.setTimeout(() => setRetryAt(null), wait);
    return () => window.clearTimeout(timer);
  }, [redeemed]);
  const [slots, setSlots] = useState<VoucherSlot[]>([]);
  const [bookedSlot, setBookedSlot] = useState<VoucherSlot | null>(null);
  const [form, setForm] = useState({ fullName: '', email: '', phone: '' });
  const [confirmationEmailSent, setConfirmationEmailSent] = useState(false);
  const [selectedSlotDate, setSelectedSlotDate] = useState('');
  const [availabilityAutoLoadedForCode, setAvailabilityAutoLoadedForCode] = useState('');
  const [needsSetup, setNeedsSetup] = useState(false);
  const [availabilityHydrating, setAvailabilityHydrating] = useState(false);
  const [availabilityWindow, setAvailabilityWindow] = useState<VoucherAvailabilityWindow | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const isVoucherAccountUser = Boolean(user?.portalAccessScope === 'trial_voucher');
  const isFullPortalUserOnVoucherPage = Boolean(user && !isVoucherAccountUser);

  const saveVoucher = async (mobile: boolean) => {
    if (!voucher?.expiresAt || downloading) return;
    setDownloading(true);
    try {
      const { downloadTrialVoucher } = await import('../../utils/trialVoucherCertificate');
      await downloadTrialVoucher({
        code: voucher.code, recipient: voucher.recipientName || 'Gift voucher recipient',
        product: voucher.product.name, flightMinutes: voucher.product.durationMinutes,
        expiresAt: new Date(voucher.expiresAt), test: voucher.isTest, mobile,
        redeemUrl: `${window.location.origin}/trial-flight-voucher?voucherCode=${encodeURIComponent(voucher.code)}`,
      }, `BFC-trial-flight-${mobile ? 'mobile' : 'A4'}.pdf`);
    } catch {
      toast.error('Couldn’t download the voucher. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  const loadLinkedVoucher = async (linkedCode = code) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'my-voucher', code: linkedCode },
      });
      if (error) throw error;
      setVoucher(data.voucher);
      setCode(data.voucher?.code || '');
      setRedeemed({});
      setNeedsSetup(Boolean(data.passwordSetupRequired));
      setRescheduling(false);
      const linkedSlots = data.slots || [];
      setAvailabilityWindow(isAvailabilityWindow(data.availabilityWindow) ? data.availabilityWindow : null);
      setBookedSlot(data.booking || null);
      if (data.passwordSetupRequired) {
        setSlots([]);
        return;
      }
      if (data?.error) throw new Error(data.error);
      setSlots(linkedSlots);
    } catch (error) {
      setVoucher(null);
      setVerificationError(await voucherErrorMessage(error, 'Could not load your voucher'));
    } finally {
      setLoading(false);
    }
  };

  const verifyVoucher = async (nextCode = code) => {
    if (!nextCode.trim()) {
      setVerificationError('Enter your voucher code.');
      return;
    }
    setVerificationError('');
    setLoading(true);
    setRedeemed(null);
    setNeedsSetup(false);
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'verify', code: nextCode },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (isVoucherAccountUser && ['redeemed', 'booked'].includes(data.voucher?.status)) {
        await loadLinkedVoucher(data.voucher.code || nextCode);
        return;
      }
      setVoucher(data.voucher);
      setCode(data.voucher?.code || nextCode);
      setRescheduling(false);
      setForm(current => ({
        ...current,
        fullName: current.fullName || data.voucher?.recipientName || '',
        email: current.email || data.voucher?.recipientEmail || '',
      }));
    } catch (error) {
      setVoucher(null);
      setVerificationError(await voucherErrorMessage(error, 'We couldn’t check this voucher. Try again later or contact Bendigo Flying Club.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Checking a code must never send an invitation or invalidate a previous one.
    // A returning customer may be opening a new, unclaimed gift.
    if (code) void verifyVoucher(code);
    else if (isVoucherAccountUser) void loadLinkedVoucher();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVoucherAccountUser]);

  const redeemVoucher = async () => {
    if (!voucher) return;
    if (!form.fullName || !form.email || !form.phone) {
      toast.error('Full name, email and phone are required');
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'redeem', code, ...form },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (isVoucherAccountUser && user?.email?.toLowerCase() === form.email.trim().toLowerCase()) {
        await loadLinkedVoucher(code);
        return;
      }
      setNeedsSetup(true);
      setRedeemed({ setupEmailSent: data.setupEmailSent, setupComplete: data.setupComplete, retryAfterSeconds: data.retryAfterSeconds });
      setVoucher(data.voucher || { ...voucher, status: 'redeemed' });
    } catch (error) {
      toast.error(await voucherErrorMessage(error, 'Could not redeem voucher'));
    } finally {
      setLoading(false);
    }
  };

  const sendPasswordSetup = async () => {
    if (!code.trim() || retryAt || loading) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'resend-setup', code },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setRedeemed({ setupEmailSent: data.setupEmailSent, setupComplete: data.setupComplete, retryAfterSeconds: data.retryAfterSeconds });
      if (data.setupEmailSent) toast.success('A new link has been emailed.');
    } catch (error) {
      toast.error(await voucherErrorMessage(error, 'Could not email the link'));
    } finally {
      setLoading(false);
    }
  };

  const loadAvailability = async (
    nextCode = code,
    mode: 'booking' | 'reschedule' = 'booking',
    date?: string
  ) => {
    if (!nextCode.trim()) return;
    setAvailabilityHydrating(true);
    if (date) {
      setSelectedSlotDate(date);
      setSlots([]);
    }
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: {
          action: mode === 'reschedule' ? 'reschedule-availability' : 'availability',
          code: nextCode,
          ...(date ? { date } : {}),
        },
      });
      if (error) throw error;
      if (data?.passwordSetupRequired) {
        setSlots([]);
        if (data.booking) setBookedSlot(data.booking);
        setNeedsSetup(true);
        return;
      }
      if (data?.error) throw new Error(data.error);
      setSlots(data.slots || []);
      setAvailabilityWindow(isAvailabilityWindow(data.availabilityWindow) ? data.availabilityWindow : null);
      if (data.booking) setBookedSlot(data.booking);
      if (mode === 'reschedule') {
        if (!date) setSelectedSlotDate('');
        setRescheduling(true);
      }
    } catch (error) {
      toast.error(await voucherErrorMessage(error, 'Could not load available times'));
    } finally {
      setAvailabilityHydrating(false);
    }
  };

  const bookSlot = async (slot: VoucherSlot) => {
    if (!user) {
      toast.error('Sign in before booking a time');
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: {
          action: rescheduling ? 'reschedule' : 'book',
          code,
          startTime: slot.startTime,
          aircraftId: slot.aircraftId,
          instructorId: slot.instructorId,
        },
      });
      if (error) throw error;
      if (data?.passwordSetupRequired) {
        setNeedsSetup(true);
        return;
      }
      if (data?.error) throw new Error(data.error);
      setBookedSlot(data.booking || slot);
      setConfirmationEmailSent(Boolean(data.confirmationEmailSent));
      setVoucher(current => current ? { ...current, status: 'booked' } : current);
      setSlots([]);
      setRescheduling(false);
      toast.success(rescheduling
        ? data.confirmationEmailSent
          ? 'Trial flight rescheduled and confirmation emailed'
          : 'Trial flight rescheduled'
        : data.confirmationEmailSent
          ? 'Trial flight booked and confirmation emailed'
          : 'Trial flight booked');
    } catch (error) {
      toast.error(await voucherErrorMessage(error, rescheduling ? 'Could not reschedule this booking' : 'Could not book this time'));
      await loadAvailability(code, rescheduling ? 'reschedule' : 'booking', selectedSlotDate || undefined);
    } finally {
      setLoading(false);
    }
  };

  const startReschedule = async () => {
    if (!bookedSlot || !code) return;
    await loadAvailability(code, 'reschedule');
  };

  const cancelReschedule = () => {
    setRescheduling(false);
    setSlots([]);
    setSelectedSlotDate('');
  };

  const formatSlotDate = (slotOrValue: VoucherSlot | string) => {
    if (typeof slotOrValue !== 'string' && slotOrValue.localDateShortLabel) return slotOrValue.localDateShortLabel;
    const value = typeof slotOrValue === 'string' ? slotOrValue : slotOrValue.startTime;
    return new Intl.DateTimeFormat('en-AU', {
      timeZone: VOUCHER_TIME_ZONE,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(new Date(value));
  };

  const formatSlotTime = (slotOrStart: VoucherSlot | string, fallbackEnd?: string) => {
    if (typeof slotOrStart !== 'string' && slotOrStart.localTimeLabel) return slotOrStart.localTimeLabel;
    const start = typeof slotOrStart === 'string' ? slotOrStart : slotOrStart.startTime;
    const end = typeof slotOrStart === 'string' ? fallbackEnd || slotOrStart : slotOrStart.endTime;
    const formatter = new Intl.DateTimeFormat('en-AU', {
      timeZone: VOUCHER_TIME_ZONE,
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    return `${formatter.format(new Date(start))} - ${formatter.format(new Date(end))}`;
  };

  const slotDateKey = (slot: VoucherSlot) => {
    if (slot.localDateKey) return slot.localDateKey;
    const parts = new Intl.DateTimeFormat('en-AU', {
      timeZone: VOUCHER_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(slot.startTime));
    const value = (type: string) => parts.find(part => part.type === type)?.value || '';
    return `${value('year')}-${value('month')}-${value('day')}`;
  };
  const flightDurationLabel = voucher?.product.durationMinutes
    ? `${voucher.product.durationMinutes} min trial flight`
    : 'Trial flight';

  const formatSlotDateHeading = (slotOrValue: VoucherSlot | string) => {
    if (typeof slotOrValue !== 'string' && slotOrValue.localDateLabel) return slotOrValue.localDateLabel;
    const value = typeof slotOrValue === 'string' ? slotOrValue : slotOrValue.startTime;
    return new Intl.DateTimeFormat('en-AU', {
      timeZone: VOUCHER_TIME_ZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(value));
  };

  const groupedSlots = useMemo(() => {
    const groups = new Map<string, VoucherSlot[]>();
    [...slots]
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
      .forEach(slot => {
        const key = slotDateKey(slot);
        groups.set(key, [...(groups.get(key) || []), slot]);
      });

    return Array.from(groups.entries()).map(([dateKey, items]) => ({
      dateKey,
      label: formatSlotDateHeading(items[0]),
      slots: items,
    }));
  }, [slots]);

  const groupedSlotMap = useMemo(
    () => new Map(groupedSlots.map(group => [group.dateKey, group])),
    [groupedSlots]
  );

  const availableMonthKeys = useMemo(
    () => availabilityMonthKeys(availabilityWindow),
    [availabilityWindow]
  );

  const [calendarMonthKey, setCalendarMonthKey] = useState('');

  useEffect(() => {
    if (!availableMonthKeys.length) {
      setCalendarMonthKey('');
      return;
    }
    setCalendarMonthKey(current => {
      if (current && availableMonthKeys.includes(current)) return current;
      return availableMonthKeys[0];
    });
  }, [availableMonthKeys]);

  const calendarMonth = useMemo(() => {
    if (!calendarMonthKey) return null;
    const [year, month] = calendarMonthKey.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 0));
    const leadingDays = (monthStart.getUTCDay() + 6) % 7;
    const totalCells = Math.ceil((leadingDays + monthEnd.getUTCDate()) / 7) * 7;
    const monthLabel = new Intl.DateTimeFormat('en-AU', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(monthStart);
    const days = Array.from({ length: totalCells }, (_, index) => {
      const date = new Date(Date.UTC(year, month - 1, 1 - leadingDays + index));
      const dateKey = date.toISOString().slice(0, 10);
      const group = groupedSlotMap.get(dateKey);
      return {
        dateKey,
        dayNumber: date.getUTCDate(),
        isCurrentMonth: date.getUTCMonth() === month - 1,
        isBookableDate: isDateInAvailabilityWindow(dateKey, availabilityWindow),
        slotsCount: group?.slots.length || 0,
      };
    });
    return { label: monthLabel, days };
  }, [availabilityWindow, calendarMonthKey, groupedSlotMap]);

  const currentMonthIndex = calendarMonthKey ? availableMonthKeys.indexOf(calendarMonthKey) : -1;

  const showPreviousCalendarMonth = () => {
    if (currentMonthIndex <= 0) return;
    setCalendarMonthKey(availableMonthKeys[currentMonthIndex - 1]);
  };

  const showNextCalendarMonth = () => {
    if (currentMonthIndex < 0 || currentMonthIndex >= availableMonthKeys.length - 1) return;
    setCalendarMonthKey(availableMonthKeys[currentMonthIndex + 1]);
  };

  const visibleSlotGroups = useMemo(
    () => selectedSlotDate
      ? groupedSlots.filter(group => group.dateKey === selectedSlotDate)
      : [],
    [groupedSlots, selectedSlotDate]
  );

  const canRescheduleBookedSlot = Boolean(bookedSlot && (
    bookedSlot.rescheduleAllowed ??
    (Date.now() <= new Date(bookedSlot.startTime).getTime() - 72 * 60 * 60 * 1000)
  ));
  const rescheduleDeadlineLabel = bookedSlot?.rescheduleDeadline
    ? new Intl.DateTimeFormat('en-AU', {
        timeZone: VOUCHER_TIME_ZONE,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(bookedSlot.rescheduleDeadline))
    : null;
  const canChooseTime = Boolean(isVoucherAccountUser && !needsSetup && ((voucher?.status === 'redeemed' && !bookedSlot) || rescheduling));

  useEffect(() => {
    if (rescheduling || !canChooseTime || !code || availabilityWindow || availabilityAutoLoadedForCode === code) return;
    setAvailabilityAutoLoadedForCode(code);
    void loadAvailability(code);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availabilityAutoLoadedForCode, availabilityWindow, canChooseTime, code, rescheduling]);

  const archer = voucher && /\barcher\b/i.test(`${voucher.product.aircraftMode} ${voucher.product.name}`);

  return (
    <PublicVoucherPage actions={
      <div className="flex flex-wrap items-center gap-x-2">
        {!isVoucherAccountUser && (
          <a href="/trial-flight-gift-vouchers" className={voucherPageActionClass}>
            <Gift className="h-5 w-5" aria-hidden="true" /> Buy a voucher
          </a>
        )}
        {user && <button type="button" onClick={logout} className={voucherPageActionClass}>Sign out</button>}
      </div>
    }>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-6">
        <section aria-labelledby="voucher-title" className="min-w-0 lg:col-start-1 lg:row-start-1">
          <VoucherPageIntro location={shop.location} title={shop.redeemHeadline} description={shop.redeemIntroduction} />
        </section>

        <section aria-labelledby="redeem-heading" className={`${voucherPagePanelClass} lg:col-start-2 lg:row-start-1 lg:row-span-2`}>
          <h2 id="redeem-heading" className="text-3xl font-bold tracking-tight">
            {voucher ? 'Your trial flight voucher' : 'Find your voucher'}
          </h2>
          {user && <p className="mt-2 break-words text-sm text-slate-600">Signed in as <strong>{user.name || user.email}</strong></p>}
          <form className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={event => { event.preventDefault(); void verifyVoucher(); }}>
            <label className="min-w-0 flex-1 text-sm font-semibold">
              Voucher code
              <input
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                value={code}
                readOnly={loading}
                aria-describedby={verificationError ? 'voucher-check-error' : undefined}
                onChange={event => {
                  setVerificationError('');
                  if (voucher) {
                    setBookedSlot(null);
                    setSlots([]);
                    setRedeemed(null);
                    setVoucher(null);
                    setForm({ fullName: '', email: '', phone: '' });
                  }
                  setCode(event.target.value.toUpperCase());
                }}
                placeholder="BFC-XXXX-XXXX-XXXX"
                className={`${voucherPageFieldClass} font-mono`}
              />
            </label>
            <button type="submit" disabled={loading} className={`${voucherPagePrimaryClass} sm:w-auto`}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Ticket className="h-4 w-4" aria-hidden="true" />}
              Check voucher
            </button>
          </form>
          {verificationError && (
            <p id="voucher-check-error" role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
              {verificationError}
            </p>
          )}

            {voucher && (
              <div className="mt-6 space-y-5">
                <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    <div>
                      <h3 className="font-bold text-slate-950">{voucher.product.name}</h3>
                      <p className="mt-1 text-sm leading-6 text-slate-700">{voucher.product.description}</p>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                    <div className="rounded-xl bg-white p-3">
                      <p className="text-xs font-semibold uppercase text-slate-500">Flight</p>
                      <p className="font-bold">{voucher.product.durationMinutes} min · {voucher.product.bookingBlockMinutes} min including briefing</p>
                    </div>
                    <div className="rounded-xl bg-white p-3">
                      <p className="text-xs font-semibold uppercase text-slate-500">Location</p>
                      <p className="font-bold">{shop.location}</p>
                    </div>
                  </div>
                </div>

                {voucher.expiresAt && voucher.status !== 'booked' && (
                  <p className="font-semibold">Book by {voucherExpiryLabel(voucher.expiresAt)}</p>
                )}
                {voucher.expiresAt && voucher.status === 'issued' && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold">
                    <span>{downloading ? 'Preparing PDF…' : 'Save your voucher'}</span>
                    {[false, true].map(mobile => (
                      <button key={String(mobile)} type="button" disabled={downloading} onClick={() => void saveVoucher(mobile)}
                        className="min-h-11 text-blue-800 underline underline-offset-4 disabled:opacity-60">
                        {mobile ? 'Mobile PDF' : 'A4 PDF'}
                      </button>
                    ))}
                  </div>
                )}
                {!redeemed && voucher.status === 'issued' ? (
                  <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void redeemVoucher(); }}>
                    <h3 className="font-bold">Your contact details</h3>
                    <label className="space-y-1.5">
                      <span className="block text-sm font-semibold">Full name</span>
                      <input autoComplete="name" value={form.fullName} onChange={e => setForm(f => ({ ...f, fullName: e.target.value }))} className={voucherPageFieldClass} />
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-sm font-semibold">Email</span>
                      <input type="email" autoComplete="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} className={voucherPageFieldClass} />
                    </label>
                    <label className="space-y-1.5">
                      <span className="block text-sm font-semibold">Phone</span>
                      <PhoneInput autoComplete="tel" value={form.phone} onValueChange={phone => setForm(f => ({ ...f, phone }))} className={voucherPageFieldClass} />
                    </label>
                    <button type="submit" disabled={loading} className={voucherPagePrimaryClass}>Continue</button>
                  </form>
                ) : null}

                {voucher.status !== 'issued' && (!user || needsSetup || isFullPortalUserOnVoucherPage) && (
                  <div className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-blue-950" role="status">
                    <h3 className="font-bold">
                      {redeemed?.setupEmailSent ? 'Check your inbox' : voucher.status === 'booked' ? 'Your flight is booked' : 'Your voucher is linked'}
                    </h3>
                    <p className="text-sm leading-6">
                      {redeemed?.setupComplete
                        ? 'Your account is already set up. Sign in to manage your flight, or use Forgot password on the sign-in page.'
                        : redeemed?.setupEmailSent
                        ? 'Open the latest email from Bendigo Flying Club to set your password and manage your flight. Check your junk folder if it hasn’t arrived.'
                        : redeemed?.retryAfterSeconds
                          ? 'A link was already requested. Check your inbox and junk folder for the latest email from Bendigo Flying Club.'
                        : redeemed?.setupEmailSent === false
                          ? 'Your voucher is safe, but we couldn’t send the email. Try again or contact Bendigo Flying Club.'
                          : 'Use the account linked to this voucher to manage the flight. If you haven’t set a password yet, request a link by email.'}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      {retryAt ? (
                        <span className="text-sm">You can request another link after {retryAt.toLocaleString('en-AU', {
                          weekday: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit',
                        })}.</span>
                      ) : !redeemed?.setupComplete && (
                        <button type="button" disabled={loading} onClick={sendPasswordSetup} className={voucherPagePrimaryClass}>
                          {redeemed?.setupEmailSent ? 'Resend email' : 'Email me a setup link'}
                        </button>
                      )}
                      {user
                        ? <button type="button" onClick={logout} className={voucherPageActionClass}>Sign out</button>
                        : <a href="/" className={voucherPageActionClass}>Sign in</a>}
                    </div>
                  </div>
                )}

                {canChooseTime && (
                  <div className="rounded-2xl border border-slate-200 p-3 sm:p-4">
                    <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="font-bold text-slate-950">{rescheduling ? 'Choose a new time' : 'Available times'}</h3>
                        <p className="text-sm text-slate-600">
                          {selectedSlotDate
                            ? `${slots.length} available time${slots.length === 1 ? '' : 's'} on the selected day.`
                            : 'Choose a day to check its available times.'}
                        </p>
                        <p className="mt-1 text-xs font-bold uppercase tracking-wide text-blue-700">
                          Times shown in Bendigo local time
                        </p>
                        <p className="mt-1 text-xs font-medium text-slate-500">
                          {rescheduling
                            ? 'Rescheduling is available online until 3 days before the booked time.'
                            : 'Need today or tomorrow? Please call the club to book short-notice voucher flights.'}
                        </p>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        {rescheduling && (
                          <button
                            type="button"
                            onClick={cancelReschedule}
                            disabled={loading}
                            className="inline-flex items-center justify-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60"
                          >
                            Cancel
                          </button>
                        )}
                        <button onClick={() => loadAvailability(code, rescheduling ? 'reschedule' : 'booking', selectedSlotDate || undefined)} disabled={availabilityHydrating} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60">
                          {availabilityHydrating ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
                          {selectedSlotDate ? 'Refresh day' : 'Refresh calendar'}
                        </button>
                      </div>
                    </div>
                    <p className="mb-4 text-sm leading-6 text-slate-600">
                      Want a longer flight or a different aircraft?{' '}
                      <a
                        href="mailto:bfc@bendigoflyingclub.com.au?subject=Trial%20flight%20voucher%20upgrade"
                        className="font-semibold text-blue-800 underline underline-offset-2"
                      >
                        Ask the club about an upgrade
                      </a>.
                    </p>
                    {calendarMonth && availabilityWindow && (
                      <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-2 sm:p-3">
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={showPreviousCalendarMonth}
                            disabled={currentMonthIndex <= 0}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                            aria-label="Previous available month"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <p className="text-center font-bold text-slate-950">{calendarMonth.label}</p>
                          <button
                            type="button"
                            onClick={showNextCalendarMonth}
                            disabled={currentMonthIndex < 0 || currentMonthIndex >= availableMonthKeys.length - 1}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                            aria-label="Next available month"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-slate-500 sm:text-[11px] sm:tracking-wide">
                          {CALENDAR_WEEKDAYS.map(day => (
                            <div key={day} className="py-1">{day}</div>
                          ))}
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {calendarMonth.days.map(day => {
                            const isSelected = selectedSlotDate === day.dateKey;
                            const hasSlots = day.slotsCount > 0;
                            const dateLabel = formatSlotDateHeading(`${day.dateKey}T12:00:00Z`);
                            const slotLabel = `${day.slotsCount} time${day.slotsCount === 1 ? '' : 's'}`;
                            return (
                              <button
                                key={day.dateKey}
                                type="button"
                                onClick={() => day.isBookableDate && void loadAvailability(code, rescheduling ? 'reschedule' : 'booking', day.dateKey)}
                                disabled={!day.isBookableDate || availabilityHydrating}
                                aria-label={hasSlots ? `${dateLabel}, ${slotLabel}` : dateLabel}
                                aria-pressed={isSelected}
                                className={`min-h-14 min-w-0 rounded-xl border py-1 text-center transition ${
                                  isSelected
                                    ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                                    : day.isBookableDate
                                      ? 'border-blue-100 bg-white text-slate-900 hover:border-blue-300 hover:bg-blue-50'
                                      : 'border-transparent bg-transparent text-slate-300'
                                } ${!day.isCurrentMonth ? 'opacity-40' : ''}`}
                              >
                                <span className="block text-sm font-black">{day.dayNumber}</span>
                                {hasSlots && (
                                  <span className={`mt-0.5 block text-[10px] font-semibold ${isSelected ? 'text-blue-100' : 'text-blue-700'}`}>
                                    {day.slotsCount}<span className="hidden sm:inline"> time{day.slotsCount === 1 ? '' : 's'}</span>
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <div className="mt-3 rounded-xl bg-white px-3 py-2">
                          <p className="text-xs text-slate-500">
                            {selectedSlotDate
                              ? `Showing times for ${groupedSlotMap.get(selectedSlotDate)?.label || formatSlotDateHeading(`${selectedSlotDate}T12:00:00Z`)}.`
                              : 'Select a day to show available times.'}
                          </p>
                        </div>
                      </div>
                    )}
                    <div className="max-h-[30rem] space-y-4 overflow-y-auto pr-1">
                      {availabilityWindow && !selectedSlotDate && (
                        <div className="rounded-xl bg-blue-50 p-4 text-sm font-medium text-blue-800">
                          Choose a day on the calendar above to see the available times for that day.
                        </div>
                      )}
                      {visibleSlotGroups.map(group => (
                        <div key={group.dateKey} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <div>
                              <p className="font-bold text-slate-950">{group.label}</p>
                              <p className="text-xs text-slate-500">
                                {group.slots.length} available time{group.slots.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <CalendarDays className="h-5 w-5 text-blue-600" />
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {group.slots.map(slot => (
                              <button
                                key={`${slot.startTime}-${slot.aircraftId}-${slot.instructorId}`}
                                onClick={() => bookSlot(slot)}
                                disabled={loading}
                                className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-blue-300 hover:bg-blue-50 disabled:opacity-60"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div>
                                    <p className="text-base font-black text-slate-950">{formatSlotTime(slot)}</p>
                                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{formatSlotDate(slot)} · Bendigo local time</p>
                                  </div>
                                  <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-700">{rescheduling ? 'Reschedule' : 'Book'}</span>
                                </div>
                                <div className="mt-3 space-y-1 text-sm text-slate-600">
                                  <p>{flightDurationLabel}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      {slots.length === 0 && availabilityHydrating && (
                        <div className="rounded-xl bg-blue-50 p-4 text-sm font-medium text-blue-700">
                          Loading available online voucher times...
                        </div>
                      )}
                      {selectedSlotDate && slots.length === 0 && !availabilityHydrating && (
                        <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                          {rescheduling
                            ? 'No alternate online voucher times are available on this day. Choose another day or contact Bendigo Flying Club for help.'
                            : 'No online voucher times are available on this day. Choose another day, or contact Bendigo Flying Club if you need today or tomorrow.'}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {bookedSlot && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                    <h3 className="font-bold">Trial flight booked</h3>
                    <p className="mt-1 text-sm">
                      {formatSlotDate(bookedSlot)} at {formatSlotTime(bookedSlot)}
                    </p>
                    <p className="mt-1 text-sm font-semibold">{flightDurationLabel}.</p>
                    <p className="mt-3 rounded-xl bg-white/70 px-3 py-2 text-xs leading-5 text-emerald-800">
                      {confirmationEmailSent
                        ? 'A confirmation email has been sent with these booking details.'
                        : 'Your booking is saved. If you do not receive an email, keep these details or contact Bendigo Flying Club.'}
                    </p>
                    {isVoucherAccountUser && (
                      <div className="mt-3">
                        {canRescheduleBookedSlot ? (
                          <button
                            type="button"
                            onClick={startReschedule}
                            disabled={loading || rescheduling}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                          >
                            {loading && rescheduling ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
                            {rescheduling ? 'Choose a new time above' : 'Reschedule booking'}
                          </button>
                        ) : (
                          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                            Online rescheduling closes 3 days before the booking{rescheduleDeadlineLabel ? ` (${rescheduleDeadlineLabel})` : ''}. Please contact Bendigo Flying Club if you need to change this time.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!bookedSlot && voucher.status === 'booked' && isVoucherAccountUser && !needsSetup && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                    <h3 className="font-bold">This voucher has already been booked</h3>
                    <p className="mt-1 text-sm">
                      Contact Bendigo Flying Club if you need help changing the booking.
                    </p>
                  </div>
                )}
              </div>
            )}
        </section>

        <aside aria-labelledby="redeem-help" className="min-w-0 lg:col-start-1 lg:row-start-2">
          <VoucherPagePhoto
            src={archer ? shop.archerPhoto : shop.tecnamPhoto}
            alt={archer ? shop.archerPhotoAlt : shop.tecnamPhotoAlt}
            width={archer ? 500 : 1200}
            height={archer ? 500 : 900}
          />
          <div className="mt-6">
            <h2 id="redeem-help" className="text-xl font-bold">Booking help</h2>
            <p className="mt-2 max-w-xl text-base leading-7 text-slate-700">{shop.redeemBookingHelp}</p>
            <a href="tel:+61354438395" className={`${voucherPageActionClass} -ml-2 mt-1`}>Call (03) 5443 8395</a>
          </div>
        </aside>
      </div>
    </PublicVoucherPage>
  );
};

export default TrialVoucherRedeemPage;
