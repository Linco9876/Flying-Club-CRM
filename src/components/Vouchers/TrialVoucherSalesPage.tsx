import { flightUpgradeCents } from '../../../supabase/functions/_shared/trialVoucherUpgrades.ts';
import { PhoneInput } from '../common/PhoneNumber';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Ticket } from 'lucide-react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { supabase } from '../../lib/supabase';
import { TrialFlightVoucherAircraftMode } from '../../types';
import { StripeTestModeBanner } from '../Billing/StripeTestModeBanner';
import toast from 'react-hot-toast';
import { useVoucherShopContent } from '../../hooks/useVoucherShopContent';
import {
  PublicVoucherPage,
  VoucherPageIntro,
  VoucherPagePhoto,
  voucherPageActionClass,
  voucherPageFieldClass as fieldClass,
  voucherPagePanelClass,
  voucherPagePrimaryClass as primaryButtonClass,
} from './PublicVoucherPage';
import {
  availabilityMonthKeys,
  isAvailabilityWindow,
  isDateInAvailabilityWindow,
  type VoucherAvailabilityWindow,
} from '../../utils/voucherAvailability';

interface PublicVoucherProduct {
  id: string;
  name: string;
  description: string;
  aircraftMode: TrialFlightVoucherAircraftMode;
  durationMinutes: number;
  bookingBlockMinutes: number;
  price: number;
  checkoutAvailable?: boolean;
  bookingAvailable?: boolean;
  bookingSetupMessage?: string;
  bookingInstructions?: string;
  aircraftOptions?: Array<{
    id: string;
    label: string;
    make: string;
    model: string;
    iconKey?: string;
  }>;
  upgradeProductIds?: string[];
  addons?: Array<{
    id: string;
    name: string;
    description: string;
    price: number;
  }>;
}

interface VoucherAircraftGroup {
  key: string;
  label: string;
  model: string;
  family?: 'tecnam' | 'archer';
  products: PublicVoucherProduct[];
}

interface AircraftMedia {
  photo: string;
  alt: string;
  width: number;
  height: number;
  icon: string;
}

interface CheckoutStatus {
  purchase?: { id: string; cents: number; category: 'voucher' } | null;
  status: string;
  paymentStatus: string;
  productName: string;
  emailTo?: string;
  sendToRecipient?: boolean;
  recipientDeliveryAt?: string | null;
  deliveredAt?: string | null;
  checkoutIntent?: 'gift_certificate' | 'book_now';
  purchaserConfirmationSentAt?: string | null;
  recipientConfirmationSentAt?: string | null;
  warning?: string;
}

interface BookNowSlot {
  startTime: string;
  endTime: string;
  localDateKey?: string;
  localDateLabel: string;
  localDateShortLabel: string;
  localTimeLabel: string;
  aircraftId: string;
  aircraftLabel: string;
  instructorId: string;
  instructorName: string;
}

const VOUCHER_TIME_ZONE = 'Australia/Sydney';
const CALENDAR_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULT_FLIGHT_MINUTES = 40;

const formatPrice = (price: number) =>
  price > 0
    ? new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(price)
    : 'Contact for price';

const isValidEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const toDateTimeLocalValue = (date: Date) => {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
};

const aircraftGroupsFor = (products: PublicVoucherProduct[]): VoucherAircraftGroup[] => {
  const groups = new Map<string, VoucherAircraftGroup>();
  for (const product of products) {
    const variants = new Map((product.aircraftOptions || []).map(option => [
      `${option.make || option.label}|${option.model}`.toLowerCase(),
      option,
    ]));
    const aircraft = variants.size === 1 ? variants.values().next().value : undefined;
    const key = aircraft
      ? `${aircraft.make || aircraft.label}|${aircraft.model}`.toLowerCase()
      : product.name.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      const label = aircraft?.make || aircraft?.label || product.name;
      const model = aircraft?.model || '';
      const aircraftName = `${label} ${model}`;
      const family = /\barcher\b/i.test(aircraftName) ? 'archer' : /\btecnam\b/i.test(aircraftName) ? 'tecnam' : undefined;
      group = {
        key,
        label,
        model,
        family,
        products: [],
      };
      groups.set(key, group);
    }
    group.products.push(product);
  }
  return Array.from(groups.values(), group => ({
    ...group,
    products: group.products.sort((a, b) => a.durationMinutes - b.durationMinutes || a.price - b.price),
  }));
};

export const TrialVoucherSalesPage: React.FC = () => {
  const shop = useVoucherShopContent();
  const [products, setProducts] = useState<PublicVoucherProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [productsError, setProductsError] = useState('');
  const [adminContactEmails, setAdminContactEmails] = useState<string[]>([]);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutStatus, setCheckoutStatus] = useState<CheckoutStatus | null>(null);
  const [checkoutStatusLoading, setCheckoutStatusLoading] = useState(false);
  const [originalFlight, setOriginalFlight] = useState<PublicVoucherProduct | null>(null);
  const [upgradeId, setUpgradeId] = useState('');
  const [removedExtras, setRemovedExtras] = useState('');
  const [timeCleared, setTimeCleared] = useState(false);
  const [selectedCatalogProductId, setSelectedCatalogProductId] = useState('');
  const [selectedAircraftKey, setSelectedAircraftKey] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bookNowRequest = useRef(0);
  const checkoutInProgress = useRef(false);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [showImmediateRecipientWarning, setShowImmediateRecipientWarning] = useState(false);
  const [purchaseMode, setPurchaseMode] = useState<'checkout' | 'manual' | 'book-now'>('checkout');
  const [bookNowSlots, setBookNowSlots] = useState<BookNowSlot[]>([]);
  const [bookNowSlotsLoading, setBookNowSlotsLoading] = useState(false);
  const [bookNowSlotsError, setBookNowSlotsError] = useState('');
  const [bookNowAvailabilityWindow, setBookNowAvailabilityWindow] = useState<VoucherAvailabilityWindow | null>(null);
  const [selectedBookNowSlot, setSelectedBookNowSlot] = useState<BookNowSlot | null>(null);
  const [selectedBookNowSlotDate, setSelectedBookNowSlotDate] = useState('');
  const [bookNowCalendarMonthKey, setBookNowCalendarMonthKey] = useState('');
  const [purchaseForm, setPurchaseForm] = useState({
    purchaserName: '',
    purchaserEmail: '',
    purchaserPhone: '',
    recipientName: '',
    recipientEmail: '',
    sendToRecipient: false,
    recipientDeliveryAt: '',
  });
  const minimumDeliveryAt = useMemo(() => toDateTimeLocalValue(new Date(Date.now() + 5 * 60_000)), []);
  const aircraftGroups = useMemo(() => aircraftGroupsFor(products), [products]);
  const selectedAircraft = aircraftGroups.find(group => group.key === selectedAircraftKey)
    ?? aircraftGroups.find(group => group.family === 'tecnam' && group.products.some(product => product.durationMinutes === DEFAULT_FLIGHT_MINUTES))
    ?? aircraftGroups.find(group => group.family === 'tecnam')
    ?? aircraftGroups[0];
  const media: Record<'tecnam' | 'archer', AircraftMedia> = {
    tecnam: { photo: shop.tecnamPhoto, alt: shop.tecnamPhotoAlt, width: 1200, height: 900, icon: shop.tecnamIcon },
    archer: { photo: shop.archerPhoto, alt: shop.archerPhotoAlt, width: 500, height: 500, icon: shop.archerIcon },
  };
  const upgrades = originalFlight && purchaseMode !== 'manual'
    ? products.filter(flight => originalFlight.upgradeProductIds?.includes(flight.id) &&
        flight.checkoutAvailable && flight.bookingAvailable && flightUpgradeCents(originalFlight, flight) > 0)
      .sort((a, b) => a.price - b.price || a.durationMinutes - b.durationMinutes)
    : [];
  const upgrade = upgrades.find(flight => flight.id === upgradeId);
  const selectedProduct = upgrade ?? originalFlight;
  const upgradeCents = originalFlight && upgrade ? flightUpgradeCents(originalFlight, upgrade) : 0;
  const aircraftFor = (flight: PublicVoucherProduct) => aircraftGroups.find(group => group.products.some(item => item.id === flight.id));
  const selectedMedia = media[(upgrade && aircraftFor(upgrade)?.family) || selectedAircraft?.family || 'tecnam'];
  const publicAircraftLabel = (group: VoucherAircraftGroup) =>
    (group.family === 'archer' ? shop.archerLabel : group.family === 'tecnam' ? shop.tecnamLabel : '') || group.label;
  const flightLabel = (flight: PublicVoucherProduct) => {
    const group = aircraftFor(flight);
    return group?.family && group.products.filter(item => item.durationMinutes === flight.durationMinutes).length === 1
      ? publicAircraftLabel(group) : flight.name;
  };
  const selectedCatalogProduct = selectedAircraft?.products.find(product => product.id === selectedCatalogProductId)
    ?? selectedAircraft?.products.find(product => product.durationMinutes === DEFAULT_FLIGHT_MINUTES)
    ?? selectedAircraft?.products[0];
  const selectAircraft = (group: VoucherAircraftGroup) => {
    const sameDuration = group.products.find(product => product.durationMinutes === selectedCatalogProduct?.durationMinutes);
    setSelectedAircraftKey(group.key);
    setSelectedCatalogProductId((sameDuration || group.products[0]).id);
  };
  const selectedProductAddons = selectedProduct?.addons || [];
  const selectedAddons = selectedProductAddons.filter(addon => selectedAddonIds.includes(addon.id));
  const selectedCheckoutTotal = Number(selectedProduct?.price || 0)
    + selectedAddons.reduce((total, addon) => total + Number(addon.price || 0), 0);
  const allowsOnlineCheckout = Boolean(selectedCatalogProduct?.checkoutAvailable && selectedCatalogProduct?.bookingAvailable);
  const isBookNow = purchaseMode === 'book-now';

  const focusStep = () => {
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
      headingRef.current?.scrollIntoView({ block: 'start' });
    });
  };

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setProductsError('');
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'products' },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const nextProducts = data?.products || [];
      setProducts(nextProducts);
      setAdminContactEmails(Array.isArray(data?.contactEmails) ? data.contactEmails : []);
    } catch (error) {
      console.error('Failed to load trial flight voucher products:', error);
      setProducts([]);
      setAdminContactEmails([]);
      setProductsError('Try again, or contact the club to arrange a voucher.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (!sessionId) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const loadCheckoutStatus = async (attempt = 0) => {
      if (cancelled) return;
      if (attempt === 0) setCheckoutStatusLoading(true);
      try {
        const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
          body: { action: 'checkout-status', sessionId },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        const nextStatus = data?.checkout || null;
        if (cancelled) return;
        setCheckoutStatus(nextStatus);
        if (nextStatus?.paymentStatus === 'paid' && nextStatus.purchase) {
          const { id, cents, category } = nextStatus.purchase;
          window.dispatchEvent(new CustomEvent('bfc:purchase', {
            detail: { id, cents, category, redirect: params.get('intent') === 'book' && Boolean(nextStatus.code) },
          }));
        }
        if (nextStatus?.paymentStatus === 'paid' && params.get('intent') === 'book' && nextStatus.code) {
          window.location.href = `/trial-flight-voucher?voucherCode=${encodeURIComponent(nextStatus.code)}`;
          return;
        }
        const awaitingBooking = nextStatus?.paymentStatus === 'paid' && nextStatus.checkoutIntent === 'book_now' &&
          nextStatus.status === 'issued' && !nextStatus.purchaserConfirmationSentAt;
        if ((nextStatus?.paymentStatus === 'pending' || awaitingBooking) && attempt < 8) {
          retryTimer = setTimeout(() => void loadCheckoutStatus(attempt + 1), 2500);
        }
      } catch (error) {
        console.error('Failed to load voucher checkout status:', error);
        if (!cancelled) setCheckoutStatus(null);
      } finally {
        if (!cancelled && attempt === 0) setCheckoutStatusLoading(false);
      }
    };

    void loadCheckoutStatus();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const checkoutMessage = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') === 'success') {
      if (checkoutStatusLoading) return 'Checking your voucher email status...';
      if (checkoutStatus?.paymentStatus === 'refunded') return 'This payment has been refunded. The voucher is no longer valid.';
      if (checkoutStatus?.status === 'cancelled' || checkoutStatus?.status === 'expired') {
        return 'This voucher is no longer active. Contact Bendigo Flying Club if you need help.';
      }
      if (checkoutStatus?.paymentStatus === 'failed') {
        return 'Payment was unsuccessful or the checkout expired. No voucher was issued. If you see a charge, contact Bendigo Flying Club before trying again.';
      }
      if (checkoutStatus?.paymentStatus === 'paid') {
        if (checkoutStatus.checkoutIntent === 'book_now') {
          if (checkoutStatus.purchaserConfirmationSentAt) {
            return `Payment received. Your trial flight booking is confirmed and the booking details have been emailed to ${checkoutStatus.emailTo || 'the purchaser'}.`;
          }
          return 'Payment received. Your booking confirmation is being finalised. If the email does not arrive shortly, contact Bendigo Flying Club.';
        }
        if (checkoutStatus.deliveredAt) {
          return `Payment received. Your ${checkoutStatus.productName} email has been sent to ${checkoutStatus.emailTo || 'the nominated email address'}.`;
        }
        if (checkoutStatus.warning) {
          return `Payment received for ${checkoutStatus.productName}. If the voucher email does not arrive shortly, please contact Bendigo Flying Club. Do not pay again.`;
        }
        if (checkoutStatus.sendToRecipient && checkoutStatus.recipientDeliveryAt) {
          return `Payment received. Your ${checkoutStatus.productName} email is scheduled for ${new Date(checkoutStatus.recipientDeliveryAt).toLocaleString()}.`;
        }
        return `Payment received. Your ${checkoutStatus.productName} email is queued for delivery to ${checkoutStatus.emailTo || 'the nominated email address'}.`;
      }
      if (checkoutStatus?.paymentStatus === 'pending') {
        return `We are waiting for payment confirmation for ${checkoutStatus.productName}. We’ll email you when it clears. Please don’t pay again.`;
      }
      return 'We couldn’t confirm this payment yet. Check your inbox or contact Bendigo Flying Club before paying again.';
    }
    if (params.get('checkout') === 'cancelled') {
      return 'Checkout was cancelled. You can start again or contact the club for help.';
    }
    return '';
  }, [checkoutStatus, checkoutStatusLoading]);

  const buildMailtoHref = (
    product?: PublicVoucherProduct,
    form?: typeof purchaseForm
  ) => {
    const recipients = adminContactEmails.length > 0
      ? adminContactEmails.join(',')
      : 'bfc@bendigoflyingclub.com.au';
    const subject = encodeURIComponent('Trial flight gift voucher purchase');
    const voucherLines = product
      ? [
          `Preferred voucher: ${product.name}`,
          `Flight time: ${product.durationMinutes} minutes`,
          `Advertised price: ${formatPrice(product.price)}`,
          ...(selectedAddons.length > 0
            ? [
                'Selected add-ons:',
                ...selectedAddons.map(addon => `- ${addon.name}: ${formatPrice(addon.price)}`),
              ]
            : []),
        ]
      : [
          'Preferred voucher:',
        ];
    const deliveryLines = form
      ? [
          `Purchaser name: ${form.purchaserName.trim() || ''}`,
          `Purchaser email: ${form.purchaserEmail.trim() || ''}`,
          `Purchaser phone: ${form.purchaserPhone.trim() || ''}`,
          `Send direct to recipient: ${form.sendToRecipient ? 'Yes' : 'No - send to purchaser'}`,
          `Recipient name: ${form.recipientName.trim() || ''}`,
          `Recipient email: ${form.recipientEmail.trim() || ''}`,
          `Preferred recipient send date/time: ${
            form.sendToRecipient && form.recipientDeliveryAt
              ? new Date(form.recipientDeliveryAt).toLocaleString()
              : form.sendToRecipient
                ? 'As soon as payment/manual issue is complete'
                : 'Not applicable'
          }`,
        ]
      : [
          'Recipient name:',
          'Recipient email:',
          'Purchaser name:',
          'Purchaser email:',
          'Phone:',
          'Send direct to recipient: Yes / No',
          'Preferred recipient send date/time:',
        ];
    const body = encodeURIComponent(
      [
        'Hi Bendigo Flying Club,',
        '',
        'I would like to purchase a trial instructional flight gift voucher.',
        '',
        ...voucherLines,
        '',
        ...deliveryLines,
        '',
        'Please let me know the next steps.',
        '',
        'Thank you.',
      ].join('\n')
    );
    return `mailto:${recipients}?subject=${subject}&body=${body}`;
  };
  const mailtoHref = buildMailtoHref();

  const changePurchaseStep = (
    product: PublicVoucherProduct | null,
    mode: 'checkout' | 'manual' | 'book-now' = 'checkout'
  ) => {
    bookNowRequest.current += 1;
    setOriginalFlight(product);
    setUpgradeId('');
    setRemovedExtras('');
    setTimeCleared(false);
    if (product) {
      setSelectedAddonIds(ids => ids.filter(id => product.addons?.some(addon => addon.id === id)));
    }
    setCheckoutError('');
    setShowImmediateRecipientWarning(false);
    setPurchaseMode(mode);
    setBookNowSlots([]);
    setBookNowSlotsLoading(false);
    setBookNowAvailabilityWindow(null);
    setBookNowSlotsError('');
    setSelectedBookNowSlot(null);
    setSelectedBookNowSlotDate('');
    setBookNowCalendarMonthKey('');
    if (mode === 'book-now' && product) void loadBookNowSlots(product.id);
    focusStep();
  };

  const chooseFlight = (flight: PublicVoucherProduct) => {
    if (!originalFlight || flight.id === selectedProduct?.id || checkoutInProgress.current) return;
    const compatible = new Set(flight.addons?.map(addon => addon.id));
    const removed = selectedAddons.filter(addon => !compatible.has(addon.id));
    setSelectedAddonIds(ids => ids.filter(id => compatible.has(id)));
    setUpgradeId(flight.id === originalFlight.id ? '' : flight.id);
    setRemovedExtras(removed.map(addon => addon.name).join(', '));
    setTimeCleared(isBookNow && !!selectedBookNowSlot);
    setCheckoutError('');
    setShowImmediateRecipientWarning(false);
    // A longer flight or a different aircraft has its own availability and
    // instructor order. Keep the date but clear the previous time immediately.
    if (isBookNow) void loadBookNowSlots(flight.id, selectedBookNowSlotDate || undefined);
  };

  const loadBookNowSlots = async (productId: string, date?: string) => {
    const request = ++bookNowRequest.current;
    setBookNowSlotsLoading(true);
    setBookNowSlotsError('');
    setCheckoutError('');
    setShowImmediateRecipientWarning(false);
    setSelectedBookNowSlot(null);
    if (date) {
      setSelectedBookNowSlotDate(date);
      setBookNowSlots([]);
    } else {
      setSelectedBookNowSlotDate('');
    }
    try {
      const { data, error } = await supabase.functions.invoke('trial-voucher-public', {
        body: { action: 'book-now-availability', productId, ...(date ? { date } : {}) },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (request !== bookNowRequest.current) return;
      const slots = Array.isArray(data?.slots) ? data.slots : [];
      setBookNowSlots(slots);
      setBookNowAvailabilityWindow(isAvailabilityWindow(data?.availabilityWindow) ? data.availabilityWindow : null);
    } catch (error) {
      if (request !== bookNowRequest.current) return;
      console.error('Failed to load book-now trial flight slots:', error);
      setBookNowSlots([]);
      setBookNowSlotsError('Could not load flight times. Please try again.');
    } finally {
      if (request === bookNowRequest.current) setBookNowSlotsLoading(false);
    }
  };

  const bookNowSlotDateKey = (slot: BookNowSlot) => {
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

  const formatBookNowDateHeading = (slotOrValue: BookNowSlot | string) => {
    if (typeof slotOrValue !== 'string' && slotOrValue.localDateLabel) return slotOrValue.localDateLabel;
    const value = typeof slotOrValue === 'string' ? slotOrValue : slotOrValue.startTime;
    return new Intl.DateTimeFormat('en-AU', {
      timeZone: VOUCHER_TIME_ZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(value));
  };

  const groupedBookNowSlots = useMemo(() => {
    const groups = new Map<string, BookNowSlot[]>();
    [...bookNowSlots]
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
      .forEach(slot => {
        const key = bookNowSlotDateKey(slot);
        groups.set(key, [...(groups.get(key) || []), slot]);
      });

    return Array.from(groups.entries()).map(([dateKey, items]) => ({
      dateKey,
      label: formatBookNowDateHeading(items[0]),
      slots: items,
    }));
  }, [bookNowSlots]);

  const groupedBookNowSlotMap = useMemo(
    () => new Map(groupedBookNowSlots.map(group => [group.dateKey, group])),
    [groupedBookNowSlots]
  );

  const bookNowAvailableMonthKeys = useMemo(
    () => availabilityMonthKeys(bookNowAvailabilityWindow),
    [bookNowAvailabilityWindow]
  );

  useEffect(() => {
    if (!bookNowAvailableMonthKeys.length) {
      setBookNowCalendarMonthKey('');
      return;
    }
    setBookNowCalendarMonthKey(current => {
      if (current && bookNowAvailableMonthKeys.includes(current)) return current;
      return bookNowAvailableMonthKeys[0];
    });
  }, [bookNowAvailableMonthKeys]);

  const bookNowCalendarMonth = useMemo(() => {
    if (!bookNowCalendarMonthKey) return null;
    const [year, month] = bookNowCalendarMonthKey.split('-').map(Number);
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
      const group = groupedBookNowSlotMap.get(dateKey);
      return {
        dateKey,
        dayNumber: date.getUTCDate(),
        isCurrentMonth: date.getUTCMonth() === month - 1,
        isBookableDate: isDateInAvailabilityWindow(dateKey, bookNowAvailabilityWindow),
        slotsCount: group?.slots.length || 0,
      };
    });
    return { label: monthLabel, days };
  }, [bookNowAvailabilityWindow, bookNowCalendarMonthKey, groupedBookNowSlotMap]);

  const bookNowCurrentMonthIndex = bookNowCalendarMonthKey ? bookNowAvailableMonthKeys.indexOf(bookNowCalendarMonthKey) : -1;

  const showPreviousBookNowCalendarMonth = () => {
    if (bookNowCurrentMonthIndex <= 0) return;
    setBookNowCalendarMonthKey(bookNowAvailableMonthKeys[bookNowCurrentMonthIndex - 1]);
  };

  const showNextBookNowCalendarMonth = () => {
    if (bookNowCurrentMonthIndex < 0 || bookNowCurrentMonthIndex >= bookNowAvailableMonthKeys.length - 1) return;
    setBookNowCalendarMonthKey(bookNowAvailableMonthKeys[bookNowCurrentMonthIndex + 1]);
  };

  const visibleBookNowSlots = useMemo(
    () => selectedBookNowSlotDate
      ? groupedBookNowSlots.find(group => group.dateKey === selectedBookNowSlotDate)?.slots || []
      : [],
    [groupedBookNowSlots, selectedBookNowSlotDate]
  );

  const validatePurchaseForm = () => {
    if (!purchaseForm.purchaserName.trim() || !purchaseForm.purchaserEmail.trim()) {
      setCheckoutError('Purchaser name and email are required');
      return false;
    }
    if (!isValidEmail(purchaseForm.purchaserEmail)) {
      setCheckoutError('Enter a valid purchaser email address');
      return false;
    }
    if (purchaseForm.sendToRecipient && !purchaseForm.recipientEmail.trim()) {
      setCheckoutError('Recipient email is required when sending direct to recipient');
      return false;
    }
    if (purchaseForm.sendToRecipient && !isValidEmail(purchaseForm.recipientEmail)) {
      setCheckoutError('Enter a valid recipient email address');
      return false;
    }
    if (!isBookNow && purchaseForm.sendToRecipient && purchaseForm.recipientDeliveryAt) {
      const deliveryAt = new Date(purchaseForm.recipientDeliveryAt);
      if (!Number.isFinite(deliveryAt.getTime())) {
        setCheckoutError('Choose a valid recipient send date/time');
        return false;
      }
      if (deliveryAt.getTime() < Date.now()) {
        setCheckoutError('Recipient send date/time must be in the future');
        return false;
      }
    }

    return true;
  };

  const startManualPurchaseRequest = () => {
    if (!selectedProduct) return;
    if (!validatePurchaseForm()) return;

    window.location.href = buildMailtoHref(selectedProduct, purchaseForm);
    toast.success('Opening an email to Bendigo Flying Club with the voucher details');
  };

  const proceedToCheckout = async () => {
    if (!selectedProduct || checkoutInProgress.current || (isBookNow && !selectedBookNowSlot)) return;

    checkoutInProgress.current = true;
    setCheckoutError('');

    setShowImmediateRecipientWarning(false);
    setCheckoutLoading(true);
    try {
      const origin = window.location.origin;
      const { data, error } = await supabase.functions.invoke('create-trial-voucher-checkout', {
        body: {
          productId: selectedProduct.id,
          ...(upgrade && originalFlight ? {
            upgradeFromProductId: originalFlight.id,
            expectedUpgradeCents: upgradeCents,
            originalFlightMinutes: originalFlight.durationMinutes,
            expectedFlightMinutes: upgrade.durationMinutes,
          } : {}),
          addonIds: selectedAddons.map(addon => addon.id),
          expectedTotalCents: Math.round(selectedCheckoutTotal * 100),
          ...purchaseForm,
          recipientName: purchaseForm.sendToRecipient ? purchaseForm.recipientName : undefined,
          recipientEmail: purchaseForm.sendToRecipient ? purchaseForm.recipientEmail : undefined,
          recipientDeliveryAt: !isBookNow && purchaseForm.sendToRecipient && purchaseForm.recipientDeliveryAt
            ? new Date(purchaseForm.recipientDeliveryAt).toISOString()
            : undefined,
          checkoutIntent: purchaseMode === 'book-now' ? 'book_now' : 'gift_certificate',
          slot: purchaseMode === 'book-now' && selectedBookNowSlot
            ? {
                aircraftId: selectedBookNowSlot.aircraftId,
                instructorId: selectedBookNowSlot.instructorId,
                startTime: selectedBookNowSlot.startTime,
              }
            : undefined,
          successUrl: `${origin}/trial-flight-gift-vouchers?checkout=success${purchaseMode === 'book-now' ? '&intent=book-now' : ''}`,
          cancelUrl: `${origin}/trial-flight-gift-vouchers?checkout=cancelled`,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (!data?.checkoutUrl) throw new Error('Could not open the payment page');
      window.location.href = data.checkoutUrl;
    } catch (error) {
      console.error('Failed to start voucher checkout:', error);
      const fallback = 'Could not open checkout. Please try again.';
      const response = error instanceof FunctionsHttpError ? error.context as Response : null;
      const expected = response && [400, 409, 410].includes(response.status)
        && response.headers.get('content-type')?.includes('application/json');
      setCheckoutError(expected ? await getSupabaseFunctionErrorMessage(error, fallback) : fallback);
      checkoutInProgress.current = false;
      setCheckoutLoading(false);
    }
  };

  const startCheckout = async () => {
    if (!selectedProduct || checkoutInProgress.current) return;
    setCheckoutError('');
    if (!selectedProduct.bookingAvailable || !selectedProduct.checkoutAvailable) {
      setPurchaseMode('manual');
      return;
    }
    if (!validatePurchaseForm()) return;

    if (purchaseMode === 'book-now') {
      if (!bookNowAvailabilityWindow) {
        await loadBookNowSlots(selectedProduct.id);
        return;
      }
      if (!selectedBookNowSlotDate) {
        setCheckoutError('Choose a day before selecting a trial flight time');
        return;
      }
      if (!selectedBookNowSlot) {
        setCheckoutError('Choose an available trial flight time before checkout');
        return;
      }
    }

    if (!isBookNow && purchaseForm.sendToRecipient && !purchaseForm.recipientDeliveryAt) {
      setShowImmediateRecipientWarning(true);
      return;
    }

    await proceedToCheckout();
  };

  const stepTitle = !selectedProduct
    ? shop.flightHeading
    : purchaseMode === 'manual'
      ? 'Request your gift voucher'
      : isBookNow ? 'Book your trial flight' : 'Buy your gift voucher';
  const checkoutButtonLabel = isBookNow ? 'Continue to payment' : 'Continue to card payment';

  return (
    <PublicVoucherPage actions={
      <a href="/trial-flight-voucher" className={voucherPageActionClass}>
        <Ticket className="h-5 w-5" aria-hidden="true" /> Redeem a voucher
      </a>
    }>
        <StripeTestModeBanner />
        {checkoutMessage && (
          <div role="status" className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 text-base leading-6 text-blue-950">
            {checkoutMessage}
          </div>
        )}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-12">
          <section aria-labelledby="voucher-title" className="min-w-0">
            <VoucherPageIntro location={shop.location} title={shop.headline} description={shop.introduction} />
            {!selectedProduct && <a href="#purchase-heading" className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-blue-800 hover:underline lg:hidden">
              See flights and prices <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>}
            <div className="mt-6">
              <VoucherPagePhoto src={selectedMedia.photo} alt={selectedMedia.alt} width={selectedMedia.width} height={selectedMedia.height} />
            </div>

            <section aria-labelledby="voucher-info" className="mt-8 hidden lg:block">
              <h2 id="voucher-info" className="text-xl font-bold">{shop.experienceHeading}</h2>
              <p className="mt-2 max-w-xl text-base leading-7 text-slate-700">
                {shop.experienceText}
              </p>
            </section>
          </section>

          <section aria-labelledby="purchase-heading" className={voucherPagePanelClass}>
            {selectedProduct && (
              <button
                type="button"
                disabled={checkoutLoading}
                onClick={() => changePurchaseStep(null)}
                className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-blue-800 hover:underline disabled:opacity-60"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Change flight
              </button>
            )}
            <h2 id="purchase-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-5 text-3xl font-bold tracking-tight outline-none">
              {stepTitle}
            </h2>

            {!selectedProduct ? loading ? (
              <p role="status" className="flex min-h-44 items-center justify-center gap-2 text-slate-600">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> Loading flight options…
              </p>
            ) : productsError ? (
              <div role="alert" className="mt-5 rounded-xl bg-amber-50 p-4 text-amber-950">
                <p className="font-semibold">We couldn’t load the flight options.</p>
                <p className="mt-1 text-sm">{productsError}</p>
                <button type="button" onClick={() => void loadProducts()} className="mt-2 min-h-11 text-sm font-bold text-blue-800 underline">Try again</button>
              </div>
            ) : selectedCatalogProduct && selectedAircraft ? (
              <div className="mt-6 space-y-6">
                <fieldset>
                  <legend className="mb-2 text-base font-semibold"> {shop.aircraftHeading}</legend>
                  <div className="grid grid-cols-2 gap-3">
                    {aircraftGroups.map(group => {
                      const active = group.key === selectedAircraft.key;
                      return (
                        <button
                          key={group.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => selectAircraft(group)}
                          className={`relative flex min-h-16 min-w-0 items-center gap-2 rounded-xl border px-2.5 py-3 text-left transition sm:p-3 sm:pr-8 ${active ? 'border-blue-700 bg-blue-50 ring-1 ring-blue-700' : 'border-slate-200 bg-white hover:border-slate-400'}`}
                        >
                          {group.family && <img src={media[group.family].icon} referrerPolicy="no-referrer" alt="" width="32" height="24" className="h-6 w-8 shrink-0 object-contain" />}
                          <span className="min-w-0">
                            <span className="block break-words font-bold">{publicAircraftLabel(group)}</span>
                            {group.model && <span className="mt-0.5 block text-sm text-slate-600">{group.model}</span>}
                          </span>
                          {active && <Check className="absolute right-3 top-3 hidden h-4 w-4 text-blue-800 sm:block" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset>
                  <legend className="mb-2 text-base font-semibold">{shop.durationHeading}</legend>
                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    {selectedAircraft.products.map(product => {
                      const active = product.id === selectedCatalogProduct.id;
                      const sharedDuration = selectedAircraft.products.some(other => other.id !== product.id && other.durationMinutes === product.durationMinutes);
                      return (
                        <button
                          key={product.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedCatalogProductId(product.id)}
                          className={`min-h-16 min-w-0 rounded-xl border px-2 py-2.5 text-center transition ${active ? 'border-blue-700 bg-blue-50 text-blue-950 ring-1 ring-blue-700' : 'border-slate-200 hover:border-slate-400'}`}
                        >
                          <span className="block font-bold">{product.durationMinutes} min</span>
                          <span className="mt-0.5 block break-words text-sm text-slate-600">{formatPrice(product.price)}</span>
                          {sharedDuration && <span className="mt-0.5 block break-words text-xs">{product.name}</span>}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="border-t border-slate-200 pt-4">
                  <div className="flex items-start justify-between gap-3" aria-live="polite">
                    <div className="min-w-0">
                      <p className="font-semibold">{publicAircraftLabel(selectedAircraft)} · {selectedCatalogProduct.durationMinutes} min</p>
                      <p className="mt-1 text-sm text-slate-600">{shop.flightSummary}</p>
                      <p className="mt-1 text-sm text-slate-600">Allow {selectedCatalogProduct.bookingBlockMinutes} minutes including briefing. Gift vouchers are valid for three years.</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-2xl font-bold tabular-nums">{formatPrice(selectedCatalogProduct.price)}</p>
                      {selectedCatalogProduct.price > 0 && <p className="text-xs text-slate-600">AUD, GST included</p>}
                    </div>
                  </div>
                  {selectedCatalogProduct.description && <details className="group mt-2 text-sm text-slate-700">
                    <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium text-blue-800">
                      {shop.flightDetailsLabel} <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <p className="leading-6">{selectedCatalogProduct.description}</p>
                  </details>}
                  <p className="mt-3 text-sm leading-6 text-slate-600">{shop.upgradeNote}</p>
                </div>

                <div className="space-y-3">
                  <button type="button" className={primaryButtonClass} onClick={() => changePurchaseStep(selectedCatalogProduct, allowsOnlineCheckout ? 'checkout' : 'manual')}>
                    {allowsOnlineCheckout ? shop.buyButton : shop.requestButton} <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  </button>
                  {allowsOnlineCheckout ? (
                    <button type="button" onClick={() => changePurchaseStep(selectedCatalogProduct, 'book-now')} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg font-semibold text-blue-800 hover:underline">
                      <CalendarDays className="h-5 w-5" aria-hidden="true" /> {shop.bookButton}
                    </button>
                  ) : (
                    <p className="text-center text-sm leading-5 text-slate-600">{shop.manualHelp}</p>
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-5 rounded-xl bg-slate-50 p-4 text-slate-700">
                <a href={mailtoHref} className="font-semibold text-blue-800 underline">Contact the club</a> to arrange a trial flight voucher.
              </p>
            ) : (
              <form className="mt-5 space-y-6"
                onChange={() => { setCheckoutError(''); setShowImmediateRecipientWarning(false); }}
                onSubmit={event => {
                  event.preventDefault();
                  if (purchaseMode === 'manual') startManualPurchaseRequest();
                  else void startCheckout();
                }}
              >
                <div className="text-sm leading-6 text-slate-700" aria-live="polite">
                  <p><strong>{selectedProduct.name}</strong> · {selectedProduct.durationMinutes} min</p>
                  <p>Allow {selectedProduct.bookingBlockMinutes} minutes including briefing.</p>
                  {purchaseMode === 'manual' && <p className="mt-1">{shop.manualCheckoutHelp}</p>}
                </div>
                <fieldset className="min-w-0 space-y-6" disabled={checkoutLoading}>
                  {originalFlight && upgrades.length > 0 && (
                    <fieldset className="min-w-0">
                      <legend className="mb-2 font-bold text-slate-950">
                        {shop.upgradeHeading} <span className="ml-1 text-sm font-normal text-slate-500">Optional</span>
                      </legend>
                      <div className="grid gap-2">
                        {[originalFlight, ...upgrades].map(flight => {
                          const original = flight.id === originalFlight.id;
                          const chosen = flight.id === selectedProduct.id;
                          const minutes = flight.durationMinutes - originalFlight.durationMinutes;
                          const extra = flightUpgradeCents(originalFlight, flight) / 100;
                          return (
                            <label key={flight.id} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-blue-500 ${chosen
                              ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                              : 'border-slate-200 bg-white hover:border-blue-400'}`}>
                              <input type="radio" name="flight-option" checked={chosen}
                                onChange={() => chooseFlight(flight)}
                                className="h-4 w-4 shrink-0 accent-blue-700" />
                              <span className="min-w-0 flex-1">
                                <span className="block break-words text-sm font-bold text-slate-950">
                                  {original ? 'Keep ' : ''}{flight.durationMinutes} min · {flightLabel(flight)}
                                </span>
                                {!original && <span className="mt-0.5 block text-sm text-blue-800">
                                  {minutes ? `${minutes} more minutes in the air` : 'Same flight time'}
                                </span>}
                              </span>
                              <span className="shrink-0 text-right text-sm font-bold tabular-nums text-slate-900">
                                {original ? formatPrice(flight.price) : '+' + formatPrice(extra)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      <div role="status" className="space-y-1 text-sm text-amber-900">
                        {removedExtras && <p className="mt-2">We removed {removedExtras} from your order. This flight has different extras.</p>}
                        {timeCleared && <p className="mt-2">Choose a new time for this flight below.</p>}
                      </div>
                    </fieldset>
                  )}
              {isBookNow && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-slate-900">Choose your flight time</h3>
                      <p className="mt-1 text-xs leading-5 text-slate-600">
                        {shop.bookingHelp}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectedProduct && void loadBookNowSlots(selectedProduct.id, selectedBookNowSlotDate || undefined)}
                      disabled={bookNowSlotsLoading}
                      className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      {bookNowSlotsLoading ? 'Loading...' : selectedBookNowSlotDate ? 'Refresh day' : 'Show calendar'}
                    </button>
                  </div>
                  {bookNowSlotsLoading ? (
                    <div className="flex items-center justify-center rounded-xl bg-white px-4 py-6 text-sm font-semibold text-slate-600">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Loading available times...
                    </div>
                  ) : bookNowSlotsError ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                      {bookNowSlotsError}
                    </div>
                  ) : bookNowAvailabilityWindow ? (
                    <div className="space-y-3">
                      {bookNowCalendarMonth && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-3">
                          <div className="mb-3 flex items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={showPreviousBookNowCalendarMonth}
                              disabled={bookNowCurrentMonthIndex <= 0}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                              aria-label="Previous available month"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                            <div className="text-center">
                              <p className="font-bold text-slate-950">{bookNowCalendarMonth.label}</p>
                              <p className="text-xs text-slate-500">Choose a day first</p>
                            </div>
                            <button
                              type="button"
                              onClick={showNextBookNowCalendarMonth}
                              disabled={bookNowCurrentMonthIndex < 0 || bookNowCurrentMonthIndex >= bookNowAvailableMonthKeys.length - 1}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
                              aria-label="Next available month"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            {CALENDAR_WEEKDAYS.map(day => (
                              <div key={day} className="py-1">{day}</div>
                            ))}
                          </div>
                          <div className="grid grid-cols-7 gap-1">
                            {bookNowCalendarMonth.days.map(day => {
                              const isSelected = selectedBookNowSlotDate === day.dateKey;
                              const hasSlots = day.slotsCount > 0;
                              return (
                                <button
                                  key={day.dateKey}
                                  type="button"
                                  onClick={() => {
                                    if (!day.isBookableDate || !selectedProduct) return;
                                    void loadBookNowSlots(selectedProduct.id, day.dateKey);
                                  }}
                                  disabled={!day.isBookableDate || bookNowSlotsLoading}
                                  aria-label={formatBookNowDateHeading(`${day.dateKey}T12:00:00Z`)}
                                  aria-pressed={isSelected}
                                  className={`min-h-14 rounded-xl border p-1 text-center transition ${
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
                                      {day.slotsCount} time{day.slotsCount === 1 ? '' : 's'}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                            {selectedBookNowSlotDate
                              ? `Showing times for ${groupedBookNowSlotMap.get(selectedBookNowSlotDate)?.label || formatBookNowDateHeading(`${selectedBookNowSlotDate}T12:00:00Z`)}.`
                              : 'Select a day to show available times.'}
                          </p>
                        </div>
                      )}
                      {!selectedBookNowSlotDate ? (
                        <p className="rounded-xl bg-white px-4 py-4 text-sm leading-6 text-slate-600">
                          Choose a day on the calendar above to see the available times for that day.
                        </p>
                      ) : visibleBookNowSlots.length > 0 ? (
                        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                          {visibleBookNowSlots.map(slot => {
                            const active = selectedBookNowSlot?.startTime === slot.startTime &&
                              selectedBookNowSlot?.aircraftId === slot.aircraftId &&
                              selectedBookNowSlot?.instructorId === slot.instructorId;
                            return (
                              <button
                                key={`${slot.startTime}-${slot.aircraftId}-${slot.instructorId}`}
                                type="button"
                                onClick={() => { setSelectedBookNowSlot(slot); setTimeCleared(false); setCheckoutError(''); }}
                                aria-pressed={active}
                                className={`w-full rounded-xl border p-3 text-left transition ${
                                  active
                                    ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-100'
                                    : 'border-slate-200 bg-white hover:border-blue-200 hover:bg-blue-50/50'
                                }`}
                              >
                                <span className="block text-sm font-black text-slate-950">{slot.localDateLabel}</span>
                                <span className="mt-1 block text-lg font-black text-blue-900">{slot.localTimeLabel}</span>
                                <span className="mt-1 block text-xs font-semibold text-slate-500">Booking confirmed after successful checkout</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="rounded-xl bg-white px-4 py-4 text-sm leading-6 text-slate-600">
                          No times are available on that day. Choose another day.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="rounded-xl bg-white px-4 py-4 text-sm leading-6 text-slate-600">
                      Show the calendar to see when you can fly.
                    </p>
                  )}
                </div>
              )}
                  <div>
                    <h3 className="font-bold">Your details</h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-semibold">
                        Full name
                        <input required autoComplete="name" value={purchaseForm.purchaserName} onChange={event => setPurchaseForm(form => ({ ...form, purchaserName: event.target.value }))} className={fieldClass} />
                      </label>
                      <label className="text-sm font-semibold">
                        Email address
                        <input required type="email" autoComplete="email" value={purchaseForm.purchaserEmail} onChange={event => setPurchaseForm(form => ({ ...form, purchaserEmail: event.target.value }))} className={fieldClass} />
                      </label>
                      <label className="text-sm font-semibold">
                        Phone <span className="font-normal text-slate-600">(optional)</span>
                        <PhoneInput autoComplete="tel" value={purchaseForm.purchaserPhone} onValueChange={purchaserPhone => setPurchaseForm(form => ({ ...form, purchaserPhone }))} className={fieldClass} />
                      </label>
                    </div>
                  </div>

                  <fieldset>
                    <legend className="mb-2 font-bold">{isBookNow ? 'Booking confirmation' : 'Voucher delivery'}</legend>
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        { direct: false, label: 'Email me' },
                        { direct: true, label: isBookNow ? 'Also email the participant' : 'Email the recipient' },
                      ].map(option => (
                        <label key={option.label} className="flex min-h-14 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold has-[:checked]:border-blue-700 has-[:checked]:bg-blue-50">
                          <input type="radio" name="voucher-delivery" checked={purchaseForm.sendToRecipient === option.direct}
                            onChange={() => setPurchaseForm(form => ({ ...form, sendToRecipient: option.direct }))} className="shrink-0 accent-blue-700" />
                          {option.label}
                        </label>
                      ))}
                    </div>
                    {purchaseForm.sendToRecipient && (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-semibold">
                          {isBookNow ? 'Participant name' : 'Recipient name'} <span className="font-normal text-slate-600">(optional)</span>
                          <input autoComplete="section-recipient name" value={purchaseForm.recipientName}
                            onChange={event => setPurchaseForm(form => ({ ...form, recipientName: event.target.value }))} className={fieldClass} />
                        </label>
                        <label className="text-sm font-semibold">
                          {isBookNow ? 'Participant email' : 'Recipient email'}
                          <input type="email" required autoComplete="section-recipient email" value={purchaseForm.recipientEmail}
                            onChange={event => setPurchaseForm(form => ({ ...form, recipientEmail: event.target.value }))} className={fieldClass} />
                        </label>
                        {!isBookNow && <label className="min-w-0 text-sm font-semibold sm:col-span-2">
                          Schedule delivery <span className="font-normal text-slate-600">(optional)</span>
                          <input type="datetime-local" min={minimumDeliveryAt} value={purchaseForm.recipientDeliveryAt}
                            onChange={event => setPurchaseForm(form => ({ ...form, recipientDeliveryAt: event.target.value }))}
                            aria-describedby="delivery-date-help" className={fieldClass} />
                          <span id="delivery-date-help" className="mt-1 block font-normal leading-5 text-slate-600">{shop.scheduleHelp}</span>
                        </label>}
                      </div>
                    )}
                  </fieldset>

                  {selectedProductAddons.length > 0 && (
                    <fieldset>
                      <legend className="mb-2 font-bold">{shop.extrasHeading}</legend>
                      <div className="grid gap-2">
                        {selectedProductAddons.map(addon => (
                          <label key={addon.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3">
                            <input type="checkbox" checked={selectedAddonIds.includes(addon.id)}
                              onChange={event => setSelectedAddonIds(ids => event.target.checked ? [...ids, addon.id] : ids.filter(id => id !== addon.id))}
                              className="mt-1 shrink-0 accent-blue-700" />
                            <span className="min-w-0 flex-1"><strong className="block text-sm">{addon.name}</strong><span className="text-sm text-slate-600">{addon.description}</span></span>
                            <span className="shrink-0 text-sm font-bold">{formatPrice(addon.price)}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  <div className="space-y-3 border-t border-slate-200 pt-4">
                    {originalFlight && (upgrade || selectedAddons.length > 0) && <dl className="space-y-1 text-sm text-slate-700">
                      <div className="flex justify-between gap-3"><dt>Trial flight · {originalFlight.durationMinutes} min</dt><dd>{formatPrice(originalFlight.price)}</dd></div>
                      {upgrade && <div className="flex justify-between gap-3">
                        <dt>Upgrade to {upgrade.durationMinutes} min · {flightLabel(upgrade)}</dt>
                        <dd className="shrink-0">+{formatPrice(upgradeCents / 100)}</dd>
                      </div>}
                      {selectedAddons.map(addon => <div key={addon.id} className="flex justify-between gap-3"><dt>{addon.name}</dt><dd>{formatPrice(addon.price)}</dd></div>)}
                    </dl>}
                    <div className="flex items-start justify-between gap-3" aria-live="polite">
                      <p className="font-bold">Total <span className="text-sm font-normal text-slate-600">(incl. GST)</span></p>
                      <p className="text-right text-2xl font-bold tabular-nums">{formatPrice(selectedCheckoutTotal)}</p>
                    </div>
                    {checkoutError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">{checkoutError}</p>}
                    {showImmediateRecipientWarning ? (
                      <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
                        <p role="status" className="text-sm leading-6 text-amber-950">
                          {shop.immediateDeliveryWarning}
                        </p>
                        <button type="button" className={primaryButtonClass} onClick={() => void proceedToCheckout()}>Continue to payment</button>
                        <button type="button" className="min-h-11 w-full text-sm font-semibold text-blue-800 hover:underline" onClick={() => setShowImmediateRecipientWarning(false)}>Back to delivery details</button>
                      </div>
                    ) : (
                      <button type="submit" disabled={bookNowSlotsLoading} className={primaryButtonClass}>
                        {checkoutLoading ? 'Opening checkout…' : purchaseMode === 'manual' ? 'Open email to request voucher' : checkoutButtonLabel}
                        {checkoutLoading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-5 w-5" aria-hidden="true" />}
                      </button>
                    )}
                  </div>
                </fieldset>
              </form>
            )}
          </section>
        </div>

        <section aria-labelledby="voucher-faq" className="mt-10 border-t border-slate-200 pt-7">
          <h2 id="voucher-faq" className="text-2xl font-bold tracking-tight">{shop.faqHeading}</h2>
          <div className="mt-4 grid gap-5 text-base leading-7 text-slate-700 sm:grid-cols-2">
            <div className="lg:hidden sm:col-span-2">
              <h3 className="font-bold text-slate-950">{shop.experienceHeading}</h3>
              <p className="mt-1">{shop.experienceText}</p>
            </div>
            <div>
              <h3 className="font-bold text-slate-950">{shop.deliveryHeading}</h3>
              <p className="mt-1">{shop.deliveryText}</p>
            </div>
            <div>
              <h3 className="font-bold text-slate-950">{shop.redemptionHeading}</h3>
              <p className="mt-1">{shop.redemptionText}{' '}<a href="/trial-flight-voucher" className="font-semibold text-blue-800 underline underline-offset-2">Redeem a voucher</a></p>
            </div>
          </div>
          <p className="mt-7 text-sm text-slate-600">{shop.contactText} <a href={mailtoHref} className="font-semibold text-blue-800 underline underline-offset-2">Email Bendigo Flying Club</a>.</p>
        </section>
    </PublicVoucherPage>
  );
};

export default TrialVoucherSalesPage;
