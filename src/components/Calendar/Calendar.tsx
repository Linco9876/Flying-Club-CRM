import { defaultCalendarFilters, type CalendarFilters } from '../../utils/calendarFilterPreferences';
import { phoneSearchValues } from '../../utils/phoneNumbers';
import { calendarDayWindow, clipCalendarPeriod, getCalendarGridPosition } from '../../utils/calendarDayWindow';
import { getCalendarBookingLanes, isCancelledBooking } from '../../utils/calendarBookingLanes';
import { MobileCalendarDateStrip, MobileCalendarNavigation } from './MobileCalendarNavigation';
import { offsetDateInputValue, toLocalDateTimeInputValue } from '../../utils/logDateTime';
import { AircraftCalendarMenu } from './AircraftCalendarMenu';
import { PortalActionLoader, PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { AircraftDowntimeDialog, type AircraftDowntimeSelection } from './AircraftDowntimeDialog';
import { CalendarTimeSlotDialog } from './CalendarTimeSlotDialog';
import { KioskBookingSummary } from './KioskBookingSummary';
import { lazyWithRecovery as lazy } from '../../lib/lazyWithRecovery';
import { useAircraftDowntime } from '../../hooks/useAircraftDowntime';
import { useCalendarLiveUpdates } from '../../hooks/useCalendarLiveUpdates';
import { DEFAULT_AIRCRAFT_DOWNTIME_TYPES } from '../../lib/aircraftDowntime';
import { useCalendarFilterPreferences } from '../../hooks/useCalendarFilterPreferences';
import { CalendarFilterBar } from './CalendarFilterBar';
import { DesktopCalendarFilterBar } from './DesktopCalendarFilterBar';
import { clampCalendarSelection } from '../../utils/calendarSelection';
import { isPrivateAircraft } from '../../utils/privateAircraft';
import { getPortalLayoutRect, getPortalScale } from '../../utils/portalViewport';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { Suspense, useState, useEffect, useCallback, useRef, useLayoutEffect, useMemo } from 'react';
import {
  format,
  addDays,
  isSameDay,
  isToday,
  startOfDay,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  addWeeks,
  addMonths,
  subMonths,
  differenceInCalendarDays,
} from 'date-fns';
import {
  Maximize,
  Minimize,
  ChevronLeft,
  ChevronRight,
  Plus,
  Plane,
  Trash2,
  User,
  CalendarDays,
  CalendarOff,
  CalendarX,
  ClipboardList,
  Clock,
  EyeOff,
  Hourglass,
  ListOrdered,
  Loader2,
  Pencil,
  Search,
  Sun,
  Repeat2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAircraft } from '../../hooks/useAircraft';
import { useUsers } from '../../hooks/useUsers';
import { useFlightLogs } from '../../hooks/useFlightLogs';
import { useGroundSessionLogs } from '../../hooks/useGroundSessionLogs';
import { useKeyboardNavigation } from '../../hooks/useKeyboardNavigation';
import { useCalendarSettings, useOrganisationSettings, useUserPreferences, useBookingRulesSettings } from '../../hooks/useSettings';
import { useInstructorAvailability, type Absence } from '../../hooks/useInstructorAvailability';
import { useOrganisationLocations } from '../../hooks/useOrganisationLocations';
import { useAuth } from '../../context/AuthContext';
import { usePageLoadState } from '../../context/PageLoadContext';
import { ResourceManagerPanel, ManagedResource } from './ResourceManagerPanel';
import { supabase } from '../../lib/supabase';
import { Booking } from '../../types';
import { CurrentTimeIndicator } from './CurrentTimeIndicator';
import { MonthView } from './MonthView';
import { isPastBooking } from '../../utils/timeUtils';
import { BookingActionMenu } from '../Bookings/BookingActionMenu';
import { LoggedBookingDetailsDialog } from './LoggedBookingDetailsDialog';
import { SupervisionReassignmentModal } from '../Bookings/SupervisionReassignmentModal';
import { SupervisionActionModal } from '../Bookings/SupervisionActionModal';
import { BookingCancellationModal } from '../Bookings/BookingCancellationModal';
import { RecurringBookingInteractionModal } from '../Bookings/RecurringBookingInteractionModal';
import { GuestPromotionModal } from '../Bookings/GuestPromotionModal';
import type { BookingCancellationInput } from '../../hooks/useBookings';
import toast from 'react-hot-toast';
import { NextAvailableSlotModal, type NextAvailableSlot } from './NextAvailableSlotModal';
import { useLatestEffect } from '../../hooks/useLatestEffect';
import { FLIGHT_LOG_ALREADY_EXISTS_MESSAGE } from '../../utils/flightLogBookingRules';
import { requestBookingCalendarRefresh } from '../../utils/bookingCalendarRefresh';
import { buildCalendarTodaySearchParams, resolveCalendarNotificationFocus } from '../../utils/calendarNotificationFocus';
import ScholarshipCalendarEditor from '../Scholarship/ScholarshipCalendarEditor';
import { scholarshipApi } from '../Scholarship/scholarshipApi';
import { useManualBookingSupervision } from '../../hooks/useManualBookingSupervision';
import { SupervisionDutyOverrideModal } from '../Bookings/SupervisionDutyOverrideModal';
import {
  formatCalendarMinute,
  getCalendarDaylightTimes,
  isCalendarSlotOutsideDaylight,
} from '../../utils/calendarDaylight';
import {
  BusyBookingCancelled,
  buildDefaultDowntimeRecurrence,
  buildRecurringDowntimeOccurrences,
  canManageCalendarDowntime,
  getDowntimeRecurrenceValidationError,
  getCalendarUnavailabilityBackground,
  getTemporaryDowntimeValidationError,
  type DowntimeRecurrenceEndMode,
  type DowntimeRecurrenceFrequency,
} from '../../utils/calendarDowntime';
import {
  buildCalendarViewSearchParams,
  filterCalendarListBookings,
  formatCalendarListDate,
  getDefaultCalendarListRange,
  isCalendarListDateRangeValid,
  type CalendarListBookingType,
  type CalendarListSort,
  type CalendarListStatus,
} from '../../utils/calendarListView';
import { getCalendarStickyHeaderTransition } from '../../utils/calendarStickyHeader';
import { layoutSupervisionMarkers } from '../../utils/calendarSupervision';
import type { RecurringBookingEditScope } from '../../utils/recurringBookingEdits';

const FlightLogModal = lazy(() => import('../Bookings/FlightLogModal').then(module => ({ default: module.FlightLogModal })));
const GroundSessionLogModal = lazy(() => import('../Bookings/GroundSessionLogModal').then(module => ({ default: module.GroundSessionLogModal })));

interface CalendarProps {
  bookings: Booking[];
  bookingsLoading?: boolean;
  bookingsError?: string | null;
  onNewBooking: (date?: Date) => void;
  onNewBookingWithTime?: (
    date: Date,
    startTime: string,
    endTime?: string,
    resourceId?: string,
    resourceType?: 'aircraft' | 'instructor',
    additionalData?: {
      aircraftId?: string;
      instructorId?: string;
      location?: string;
      locationId?: string;
    }
  ) => void;
  onEditBooking?: (booking: Booking) => void;
  onCopyBooking?: (booking: Booking) => void;
  onUpdateBooking?: (
    bookingId: string,
    updates: Partial<Booking>,
    silent?: boolean,
    recurringScope?: RecurringBookingEditScope,
  ) => Promise<void> | void;
  onDeleteBooking?: (bookingId: string, cancellation?: BookingCancellationInput) => Promise<void> | void;
  onRestoreBooking?: (bookingId: string) => Promise<void> | void;
  onApproveBooking?: (bookingId: string) => Promise<void> | void;
  onRefresh?: (options?: { silent?: boolean }) => Promise<void> | void;
  isKioskMode?: boolean;
}

interface Resource {
  id: string;
  name: string;
  subtitle?: string;
  type: 'aircraft' | 'instructor';
  icon: React.ReactNode;
  status?: string;
}

interface FloatingCalendarHeaderState {
  visible: boolean;
  progress: number;
  height: number;
  left: number;
  width: number;
  top: number;
  scrollLeft: number;
  maxScrollLeft: number;
  contentWidth: number;
  gridLeft: number;
}

interface UnavailabilityPeriod {
  id?: string;
  resourceId: string;
  resourceType: 'aircraft' | 'instructor';
  startTime: Date;
  endTime: Date;
  reason: string;
  pattern: 'diagonal' | 'solid';
  source?: 'absence' | 'schedule' | 'aircraft-downtime';
  availableForSupervision?: boolean;
}

const isBusyPeriod = (period: UnavailabilityPeriod) =>
  period.source === 'absence' && period.availableForSupervision === true;

const getDowntimeDescription = (period: UnavailabilityPeriod) => {
  if (period.source === 'aircraft-downtime') return period.reason;
  const label = isBusyPeriod(period) ? 'Busy' : 'Off duty';
  return period.reason ? `${label} — ${period.reason}` : label;
};

const getDowntimeDetails = (period: Absence) => ({
  startDate: period.startDate,
  endDate: period.endDate,
  startTime: period.startTime || undefined,
  endTime: period.endTime || undefined,
  availableForSupervision: period.availableForSupervision ?? false,
  reason: period.reason?.trim(),
});

type ViewMode = 'day' | 'week' | 'month' | 'list';
type BookingCardDensity = 'full' | 'compact' | 'name-only';
const BOOKING_DRAG_MOVE_THRESHOLD_PX = 4;
const CALENDAR_RESOURCE_LAYOUT_KEY = 'calendar_resource_layout';
const KIOSK_RESOURCE_LAYOUT_STORAGE_KEY = 'bfc_kiosk_calendar_resource_layout_v1';
const MIN_CALENDAR_SLOT_HEIGHT = 18;
const MAX_CALENDAR_SLOT_HEIGHT = 48;
const MIN_DESKTOP_CALENDAR_HOUR_HEIGHT = 40;
const COMPACT_CALENDAR_MEDIA = '(max-width: 1120px), (max-aspect-ratio: 5/4), (min-aspect-ratio: 5/2) and (max-height: 1200px)';
const CALENDAR_COLUMN_SCROLL_HEIGHT = 38;
const MIN_CALENDAR_VISIBLE_SLOTS = 12;
const TOUCH_HOLD_TO_DRAG_MS = 260;
const TOUCH_TAP_MAX_MS = 160;
const COMPACT_CALENDAR_HEADER_HEIGHT = 64;
const PHONE_DAY_DATE_STRIP_HEIGHT = 45;
const PHONE_DAY_RESOURCE_HEADER_HEIGHT = 36;
const CALENDAR_HEADER_SHRINK_DISTANCE = 40;
const TOUCH_TAP_MOVE_THRESHOLD_PX = 6;
const TOUCH_CANCEL_MOVE_THRESHOLD_PX = 24;
const TOUCH_BOOKING_EDGE_PX = 48;
const PHONE_TIME_COLUMN_WIDTH = 16;
const PHONE_DAY_HOUR_HEIGHT = 32;
const KIOSK_SLOT_HEIGHT_SCALE = 0.5;
const MIN_KIOSK_HOUR_HEIGHT = 32;
const KIOSK_BOOKING_LABEL_HEIGHT = 36;
const KIOSK_BOOKING_DETAILS_HEIGHT = 68;
const KIOSK_RESOURCE_MIN_WIDTH = 57;

const CALENDAR_BOOKING_COLOUR_CLASSES = {
  confirmed: 'bg-blue-100/90 border-blue-500 hover:bg-blue-100 text-blue-950',
  pendingApproval: 'bg-amber-100/90 border-amber-500 hover:bg-amber-100 text-amber-950',
  pendingSupervision: 'bg-orange-100/90 border-orange-500 hover:bg-orange-100 text-orange-950',
  logged: 'bg-emerald-100/90 border-emerald-500 hover:bg-emerald-100 text-emerald-950',
  attention: 'bg-red-100/90 border-red-500 hover:bg-red-100 text-red-950',
  cancelled: 'bg-gray-100/90 border-gray-500 hover:bg-gray-100 text-gray-800',
} as const;

const CALENDAR_BOOKING_LEGEND = [
  { label: 'Confirmed', classes: CALENDAR_BOOKING_COLOUR_CLASSES.confirmed },
  { label: 'Pending approval', classes: CALENDAR_BOOKING_COLOUR_CLASSES.pendingApproval },
  { label: 'Needs supervision', classes: CALENDAR_BOOKING_COLOUR_CLASSES.pendingSupervision },
  { label: 'Session logged', classes: CALENDAR_BOOKING_COLOUR_CLASSES.logged },
  { label: 'Waitlist / past unlogged', classes: CALENDAR_BOOKING_COLOUR_CLASSES.attention },
  { label: 'Cancelled', classes: CALENDAR_BOOKING_COLOUR_CLASSES.cancelled },
] as const;

const CALENDAR_SUPERVISION_LEGEND = [
  { label: 'Supervisor needed', classes: 'border-orange-500 bg-orange-100 text-orange-900', pattern: 'diagonal' },
  { label: 'Supervision strip – awaiting acknowledgement', classes: 'border-amber-600 border-dashed bg-amber-200 text-amber-950', pattern: 'solid' },
  { label: 'Supervision strip – acknowledged', classes: 'border-amber-700 bg-amber-400 text-amber-950', pattern: 'solid' },
] as const;

interface CalendarResourceLayoutPreference {
  hiddenIds?: string[];
  orderedIds?: string[];
}

interface TouchSlotSelectionState {
  pointerId: number;
  slot: number;
  resourceId: string;
  resourceType: 'aircraft' | 'instructor';
  date: Date;
  dayIndex?: number;
  startX: number;
  startY: number;
  startedAt: number;
  moved: boolean;
  activated: boolean;
}

interface TouchBookingInteractionState {
  pointerId: number;
  booking: Booking;
  resourceType: 'aircraft' | 'instructor';
  startX: number;
  startY: number;
  activated: boolean;
  mode: 'move' | 'resize-top' | 'resize-bottom';
  pressX: number;
  pressY: number;
  dragPoint: { x: number; y: number } | null;
}

const parseCalendarDateParam = (value: string | null) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

const KIOSK_CALENDAR_IDLE_MS = 10 * 60_000;
const NO_WEEK_RESOURCE = 'none';
const getWeekResourceChoice = (id: string, resources: { id: string }[]) =>
  id === NO_WEEK_RESOURCE || resources.some(resource => resource.id === id) ? id : '';

export const Calendar: React.FC<CalendarProps> = ({
  bookings,
  bookingsLoading = false,
  bookingsError,
  onNewBooking,
  onNewBookingWithTime,
  onEditBooking,
  onUpdateBooking,
  onDeleteBooking,
  onRestoreBooking,
  onApproveBooking,
  onRefresh,
  isKioskMode = false,
}) => {
  const refreshCalendarBookings = useCallback(() => onRefresh?.({ silent: true }), [onRefresh]);
  const [isPhone, setIsPhone] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const update = () => setIsPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  // any-pointer also covers laptops with both a trackpad and a touch screen.
  const [hasTouchPointer, setHasTouchPointer] = useState(() => window.matchMedia('(any-pointer: coarse)').matches);
  useEffect(() => {
    const media = window.matchMedia('(any-pointer: coarse)');
    const update = () => setHasTouchPointer(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [prefersCompactCalendar, setPrefersCompactCalendar] = useState(() => window.matchMedia(COMPACT_CALENDAR_MEDIA).matches);
  useEffect(() => {
    const media = window.matchMedia(COMPACT_CALENDAR_MEDIA);
    const update = () => setPrefersCompactCalendar(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const ownsBrowserFullscreen = useRef(false);
  const fullscreenTrigger = useRef<HTMLButtonElement | null>(null);

  const exitCalendarFullscreen = useCallback(() => {
    setIsFullscreen(false);
    if (ownsBrowserFullscreen.current && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    ownsBrowserFullscreen.current = false;
    requestAnimationFrame(() => fullscreenTrigger.current?.focus());
  }, []);

  const toggleCalendarFullscreen = async () => {
    if (isFullscreen) {
      exitCalendarFullscreen();
      return;
    }
    setIsFullscreen(true);
    // Use the document so booking forms and dialogs rendered outside Calendar
    // remain available in the browser's fullscreen top layer.
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen();
        ownsBrowserFullscreen.current = true;
      } catch {
        // The maximised page layout also works when browser fullscreen is denied.
      }
    }
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const onFullscreenChange = () => {
      if (ownsBrowserFullscreen.current && !document.fullscreenElement) exitCalendarFullscreen();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') exitCalendarFullscreen();
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.documentElement.style.overflow = previousOverflow;
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('keydown', onKeyDown);
      if (ownsBrowserFullscreen.current && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
        ownsBrowserFullscreen.current = false;
      }
    };
  }, [isFullscreen, exitCalendarFullscreen]);

  const { user } = useAuth();
  const [scholarshipEdit, setScholarshipEdit] = useState<{ bookingId: string; cancel: boolean } | null>(null);
  const {
    authorisations: supervisionAuthorisations,
    acceptBooking: acceptManualSupervision,
    dutyOverrideRequest,
    assignBooking: assignManualSupervision,
    acknowledgeBooking: acknowledgeManualSupervision,
    acceptingBookingId,
    assigningBookingId,
    acknowledgingBookingId,
    canAcceptBooking: canAcceptManualSupervision,
    canAssignBooking: canAssignManualSupervision,
    canAcknowledgeBooking: canAcknowledgeManualSupervision,
    getCoverageWindow: getSupervisionCoverageWindow,
    getAssignableSupervisors,
  } = useManualBookingSupervision();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { aircraft, loading: aircraftLoading, refetch: refetchAircraft } = useAircraft({ participateInPageLoad: false, includePrivateOption: true, includeRates: false });
  const { users, loading: usersLoading } = useUsers();
  const [publicInstructorDirectory, setPublicInstructorDirectory] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const { deleteFlightLog, getFlightLogDeleteImpact } = useFlightLogs(undefined, { participateInPageLoad: false, loadList: false, loadFinancialProviders: false });
  const { deleteGroundSessionLog } = useGroundSessionLogs(undefined, { loadList: false, loadFinancialProviders: false });
  const bookingInstructorDirectory = useMemo(() => {
    const merged = new Map<string, { id: string; name: string; email: string }>();
    bookings.forEach((booking) => {
      // Retained cancellations can appear in booking history without creating a calendar resource.
      if (!booking.instructorId || !booking.instructorName || isCancelledBooking(booking)) return;
      if (!merged.has(booking.instructorId)) {
        merged.set(booking.instructorId, {
          id: booking.instructorId,
          name: booking.instructorName,
          email: '',
        });
      }
    });
    return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [bookings]);
  const instructors = useMemo(() => {
    const fromUsers = users
      .filter(u => u.roles?.includes('instructor') || u.roles?.includes('senior_instructor'))
      .map((u) => ({ id: u.id, name: u.name, email: u.email, roles: u.roles }));
    const merged = new Map<string, { id: string; name: string; email: string; roles?: string[] }>();
    fromUsers.forEach((instructor) => merged.set(instructor.id, instructor));
    publicInstructorDirectory.forEach((instructor) => {
      if (!merged.has(instructor.id)) {
        merged.set(instructor.id, { ...instructor, roles: ['instructor'] });
      }
    });
    bookingInstructorDirectory.forEach((instructor) => {
      if (!merged.has(instructor.id)) {
        merged.set(instructor.id, { ...instructor, roles: ['instructor'] });
      }
    });
    return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [bookingInstructorDirectory, publicInstructorDirectory, users]);
  const lastKnownAircraftRef = useRef<typeof aircraft>([]);
  const lastKnownUsersRef = useRef<typeof users>([]);
  const lastKnownInstructorsRef = useRef<typeof instructors>([]);
  useEffect(() => {
    const activeAircraft = aircraft.filter(item => !item.isArchived && (!isPrivateAircraft(item.id) || item.privateBookingEnabled || bookings.some(booking => booking.aircraftId === item.id)));
    if (activeAircraft.length > 0) lastKnownAircraftRef.current = activeAircraft;
    if (users.length > 0) lastKnownUsersRef.current = users;
    if (instructors.length > 0) lastKnownInstructorsRef.current = instructors;
  }, [aircraft, users, instructors]);
  const activeAircraft = useMemo(() => aircraft.filter(item => !item.isArchived && (!isPrivateAircraft(item.id) || item.privateBookingEnabled || bookings.some(booking => booking.aircraftId === item.id))), [aircraft, bookings]);
  const displayAircraft = activeAircraft.length > 0 ? activeAircraft : lastKnownAircraftRef.current;
  const aircraftForLookup = aircraft.length > 0 ? aircraft : displayAircraft;
  const displayUsers = users.length > 0 ? users : lastKnownUsersRef.current;
  const displayInstructors = instructors.length > 0 ? instructors : lastKnownInstructorsRef.current;
  const userRoles = user?.roles && user.roles.length > 0 ? user.roles : (user?.role ? [user.role] : []);
  const isStaffCalendarUser = userRoles.some(role => ['admin', 'cfi', 'senior_instructor', 'instructor'].includes(role));
  const isStudentOrPilotCalendarUser = userRoles.some(role => role === 'student' || role === 'pilot');
  const isLimitedCalendarUser = isStudentOrPilotCalendarUser && !isStaffCalendarUser;
  const showSupervisionDetails = isStaffCalendarUser && !isKioskMode;
  const isPhonePilotList = isPhone && isLimitedCalendarUser && userRoles.includes('pilot');
  useEffect(() => {
    let cancelled = false;

    const fetchPublicInstructorDirectory = async () => {
      // Kiosk sessions intentionally run at AAL1 so a shared device does not
      // repeatedly prompt for an administrator's MFA. Their general users
      // query can therefore be limited to the kiosk owner. Use the restricted
      // calendar directory in kiosk mode as well so every active instructor is
      // available without exposing the wider member directory.
      if (!isLimitedCalendarUser && !isKioskMode) {
        setPublicInstructorDirectory([]);
        return;
      }

      try {
        let directory: Array<{ id: string; name: string; email: string }> = [];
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

        if (!cancelled) {
          setPublicInstructorDirectory(directory);
        }
      } catch (error) {
        console.error('Failed to load public instructor directory:', error);
        if (!cancelled) {
          setPublicInstructorDirectory([]);
        }
      }
    };

    void fetchPublicInstructorDirectory();
    return () => {
      cancelled = true;
    };
  }, [isKioskMode, isLimitedCalendarUser]);
  const { settings: recurrenceSettings } = useBookingRulesSettings();
  const maxRecurrenceOccurrences = recurrenceSettings?.max_recurrence_occurrences ?? 12;
  const { settings: calendarSettings, loading: calendarSettingsLoading, refetch: refetchCalendarSettings } = useCalendarSettings();
  const preferencesUserId = isKioskMode ? '' : user?.id || '';
  const { preferences: userPreferences, loading: userPreferencesLoading, updatePreferencesSilent, refetch: refetchUserPreferences } = useUserPreferences(preferencesUserId);
  const { settings: organisationSettings, loading: organisationSettingsLoading } = useOrganisationSettings();
  const {
    activeLocations,
    primaryLocation,
    loading: organisationLocationsLoading,
  } = useOrganisationLocations();
  const {
    weeklySchedules,
    absences,
    scheduleChanges,
    loading: availabilityLoading,
    addAbsence,
    saveDowntimeSeries,
    updateAbsence,
    deleteAbsence,
    refetch: refetchAvailability,
  } = useInstructorAvailability(undefined, { listenForTableChanges: false });
  const lastAvailabilityRef = useRef({
    weeklySchedules,
    absences,
    scheduleChanges,
    hasLoaded: false,
  });
  useEffect(() => {
    if (!availabilityLoading) {
      lastAvailabilityRef.current = {
        weeklySchedules,
        absences,
        scheduleChanges,
        hasLoaded: true,
      };
    }
  }, [absences, availabilityLoading, scheduleChanges, weeklySchedules]);
  const displayWeeklySchedules =
    availabilityLoading && lastAvailabilityRef.current.hasLoaded
      ? lastAvailabilityRef.current.weeklySchedules
      : weeklySchedules;
  const displayAbsences =
    availabilityLoading && lastAvailabilityRef.current.hasLoaded
      ? lastAvailabilityRef.current.absences
      : absences;
  const displayScheduleChanges =
    availabilityLoading && lastAvailabilityRef.current.hasLoaded
      ? lastAvailabilityRef.current.scheduleChanges
      : scheduleChanges;
  const hasAvailabilityData =
    !availabilityLoading || lastAvailabilityRef.current.hasLoaded;
  const initialCalendarLoading =
    bookingsLoading ||
    aircraftLoading ||
    usersLoading ||
    calendarSettingsLoading ||
    (!isKioskMode && userPreferencesLoading) ||
    organisationSettingsLoading ||
    organisationLocationsLoading ||
    (!hasAvailabilityData && availabilityLoading);
  const calendarLoaded = useRef(false);
  useEffect(() => {
    if (!initialCalendarLoading) calendarLoaded.current = true;
  }, [initialCalendarLoading]);
  usePageLoadState(
    initialCalendarLoading,
    isKioskMode ? 'Loading kiosk calendar' : 'Loading calendar',
    'Preparing bookings, aircraft, instructors, availability and calendar preferences...'
  );
  const preferredAircraftId = isKioskMode ? undefined : user?.preferredAircraftId;
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [currentDate, setCurrentDate] = useState(() => parseCalendarDateParam(searchParams.get('date')) || new Date());
  const [showNextAvailableSlot, setShowNextAvailableSlot] = useState(false);
  const [datePickerMonth, setDatePickerMonth] = useState(() => parseCalendarDateParam(searchParams.get('date')) || new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const datePickerRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('day');
  const weekStartsOn = calendarSettings?.week_starts_on === 'sunday' ? 0 : 1;
  const downtimeMonthStart = viewMode === 'month' ? startOfMonth(currentDate) : currentDate;
  const downtimeMonthEnd = viewMode === 'month' ? endOfMonth(currentDate) : currentDate;
  const downtimeRangeStart = viewMode === 'day' ? startOfDay(currentDate) : startOfWeek(downtimeMonthStart, { weekStartsOn });
  const downtimeRangeEnd = viewMode === 'day' ? addDays(downtimeRangeStart, 1) : addDays(startOfDay(endOfWeek(downtimeMonthEnd, { weekStartsOn })), 1);
  const { blocks: aircraftDowntime, error: aircraftDowntimeError, refresh: refreshAircraftDowntime } = useAircraftDowntime(
    viewMode === 'list' ? undefined : user?.id, downtimeRangeStart.toISOString(), downtimeRangeEnd.toISOString(),
  );
  useCalendarLiveUpdates(user?.id, {
    bookings: refreshCalendarBookings,
    availability: refetchAvailability,
    downtime: refreshAircraftDowntime,
    fleet: refetchAircraft,
    settings: refetchCalendarSettings,
  });
  const [aircraftDowntimeSelection, setAircraftDowntimeSelection] = useState<AircraftDowntimeSelection | null>(null);
  const resourceCalendarGridRef = useRef<HTMLDivElement | null>(null);
  const resourceCalendarHeaderRef = useRef<HTMLDivElement | null>(null);
  const floatingHeaderFrameRef = useRef<number | null>(null);
  const [floatingHeader, setFloatingHeader] = useState<FloatingCalendarHeaderState>({
    visible: false,
    progress: 0,
    height: COMPACT_CALENDAR_HEADER_HEIGHT,
    left: 0,
    width: 0,
    top: 64,
    scrollLeft: 0,
    maxScrollLeft: 0,
    contentWidth: 0,
    gridLeft: 0,
  });
  const [notificationFocusBookingId, setNotificationFocusBookingId] = useState<string | null>(null);
  const handledNotificationFocusRef = useRef<string | null>(null);
  const notificationFocusAnimationFrameRef = useRef<number | null>(null);
  const notificationFocusScrollTimerRef = useRef<number | null>(null);
  const notificationFocusClearTimerRef = useRef<number | null>(null);
  const { filters, setFilter, retrySaving: retrySavingFilters, ready: filtersReady } = useCalendarFilterPreferences({
    userId: user?.id || '', kiosk: isKioskMode,
    preferences: userPreferences, loading: (!isKioskMode && userPreferencesLoading) || calendarSettingsLoading,
    highlightDefault: calendarSettings?.highlight_unlogged_bookings ?? false,
  });
  const isDesktopFilterDialog = !isPhone && !isKioskMode;
  const isTimelineView = viewMode === 'day' || viewMode === 'week';
  const fitsTimeline = isTimelineView && filters.timeSpacing === 'compact';
  const isComfortableTimeline = isTimelineView && filters.timeSpacing === 'comfortable';
  const isCompactCalendar = fitsTimeline || (isDesktopFilterDialog && filters.timeSpacing === 'auto' && prefersCompactCalendar);
  const automaticDayWidth = isPhone ? 140 : isKioskMode ? KIOSK_RESOURCE_MIN_WIDTH : isCompactCalendar ? (hasTouchPointer ? 116 : 92) : hasTouchPointer ? 144 : 100;
  const automaticWeekWidth = isKioskMode && !isPhone ? KIOSK_RESOURCE_MIN_WIDTH : isCompactCalendar ? 80 : 88;
  const dayResourceWidth = fitsTimeline ? 0 : isComfortableTimeline ? 176 : automaticDayWidth;
  const weekResourceColumnWidth = fitsTimeline ? 0 : isComfortableTimeline ? 152 : automaticWeekWidth;
  const timeColumnWidth = fitsTimeline ? (isPhone ? 30 : 40) : isPhone ? PHONE_TIME_COLUMN_WIDTH : isCompactCalendar ? 56 : 64;
  const listPilotFilter = filters.listPilotFilter;
  const setListPilotFilter = (value: React.SetStateAction<typeof listPilotFilter>) => setFilter('listPilotFilter', value);
  const listInstructorFilter = filters.listInstructorFilter;
  const setListInstructorFilter = (value: React.SetStateAction<typeof listInstructorFilter>) => setFilter('listInstructorFilter', value);
  const listResourceFilter = filters.listResourceFilter;
  const setListResourceFilter = (value: React.SetStateAction<typeof listResourceFilter>) => setFilter('listResourceFilter', value);
  const listBookingTypeFilter = filters.listBookingTypeFilter;
  const setListBookingTypeFilter = (value: React.SetStateAction<typeof listBookingTypeFilter>) => setFilter('listBookingTypeFilter', value);
  const listStatusFilter = !showSupervisionDetails && filters.listStatusFilter === 'pending_supervision'
    ? 'all'
    : filters.listStatusFilter;
  const setListStatusFilter = (value: React.SetStateAction<typeof listStatusFilter>) => setFilter('listStatusFilter', value);
  const listSearchQuery = filters.listSearchQuery;
  const setListSearchQuery = (value: React.SetStateAction<typeof listSearchQuery>) => setFilter('listSearchQuery', value);
  const listSort = filters.listSort;
  const setListSort = (value: React.SetStateAction<typeof listSort>) => setFilter('listSort', value);
  const [filterDraft, setFilterDraft] = useState<{
    filters: CalendarFilters;
    hiddenIds: Set<string>;
    orderedIds: string[];
    initialFilters: CalendarFilters;
    initialHiddenIds: Set<string>;
    initialOrder: string[];
  } | null>(null);
  useEffect(() => setFilterDraft(null), [isPhone]);
  const weekAircraftChoice = getWeekResourceChoice(filters.selectedAircraftId, displayAircraft);
  const weekInstructorChoice = getWeekResourceChoice(filters.selectedInstructorId, displayInstructors);
  const defaultWeekAircraft = displayAircraft.find(aircraft => aircraft.id === preferredAircraftId) || displayAircraft[0];
  const defaultWeekInstructor = displayInstructors[0];
  const selectedAircraftId = weekAircraftChoice === NO_WEEK_RESOURCE ? '' : weekAircraftChoice || defaultWeekAircraft?.id || '';
  const selectedInstructorId = weekInstructorChoice === NO_WEEK_RESOURCE ? '' : weekInstructorChoice || defaultWeekInstructor?.id || '';
  const resourceFilter = filters.resourceFilter;
  const setResourceFilter = (value: React.SetStateAction<typeof resourceFilter>) => setFilter('resourceFilter', value);
  const showWaitlistedBookings = filters.showWaitlistedBookings;
  const setShowWaitlistedBookings = (value: React.SetStateAction<typeof showWaitlistedBookings>) => setFilter('showWaitlistedBookings', value);
  const showPendingBookings = filters.showPendingBookings;
  const setShowPendingBookings = (value: React.SetStateAction<typeof showPendingBookings>) => setFilter('showPendingBookings', value);
  const show24Hours = filters.show24Hours;
  const showCancelledBookings = filters.showCancelledBookings;
  const setShowCancelledBookings = (value: React.SetStateAction<typeof showCancelledBookings>) => setFilter('showCancelledBookings', value);
  const showUnavailableBlocks = filters.showUnavailableBlocks;
  const hideAllDayUnavailableResources = filters.hideAllDayUnavailableResources;
  const showDaylightOverlay = filters.showDaylightOverlay;
  const showSupervisionBlocks = filters.showSupervisionBlocks;
  const daylightLocationId = filters.daylightLocationId;
  const setDaylightLocationId = (value: React.SetStateAction<typeof daylightLocationId>) => setFilter('daylightLocationId', value);
  const highlightUnlogged = filters.highlightUnlogged;
  const passesCalendarFilters = useCallback((booking: Booking) => {
    if (isCancelledBooking(booking)) return showCancelledBookings;
    if (!showWaitlistedBookings && booking.hasConflict) return false;
    if (!showPendingBookings && (
      booking.status === 'pending_approval'
      || ((isStaffCalendarUser || isKioskMode) && booking.status === 'pending_supervision')
    )) return false;
    return true;
  }, [isStaffCalendarUser, isKioskMode, showCancelledBookings, showWaitlistedBookings, showPendingBookings]);
  const [listStartDate, setListStartDate] = useState(() =>
    getDefaultCalendarListRange(parseCalendarDateParam(searchParams.get('date')) || new Date()).startDate
  );
  const [listEndDate, setListEndDate] = useState(() =>
    getDefaultCalendarListRange(parseCalendarDateParam(searchParams.get('date')) || new Date()).endDate
  );
  const [downtimeChoice, setDowntimeChoice] = useState<{
    date: Date;
    startTime: string;
    endTime: string;
    instructorId: string;
  } | null>(null);
  const [downtimeReason, setDowntimeReason] = useState('Temporary off period');
  const [creatingDowntime, setCreatingDowntime] = useState(false);
  const [downtimeEditor, setDowntimeEditor] = useState<Absence | null>(null);
  const downtimeOriginalRef = useRef<Absence | null>(null);
  const [downtimeEditScope, setDowntimeEditScope] = useState<'occurrence' | 'series'>('occurrence');
  const [downtimeEditorBusy, setDowntimeEditorBusy] = useState<'save' | 'series' | 'delete' | null>(null);
  const [confirmingDowntimeDelete, setConfirmingDowntimeDelete] = useState(false);
  const [downtimeRecurrence, setDowntimeRecurrence] = useState(buildDefaultDowntimeRecurrence);
  const [showDowntimeRecurrenceModal, setShowDowntimeRecurrenceModal] = useState(false);

  // Drag and drop states
  const [draggedBooking, setDraggedBooking] = useState<Booking | null>(null);
  const [draggedBookingOriginal, setDraggedBookingOriginal] = useState<Booking | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    startTime: Date;
    endTime: Date;
    resourceId: string;
    resourceType: 'aircraft' | 'instructor';
  } | null>(null);
  const [optimisticBookingUpdates, setOptimisticBookingUpdates] = useState<Record<string, Partial<Booking>>>({});
  const visibleBookings = useMemo(() => bookings
    .map(booking => optimisticBookingUpdates[booking.id]
      ? { ...booking, ...optimisticBookingUpdates[booking.id] }
      : booking)
    .filter(passesCalendarFilters), [bookings, optimisticBookingUpdates, passesCalendarFilters]);
  const [resizingBooking, setResizingBooking] = useState<{
    booking: Booking;
    handle: 'top' | 'bottom';
  } | null>(null);
  const [hasBookingInteractionMoved, setHasBookingInteractionMoved] =
    useState(false);
  const [wasResizing, setWasResizing] = useState(false);
  const [wasMovingBooking, setWasMovingBooking] = useState(false);
  const [pendingBookingDrag, setPendingBookingDrag] = useState<{
    booking: Booking;
    resourceType: 'aircraft' | 'instructor';
    resizeHandle?: 'top' | 'bottom';
    startX: number;
    startY: number;
  } | null>(null);
  const [draggedSupervisionBooking, setDraggedSupervisionBooking] = useState<Booking | null>(null);
  const [pendingSupervisionReassignment, setPendingSupervisionReassignment] = useState<{
    booking: Booking;
    supervisorId: string;
    supervisorName: string;
  } | null>(null);
  const [supervisionActionBooking, setSupervisionActionBooking] = useState<Booking | null>(null);
  // Time selection states
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{
    hour: number;
    resourceId: string;
    resourceType: 'aircraft' | 'instructor';
    dayIndex?: number;
  } | null>(null);
  const [dragEnd, setDragEnd] = useState<{
    hour: number;
    resourceId: string;
    resourceType: 'aircraft' | 'instructor';
    dayIndex?: number;
  } | null>(null);
  const touchSlotSelectionRef = useRef<TouchSlotSelectionState | null>(null);
  const touchSlotSelectionTimerRef = useRef<number | null>(null);
  const suppressSlotClickUntilRef = useRef(0);
  const touchBookingInteractionRef = useRef<TouchBookingInteractionState | null>(null);
  const touchBookingInteractionTimerRef = useRef<number | null>(null);

  // Dynamic slot height based on viewport and settings
  const [slotHeight, setSlotHeight] = useState<number>(MIN_CALENDAR_SLOT_HEIGHT);


  // Action menu and flight log states
  const [actionMenuBooking, setActionMenuBooking] = useState<Booking | null>(null);
  const [viewedBooking, setViewedBooking] = useState<Booking | null>(null);
  const [guestPromotionBooking, setGuestPromotionBooking] = useState<Booking | null>(null);
  const [cancellationBooking, setCancellationBooking] = useState<Booking | null>(null);
  const [recurringInteraction, setRecurringInteraction] = useState<{
    booking: Booking;
    updates: Partial<Booking>;
    action: 'move' | 'resize';
  } | null>(null);
  const [actionMenuPosition, setActionMenuPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [bookingMenuLoading, setBookingMenuLoading] = useState<{ bookingId: string; x: number; y: number } | null>(null);
  const bookingMenuScale = bookingMenuLoading ? getPortalScale() : 1;
  const bookingMenuOpenTokenRef = useRef(0);
  const [showFlightLogModal, setShowFlightLogModal] = useState(false);
  const [showGroundSessionLogModal, setShowGroundSessionLogModal] = useState(false);
  const [flightLogBooking, setFlightLogBooking] = useState<Booking | null>(null);
  const [flightLogMode, setFlightLogMode] = useState<'create' | 'edit'>('create');
  const isInteractingWithBooking = Boolean(draggedBooking || resizingBooking || pendingBookingDrag);

  const updateFloatingCalendarHeader = useCallback(() => {
    const grid = resourceCalendarGridRef.current;
    const originalHeader = resourceCalendarHeaderRef.current;
    if (!grid || !originalHeader) {
      setFloatingHeader(current => current.visible || current.maxScrollLeft > 0
        ? { ...current, visible: false, maxScrollLeft: 0 } : current);
      return;
    }

    const scale = getPortalScale();
    const gridBounds = getPortalLayoutRect(grid, scale);
    const headerBounds = getPortalLayoutRect(originalHeader, scale);
    const viewportWidth = window.innerWidth / scale;
    const portalHeader = document.querySelector<HTMLElement>('.app-sticky-header');
    const stickyTop = portalHeader ? Math.max(0, Math.round(getPortalLayoutRect(portalHeader, scale).bottom)) : 0;
    const left = Math.max(0, Math.round(gridBounds.left));
    const right = Math.min(viewportWidth, Math.round(gridBounds.right));
    const phoneDay = isPhone && viewMode === 'day';
    const maxScrollLeft = Math.max(0, grid.scrollWidth - grid.clientWidth);
    const extraHeaderHeight = phoneDay ? PHONE_DAY_DATE_STRIP_HEIGHT : !isKioskMode && !isPhone && maxScrollLeft > 1 ? CALENDAR_COLUMN_SCROLL_HEIGHT : 0;
    const transition = getCalendarStickyHeaderTransition({
      viewportWidth,
      stickyTop,
      originalHeaderTop: headerBounds.top,
      originalHeaderHeight: headerBounds.height,
      calendarBottom: gridBounds.bottom - extraHeaderHeight,
      compactHeaderHeight: phoneDay ? PHONE_DAY_RESOURCE_HEADER_HEIGHT : isCompactCalendar ? 44 : COMPACT_CALENDAR_HEADER_HEIGHT,
      shrinkDistance: CALENDAR_HEADER_SHRINK_DISTANCE,
      viewMode,
      isKioskMode: isKioskMode && !isPhone,
    });
    const next: FloatingCalendarHeaderState = {
      visible: transition.visible,
      progress: transition.progress,
      height: transition.height,
      left,
      width: Math.max(0, right - left),
      top: stickyTop,
      scrollLeft: grid.scrollLeft,
      maxScrollLeft,
      contentWidth: grid.scrollWidth,
      gridLeft: gridBounds.left,
    };

    setFloatingHeader(current => (
      current.visible === next.visible
      && Math.abs(current.progress - next.progress) < 0.001
      && Math.abs(current.height - next.height) < 0.1
      && current.left === next.left
      && current.width === next.width
      && current.top === next.top
      && current.scrollLeft === next.scrollLeft
      && current.maxScrollLeft === next.maxScrollLeft
      && current.contentWidth === next.contentWidth
      && Math.abs(current.gridLeft - next.gridLeft) < 0.5
        ? current
        : next
    ));
  }, [isPhone, isKioskMode, isCompactCalendar, viewMode]);

  useLayoutEffect(() => {
    const grid = resourceCalendarGridRef.current;
    if (!grid || (isKioskMode && !isPhone) || (viewMode !== 'day' && viewMode !== 'week')) {
      setFloatingHeader(current => current.visible || current.maxScrollLeft > 0
        ? { ...current, visible: false, maxScrollLeft: 0 } : current);
      return undefined;
    }

    const scheduleUpdate = () => {
      if (floatingHeaderFrameRef.current !== null) return;
      floatingHeaderFrameRef.current = window.requestAnimationFrame(() => {
        floatingHeaderFrameRef.current = null;
        updateFloatingCalendarHeader();
      });
    };
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleUpdate)
      : null;

    const scrollSurface = isKioskMode ? grid.closest('.kiosk-app-surface') : window;
    const scrollAcrossColumns = (event: WheelEvent) => {
      if (!event.shiftKey || event.deltaX || !event.deltaY || grid.scrollWidth <= grid.clientWidth) return;
      event.preventDefault();
      const unit = event.deltaMode === 2 ? grid.clientWidth : event.deltaMode === 1 ? 16 : 1;
      grid.scrollLeft += event.deltaY * unit;
    };
    scrollSurface?.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    grid.addEventListener('scroll', scheduleUpdate, { passive: true });
    if (isDesktopFilterDialog) grid.addEventListener('wheel', scrollAcrossColumns, { passive: false });
    resizeObserver?.observe(grid);
    const header = resourceCalendarHeaderRef.current;
    if (header) resizeObserver?.observe(header);
    if (header?.firstElementChild) resizeObserver?.observe(header.firstElementChild);
    scheduleUpdate();

    return () => {
      scrollSurface?.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      grid.removeEventListener('scroll', scheduleUpdate);
      grid.removeEventListener('wheel', scrollAcrossColumns);
      resizeObserver?.disconnect();
      if (floatingHeaderFrameRef.current !== null) {
        window.cancelAnimationFrame(floatingHeaderFrameRef.current);
        floatingHeaderFrameRef.current = null;
      }
    };
  }, [
    currentDate,
    hiddenIds,
    hideAllDayUnavailableResources,
    isPhone,
    isKioskMode,
    isDesktopFilterDialog,
    orderedIds,
    resourceFilter,
    selectedAircraftId,
    selectedInstructorId,
    updateFloatingCalendarHeader,
    viewMode,
  ]);

  const parseHour = (time: string | undefined, fallback: number, roundUp = false) => {
    if (!time) return fallback;
    const [hour, minute] = time.split(':').map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return fallback;
    return roundUp && minute > 0 ? hour + 1 : hour;
  };
  const calendarStartHour = isTimelineView && show24Hours ? 0 : parseHour(organisationSettings?.booking_day_start, 6);
  const calendarEndHour = isTimelineView && show24Hours ? 24 : Math.max(calendarStartHour + 1, parseHour(organisationSettings?.booking_day_end, 20, true));
  const availableCalendarHours = calendarEndHour - calendarStartHour;
  const daylightLocation = useMemo(
    () => activeLocations.find((item) => item.id === daylightLocationId) || primaryLocation || null,
    [activeLocations, daylightLocationId, primaryLocation],
  );
  const daylightTimesByDate = useMemo(() => {
    const result = new Map<string, ReturnType<typeof getCalendarDaylightTimes>>();
    if (!showDaylightOverlay || !daylightLocation) return result;

    const weekStartsOn = calendarSettings?.week_starts_on === 'sunday' ? 0 : 1;
    const dates = viewMode === 'week'
      ? eachDayOfInterval({
          start: startOfWeek(currentDate, { weekStartsOn }),
          end: endOfWeek(currentDate, { weekStartsOn }),
        })
      : [currentDate];

    dates.forEach((date) => {
      result.set(
        format(date, 'yyyy-MM-dd'),
        getCalendarDaylightTimes(
          date,
          daylightLocation.latitude,
          daylightLocation.longitude,
          organisationSettings?.timezone || 'Australia/Melbourne',
        ),
      );
    });
    return result;
  }, [
    calendarSettings?.week_starts_on,
    currentDate,
    daylightLocation,
    organisationSettings?.timezone,
    showDaylightOverlay,
    viewMode,
  ]);

  useEffect(() => {
    if (!filtersReady || organisationLocationsLoading) return;
    setDaylightLocationId((current) => {
      if (activeLocations.some((item) => item.id === current)) return current;
      return primaryLocation?.id || activeLocations[0]?.id || '';
    });
  }, [activeLocations, primaryLocation, filtersReady, organisationLocationsLoading]);

  // Tick every 30 seconds so past-unlogged bookings turn red automatically
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 30_000);
    return () => clearInterval(interval);
  }, []);

  useKeyboardNavigation({
    onArrowLeft: () => navigateDate('prev'),
    onArrowRight: () => navigateDate('next'),
    onEscape: () => {
      setPendingBookingDrag(null);
      setIsDragging(false);
      setDragStart(null);
      setDragEnd(null);
      setDraggedBooking(null);
      setDraggedBookingOriginal(null);
      setDragPreview(null);
      setResizingBooking(null);
      bookingMenuOpenTokenRef.current += 1;
      setBookingMenuLoading(null);
      setActionMenuBooking(null);
      setWasResizing(false);
      setWasMovingBooking(false);
    },
    enabled: true,
  });

  useEffect(() => {
    if (!isInteractingWithBooking) return;

    document.documentElement.classList.add('calendar-booking-interaction-active');

    return () => {
      document.documentElement.classList.remove('calendar-booking-interaction-active');
    };
  }, [isInteractingWithBooking]);

  useEffect(() => {
    setDatePickerMonth(currentDate);
  }, [currentDate]);

  useEffect(() => {
    const requestedDate = parseCalendarDateParam(searchParams.get('date'));
    if (!requestedDate) return;
    setCurrentDate(prev => isSameDay(requestedDate, prev) ? prev : requestedDate);
  }, [searchParams]);

  useEffect(() => {
    if (!showDatePicker) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        datePickerRef.current &&
        !datePickerRef.current.contains(event.target as Node)
      ) {
        setShowDatePicker(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showDatePicker]);

  useLayoutEffect(() => {
    // Explicit links take priority without replacing the user's preferred view.
    const requestedView = searchParams.get('view');
    if (requestedView && ['day', 'week', 'month', 'list'].includes(requestedView)) {
      setViewMode(requestedView as ViewMode);
      return;
    }
    if (searchParams.get('bookingId')) return;
    if (!filtersReady) return;
    const savedView = filters.lastView || calendarSettings?.default_view || 'day';
    setViewMode(['day', 'week', 'month', 'list'].includes(savedView) ? savedView as ViewMode : 'day');
  }, [calendarSettings?.default_view, filters.lastView, filtersReady, searchParams]);

  const resourceLayoutStorageKey = isKioskMode
    ? KIOSK_RESOURCE_LAYOUT_STORAGE_KEY
    : `bfc_calendar_resource_layout_${preferencesUserId || 'guest'}`;

  const resourceLayoutWrite = useRef<Promise<void>>(Promise.resolve());
  const pendingResourceLayout = useRef<{ key: string; layout: CalendarResourceLayoutPreference } | null>(null);
  const persistResourceLayout = useCallback((nextHiddenIds: Set<string>, nextOrderedIds: string[]) => {
    const layout: CalendarResourceLayoutPreference = {
      hiddenIds: Array.from(nextHiddenIds),
      orderedIds: nextOrderedIds,
    };

    try {
      localStorage.setItem(resourceLayoutStorageKey, JSON.stringify(layout));
    } catch (error) {
      console.error('Failed to save calendar resource layout in this browser:', error);
      if (isKioskMode) toast.error('The resource layout could not be saved on this kiosk.');
    }

    if (preferencesUserId) {
      const pending = { key: resourceLayoutStorageKey, layout };
      pendingResourceLayout.current = pending;
      resourceLayoutWrite.current = resourceLayoutWrite.current.then(async () => {
        if (pendingResourceLayout.current !== pending) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user.id !== preferencesUserId) return;
        await updatePreferencesSilent({ preferences: { [CALENDAR_RESOURCE_LAYOUT_KEY]: layout } });
      }).catch(error => {
        console.error('Failed to save calendar resource layout preference:', error);
        if (pendingResourceLayout.current === pending) toast.error('Calendar resource changes could not sync to your account.');
      });
    }
  }, [resourceLayoutStorageKey, updatePreferencesSilent, preferencesUserId, isKioskMode]);

  // Kiosk layout is tied to the browser where the calendar is displayed.
  useEffect(() => {
    if (calendarSettingsLoading) return;
    const personalLayout = isKioskMode ? undefined :
      userPreferences?.preferences?.[CALENDAR_RESOURCE_LAYOUT_KEY] as CalendarResourceLayoutPreference | undefined;
    let localLayout: CalendarResourceLayoutPreference | undefined;
    try {
      const raw = localStorage.getItem(resourceLayoutStorageKey);
      const saved = raw ? JSON.parse(raw) as CalendarResourceLayoutPreference | null : null;
      if (Array.isArray(saved?.hiddenIds) || Array.isArray(saved?.orderedIds)) localLayout = saved ?? undefined;
    } catch {
      localLayout = undefined;
    }

    const aircraftIds = displayAircraft.map(a => a.id);
    const instructorIds = displayInstructors.map(i => i.id);
    const defaultOrder = calendarSettings?.resource_display_order === 'instructors-first'
      ? [...instructorIds, ...aircraftIds]
      : [...aircraftIds, ...instructorIds];
    const currentResourceIds = new Set(defaultOrder);
    const pending = pendingResourceLayout.current;
    if (pending?.key === resourceLayoutStorageKey && JSON.stringify(personalLayout) === JSON.stringify(pending.layout)) {
      pendingResourceLayout.current = null;
    }
    const resourceLayout = (pendingResourceLayout.current?.key === resourceLayoutStorageKey
      ? pendingResourceLayout.current.layout : null) || personalLayout || localLayout;
    const layoutHiddenIds = Array.isArray(resourceLayout?.hiddenIds) ? resourceLayout.hiddenIds.filter(id => currentResourceIds.has(id)) : [];
    const layoutOrderedIds = Array.isArray(resourceLayout?.orderedIds) ? resourceLayout.orderedIds.filter(id => currentResourceIds.has(id)) : [];
    const hasSavedLayout = Boolean(resourceLayout);

    if (hasSavedLayout) {
      const orderWithNewResources = [
        ...layoutOrderedIds,
        ...defaultOrder.filter(id => !layoutOrderedIds.includes(id)),
      ];
      setHiddenIds(new Set(layoutHiddenIds));
      setOrderedIds(orderWithNewResources);
      return;
    }

    const hiddenIdsFromSettings = (calendarSettings?.hidden_resources ?? []).filter(id => currentResourceIds.has(id));
    setHiddenIds(new Set(
      isLimitedCalendarUser
        ? hiddenIdsFromSettings.filter(id => !instructorIds.includes(id))
        : hiddenIdsFromSettings
    ));
    const savedOrder = (calendarSettings?.resource_order ?? [])
      .map((r: { id: string }) => r.id)
      .filter(id => currentResourceIds.has(id));
    setOrderedIds(savedOrder.length > 0
      ? [...savedOrder, ...defaultOrder.filter(id => !savedOrder.includes(id))]
      : defaultOrder);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    calendarSettingsLoading,
    calendarSettings?.id,
    calendarSettings?.resource_order,
    calendarSettings?.hidden_resources,
    calendarSettings?.resource_display_order,
    userPreferences?.preferences,
    resourceLayoutStorageKey,
    isKioskMode,
    displayAircraft.length,
    displayInstructors.length,
  ]);

  // When aircraft/instructors load, ensure orderedIds includes all current resources
  useEffect(() => {
    const aircraftIds = displayAircraft.map(a => a.id);
    const instructorIds = displayInstructors.map(i => i.id);
    const allIds = calendarSettings?.resource_display_order === 'instructors-first'
      ? [...instructorIds, ...aircraftIds]
      : [...aircraftIds, ...instructorIds];
    setOrderedIds(prev => {
      const existing = new Set(prev);
      const newIds = allIds.filter(id => !existing.has(id));
      return [...prev, ...newIds];
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayAircraft.length, displayInstructors.length, calendarSettings?.resource_display_order]);

  const clearNotificationFocusTimers = useCallback(() => {
    if (notificationFocusAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(notificationFocusAnimationFrameRef.current);
      notificationFocusAnimationFrameRef.current = null;
    }
    if (notificationFocusScrollTimerRef.current !== null) {
      window.clearTimeout(notificationFocusScrollTimerRef.current);
      notificationFocusScrollTimerRef.current = null;
    }
    if (notificationFocusClearTimerRef.current !== null) {
      window.clearTimeout(notificationFocusClearTimerRef.current);
      notificationFocusClearTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (initialCalendarLoading) return;

    const focus = resolveCalendarNotificationFocus(searchParams.get('bookingId'), bookings);
    if (!focus) return;

    const navigationKey = `${location.key}:${focus.bookingId}`;
    if (handledNotificationFocusRef.current === navigationKey) return;
    handledNotificationFocusRef.current = navigationKey;

    setViewMode('day');
    setCurrentDate(focus.date);
    setDatePickerMonth(focus.date);
    setResourceFilter('both');
    setHiddenIds((current) => {
      const next = new Set(current);
      focus.revealResourceIds.forEach((resourceId) => next.delete(resourceId));
      return next;
    });
    if (focus.showCancelled) setShowCancelledBookings(true);
    if (focus.showPending) setShowPendingBookings(true);
    if (focus.showWaitlisted) setShowWaitlistedBookings(true);
    const displayedHours = calendarDayWindow(focus.date, calendarStartHour, calendarEndHour);
    if (focus.date < displayedHours.startTime || focus.date >= displayedHours.endTime) setFilter('show24Hours', true);

    clearNotificationFocusTimers();

    setNotificationFocusBookingId(null);
    notificationFocusAnimationFrameRef.current = window.requestAnimationFrame(() => {
      setNotificationFocusBookingId(focus.bookingId);
      notificationFocusAnimationFrameRef.current = null;
    });
    notificationFocusScrollTimerRef.current = window.setTimeout(() => {
      const matchingCards = Array.from(
        document.querySelectorAll<HTMLElement>(`[data-booking-id="${focus.bookingId}"]`)
      );
      const visibleCard = matchingCards.find((card) => card.getClientRects().length > 0);
      visibleCard?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      notificationFocusScrollTimerRef.current = null;
    }, 220);
    notificationFocusClearTimerRef.current = window.setTimeout(() => {
      setNotificationFocusBookingId((current) => current === focus.bookingId ? null : current);
      notificationFocusClearTimerRef.current = null;
    }, 6500);
  }, [bookings, calendarStartHour, calendarEndHour, clearNotificationFocusTimers, initialCalendarLoading, location.key, searchParams, setFilter]);

  useEffect(() => clearNotificationFocusTimers, [clearNotificationFocusTimers]);


  const kioskMinimumSlotHeight = useMemo(() => {
    const snapMinutes = calendarSettings?.snap_duration || 15;
    const minimum = MIN_KIOSK_HOUR_HEIGHT * snapMinutes / 60;
    if (!isKioskMode || (viewMode !== 'day' && viewMode !== 'week')) return minimum;

    const firstDay = viewMode === 'week' ? startOfWeek(currentDate, { weekStartsOn }) : startOfDay(currentDate);
    const afterLastDay = addDays(firstDay, viewMode === 'week' ? 7 : 1);
    return bookings.reduce((height, booking) => {
      const start = new Date(booking.startTime);
      if (start < firstDay || start >= afterLastDay || !passesCalendarFilters(booking)) return height;
      const duration = (new Date(booking.endTime).getTime() - start.getTime()) / 60_000;
      if (!Number.isFinite(duration) || duration <= 0) return height;
      const slots = Math.max(1, Math.ceil(duration / snapMinutes));
      const hasDetails = booking.instructorId || booking.instructorName || booking.externalInstructorName || booking.notes?.trim();
      const labelHeight = hasDetails ? KIOSK_BOOKING_DETAILS_HEIGHT : KIOSK_BOOKING_LABEL_HEIGHT;
      // Keep the same per-slot limit for very short bookings.
      return Math.max(height, Math.min(labelHeight / slots, KIOSK_BOOKING_LABEL_HEIGHT));
    }, minimum);
  }, [bookings, calendarSettings?.snap_duration, currentDate, isKioskMode, passesCalendarFilters, viewMode, weekStartsOn]);

  // Size the timeline for the active layout and display.
  useLatestEffect(() => {
    if (viewMode !== 'day' && viewMode !== 'week') return;
    const grid = resourceCalendarGridRef.current;
    const snapDuration = calendarSettings?.snap_duration || 15;
    let frame = 0;
    const setMeasuredSlotHeight = (height: number) => {
      const nextHeight = isKioskMode
        ? Math.max(kioskMinimumSlotHeight, height * KIOSK_SLOT_HEIGHT_SCALE)
        : height;
      setSlotHeight(current => Math.abs(current - nextHeight) < 0.05 ? current : nextHeight);
    };
    const computeSlotHeight = () => {
      if (fitsTimeline || isComfortableTimeline) {
        const header = resourceCalendarHeaderRef.current;
        const calendar = grid?.closest<HTMLElement>('[data-calendar-layout]');
        const numSlots = availableCalendarHours * Math.ceil(60 / snapDuration);
        if (!grid || !header || !calendar || numSlots <= 0) return;

        const scale = getPortalScale();
        const gridBounds = getPortalLayoutRect(grid, scale);
        const fixedKioskGrid = isKioskMode && window.matchMedia('(min-width: 768px)').matches;
        let gridHeight = grid.clientHeight;
        if (!fixedKioskGrid) {
          // The normal portal grid grows with its rows. Budget from the viewport and reserve the surrounding controls.
          const calendarBounds = getPortalLayoutRect(calendar, scale);
          const portalMain = calendar.closest('.portal-main');
          const bottomNavigation = document.querySelector('.app-mobile-bottom-nav');
          const kioskLogout = calendar.closest('.kiosk-app-surface')?.querySelector('.kiosk-calendar-logout');
          const bottomControls = bottomNavigation
            ? getPortalLayoutRect(bottomNavigation, scale).height
            : kioskLogout ? getPortalLayoutRect(kioskLogout, scale).height + 12 : 0;
          const spaceBelowCalendar = portalMain ? getPortalLayoutRect(portalMain, scale).bottom - calendarBounds.bottom : 0;
          const pageBottom = isFullscreen ? 0 : Math.max(spaceBelowCalendar, bottomControls);
          const scrollTop = isFullscreen ? calendar.scrollTop : window.scrollY / scale + (calendar.closest('.kiosk-app-surface')?.scrollTop ?? 0);
          const gridTop = gridBounds.top + scrollTop;
          const spaceBelowGrid = calendarBounds.bottom - gridBounds.bottom;
          gridHeight = window.innerHeight / scale - gridTop - spaceBelowGrid - pageBottom;
        }
        const fittedHeight = (gridHeight - header.offsetHeight - 3) / numSlots;
        const nextHeight = fitsTimeline
          ? Math.max(0.01, Math.floor(fittedHeight * 100) / 100)
          : Math.max(104 * snapDuration / 60, fittedHeight * 1.25) * (calendarSettings?.double_height_slots ? 2 : 1);
        setSlotHeight(current => Math.abs(current - nextHeight) < 0.005 ? current : nextHeight);
        return;
      }
      if (isPhone && viewMode === 'day' && !isFullscreen) {
        setMeasuredSlotHeight(PHONE_DAY_HOUR_HEIGHT * snapDuration / 60);
        return;
      }
      if (isCompactCalendar) {
        const hourHeight = hasTouchPointer ? 48 : 36;
        const nextHeight = hourHeight * snapDuration / 60;
        setSlotHeight(current => Math.abs(current - nextHeight) < 0.05 ? current : nextHeight);
        return;
      }
      if (isKioskMode && !isPhone) {
        const header = resourceCalendarHeaderRef.current;
        const numSlots = availableCalendarHours * 60 / snapDuration;
        if (!grid || !header || !Number.isFinite(numSlots) || numSlots < MIN_CALENDAR_VISIBLE_SLOTS) return;
        const timelineHeight = grid.clientHeight - header.offsetHeight;
        const fittedSlotHeight = Math.floor(timelineHeight / numSlots * 100) / 100;
        const multiplier = calendarSettings?.double_height_slots ? 2 : 1;
        const nextHeight = Math.max(kioskMinimumSlotHeight, fittedSlotHeight) * multiplier;
        setSlotHeight(current => Math.abs(current - nextHeight) < 0.05 ? current : nextHeight);
        return;
      }
      const scale = getPortalScale();
      const viewportHeight = window.innerHeight / scale;
      if (!isKioskMode && !isPhone && !isFullscreen && grid) {
        const header = resourceCalendarHeaderRef.current;
        const numSlots = availableCalendarHours * 60 / snapDuration;
        if (!header || !Number.isFinite(numSlots) || numSlots < MIN_CALENDAR_VISIBLE_SLOTS) return;
        const gridBounds = getPortalLayoutRect(grid, scale);
        const legend = grid.closest('[data-calendar-layout]')?.querySelector('[aria-label="Calendar colour legend"]');
        const footerHeight = (legend ? getPortalLayoutRect(legend, scale).bottom - gridBounds.bottom : 48) + 18;
        const bottomNav = document.querySelector('.app-mobile-bottom-nav');
        const bottomNavHeight = bottomNav ? getPortalLayoutRect(bottomNav, scale).height : 0;
        // Use the grid's position at the top of the page so scrolling never changes the time scale.
        const gridTop = gridBounds.top + window.scrollY / scale;
        const scrollbarHeight = Math.max(0, grid.offsetHeight - grid.clientHeight);
        const bodyHeight = viewportHeight - bottomNavHeight - gridTop - header.offsetHeight - footerHeight - scrollbarHeight;
        const fittedSlotHeight = Math.floor(bodyHeight / numSlots * 100) / 100;
        const minimumHourHeight = hasTouchPointer ? 72 : MIN_DESKTOP_CALENDAR_HOUR_HEIGHT;
        const minimumSlotHeight = minimumHourHeight * snapDuration / 60;
        const maximumSlotHeight = MAX_CALENDAR_SLOT_HEIGHT * snapDuration / 15;
        const multiplier = calendarSettings?.double_height_slots ? 2 : 1;
        setMeasuredSlotHeight(Math.min(maximumSlotHeight, Math.max(minimumSlotHeight, fittedSlotHeight)) * multiplier);
        return;
      }
      if (!isFullscreen) {
        const numSlots = availableCalendarHours * 60 / snapDuration;
        if (!Number.isFinite(numSlots) || numSlots < MIN_CALENDAR_VISIBLE_SLOTS) return;
        const multiplier = calendarSettings?.double_height_slots ? 2 : 1;
        const regularHeight = Math.min(MAX_CALENDAR_SLOT_HEIGHT * multiplier,
          Math.max(MIN_CALENDAR_SLOT_HEIGHT, Math.max(420, viewportHeight - 200) / numSlots * multiplier));
        setMeasuredSlotHeight(isPhone && viewMode === 'week' ? regularHeight / 2 : regularHeight);
        return;
      }
      if (!grid) return;
      const header = resourceCalendarHeaderRef.current;
      const calendar = grid.closest('[data-calendar-layout]');
      const legend = calendar?.querySelector('[aria-label="Calendar colour legend"]');
      const footerHeight = (legend ? getPortalLayoutRect(legend, scale).height : 48) + 28;
      const gridTop = getPortalLayoutRect(grid, scale).top
        - (calendar ? getPortalLayoutRect(calendar, scale).top - calendar.scrollTop : 0);
      const availableHeight = Math.max(240, viewportHeight - gridTop - footerHeight);
      const numSlots = availableCalendarHours * 60 / snapDuration;
      if (!Number.isFinite(numSlots) || numSlots < MIN_CALENDAR_VISIBLE_SLOTS) return;
      const multiplier = calendarSettings?.double_height_slots ? 2 : 1;
      const minimumHeight = window.innerWidth < 768
        ? MIN_CALENDAR_SLOT_HEIGHT : 32 * snapDuration / 60;
      // Reserve the actual header, border and horizontal scrollbar height.
      const horizontalScrollbar = grid.offsetHeight - grid.clientHeight - 2;
      const bodyHeight = availableHeight - (header?.offsetHeight || 104) - Math.max(0, horizontalScrollbar) - 4;
      const nextHeight = Math.min(MAX_CALENDAR_SLOT_HEIGHT * multiplier,
        Math.max(minimumHeight, Math.floor(bodyHeight / numSlots * 100) / 100) * multiplier);
      setMeasuredSlotHeight(nextHeight);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(computeSlotHeight);
    };
    const observer = new ResizeObserver(schedule);
    if (grid) observer.observe(grid);
    if (resourceCalendarHeaderRef.current) observer.observe(resourceCalendarHeaderRef.current);
    const calendar = grid?.closest('[data-calendar-layout]');
    if (calendar) {
      observer.observe(calendar);
      if (calendar.firstElementChild) observer.observe(calendar.firstElementChild);
    }
    computeSlotHeight();
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [calendarSettings?.double_height_slots, calendarSettings?.snap_duration,
    calendarStartHour, calendarEndHour, viewMode, initialCalendarLoading, isPhone, hasTouchPointer, isCompactCalendar, isKioskMode, isFullscreen, kioskMinimumSlotHeight, fitsTimeline, isComfortableTimeline]);

  const navigateDate = (direction: 'prev' | 'next') => {
    if (viewMode === 'day') {
      setCurrentDate((prev) =>
        addDays(prev, direction === 'next' ? 1 : -1)
      );
    } else if (viewMode === 'week') {
      setCurrentDate((prev) =>
        addWeeks(prev, direction === 'next' ? 1 : -1)
      );
    } else if (viewMode === 'month') {
      setCurrentDate((prev) =>
        direction === 'next' ? addMonths(prev, 1) : subMonths(prev, 1)
      );
    } else if (viewMode === 'list') {
      const start = parseCalendarDateParam(listStartDate);
      const end = parseCalendarDateParam(listEndDate);
      if (!start || !end) return;
      const rangeLength = Math.max(1, differenceInCalendarDays(end, start) + 1);
      const offset = direction === 'next' ? rangeLength : -rangeLength;
      const nextStart = addDays(start, offset);
      const nextEnd = addDays(end, offset);
      setListStartDate(formatCalendarListDate(nextStart));
      setListEndDate(formatCalendarListDate(nextEnd));
      setCurrentDate(nextStart);
      setDatePickerMonth(nextStart);
    }
  };

  const goToToday = useCallback((replaceHistory = false) => {
    clearNotificationFocusTimers();
    setNotificationFocusBookingId(null);
    const today = new Date();
    if (viewMode === 'list') {
      const range = getDefaultCalendarListRange(today);
      setListStartDate(range.startDate);
      setListEndDate(range.endDate);
    }
    setCurrentDate(today);
    setDatePickerMonth(today);
    setShowDatePicker(false);
    setSearchParams(prev => buildCalendarTodaySearchParams(prev, format(today, 'yyyy-MM-dd')), { replace: replaceHistory });
  }, [clearNotificationFocusTimers, setSearchParams, viewMode]);

  const lastKioskActivityAt = useRef(Date.now());
  useEffect(() => {
    if (!isKioskMode) return;

    const displayedDate = (viewMode === 'list' && parseCalendarDateParam(listStartDate)) || currentDate;
    const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll', 'click'] as const;
    let timer: number;
    const recordActivity = () => { lastKioskActivityAt.current = Date.now(); };
    const checkKioskDate = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;

      const now = new Date();
      if (isSameDay(displayedDate, now)) {
        // A kiosk left on Today must also advance when midnight passes.
        timer = window.setTimeout(checkKioskDate, startOfDay(addDays(now, 1)).getTime() - now.getTime());
        return;
      }

      const remaining = KIOSK_CALENDAR_IDLE_MS - (now.getTime() - lastKioskActivityAt.current);
      if (remaining > 0) {
        timer = window.setTimeout(checkKioskDate, remaining);
        return;
      }

      // Keep the date in place while an edit or drag is in progress.
      if (isDragging || isInteractingWithBooking || draggedSupervisionBooking || document.querySelector('[aria-modal="true"], dialog[open]')) {
        timer = window.setTimeout(checkKioskDate, 15_000);
        return;
      }

      goToToday(true);
    };

    for (const type of activityEvents) window.addEventListener(type, recordActivity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', checkKioskDate);
    checkKioskDate();
    return () => {
      window.clearTimeout(timer);
      for (const type of activityEvents) window.removeEventListener(type, recordActivity, true);
      document.removeEventListener('visibilitychange', checkKioskDate);
    };
  }, [isKioskMode, currentDate, viewMode, listStartDate, goToToday, isDragging, isInteractingWithBooking, draggedSupervisionBooking]);

  const getWeekDays = () => {
    const weekStartsOn = calendarSettings?.week_starts_on === 'sunday' ? 0 : 1;
    const start = startOfWeek(currentDate, { weekStartsOn });
    return Array.from({ length: 7 }, (_, i) => addDays(start, i))
      .filter(day => calendarSettings?.show_weekends !== false || (day.getDay() !== 0 && day.getDay() !== 6));
  };

  const getSelectedResources = (): Resource[] => {
    const resources: Resource[] = [];

    if (selectedAircraftId) {
      const selectedAircraft = displayAircraft.find(
        (a) => a.id === selectedAircraftId
      );
      if (selectedAircraft) {
        resources.push({
          id: selectedAircraft.id,
          name: selectedAircraft.registration,
          type: 'aircraft',
          icon: <Plane className="h-4 w-4" />,
          status: selectedAircraft.status,
        });
      }
    }

    if (selectedInstructorId) {
      const instructor = displayInstructors.find(
        (i) => i.id === selectedInstructorId
      );
      if (instructor) {
        resources.push({
          id: instructor.id,
          name: instructor.name,
          type: 'instructor',
          icon: <User className="h-4 w-4" />,
        });
      }
    }

    return resources;
  };

  const getHirerName = (booking: Booking) => {
    if (booking.hirerName) return booking.hirerName;
    const hirerId = booking.studentId || booking.pilotId;
    return displayUsers.find((u) => u.id === hirerId)?.name || 'Unknown Hirer';
  };

  const getBookingHirerId = (booking: Booking) => booking.studentId || booking.pilotId || '';

  const renderHirerName = (booking: Booking, className?: string) => (
    <span className={className}>{getHirerName(booking)}</span>
  );

  const isOwnBooking = (booking: Booking) => Boolean(user?.id && getBookingHirerId(booking) === user.id);

  const canSeePrivateBookingDetails = (booking: Booking) =>
    !isLimitedCalendarUser || isOwnBooking(booking);

  const canUseBookingActions = (booking: Booking) =>
    isStaffCalendarUser || isOwnBooking(booking);

  const getInstructorName = (booking: Booking) => {
    if (booking.externalInstructorName) return booking.externalInstructorName;
    if (booking.instructorName) return booking.instructorName;
    if (!booking.instructorId) return '';
    return displayUsers.find((u) => u.id === booking.instructorId)?.name || 'Unknown Instructor';
  };

  const getSupervisingInstructorName = (booking: Booking) => {
    if (!showSupervisionDetails) return '';
    if (!booking.supervisingInstructorId) return '';
    return displayUsers.find((u) => u.id === booking.supervisingInstructorId)?.name || booking.supervisingInstructorName || 'Senior instructor';
  };

  const getAircraftName = (booking: Booking) => {
    if (booking.bookingKind === 'ground') return 'Ground session';
    if (isPrivateAircraft(booking.aircraftId)) return ['Private flight', booking.privateAircraftRegistration, booking.privateAircraftType].filter(Boolean).join(' · ');
    const bookedAircraft = aircraftForLookup.find((a) => a.id === booking.aircraftId);
    if (!bookedAircraft) return 'Unknown Aircraft';
    return `${bookedAircraft.registration} ${bookedAircraft.make || ''} ${bookedAircraft.model || ''}`.trim();
  };

  const isBookingFlightLogged = (booking: Booking) =>
    Boolean(booking.flight_logged || booking.flightLog || booking.ground_session_logged || booking.groundSessionLog);
  const canViewLoggedBooking = (booking: Booking) =>
    !isKioskMode && canUseBookingActions(booking) && isBookingFlightLogged(booking);
  const canDragOrResizeBooking = (booking: Booking) =>
    !isBookingFlightLogged(booking) && (isStaffCalendarUser || !booking.externalInstructorName);

  const pilotOptions = displayUsers
    .filter((candidate) =>
      candidate.role === 'student' ||
      candidate.role === 'pilot' ||
      candidate.roles?.some((role) => role === 'student' || role === 'pilot')
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const listPilotChoice = listPilotFilter === user?.id || pilotOptions.some(pilot => pilot.id === listPilotFilter) ? listPilotFilter : '';
  const listInstructorChoice = displayInstructors.some(instructor => instructor.id === listInstructorFilter) ? listInstructorFilter : '';
  const listResourceChoice = listResourceFilter === 'ground'
    || aircraftForLookup.some(aircraft => !aircraft.isArchived && aircraft.id === listResourceFilter) ? listResourceFilter : '';
  const listDateRangeValid = isCalendarListDateRangeValid(listStartDate, listEndDate);
  const privacySafeListBookings = isStaffCalendarUser || isKioskMode
    ? bookings
    : bookings.map(booking => booking.status === 'pending_supervision'
      ? { ...booking, status: 'confirmed' as const }
      : booking);
  const filteredListBookings = filterCalendarListBookings(
    privacySafeListBookings,
    {
      startDate: listStartDate,
      endDate: listEndDate,
      pilotId: isPhonePilotList ? '' : listPilotChoice,
      instructorId: listInstructorChoice,
      resourceId: listResourceChoice,
      bookingType: isPhonePilotList ? 'all' : listBookingTypeFilter,
      status: isPhonePilotList ? 'all' : listStatusFilter,
      includeSupervisionInPending: isKioskMode,
      query: listSearchQuery,
      sort: listSort,
    },
    (booking) => [
      getHirerName(booking),
      getInstructorName(booking),
      getAircraftName(booking),
      booking.location,
      ...(canSeePrivateBookingDetails(booking) ? [booking.guestEmail, ...phoneSearchValues(booking.guestPhone), booking.notes] : []),
      isKioskMode && (booking.status === 'pending_approval' || booking.status === 'pending_supervision')
        ? 'pending' : booking.status.replaceAll('_', ' '),
    ].filter(Boolean).join(' '),
  );

  const setCalendarListRange = (start: Date, end: Date) => {
    setListStartDate(formatCalendarListDate(start));
    setListEndDate(formatCalendarListDate(end));
    setCurrentDate(start);
    setDatePickerMonth(start);
  };

  const updateListStartDate = (value: string) => {
    setListStartDate(value);
    if (value && listEndDate && value > listEndDate) setListEndDate(value);
    const parsed = parseCalendarDateParam(value);
    if (parsed) {
      setCurrentDate(parsed);
      setDatePickerMonth(parsed);
    }
  };

  const updateListEndDate = (value: string) => {
    setListEndDate(value);
    if (value && listStartDate && value < listStartDate) setListStartDate(value);
  };

  const clearCalendarListFilters = () => {
    if (!isPhonePilotList) {
      setListPilotFilter('');
      setListBookingTypeFilter('all');
      setListStatusFilter('all');
    }
    setListInstructorFilter('');
    setListResourceFilter('');
    setListSearchQuery('');
    setListSort('ascending');
  };

  const showListBookingOnCalendar = (booking: Booking) => {
    const bookingDate = new Date(booking.startTime);
    setCurrentDate(bookingDate);
    setDatePickerMonth(bookingDate);
    setViewMode('day');
    setSearchParams((current) => {
      const next = buildCalendarViewSearchParams(current, 'day');
      next.set('date', format(bookingDate, 'yyyy-MM-dd'));
      next.set('bookingId', booking.id);
      return next;
    });
  };

  const formatBookingTimeRange = (booking: Booking) =>
    `${format(new Date(booking.startTime), 'HH:mm')} - ${format(new Date(booking.endTime), 'HH:mm')}`;

  const getBookingCardTitle = (booking: Booking) => {
    if (isKioskMode) return `${getHirerName(booking)} · ${formatBookingTimeRange(booking)}`;
    return canSeePrivateBookingDetails(booking) ? booking.notes || 'Booking' : 'Booking';
  };

  const openBookingActionMenu = useCallback((booking: Booking, position: { x: number; y: number }) => {
    const x = Math.min(position.x || window.innerWidth - 20, window.innerWidth - 20);
    const y = Math.min(position.y || 160, window.innerHeight - 20);
    const openToken = bookingMenuOpenTokenRef.current + 1;
    bookingMenuOpenTokenRef.current = openToken;

    setActionMenuBooking(null);
    setActionMenuPosition({ x, y });
    setBookingMenuLoading({ bookingId: booking.id, x, y });

    window.setTimeout(() => {
      if (bookingMenuOpenTokenRef.current !== openToken) return;
      setActionMenuBooking(booking);
      setActionMenuPosition({ x, y });
      setBookingMenuLoading((current) => current?.bookingId === booking.id ? null : current);
    }, 80);
  }, []);

  const getBookingActionProps = (booking: Booking): React.HTMLAttributes<HTMLDivElement> => {
    const cancelled = isCancelledBooking(booking);
    if (!canViewLoggedBooking(booking) && !(cancelled && canUseBookingActions(booking))) return {};
    return {
      role: 'button',
      tabIndex: 0,
      'aria-haspopup': 'dialog',
      'aria-label': `Actions for ${cancelled ? 'cancelled booking, ' : ''}${getHirerName(booking)}, ${formatBookingTimeRange(booking)}`,
      onKeyDown: event => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        openBookingActionMenu(booking, { x: left, y: bottom });
      },
    };
  };

  const getBookingFlightLogId = (booking: Booking) => booking.flightLog?.id || '';
  const getBookingGroundSessionLogId = (booking: Booking) => booking.groundSessionLog?.id || '';

  const openCreateFlightLog = (booking: Booking) => {
    if (isBookingFlightLogged(booking)) {
      toast.error(FLIGHT_LOG_ALREADY_EXISTS_MESSAGE);
      requestBookingCalendarRefresh({ bookingId: booking.id, reason: 'flight-log-created' });
      return;
    }

    setFlightLogBooking(booking);
    setFlightLogMode('create');
    setShowFlightLogModal(true);
  };

  const handleDeleteBookingFlightLog = async (booking: Booking) => {
    const flightLogId = getBookingFlightLogId(booking);
    if (!flightLogId) {
      toast.error('Flight log could not be found');
      return;
    }

    const impact = await getFlightLogDeleteImpact(flightLogId);
    let xeroMode: 'auto' | 'void-delete' | 'credit-note' | 'crm-only' = 'crm-only';
    let confirmMessage = 'Delete this flight log? The booking will be marked as unlogged.';

    if (impact.requiresXeroAction) {
      xeroMode = impact.recommendedAction;
      confirmMessage = impact.recommendedAction === 'credit-note'
        ? `${impact.summary}\n\n${impact.detail}\n\nA reversing credit note will be created in Xero before the CRM record is removed.${impact.hasStripePayments ? '\n\nAdmin note: This reverses the accounting in Xero but does not refund the card automatically.' : ''}\n\nContinue?`
        : `${impact.summary}\n\n${impact.detail}\n\nThe Xero invoice will be voided or deleted before the CRM record is removed.\n\nContinue?`;
    }

    if (!window.confirm(confirmMessage)) {
      return;
    }

    const { error } = await deleteFlightLog(flightLogId, { xeroMode });
    if (error) {
      toast.error(error);
      return;
    }

    toast.success(impact.requiresXeroAction ? 'Flight log reversed in Xero and removed from the CRM' : 'Flight log deleted');
  };

  const handleDeleteBookingGroundSessionLog = async (booking: Booking) => {
    const groundSessionLogId = getBookingGroundSessionLogId(booking);
    if (!groundSessionLogId) {
      toast.error('Ground session log could not be found');
      return;
    }

    if (!window.confirm('Delete this ground session log? The booking will be marked as unlogged.')) {
      return;
    }

    const { error } = await deleteGroundSessionLog(groundSessionLogId);
    if (error) {
      toast.error(error);
      return;
    }

    toast.success('Ground session log deleted');
    void refreshCalendarBookings();
  };

  const truncateNotes = (notes?: string, maxLength = 84) => {
    const normalized = notes?.trim().replace(/\s+/g, ' ');
    if (!normalized) return '';
    return normalized.length > maxLength ? `${normalized.slice(0, maxLength).trimEnd()}...` : normalized;
  };

  const getBookingCardEstimatedHeight = (booking: Booking) => {
    const snapDuration = calendarSettings?.snap_duration || 15;
    const durationMinutes = Math.max(
      1,
      (new Date(booking.endTime).getTime() - new Date(booking.startTime).getTime()) / (1000 * 60)
    );
    const renderedSlots = Math.max(1, Math.ceil(durationMinutes / snapDuration));
    return renderedSlots * slotHeight;
  };

  const getBookingCardDensity = (booking: Booking): BookingCardDensity => {
    const estimatedHeight = getBookingCardEstimatedHeight(booking);

    if (estimatedHeight < (isCompactCalendar ? 34 : isPhone ? 44 : 40)) return 'name-only';
    if (estimatedHeight < 76) return 'compact';
    return 'full';
  };

  const getBookingCardPadding = (density: BookingCardDensity) => {
    if (isKioskMode) return 'px-1 py-px';
    if (density === 'name-only') return 'px-1 py-0';
    if (density === 'compact') return isCompactCalendar ? 'px-1 py-px' : isPhone ? 'p-1' : 'px-1 py-0.5';
    return 'p-2';
  };

  const getBookingLanesForDay = (resourceBookings: Booking[], date: Date) =>
    getCalendarBookingLanes(resourceBookings, calendarDayWindow(date, calendarStartHour, calendarEndHour), isKioskMode);

  const getBookingColorClasses = (booking: Booking) => {
    if (isCancelledBooking(booking)) return CALENDAR_BOOKING_COLOUR_CLASSES.cancelled;
    if (booking.hasConflict) {
      return CALENDAR_BOOKING_COLOUR_CLASSES.attention;
    }

    if (booking.status === 'pending_approval' || (isKioskMode && booking.status === 'pending_supervision')) {
      return CALENDAR_BOOKING_COLOUR_CLASSES.pendingApproval;
    }

    if (booking.status === 'pending_supervision' && showSupervisionDetails) {
      return `${CALENDAR_BOOKING_COLOUR_CLASSES.pendingSupervision} calendar-supervision-needed`;
    }

    if (isBookingFlightLogged(booking)) {
      return CALENDAR_BOOKING_COLOUR_CLASSES.logged;
    }

    if (isPastBooking(booking)) {
      return CALENDAR_BOOKING_COLOUR_CLASSES.attention;
    }

    return CALENDAR_BOOKING_COLOUR_CLASSES.confirmed;
  };

  const getBookingAttentionClasses = (booking: Booking) => {
    if (
      highlightUnlogged &&
      (booking.status === 'confirmed' || booking.status === 'completed') &&
      isPastBooking(booking) &&
      !isBookingFlightLogged(booking) &&
      !isCancelledBooking(booking) &&
      !booking.hasConflict
    ) {
      return 'animate-pulse ring-2 ring-red-300 ring-offset-1';
    }

    return '';
  };

  const getNotificationFocusClasses = (booking: Booking) =>
    booking.id === notificationFocusBookingId
      ? 'calendar-booking-notification-focus'
      : '';

  const renderKioskBookingSummary = (booking: Booking, resourceType: Resource['type'], fitHeight = false) => (
    <KioskBookingSummary
      name={getHirerName(booking)}
      startTime={format(new Date(booking.startTime), 'HH:mm')}
      endTime={format(new Date(booking.endTime), 'HH:mm')}
      secondaryResource={resourceType === 'aircraft' ? getInstructorName(booking) : getAircraftName(booking)}
      comment={canSeePrivateBookingDetails(booking) ? booking.notes?.trim() : undefined}
      fitHeight={fitHeight}
    />
  );

  const renderBookingContent = (
    booking: Booking,
    resourceType: Resource['type'],
    density: BookingCardDensity
  ) => {
    if (isKioskMode) return renderKioskBookingSummary(booking, resourceType, true);

    const estimatedHeight = getBookingCardEstimatedHeight(booking);
    const showSecondaryResource = estimatedHeight >= 64;
    const showNotes = estimatedHeight >= 88;
    const notes = showNotes && canSeePrivateBookingDetails(booking)
      ? truncateNotes(booking.notes, estimatedHeight >= 120 ? 84 : 48)
      : '';
    const supervisingName = showSupervisionBlocks ? getSupervisingInstructorName(booking) : '';
    let mobileStatusLabel = '';
    if (isPhone && estimatedHeight >= 100) {
      if (booking.status === 'cancelled') mobileStatusLabel = 'Cancelled';
      else if (booking.hasConflict) mobileStatusLabel = 'Waitlist';
      else if (booking.status === 'pending_approval') mobileStatusLabel = 'Pending approval';
      else if (booking.status === 'pending_supervision' && isStaffCalendarUser) mobileStatusLabel = 'Needs supervision';
      else if (isBookingFlightLogged(booking)) mobileStatusLabel = 'Logged';
    }
    const mobileStatus = mobileStatusLabel ? (
      <span className="w-fit max-w-full truncate rounded bg-white/55 px-1.5 py-0.5 text-[10px] font-semibold">
        {mobileStatusLabel}
      </span>
    ) : null;

    if (density === 'name-only') {
      // A very short session stays visible as a booking bar. Its details open on tap.
      if (isPhone && estimatedHeight < 12) return null;
      return (
        <div className="relative z-10 flex h-full min-h-0 min-w-0 items-center gap-1">
          {isPhone && viewMode === 'day' && !booking.hasConflict && <span className="shrink-0 text-[10px] leading-none tabular-nums">{format(booking.startTime, 'HH:mm')}</span>}
          <div className="calendar-booking-name truncate text-[11px] font-bold leading-none">
            {renderHirerName(booking)}
          </div>
        </div>
      );
    }

    if (resourceType === 'aircraft') {
      const instructorName = getInstructorName(booking);

      return (
        <div className="relative z-10 flex h-full min-h-0 flex-col gap-0.5">
          <div className="calendar-booking-time text-[11px] font-semibold leading-tight opacity-95 truncate">
            {formatBookingTimeRange(booking)}
          </div>
          <div className="calendar-booking-name text-sm font-bold leading-tight truncate">
            {renderHirerName(booking)}
          </div>
          {mobileStatus}
          {showSecondaryResource && instructorName && (
            <div className="calendar-booking-detail text-[11px] leading-tight opacity-90 truncate">
              {instructorName}
            </div>
          )}
          {supervisingName && (
            <div className="truncate text-[9px] leading-tight opacity-75">Supervised by {supervisingName}</div>
          )}
          {notes && (
            <div className="calendar-booking-detail mt-auto line-clamp-2 text-[10px] leading-tight opacity-90">
              {notes}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="relative z-10 flex h-full min-h-0 flex-col gap-0.5">
        <div className="calendar-booking-time text-[11px] font-semibold leading-tight opacity-95 truncate">
          {formatBookingTimeRange(booking)}
        </div>
        <div className="calendar-booking-name text-xs font-bold leading-tight truncate">
          {renderHirerName(booking)}
        </div>
        {mobileStatus}
        {showSecondaryResource && (
          <div className="calendar-booking-detail text-[11px] leading-tight opacity-90 truncate">
            {getAircraftName(booking)}
          </div>
        )}
        {supervisingName && (
          <div className="truncate text-[9px] leading-tight opacity-75">Supervised by {supervisingName}</div>
        )}
        {notes && (
          <div className="calendar-booking-detail mt-auto line-clamp-2 text-[10px] leading-tight opacity-90">
            {notes}
          </div>
        )}
      </div>
    );
  };

  const getDaylightTimesForDate = (date: Date) =>
    daylightTimesByDate.get(format(date, 'yyyy-MM-dd')) || null;

  const handleHideResource = useCallback((id: string) => {
    setHiddenIds(prev => {
      const next = new Set(prev);
      next.add(id);
      persistResourceLayout(next, orderedIds);
      return next;
    });
  }, [orderedIds, persistResourceLayout]);

  const handleShowResource = useCallback((id: string) => {
    setHiddenIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      persistResourceLayout(next, orderedIds);
      return next;
    });
  }, [orderedIds, persistResourceLayout]);

  const handleShowAllResources = useCallback(() => {
    setHiddenIds(new Set());
    persistResourceLayout(new Set(), orderedIds);
  }, [orderedIds, persistResourceLayout]);

  const handleReorderResources = useCallback((newOrderIds: string[]) => {
    setOrderedIds(newOrderIds);
    persistResourceLayout(hiddenIds, newOrderIds);
  }, [hiddenIds, persistResourceLayout]);

  const getAllResources = (): Resource[] => {
    const resourceMap = new Map<string, Resource>();

    if (resourceFilter !== 'instructors') {
      displayAircraft.forEach((a) => {
        resourceMap.set(a.id, {
          id: a.id,
          name: a.registration,
          subtitle: [a.make, a.model].filter(Boolean).join(' '),
          type: 'aircraft',
          icon: <Plane className="h-4 w-4" />,
          status: a.status,
        });
      });
    }

    if (resourceFilter !== 'aircraft') {
      displayInstructors.forEach((instructor) => {
        resourceMap.set(instructor.id, {
          id: instructor.id,
          name: instructor.name || instructor.email,
          subtitle: 'Instructor',
          type: 'instructor',
          icon: <User className="h-4 w-4" />,
        });
      });
    }

    // Apply custom order, then append any not yet in order list
    const ordered: Resource[] = [];
    const seen = new Set<string>();

    orderedIds.forEach(id => {
      if (!hiddenIds.has(id) && resourceMap.has(id)) {
        ordered.push(resourceMap.get(id)!);
        seen.add(id);
      }
    });

    resourceMap.forEach((r, id) => {
      if (!seen.has(id) && !hiddenIds.has(id)) {
        ordered.push(r);
      }
    });

    if (!hideAllDayUnavailableResources) return ordered;
    const dates = viewMode === 'week' ? getWeekDays() : [currentDate];
    return ordered.filter(resource => dates.some(date => {
      if (!isResourceUnavailableAllDay(resource, date)) return true;
      return resource.type === 'instructor'
        && getBookingsForResource(resource.id, 'instructor', date).some(booking => !isCancelledBooking(booking));
    }));
  };

  const getTimeSlots = () => {
    const snapDuration = calendarSettings?.snap_duration || 15;
    const slotsPerHour = 60 / snapDuration;
    const slots = [];
    for (let hour = calendarStartHour; hour < calendarEndHour; hour++) {
      for (let i = 0; i < slotsPerHour; i++) {
        slots.push(hour * slotsPerHour + i);
      }
    }
    return slots;
  };

  const getTimeFromSlot = (slot: number) => {
    const snapDuration = calendarSettings?.snap_duration || 15;
    const slotsPerHour = 60 / snapDuration;
    const hour = Math.floor(slot / slotsPerHour);
    const minute = (slot % slotsPerHour) * snapDuration;
    return { hour, minute };
  };

  // Draw fewer time labels when an hour is too short to hold readable text.
  const timeLabelSlotSpan = (slotsPerHour: number) => fitsTimeline
    ? slotsPerHour * Math.ceil(13 / (slotsPerHour * slotHeight))
    : slotsPerHour;

  const isTimeSlotOutsideDaylight = (slot: number, date: Date) => {
    if (!showDaylightOverlay) return false;
    const { hour, minute } = getTimeFromSlot(slot);
    return isCalendarSlotOutsideDaylight(
      hour * 60 + minute,
      calendarSettings?.snap_duration || 15,
      getDaylightTimesForDate(date),
    );
  };

  const formatTimeSlot = (slot: number) => {
    const { hour, minute } = getTimeFromSlot(slot);
    return `${hour.toString().padStart(2, '0')}:${minute
      .toString()
      .padStart(2, '0')}`;
  };

  const formatHourLabel = (slot: number) => {
    const { hour } = getTimeFromSlot(slot);
    return `${hour.toString().padStart(2, '0')}:00`;
  };

  const isCalendarAdmin = Boolean(
    user?.role === 'admin' ||
    user?.roles?.some(role => role === 'admin')
  );
  const canManageInstructorDowntime = (instructorId: string) =>
    canManageCalendarDowntime(instructorId, user?.id, isCalendarAdmin);
  const canApproveCalendarBooking = (booking: Booking) => {
    const isAssignedInstructor =
      Boolean(user?.id && booking.instructorId && user.id === booking.instructorId);

    return booking.status === 'pending_approval' && (isCalendarAdmin || isAssignedInstructor);
  };

  const openBookingFormForSelection = (
    date: Date,
    startTime: string,
    endTime: string,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor'
  ) => {
    try {
      onNewBookingWithTime?.(date, startTime, endTime, resourceId, resourceType);
      return true;
    } catch (error) {
      console.error('Failed to open booking form from calendar selection:', error);
      toast.error('Could not open the booking form. Please try again.');
      return false;
    }
  };

  const handleNewTimeAllocation = (
    date: Date,
    startTime: string,
    endTime: string,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor'
  ) => {
    try {
      if (resourceType === 'instructor' && canManageInstructorDowntime(resourceId)) {
        setDowntimeChoice({ date, startTime, endTime, instructorId: resourceId });
        setDowntimeReason('Temporary off period');
        return true;
      }

      if (resourceType === 'aircraft' && isStaffCalendarUser && !isPrivateAircraft(resourceId)) {
        const day = format(date, 'yyyy-MM-dd');
        setAircraftDowntimeSelection({
          aircraftId: resourceId,
          start: toLocalDateTimeInputValue(day + 'T' + startTime),
          end: toLocalDateTimeInputValue(day + 'T' + endTime),
        });
        return true;
      }

      return openBookingFormForSelection(date, startTime, endTime, resourceId, resourceType);
    } catch (error) {
      console.error('Failed to allocate new booking time from calendar:', error);
      toast.error('Could not start a new booking from the calendar. Please try again.');
      return false;
    }
  };

  const canKeepSupervising = (instructorId: string, startDate: string, endDate = startDate) => supervisionAuthorisations.some(a =>
    a.instructor_id === instructorId && a.is_active && a.effective_from <= startDate
    && (!a.effective_to || a.effective_to >= endDate)
    && (!a.qualification_expires_on || a.qualification_expires_on >= endDate));
  const handleCreateInstructorDowntime = async (availableForSupervision = false) => {
    if (!downtimeChoice || creatingDowntime) return;
    setCreatingDowntime(true);
    try {
      await addAbsence({
        availableForSupervision,
        userId: downtimeChoice.instructorId,
        startDate: format(downtimeChoice.date, 'yyyy-MM-dd'),
        endDate: format(downtimeChoice.date, 'yyyy-MM-dd'),
        startTime: downtimeChoice.startTime,
        endTime: downtimeChoice.endTime,
        reason: downtimeReason.trim() || 'Temporary off period',
      });
      setDowntimeChoice(null);
    } catch {
      // The availability hook displays the error.
    } finally {
      setCreatingDowntime(false);
    }
  };

  const openInstructorDowntimeEditor = (period: UnavailabilityPeriod) => {
    if (
      period.source !== 'absence'
      || !period.id
      || !canManageInstructorDowntime(period.resourceId)
    ) return;

    const absence = displayAbsences.find((item) => item.id === period.id);
    if (!absence) {
      toast.error('This temporary off period changed. Refresh the calendar and try again.');
      return;
    }

    setDowntimeEditor({ ...absence });
    downtimeOriginalRef.current = absence;
    setDowntimeEditScope('occurrence');
    setConfirmingDowntimeDelete(false);
    setDowntimeRecurrence(buildDefaultDowntimeRecurrence());
    setShowDowntimeRecurrenceModal(false);
  };

  const closeInstructorDowntimeEditor = () => {
    setDowntimeEditor(null);
    downtimeOriginalRef.current = null;
    setConfirmingDowntimeDelete(false);
    setDowntimeRecurrence(buildDefaultDowntimeRecurrence());
    setShowDowntimeRecurrenceModal(false);
  };

  const openDowntimeRecurrenceOptions = () => {
    if (!downtimeEditor || downtimeEditorBusy) return;
    const validationError = getTemporaryDowntimeValidationError(downtimeEditor);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    const firstDate = new Date(`${downtimeEditor.startDate}T12:00:00`);
    setDowntimeRecurrence(current => ({
      ...buildDefaultDowntimeRecurrence(),
      ...current,
      weekdays: current.weekdays.length > 0 ? current.weekdays : [firstDate.getDay()],
      untilDate: current.untilDate || format(addMonths(firstDate, 1), 'yyyy-MM-dd'),
    }));
    setShowDowntimeRecurrenceModal(true);
  };

  const handleUpdateInstructorDowntime = async () => {
    const original = downtimeOriginalRef.current;
    if (!downtimeEditor || !original || downtimeEditorBusy) return;
    const validationError = getTemporaryDowntimeValidationError(downtimeEditor);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setDowntimeEditorBusy('save');
    try {
      const details = getDowntimeDetails(downtimeEditor);
      if (original.recurrenceSeriesId && downtimeEditScope === 'series') {
        await saveDowntimeSeries(original, details);
      } else {
        await updateAbsence(original.id, {
          ...details,
          startTime: details.startTime ?? '',
          endTime: details.endTime ?? '',
        }, original.updatedAt);
      }
      closeInstructorDowntimeEditor();
    } catch {
      // The availability hook displays the actionable database or permission error.
    } finally {
      setDowntimeEditorBusy(null);
    }
  };

  const handleUpdateRecurringInstructorDowntime = async () => {
    const original = downtimeOriginalRef.current;
    if (!downtimeEditor || !original || original.recurrenceSeriesId || downtimeEditorBusy) return;
    const downtimeValidationError = getTemporaryDowntimeValidationError(downtimeEditor);
    if (downtimeValidationError) {
      toast.error(downtimeValidationError);
      return;
    }

    const recurrenceValidationError = getDowntimeRecurrenceValidationError(
      downtimeRecurrence,
      downtimeEditor.startDate,
      maxRecurrenceOccurrences,
    );
    if (recurrenceValidationError) {
      toast.error(recurrenceValidationError);
      setShowDowntimeRecurrenceModal(true);
      return;
    }

    const occurrences = buildRecurringDowntimeOccurrences(downtimeEditor, downtimeRecurrence, maxRecurrenceOccurrences);
    const requestedCopies = occurrences.slice(1);
    if (requestedCopies.length === 0) {
      toast.error('This repeat pattern does not reach another date. Extend the end date or change the interval.');
      setShowDowntimeRecurrenceModal(true);
      return;
    }

    const details = getDowntimeDetails(downtimeEditor);
    const possibleMatches = displayAbsences.filter(absence =>
      absence.id !== original.id && absence.userId === original.userId
      && absence.startTime === details.startTime && absence.endTime === details.endTime
      && (absence.reason?.trim() || 'Temporary off period') === details.reason
      && absence.availableForSupervision === details.availableForSupervision,
    );
    const existingMatches: Absence[] = [];
    const newPeriods: ReturnType<typeof getDowntimeDetails>[] = [];
    for (const dates of requestedCopies) {
      const matches = possibleMatches.filter(period => period.startDate === dates.startDate && period.endDate === dates.endDate);
      if (matches.length > 1 || matches[0]?.recurrenceSeriesId) {
        toast.error('A matching period already belongs to another series or has duplicate entries. Open the existing series or choose different repeat dates.');
        return;
      }
      if (matches[0]) existingMatches.push(matches[0]);
      else newPeriods.push({
        ...dates,
        startTime: details.startTime,
        endTime: details.endTime,
        reason: details.reason,
        availableForSupervision: details.availableForSupervision,
      });
    }
    if (existingMatches.length) {
      const dates = existingMatches.map(period => format(new Date(`${period.startDate}T12:00:00`), 'd MMM yyyy'));
      if (!window.confirm(`Link these matching downtime entries to this series?\n\n${dates.join('\n')}\n\nThey will be included when you choose All events in this series.`)) return;
    }

    setDowntimeEditorBusy('series');
    try {
      await saveDowntimeSeries(original, details, newPeriods, existingMatches);
      closeInstructorDowntimeEditor();
    } catch {
      // The availability hook displays the actionable database or permission error.
    } finally {
      setDowntimeEditorBusy(null);
    }
  };

  const handleDeleteInstructorDowntime = async () => {
    if (!downtimeEditor || downtimeEditorBusy) return;
    setDowntimeEditorBusy('delete');
    try {
      await deleteAbsence(downtimeEditor.id);
      closeInstructorDowntimeEditor();
    } catch {
      // The availability hook displays the actionable database or permission error.
    } finally {
      setDowntimeEditorBusy(null);
    }
  };

  const downtimeRecurrenceSummary = downtimeRecurrence.enabled
    ? downtimeRecurrence.endMode === 'on'
      ? `Repeats until ${downtimeRecurrence.untilDate || 'the selected date'} (up to ${maxRecurrenceOccurrences} periods)`
      : `Repeats ${downtimeRecurrence.count} times including this period`
    : 'Copy this downtime into a repeating series';

  const getUnavailabilityPeriods = useMemo(() => {
    const cache = new Map<string, UnavailabilityPeriod[]>();

    return (date: Date): UnavailabilityPeriod[] => {
      const dateStr = format(date, 'yyyy-MM-dd');
      const cachedPeriods = cache.get(dateStr);
      if (cachedPeriods) return cachedPeriods;

      const dayOfWeek = date.getDay();
      const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarStartHour);
      const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarEndHour);
      const periods: UnavailabilityPeriod[] = aircraftDowntime.flatMap(block => {
        const startTime = new Date(Math.max(dayStart.getTime(), Date.parse(block.starts_at)));
        const endTime = new Date(Math.min(dayEnd.getTime(), Date.parse(block.ends_at)));
        if (startTime >= endTime) return [];
        return [{ id: block.id, resourceId: block.aircraft_id, resourceType: 'aircraft',
          startTime, endTime, reason: block.label, pattern: 'diagonal', source: 'aircraft-downtime' }];
      });

      displayInstructors.forEach((instructor) => {
        // One-off absences layer over the permanent weekly schedule.
        const instructorAbsences = displayAbsences.filter(
          (a) =>
            a.userId === instructor.id &&
            dateStr >= a.startDate &&
            dateStr <= a.endDate
        );

        instructorAbsences.forEach((absence) => {
          let startHour = calendarStartHour;
          let startMinute = 0;
          let endHour = calendarEndHour;
          let endMinute = 0;

          if (absence.startTime && absence.endTime) {
            [startHour, startMinute] = absence.startTime.split(':').map(Number);
            [endHour, endMinute] = absence.endTime.split(':').map(Number);
          }

          periods.push({
            id: absence.id,
            resourceId: instructor.id,
            resourceType: 'instructor',
            startTime: new Date(date.getFullYear(), date.getMonth(), date.getDate(), startHour, startMinute),
            endTime: new Date(date.getFullYear(), date.getMonth(), date.getDate(), endHour, endMinute),
            reason: absence.reason?.trim() || '',
            pattern: 'diagonal',
            source: 'absence',
            availableForSupervision: absence.availableForSupervision,
          });
        });

        if (!hasAvailabilityData) {
          return;
        }

        const scheduleChange = displayScheduleChanges
          .filter((c) => c.userId === instructor.id && c.dayOfWeek === dayOfWeek && c.effectiveFrom <= dateStr)
          .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
        const schedule = scheduleChange ?? displayWeeklySchedules.find(
          (s) => s.userId === instructor.id && s.dayOfWeek === dayOfWeek
        );

        const addUnavailablePeriod = (start: Date, end: Date, reason = 'Not Available') => {
          const startTime = new Date(Math.max(start.getTime(), dayStart.getTime()));
          const endTime = new Date(Math.min(end.getTime(), dayEnd.getTime()));
          if (startTime >= endTime) return;
          periods.push({
            resourceId: instructor.id,
            resourceType: 'instructor',
            startTime,
            endTime,
            reason,
            pattern: 'diagonal',
            source: 'schedule',
          });
        };
        const atLocalMinute = (minutes: number) =>
          new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minutes);
        const atRosterTime = (time: string) => {
          const [hours, minutes] = time.split(':').map(Number);
          return atLocalMinute(hours * 60 + minutes);
        };

        if (!schedule?.isAvailable) {
          addUnavailablePeriod(dayStart, dayEnd);
        } else if (schedule.daylightHours) {
          const location = schedule.locationId
            ? activeLocations.find(item => item.id === schedule.locationId)
            : primaryLocation;
          const daylight = location && getCalendarDaylightTimes(date, location.latitude, location.longitude);
          if (daylight && daylight.sunriseMinutes < daylight.sunsetMinutes) {
            addUnavailablePeriod(dayStart, atLocalMinute(daylight.sunriseMinutes));
            addUnavailablePeriod(atLocalMinute(daylight.sunsetMinutes), dayEnd);
          } else {
            addUnavailablePeriod(dayStart, dayEnd);
          }
        } else {
          addUnavailablePeriod(dayStart, atRosterTime(schedule.startTime));
          if (schedule.afternoonStartTime && schedule.afternoonEndTime) {
            addUnavailablePeriod(atRosterTime(schedule.endTime), atRosterTime(schedule.afternoonStartTime), 'Lunch Break');
            addUnavailablePeriod(atRosterTime(schedule.afternoonEndTime), dayEnd);
          } else {
            addUnavailablePeriod(atRosterTime(schedule.endTime), dayEnd);
          }
        }
      });

      cache.set(dateStr, periods);
      return periods;
    };
  }, [
    activeLocations,
    aircraftDowntime,
    calendarEndHour,
    calendarStartHour,
    displayAbsences,
    displayInstructors,
    displayScheduleChanges,
    displayWeeklySchedules,
    hasAvailabilityData,
    primaryLocation,
  ]);

  const isResourceUnavailableAllDay = (resource: Pick<Resource, 'id' | 'type'>, date: Date) => {
    if (resource.type === 'aircraft') {
      const selectedAircraft = aircraftForLookup.find(item => item.id === resource.id);
      if (!selectedAircraft) return false;
      const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarEndHour, 0);
      const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarStartHour, 0);
      if (getUnavailabilityPeriods(date).some(period => period.source === 'aircraft-downtime'
        && period.resourceId === resource.id && period.startTime <= dayStart && period.endTime >= dayEnd)) return true;
      if (selectedAircraft.autoGroundedUntil) return selectedAircraft.autoGroundedUntil >= dayEnd;
      return selectedAircraft.status !== 'serviceable';
    }

    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarStartHour, 0);
    const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), calendarEndHour, 0);
    const periods = getUnavailabilityPeriods(date)
      .filter(period => period.resourceType === 'instructor' && period.resourceId === resource.id && !isBusyPeriod(period))
      .map(period => ({
        start: period.startTime < dayStart ? dayStart : period.startTime,
        end: period.endTime > dayEnd ? dayEnd : period.endTime,
      }))
      .filter(period => period.end > dayStart && period.start < dayEnd)
      .sort((a, b) => a.start.getTime() - b.start.getTime());

    let coveredUntil = dayStart.getTime();
    for (const period of periods) {
      if (period.start.getTime() > coveredUntil) return false;
      coveredUntil = Math.max(coveredUntil, period.end.getTime());
      if (coveredUntil >= dayEnd.getTime()) return true;
    }
    return false;
  };

  const getBookingsForResource = (
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date
  ): Booking[] => {
    const day = calendarDayWindow(date, 0, 24);
    return visibleBookings.filter(booking => {
      const bookingResourceId = resourceType === 'aircraft' ? booking.aircraftId : booking.instructorId;
      return bookingResourceId === resourceId
        && clipCalendarPeriod({ startTime: new Date(booking.startTime), endTime: new Date(booking.endTime) }, day);
    });
  };

  const getSupervisionBookingsForResource = (
    supervisorId: string,
    date: Date,
  ): Booking[] => {
    if (isKioskMode || !isStaffCalendarUser || !showSupervisionBlocks) return [];

    return visibleBookings.filter(booking => (
      booking.supervisingInstructorId === supervisorId
      && booking.supervisionRequired
      && (booking.supervisionStatus === 'assigned' || booking.supervisionStatus === 'acknowledged')
      && !isCancelledBooking(booking)
      && isSameDay(new Date(booking.startTime), date)
    ));
  };

  const getSupervisionMarkerLayoutsForResource = (supervisorId: string, date: Date) => (
    layoutSupervisionMarkers(
      getSupervisionBookingsForResource(supervisorId, date).map((booking) => ({
        item: booking, start: new Date(booking.startTime), end: new Date(booking.endTime),
      })),
    )
  );

  const queueSupervisionReassignment = (booking: Booking, supervisorId: string) => {
    if (!canAssignManualSupervision(booking) || supervisorId === booking.supervisingInstructorId) return;
    const option = getAssignableSupervisors(booking).find(candidate => candidate.id === supervisorId);
    if (!option) {
      toast.error('That instructor is not authorised for this supervision assignment.');
      return;
    }
    setPendingSupervisionReassignment({
      booking,
      supervisorId,
      supervisorName: option.name,
    });
  };

  const handleSupervisionDragStart = (event: React.DragEvent, booking: Booking) => {
    if (!canAssignManualSupervision(booking)) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', booking.id);
    resetBookingInteractionState();
    setIsDragging(false);
    setDragStart(null);
    setDragEnd(null);
    setDraggedSupervisionBooking(booking);
    setActionMenuBooking(null);
  };

  const handleSupervisionDrop = (event: React.DragEvent, supervisorId: string) => {
    if (!draggedSupervisionBooking) return;
    event.preventDefault();
    event.stopPropagation();
    const booking = draggedSupervisionBooking;
    suppressSlotClickUntilRef.current = Date.now() + 500;
    setDraggedSupervisionBooking(null);
    queueSupervisionReassignment(booking, supervisorId);
  };

  const renderSupervisionCalendarBlock = (
    booking: Booking,
    resourceIndex: number,
    supervisorId: string,
    keySuffix: string,
    lane = 0,
  ) => {
    const coverage = getSupervisionCoverageWindow(booking);
    const displayDayStart = new Date(booking.startTime);
    displayDayStart.setHours(calendarStartHour, 0, 0, 0);
    const displayDayEnd = new Date(booking.startTime);
    displayDayEnd.setHours(calendarEndHour, 0, 0, 0);
    const visibleStart = new Date(Math.max(new Date(booking.startTime).getTime(), displayDayStart.getTime()));
    const visibleEnd = new Date(Math.min(new Date(booking.endTime).getTime(), displayDayEnd.getTime()));
    const position = getPeriodPosition(visibleStart, visibleEnd);
    if (!position) return null;
    const acknowledged = booking.supervisionStatus === 'acknowledged';
    const canDrag = canAssignManualSupervision(booking);
    const instructorName = getInstructorName(booking) || 'Instructor';

    return (
      <button
        type="button"
        key={`supervision-${booking.id}-${keySuffix}`}
        data-supervision-block
        data-booking-id={booking.id}
        draggable={canDrag}
        onMouseDown={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
        onDragStart={event => handleSupervisionDragStart(event, booking)}
        onDragEnd={() => setDraggedSupervisionBooking(null)}
        onDragOver={event => {
          if (draggedSupervisionBooking) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={event => handleSupervisionDrop(event, supervisorId)}
        onClick={event => {
          event.stopPropagation();
          bookingMenuOpenTokenRef.current += 1;
          setActionMenuBooking(null);
          setBookingMenuLoading(null);
          setSupervisionActionBooking(booking);
        }}
        className={`group relative cursor-pointer overflow-visible border-0 bg-transparent p-0 ${canDrag ? 'cursor-ew-resize' : ''}`}
        style={{
          gridColumn: resourceIndex + 2,
          gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
          marginTop: position.marginTop,
          ...getBookingBlockStyle(position),
          zIndex: 32 + lane,
          width: '18px',
          justifySelf: 'end',
          transform: `translateX(-${3 + lane * 18}px)`,
          touchAction: 'manipulation',
        }}
        title={`${acknowledged ? 'Supervision acknowledged' : 'Awaiting acknowledgement'}: supervising ${instructorName}. Coverage ${format(coverage.startTime, 'HH:mm')}–${format(coverage.endTime, 'HH:mm')}. Select for supervision actions${canDrag ? ' or drag to reallocate.' : '.'}`}
        aria-label={`${acknowledged ? 'Confirmed supervision' : 'Supervision awaiting acknowledgement'} for ${instructorName}`}
      >
        <span
          className={`absolute inset-y-0 right-[5px] w-2 rounded-full border shadow-sm transition-[width,filter] group-hover:w-2.5 group-hover:brightness-95 group-focus-visible:w-2.5 group-focus-visible:ring-2 group-focus-visible:ring-amber-500 group-focus-visible:ring-offset-1 ${acknowledged
            ? 'border-amber-700 bg-amber-400 dark:border-amber-300 dark:bg-amber-500'
            : 'border-dashed border-amber-600 bg-amber-200 dark:border-amber-300 dark:bg-amber-700'}`}
          aria-hidden="true"
        />
        <span className="pointer-events-none absolute right-full top-1 z-50 mr-1 hidden w-max max-w-56 rounded-lg bg-slate-950 px-2.5 py-1.5 text-left text-[11px] font-semibold leading-4 text-white shadow-xl group-hover:block group-focus-visible:block">
          <span className="block font-black">Supervising {instructorName}</span>
          <span className="block text-slate-300">{format(new Date(booking.startTime), 'HH:mm')}–{format(new Date(booking.endTime), 'HH:mm')} · {acknowledged ? 'Acknowledged' : 'Needs acknowledgement'}</span>
        </span>
      </button>
    );
  };

  const getPeriodPosition = (startTime: Date, endTime: Date, date = startTime) => {
    const position = getCalendarGridPosition(
      { startTime, endTime }, date, calendarStartHour, calendarEndHour, calendarSettings?.snap_duration || 15,
    );
    return position && { ...position, marginTop: position.startOffset * slotHeight };
  };

  const getBookingPosition = (booking: Booking, date = new Date(booking.startTime)) =>
    getPeriodPosition(new Date(booking.startTime), new Date(booking.endTime), date);

  const getBookingBlockStyle = (
    position: NonNullable<ReturnType<typeof getBookingPosition>>
  ): React.CSSProperties => {
    const rowSpan = Math.max(1, position.gridRowEnd - position.gridRowStart);
    const blockHeight = Math.max(1, rowSpan * slotHeight - position.marginTop);

    return {
      alignSelf: 'start',
      boxSizing: 'border-box',
      height: blockHeight,
      minHeight: slotHeight,
      maxHeight: blockHeight,
    };
  };

  const getUnavailabilityBlockStyle = (
    position: NonNullable<ReturnType<typeof getPeriodPosition>>
  ): React.CSSProperties & { height: number } => {
    const rowSpan = Math.max(1, position.gridRowEnd - position.gridRowStart);
    const blockHeight = Math.max(1, rowSpan * slotHeight - position.marginTop);

    return {
      alignSelf: 'start',
      boxSizing: 'border-box',
      height: blockHeight,
      minHeight: slotHeight,
      maxHeight: blockHeight,
    };
  };

  const isResourceUnavailable = (
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    slot: number,
    date: Date
  ) => {
    const { hour, minute } = getTimeFromSlot(slot);
    const slotTime = new Date(date);
    slotTime.setHours(hour, minute, 0, 0);

    const slotEnd = new Date(slotTime.getTime() + (calendarSettings?.snap_duration || 15) * 60_000);
    const unavailabilityPeriods = getUnavailabilityPeriods(date);
    return unavailabilityPeriods.some(
      (period) =>
        period.resourceId === resourceId &&
        period.resourceType === resourceType &&
        !isBusyPeriod(period) &&
        !(period.source === 'schedule' && isStaffCalendarUser) &&
        slotEnd > period.startTime &&
        slotTime < period.endTime
    );
  };

  const getUnavailabilityForSlot = (
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    slot: number,
    date: Date
  ) => {
    const { hour, minute } = getTimeFromSlot(slot);
    const slotTime = new Date(date);
    slotTime.setHours(hour, minute, 0, 0);

    const unavailabilityPeriods = getUnavailabilityPeriods(date);
    return unavailabilityPeriods.find(
      (period) =>
        period.resourceId === resourceId &&
        period.resourceType === resourceType &&
        !isBusyPeriod(period) &&
        slotTime >= period.startTime &&
        slotTime < period.endTime
    );
  };

  const getUnavailabilityBlockProps = (
    period: UnavailabilityPeriod,
  ): React.HTMLAttributes<HTMLDivElement> => {
    if (period.source === 'aircraft-downtime') {
      if (!isStaffCalendarUser) return { className: 'pointer-events-none relative z-[3] overflow-hidden border-r border-violet-400' };
      const edit = (event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) => {
        event.stopPropagation();
        const block = aircraftDowntime.find(item => item.id === period.id);
        if (!block) return;
        setAircraftDowntimeSelection({ aircraftId: block.aircraft_id, start: toLocalDateTimeInputValue(block.starts_at),
          end: toLocalDateTimeInputValue(block.ends_at), block });
      };
      return {
        role: 'button', tabIndex: 0, title: 'Edit downtime · ' + period.reason,
        'aria-label': 'Edit aircraft downtime · ' + period.reason,
        className: 'relative z-[3] cursor-pointer overflow-hidden border-r border-violet-400 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-600',
        onClick: edit,
        onKeyDown: event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          edit(event);
        },
      };
    }
    if (isBusyPeriod(period)) {
      return { className: 'pointer-events-none relative z-[2] overflow-hidden border-r border-cyan-400' };
    }

    const canEditDowntime =
      period.source === 'absence'
      && Boolean(period.id)
      && canManageInstructorDowntime(period.resourceId);

    if (!canEditDowntime) {
      return {
        className: `pointer-events-none relative overflow-hidden border-r ${period.source === 'absence' ? 'z-[3] border-orange-300' : 'z-[1] border-gray-200'}`,
      };
    }

    const edit = (event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) => {
      event.stopPropagation();
      openInstructorDowntimeEditor(period);
    };

    return {
      className: 'relative z-[3] cursor-pointer overflow-hidden border-r border-orange-300 outline-none transition-shadow hover:ring-2 hover:ring-inset hover:ring-orange-400 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500',
      role: 'button',
      tabIndex: 0,
      title: `Edit temporary off period: ${getDowntimeDescription(period)}`,
      'aria-label': `Edit temporary off period: ${getDowntimeDescription(period)}`,
      onDragOver: (event) => {
        if (draggedSupervisionBooking && period.resourceType === 'instructor') {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
        }
      },
      onDrop: (event) => {
        if (period.resourceType === 'instructor') {
          handleSupervisionDrop(event, period.resourceId);
        }
      },
      onClick: edit,
      onKeyDown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        edit(event);
      },
    };
  };

  const renderUnavailabilityLabel = (unavailability: UnavailabilityPeriod, height: number) => {
    if (unavailability.source === 'schedule') return null;
    if (unavailability.source === 'aircraft-downtime') return (
      <span className="pointer-events-none absolute inset-x-1 top-0.5 truncate rounded bg-violet-50 px-1 text-[11px] font-semibold leading-4 text-violet-950 dark:bg-violet-950 dark:text-violet-100">
        {unavailability.reason}
      </span>
    );

    const busy = isBusyPeriod(unavailability);
    const canEditDowntime =
      canManageInstructorDowntime(unavailability.resourceId) &&
      unavailability.source === 'absence' &&
      Boolean(unavailability.id);
    const description = getDowntimeDescription(unavailability);
    const availableLines = Math.floor((height - 6) / 14);

    return (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-0.5 px-0.5">
        {availableLines > 0 ? (
          <span className={`min-w-0 max-w-full rounded border bg-white px-1 py-px text-[11px] leading-[14px] text-gray-900 dark:bg-slate-900 dark:text-slate-100 ${busy ? 'border-cyan-400 dark:border-cyan-600' : 'border-orange-300 dark:border-orange-600'}`}>
            <span className="overflow-hidden whitespace-normal [display:-webkit-box] [overflow-wrap:anywhere] [-webkit-box-orient:vertical]" style={{ WebkitLineClamp: availableLines }}>
              <strong>{busy ? 'Busy' : 'Off duty'}</strong>{unavailability.reason && ` — ${unavailability.reason}`}
            </span>
          </span>
        ) : <span className="sr-only">{description}</span>}
        {busy && canEditDowntime && (
          <button
            type="button"
            aria-label={`Edit ${description}`}
            title={`Edit ${description}`}
            className="pointer-events-auto flex h-full max-h-7 min-w-5 shrink-0 items-center justify-center rounded text-cyan-950 hover:bg-cyan-100 focus-visible:bg-cyan-100 dark:text-cyan-100 dark:hover:bg-cyan-900 dark:focus-visible:bg-cyan-900"
            onClick={event => {
              event.stopPropagation();
              openInstructorDowntimeEditor(unavailability);
            }}
          >
            <Pencil className="h-3 w-3 max-h-full" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };

  const handleTimeSlotClick = (
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date
  ) => {
    if (draggedBooking || resizingBooking || isDragging || draggedSupervisionBooking) return;
    if (actionMenuBooking) { setActionMenuBooking(null); return; }

    if (isResourceUnavailable(resourceId, resourceType, slot, date)) {
      toast.error('Cannot book during unavailable time');
      return;
    }

    if (onNewBookingWithTime) {
      const snapDuration = calendarSettings?.snap_duration || 15;
      const slotsPerHour = 60 / snapDuration;
      const startTime = formatTimeSlot(slot);
      const lastSlot = clampCalendarSelection(slot, slot + slotsPerHour - 1, candidate =>
        isResourceUnavailable(resourceId, resourceType, candidate, date));
      const endTime = formatTimeSlot(lastSlot + 1);
      handleNewTimeAllocation(
        date,
        startTime,
        endTime,
        resourceId,
        resourceType
      );
    }
  };

  const clearTouchSlotSelectionIntent = useCallback(() => {
    if (touchSlotSelectionTimerRef.current) {
      window.clearTimeout(touchSlotSelectionTimerRef.current);
      touchSlotSelectionTimerRef.current = null;
    }
    touchSlotSelectionRef.current = null;
  }, []);

  const clearTouchBookingInteractionIntent = useCallback(() => {
    if (touchBookingInteractionTimerRef.current) {
      window.clearTimeout(touchBookingInteractionTimerRef.current);
      touchBookingInteractionTimerRef.current = null;
    }
    touchBookingInteractionRef.current = null;
  }, []);

  useEffect(() => () => {
    clearTouchSlotSelectionIntent();
    clearTouchBookingInteractionIntent();
  }, [clearTouchBookingInteractionIntent, clearTouchSlotSelectionIntent]);

  const findCalendarSlotFromPoint = useCallback((clientX: number, clientY: number, beneathBooking = false) => {
    const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const selector = '[data-calendar-slot="true"]';
    const slotElement = (element?.closest(selector) ?? (
      beneathBooking && element?.closest('[data-booking-element]')
        ? document.elementsFromPoint(clientX, clientY).find(candidate => candidate.matches(selector))
        : null
    )) as HTMLElement | null;
    if (!slotElement) return null;

    const slot = Number(slotElement.dataset.slot);
    const resourceId = slotElement.dataset.resourceId;
    const resourceType = slotElement.dataset.resourceType as 'aircraft' | 'instructor' | undefined;
    const dateValue = slotElement.dataset.date;
    const dayIndexValue = slotElement.dataset.dayIndex;
    const dayIndex = dayIndexValue == null || dayIndexValue === '' ? undefined : Number(dayIndexValue);

    if (
      !Number.isFinite(slot) ||
      !resourceId ||
      (resourceType !== 'aircraft' && resourceType !== 'instructor') ||
      !dateValue
    ) {
      return null;
    }

    return {
      slot,
      resourceId,
      resourceType,
      date: new Date(dateValue),
      dayIndex: Number.isFinite(dayIndex) ? dayIndex : undefined,
    };
  }, []);

  const resetBookingInteractionState = useCallback(() => {
    setDraggedBooking(null);
    setDraggedBookingOriginal(null);
    setDragPreview(null);
    setResizingBooking(null);
    setPendingBookingDrag(null);
    setHasBookingInteractionMoved(false);
    setTimeout(() => setWasResizing(false), 100);
    clearTouchBookingInteractionIntent();
  }, [clearTouchBookingInteractionIntent]);

  const startBookingDragIntent = (
    e: React.MouseEvent,
    booking: Booking,
    resourceType: 'aircraft' | 'instructor',
    resizeHandle?: 'top' | 'bottom'
  ) => {
    if (e.button !== 0 || !canDragOrResizeBooking(booking)) {
      return;
    }

    if (resizeHandle) e.preventDefault();
    setActionMenuBooking(null);
    setPendingBookingDrag({
      booking,
      resourceType,
      resizeHandle,
      startX: e.clientX,
      startY: e.clientY,
    });
  };

  const updateDragPreview = (nextPreview: NonNullable<typeof dragPreview>) => {
    setDragPreview((current) => {
      if (
        current &&
        current.resourceId === nextPreview.resourceId &&
        current.resourceType === nextPreview.resourceType &&
        current.startTime.getTime() === nextPreview.startTime.getTime() &&
        current.endTime.getTime() === nextPreview.endTime.getTime()
      ) {
        return current;
      }

      return nextPreview;
    });
  };

  const handleBookingDragStart = (
    booking: Booking,
    resourceType: 'aircraft' | 'instructor'
  ) => {
    if (!canDragOrResizeBooking(booking)) {
      toast.error('Delete the flight log before editing this booking');
      return;
    }

    setDraggedBooking(booking);
    setDraggedBookingOriginal(booking);
    setPendingBookingDrag(null);
    setHasBookingInteractionMoved(false);
    updateDragPreview({
      startTime: new Date(booking.startTime),
      endTime: new Date(booking.endTime),
      resourceId: resourceType === 'aircraft' ? booking.aircraftId || '' : booking.instructorId || '',
      resourceType
    });
  };

  const handleResizeStart = (
    booking: Booking,
    handle: 'top' | 'bottom',
    resourceType: 'aircraft' | 'instructor'
  ) => {
    if (!canDragOrResizeBooking(booking)) {
      toast.error('Delete the flight log before editing this booking');
      return;
    }

    setWasResizing(true);
    setResizingBooking({ booking, handle });
    setDraggedBookingOriginal(booking);
    setPendingBookingDrag(null);
    setHasBookingInteractionMoved(false);
    updateDragPreview({
      startTime: new Date(booking.startTime),
      endTime: new Date(booking.endTime),
      resourceId: resourceType === 'aircraft' ? booking.aircraftId || '' : booking.instructorId || '',
      resourceType
    });
  };

  const updateBookingPreviewForSlot = (
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date,
    resize = resizingBooking
  ) => {
    if (!draggedBooking && !resize) return;

    const snapDuration = calendarSettings?.snap_duration || 15;

    const { hour, minute } = getTimeFromSlot(slot);
    const slotTime = new Date(date);
    slotTime.setHours(hour, minute, 0, 0);

    if (resize) {
      const originalStart = new Date(resize.booking.startTime);
      const originalEnd = new Date(resize.booking.endTime);
      const minDuration = snapDuration * 60 * 1000;

      if (resize.handle === 'top') {
        const newStartTime = slotTime;
        if (newStartTime.getTime() + minDuration <= originalEnd.getTime()) {
          setHasBookingInteractionMoved(newStartTime.getTime() !== originalStart.getTime());
          updateDragPreview({
            startTime: newStartTime,
            endTime: originalEnd,
            resourceId: resourceType === 'aircraft' ? resize.booking.aircraftId || '' : resize.booking.instructorId || '',
            resourceType
          });
        }
      } else {
        const newEndTime = new Date(slotTime);
        newEndTime.setMinutes(newEndTime.getMinutes() + snapDuration);

        if (newEndTime.getTime() >= originalStart.getTime() + minDuration) {
          setHasBookingInteractionMoved(newEndTime.getTime() !== originalEnd.getTime());
          updateDragPreview({
            startTime: originalStart,
            endTime: newEndTime,
            resourceId: resourceType === 'aircraft' ? resize.booking.aircraftId || '' : resize.booking.instructorId || '',
            resourceType
          });
        }
      }
    } else if (draggedBooking) {
      const originalStart = new Date(draggedBookingOriginal!.startTime);
      const originalEnd = new Date(draggedBookingOriginal!.endTime);
      const duration = originalEnd.getTime() - originalStart.getTime();

      const newStartTime = slotTime;
      const newEndTime = new Date(newStartTime.getTime() + duration);

      setHasBookingInteractionMoved(true);
      updateDragPreview({
        startTime: newStartTime,
        endTime: newEndTime,
        resourceId,
        resourceType
      });
    }
  };

  const updateTouchBookingPreview = (x: number, y: number, beneathBooking: boolean) => {
    const target = findCalendarSlotFromPoint(x, y, beneathBooking);
    if (!target) return false;
    updateBookingPreviewForSlot(target.slot, target.resourceId, target.resourceType, target.date);
    return true;
  };

  useLatestEffect(() => {
    if (!isPhone || !draggedBooking || touchBookingInteractionRef.current?.mode !== 'move') return;
    const grid = resourceCalendarGridRef.current;
    if (!grid) return;

    let frame = 0;
    let previousTime = performance.now();
    const step = (time: number) => {
      const interaction = touchBookingInteractionRef.current;
      if (!interaction?.activated || interaction.mode !== 'move') return;
      frame = window.requestAnimationFrame(step);
      const elapsed = Math.min(32, time - previousTime) / 1000;
      previousTime = time;

      const point = interaction.dragPoint;
      if (!point || grid.scrollWidth <= grid.clientWidth) return;
      const bounds = grid.getBoundingClientRect();
      const headerBottom = resourceCalendarHeaderRef.current?.getBoundingClientRect().bottom ?? bounds.top;
      if (point.y < Math.max(0, headerBottom) || point.y >= Math.min(window.innerHeight, bounds.bottom)) return;
      if (point.x < bounds.left - TOUCH_BOOKING_EDGE_PX || point.x > bounds.right + TOUCH_BOOKING_EDGE_PX) return;

      // The sticky time gutter isn't a drop target. Start the left edge just past it.
      const left = Math.max(0, bounds.left + timeColumnWidth * getPortalScale() + 2);
      const right = Math.min(window.innerWidth, bounds.right) - 2;
      const edgeWidth = Math.min(TOUCH_BOOKING_EDGE_PX, (right - left) / 4);
      if (edgeWidth <= 0) return;
      const x = Math.max(left, Math.min(right, point.x));
      if (document.elementFromPoint(x, point.y)?.closest('[data-calendar-floating-resource-header]')) return;
      const leftStrength = Math.max(0, 1 - (x - left) / edgeWidth);
      const rightStrength = Math.max(0, 1 - (right - x) / edgeWidth);
      const strength = rightStrength - leftStrength;
      if (!strength) return;

      const before = grid.scrollLeft;
      const speed = Math.sign(strength) * (120 + 520 * Math.abs(strength));
      grid.scrollLeft += speed * elapsed;
      if (grid.scrollLeft !== before) {
        // Re-read the slot as columns move beneath a stationary finger.
        updateTouchBookingPreview(x, point.y, true);
      }
    };

    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [isPhone, draggedBooking, viewMode, timeColumnWidth]);

  const handleBookingDragOver = (
    e: React.MouseEvent,
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date
  ) => {
    if (!draggedBooking && !resizingBooking) return;
    e.preventDefault();
    e.stopPropagation();
    updateBookingPreviewForSlot(slot, resourceId, resourceType, date);
  };

  const applyBookingInteractionUpdate = useCallback((
    booking: Booking,
    updates: Partial<Booking>,
    action: 'move' | 'resize',
    recurringScope: RecurringBookingEditScope = 'single',
  ) => {
    if (!onUpdateBooking) return;

    if (booking.paymentType === 'Scholarship') {
      if (action === 'resize') { toast.error('Scholarship interviews require 45 minutes of ground time and one hour of flight time.'); return; }
      const flight = booking.bookingKind !== 'ground';
      const offset = flight ? 45 * 60_000 : 0;
      const groundTime = (time: Date) => new Date(time.getTime() - offset).toISOString();
      void scholarshipApi('calendar-edit', {
        booking_id: booking.id, expected_start: groundTime(booking.startTime),
        start_time: groundTime(updates.startTime || booking.startTime),
        [flight ? 'flight_instructor_id' : 'ground_instructor_id']: updates.instructorId,
        aircraft_id: flight ? updates.aircraftId : undefined,
      }).then(refreshCalendarBookings).catch(e => toast.error(e.message || 'Could not move the interview.'));
      return;
    }

    setOptimisticBookingUpdates((current) => ({
      ...current,
      [booking.id]: {
        ...current[booking.id],
        ...updates,
      },
    }));
    if (action === 'move') {
      setWasMovingBooking(true);
      setTimeout(() => setWasMovingBooking(false), 150);
    }

    void Promise.resolve(onUpdateBooking(booking.id, updates, true, recurringScope))
      .catch((error) => {
        if (error instanceof BusyBookingCancelled) return;
        console.error('Error updating booking:', error);
        setOptimisticBookingUpdates((current) => {
          const next = { ...current };
          delete next[booking.id];
          return next;
        });
        const message = error instanceof Error
          ? error.message
          : typeof error === 'object' && error !== null && typeof error.message === 'string'
            ? error.message
            : '';
        toast.error(message || (action === 'resize' ? 'Failed to resize booking' : 'Failed to move booking'), { duration: 8000 });
      })
      .finally(() => {
        setOptimisticBookingUpdates((current) => {
          const next = { ...current };
          delete next[booking.id];
          return next;
        });
      });
  }, [onUpdateBooking, refreshCalendarBookings]);

  const handleBookingDrop = useCallback(() => {
    const booking = draggedBooking || resizingBooking?.booking;
    if (!booking || !dragPreview || !onUpdateBooking) {
      resetBookingInteractionState();
      return;
    }

    const wasResizingBooking = Boolean(resizingBooking);
    const updates: Partial<Booking> = {
      startTime: dragPreview.startTime,
      endTime: dragPreview.endTime
    };

    if (draggedBooking) {
      if (dragPreview.resourceType === 'aircraft' && dragPreview.resourceId !== booking.aircraftId) {
        updates.aircraftId = dragPreview.resourceId;
      } else if (dragPreview.resourceType === 'instructor' && dragPreview.resourceId !== booking.instructorId) {
        updates.instructorId = dragPreview.resourceId;
      }
    }

    const action = wasResizingBooking ? 'resize' : 'move';
    resetBookingInteractionState();

    if (booking.recurrenceSeriesId) {
      setRecurringInteraction({ booking, updates, action });
      return;
    }

    applyBookingInteractionUpdate(booking, updates, action);
  }, [
    draggedBooking,
    resizingBooking,
    dragPreview,
    onUpdateBooking,
    resetBookingInteractionState,
    applyBookingInteractionUpdate,
  ]);

  useLatestEffect(() => {
    if (!pendingBookingDrag || draggedBooking || resizingBooking) {
      return;
    }

    const handleWindowMouseMove = (event: MouseEvent) => {
      const { booking, resourceType, resizeHandle, startX, startY } = pendingBookingDrag;
      const distance = resizeHandle
        ? Math.abs(event.clientY - startY)
        : Math.hypot(event.clientX - startX, event.clientY - startY);
      if (distance < BOOKING_DRAG_MOVE_THRESHOLD_PX) return;

      if (resizeHandle) {
        handleResizeStart(booking, resizeHandle, resourceType);
        const target = findCalendarSlotFromPoint(event.clientX, event.clientY, true);
        if (target) {
          updateBookingPreviewForSlot(target.slot, target.resourceId, target.resourceType, target.date, {
            booking, handle: resizeHandle,
          });
        }
      } else {
        handleBookingDragStart(booking, resourceType);
      }
    };

    const handleWindowMouseUp = () => {
      setPendingBookingDrag(null);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [pendingBookingDrag, draggedBooking, resizingBooking]);

  useLatestEffect(() => {
    if (!draggedBooking && !resizingBooking) {
      return;
    }

    const handleWindowMouseMove = (event: MouseEvent) => {
      const element = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
      const slotElement = element?.closest('[data-calendar-slot="true"]') as HTMLElement | null;
      if (!slotElement) return;

      const slot = Number(slotElement.dataset.slot);
      const resourceId = slotElement.dataset.resourceId;
      const resourceType = slotElement.dataset.resourceType as 'aircraft' | 'instructor' | undefined;
      const dateValue = slotElement.dataset.date;

      if (
        !Number.isFinite(slot) ||
        !resourceId ||
        (resourceType !== 'aircraft' && resourceType !== 'instructor') ||
        !dateValue
      ) {
        return;
      }

      updateBookingPreviewForSlot(slot, resourceId, resourceType, new Date(dateValue));
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    return () => window.removeEventListener('mousemove', handleWindowMouseMove);
  }, [draggedBooking, resizingBooking, updateBookingPreviewForSlot]);

  useEffect(() => {
    if (!draggedBooking && !resizingBooking) {
      return;
    }

    const handleWindowMouseUp = () => {
      if (hasBookingInteractionMoved) {
        handleBookingDrop();
      } else {
        resetBookingInteractionState();
      }
    };

    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => window.removeEventListener('mouseup', handleWindowMouseUp);
  }, [
    draggedBooking,
    resizingBooking,
    hasBookingInteractionMoved,
    handleBookingDrop,
    resetBookingInteractionState,
  ]);

  useLatestEffect(() => {
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      const pendingSelection = touchSlotSelectionRef.current;
      if (pendingSelection && pendingSelection.pointerId === event.pointerId) {
        const movedDistance = Math.hypot(
          event.clientX - pendingSelection.startX,
          event.clientY - pendingSelection.startY
        );
        if (movedDistance >= TOUCH_TAP_MOVE_THRESHOLD_PX) {
          pendingSelection.moved = true;
        }

        if (!pendingSelection.activated) {
          if (movedDistance >= TOUCH_CANCEL_MOVE_THRESHOLD_PX) {
            clearTouchSlotSelectionIntent();
            suppressSlotClickUntilRef.current = Date.now() + 500;
          } else {
            event.preventDefault();
          }
          return;
        }

        const slotTarget = findCalendarSlotFromPoint(event.clientX, event.clientY);
        if (
          slotTarget &&
          slotTarget.resourceId === pendingSelection.resourceId &&
          slotTarget.resourceType === pendingSelection.resourceType &&
          slotTarget.dayIndex === pendingSelection.dayIndex
        ) {
          setDragEnd({
            hour: clampCalendarSelection(pendingSelection.slot, slotTarget.slot, candidate =>
              isResourceUnavailable(pendingSelection.resourceId, pendingSelection.resourceType, candidate, pendingSelection.date)),
            resourceId: slotTarget.resourceId,
            resourceType: slotTarget.resourceType,
            dayIndex: slotTarget.dayIndex,
          });
          event.preventDefault();
        }
      }

      const pendingBooking = touchBookingInteractionRef.current;
      if (pendingBooking && pendingBooking.pointerId === event.pointerId) {
        const movedDistance = Math.hypot(
          event.clientX - pendingBooking.startX,
          event.clientY - pendingBooking.startY
        );

        if (!pendingBooking.activated) {
          if (movedDistance >= TOUCH_CANCEL_MOVE_THRESHOLD_PX) {
            clearTouchBookingInteractionIntent();
          }
          return;
        }

        const isPhoneMove = isPhone && pendingBooking.mode === 'move';
        const movedSideways = Math.abs(event.clientX - pendingBooking.startX) >= TOUCH_TAP_MOVE_THRESHOLD_PX;
        if (isPhoneMove && (pendingBooking.dragPoint || movedSideways)) {
          pendingBooking.dragPoint = { x: event.clientX, y: event.clientY };
        }
        if (updateTouchBookingPreview(event.clientX, event.clientY, isPhoneMove)) {
          event.preventDefault();
        }
      }
    };

    const handleWindowPointerEnd = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;

      // Native scrolling/pinch zoom cancels the pointer; cancellation must never save a move or open a booking.
      if (event.type === 'pointercancel') {
        suppressSlotClickUntilRef.current = Date.now() + 500;
        clearTouchSlotSelectionIntent();
        clearTouchBookingInteractionIntent();
        setIsDragging(false);
        setDragStart(null);
        setDragEnd(null);
        resetBookingInteractionState();
        return;
      }


      const pendingSelection = touchSlotSelectionRef.current;
      if (pendingSelection && pendingSelection.pointerId === event.pointerId) {
        const activated = pendingSelection.activated;
        const originalSelection = { ...pendingSelection };
        const elapsedMs = Date.now() - originalSelection.startedAt;
        const isQuickStationaryTap = !originalSelection.moved && elapsedMs <= TOUCH_TAP_MAX_MS;
        suppressSlotClickUntilRef.current = Date.now() + 500;
        clearTouchSlotSelectionIntent();

        if (activated) {
          handleMouseUp(originalSelection.date);
        } else if (isQuickStationaryTap) {
          handleTimeSlotClick(
            originalSelection.slot,
            originalSelection.resourceId,
            originalSelection.resourceType,
            originalSelection.date
          );
        }
        return;
      }

      const pendingBooking = touchBookingInteractionRef.current;
      if (pendingBooking && pendingBooking.pointerId === event.pointerId) {
        const activated = pendingBooking.activated;
        const booking = pendingBooking.booking;
        const pressX = pendingBooking.pressX;
        const pressY = pendingBooking.pressY;
        const canOpenMenu = canUseBookingActions(booking);
        clearTouchBookingInteractionIntent();

        if (activated) {
          if (hasBookingInteractionMoved) {
            handleBookingDrop();
          } else {
            resetBookingInteractionState();
          }
          return;
        }

        if (canOpenMenu) {
          openBookingActionMenu(booking, { x: pressX, y: pressY });
        }
      }
    };

    // A hold deliberately enters selection/move mode. Suppress native panning only
    // after activation; ordinary swipes and pinch gestures remain browser-owned.
    const handleActiveTouchMove = (event: TouchEvent) => {
      if (touchSlotSelectionRef.current?.activated || touchBookingInteractionRef.current?.activated) {
        if (event.cancelable) event.preventDefault();
      }
    };
    window.addEventListener('touchmove', handleActiveTouchMove, { passive: false });
    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);

    return () => {
      window.removeEventListener('touchmove', handleActiveTouchMove);
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
    };
  }, [
    canUseBookingActions,
    clearTouchBookingInteractionIntent,
    clearTouchSlotSelectionIntent,
    findCalendarSlotFromPoint,
    handleBookingDrop,
    hasBookingInteractionMoved,
    isPhone,
    resetBookingInteractionState,
    updateTouchBookingPreview,
  ]);

  const handleMouseDown = (
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date,
    dayIndex?: number
  ) => {
    if (draggedSupervisionBooking) return;
    if (actionMenuBooking) return;
    if (isResourceUnavailable(resourceId, resourceType, slot, date)) return;

    setIsDragging(true);
    setDragStart({ hour: slot, resourceId, resourceType, dayIndex });
    setDragEnd({ hour: slot, resourceId, resourceType, dayIndex });
  };

  const handleMouseEnter = (
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    dayIndex?: number
  ) => {
    if (
      isDragging &&
      dragStart &&
      dragStart.resourceId === resourceId &&
      dragStart.resourceType === resourceType &&
      dragStart.dayIndex === dayIndex
    ) {
      const date = dayIndex === undefined ? currentDate : getWeekDays()[dayIndex];
      const end = clampCalendarSelection(dragStart.hour, slot, candidate =>
        isResourceUnavailable(resourceId, resourceType, candidate, date));
      setDragEnd({ hour: end, resourceId, resourceType, dayIndex });
    }
  };

  const handleMouseUp = (date: Date) => {
    try {
      if (draggedSupervisionBooking) return;
      if (isDragging && dragStart && dragEnd && onNewBookingWithTime) {
        if (isResourceUnavailable(dragStart.resourceId, dragStart.resourceType, dragStart.hour, date)) return;
        const boundedEnd = clampCalendarSelection(dragStart.hour, dragEnd.hour, candidate =>
          isResourceUnavailable(dragStart.resourceId, dragStart.resourceType, candidate, date));
        const startSlot = Math.min(dragStart.hour, boundedEnd);
        const endSlot = Math.max(dragStart.hour, boundedEnd) + 1;
        const startTime = formatTimeSlot(startSlot);
        const endTime = formatTimeSlot(endSlot);
        handleNewTimeAllocation(
          date,
          startTime,
          endTime,
          dragStart.resourceId,
          dragStart.resourceType
        );
      }
    } catch (error) {
      console.error('Calendar drag-create failed on mouse up:', error);
      toast.error('Could not create a booking from that drag selection. Please try again.');
    } finally {
      setIsDragging(false);
      setDragStart(null);
      setDragEnd(null);
    }
  };

  const handleTouchSlotPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    date: Date,
    dayIndex?: number
  ) => {
    if (event.pointerType !== 'touch') return;
    if (actionMenuBooking) {
      setActionMenuBooking(null);
      return;
    }
    if (draggedBooking || resizingBooking) return;
    if (isResourceUnavailable(resourceId, resourceType, slot, date)) return;

    suppressSlotClickUntilRef.current = Date.now() + 500;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    clearTouchSlotSelectionIntent();
    touchSlotSelectionRef.current = {
      pointerId: event.pointerId,
      slot,
      resourceId,
      resourceType,
      date,
      dayIndex,
      startX: event.clientX,
      startY: event.clientY,
      startedAt: Date.now(),
      moved: false,
      activated: false,
    };

    touchSlotSelectionTimerRef.current = window.setTimeout(() => {
      const current = touchSlotSelectionRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      current.activated = true;
      setIsDragging(true);
      setDragStart({
        hour: current.slot,
        resourceId: current.resourceId,
        resourceType: current.resourceType,
        dayIndex: current.dayIndex,
      });
      setDragEnd({
        hour: current.slot,
        resourceId: current.resourceId,
        resourceType: current.resourceType,
        dayIndex: current.dayIndex,
      });
      navigator.vibrate?.(10);
    }, TOUCH_HOLD_TO_DRAG_MS);
  };

  const handleTouchBookingPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    booking: Booking,
    resourceType: 'aircraft' | 'instructor',
    mode: 'move' | 'resize-top' | 'resize-bottom' = 'move'
  ) => {
    if (event.pointerType !== 'touch') return;
    if (!canUseBookingActions(booking) || !canDragOrResizeBooking(booking)) return;

    // A phone can retarget a tap to a nearby grip. A press on the body should move it.
    if (isPhone && mode !== 'move') {
      const grip = event.currentTarget.getBoundingClientRect();
      if (event.clientX < grip.left || event.clientX > grip.right || event.clientY < grip.top || event.clientY > grip.bottom) {
        mode = 'move';
      }
    }

    event.stopPropagation();
    clearTouchBookingInteractionIntent();

    touchBookingInteractionRef.current = {
      pointerId: event.pointerId,
      booking,
      resourceType,
      startX: event.clientX,
      startY: event.clientY,
      pressX: event.clientX,
      pressY: event.clientY,
      dragPoint: null,
      activated: false,
      mode,
    };

    touchBookingInteractionTimerRef.current = window.setTimeout(() => {
      const current = touchBookingInteractionRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      current.activated = true;
      if (mode === 'move') {
        handleBookingDragStart(booking, resourceType);
      } else {
        handleResizeStart(booking, mode === 'resize-top' ? 'top' : 'bottom', resourceType);
      }
      navigator.vibrate?.(10);
    }, TOUCH_HOLD_TO_DRAG_MS);
  };

  const getTimeSlotDragRangeMeta = (
    slot: number,
    resourceId: string,
    resourceType: 'aircraft' | 'instructor',
    dayIndex?: number
  ) => {
    if (
      !isDragging ||
      !dragStart ||
      !dragEnd ||
      resourceId !== dragStart.resourceId ||
      resourceType !== dragStart.resourceType ||
      dayIndex !== dragStart.dayIndex
    ) {
      return {
        active: false,
        isStart: false,
        isEnd: false,
      };
    }

    const startSlot = Math.min(dragStart.hour, dragEnd.hour);
    const endSlot = Math.max(dragStart.hour, dragEnd.hour);

    return {
      active: slot >= startSlot && slot <= endSlot,
      isStart: slot === startSlot,
      isEnd: slot === endSlot,
    };
  };

  const getTimeSlotSelectionPreviewStyle = ({
    active,
    isStart,
    isEnd,
  }: {
    active: boolean;
    isStart: boolean;
    isEnd: boolean;
  }) => {
    if (!active) return undefined;

    return {
      backgroundColor: 'rgba(96, 165, 250, 0.2)',
      boxSizing: 'border-box' as const,
      borderLeft: '2px solid rgba(37, 99, 235, 0.92)',
      borderRight: '2px solid rgba(37, 99, 235, 0.92)',
      ...(isStart ? {
        borderTop: '2px solid rgba(37, 99, 235, 0.92)',
        borderTopLeftRadius: '0.5rem',
        borderTopRightRadius: '0.5rem',
      } : {}),
      ...(isEnd ? {
        borderBottom: '2px solid rgba(37, 99, 235, 0.92)',
        borderBottomLeftRadius: '0.5rem',
        borderBottomRightRadius: '0.5rem',
      } : {}),
    };
  };

  const renderTodayButton = () => (
    <button
      type="button"
      data-calendar-compact-control
      onClick={() => goToToday()}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white font-bold text-gray-700 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100 dark:hover:border-blue-400/50 dark:hover:bg-[#262b33] dark:hover:text-blue-200 ${
        isKioskMode ? 'min-h-11 px-4 text-sm' : 'min-h-10 px-3 text-sm'
      }`}
    >
      Today
    </button>
  );

  const handleViewModeChange = (mode: ViewMode, focusDate?: Date) => {
    setNotificationFocusBookingId(null);
    setViewMode(mode);
    setFilter('lastView', mode);
    setSearchParams((current) => {
      const next = buildCalendarViewSearchParams(current, mode);
      if (focusDate) next.set('date', format(focusDate, 'yyyy-MM-dd'));
      return next;
    });
  };

  const renderViewModeButtons = () => (
    <div className={`grid w-full min-w-0 grid-cols-4 rounded-xl bg-gray-100 p-0.5 dark:bg-[#11141a] md:p-1 ${isKioskMode ? '' : 'sm:w-auto sm:min-w-[17rem] sm:flex'}`}>
        {(['day', 'week', 'month', 'list'] as ViewMode[]).map((mode) => (
          <button
            key={mode}
            type="button"
            data-calendar-compact-control
            onClick={() => handleViewModeChange(mode)}
            aria-pressed={viewMode === mode}
            className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${isKioskMode ? 'px-2.5 py-3 text-sm' : 'sm:px-3 sm:py-2 sm:text-sm'} ${
              viewMode === mode
                ? 'bg-white text-blue-600 shadow-sm dark:bg-[#262b33] dark:text-blue-300'
                : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
            }`}
          >
            {mode.charAt(0).toUpperCase() + mode.slice(1)}
          </button>
        ))}
      </div>
    );

  const renderViewModeGroup = () => (
    <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
      {renderTodayButton()}
      <div className="min-w-0 flex-1 sm:flex-none">
        {renderViewModeButtons()}
      </div>
    </div>
  );

  const FilterSelect = isPhone || isDesktopFilterDialog ? 'select' : SearchableSelect;

  const renderResourceSelectors = (
    aircraftId: string, instructorId: string,
    changeAircraft: (id: string) => void, changeInstructor: (id: string) => void,
  ) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <label className="block text-xs font-medium text-gray-700 mb-1">
          Aircraft
        </label>
        <FilterSelect
          aria-label="Aircraft" value={getWeekResourceChoice(aircraftId, displayAircraft)}
          onChange={(e) => changeAircraft(e.target.value)}
          className="min-h-11 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:py-1"
        >
          <option value="">Default aircraft</option>
          <option value={NO_WEEK_RESOURCE}>No aircraft</option>
          {displayAircraft.map((a) => (
            <option key={a.id} value={a.id}>
              {a.registration} - {a.make} {a.model}
            </option>
          ))}
        </FilterSelect>
      </div>

      <div className="min-w-0">
        <label className="block text-xs font-medium text-gray-700 mb-1">
          Instructor
        </label>
        <FilterSelect
          aria-label="Instructor" value={getWeekResourceChoice(instructorId, displayInstructors)}
          onChange={(e) => changeInstructor(e.target.value)}
          className="min-h-11 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:py-1"
        >
          <option value="">Default instructor</option>
          <option value={NO_WEEK_RESOURCE}>No instructor</option>
          {displayInstructors.map((instructor) => (
            <option key={instructor.id} value={instructor.id}>
              {instructor.name}
            </option>
          ))}
        </FilterSelect>
      </div>
    </div>
  );

  const renderDaylightControls = (
    enabled: boolean, location: typeof daylightLocation,
    changeEnabled: (value: boolean) => void, changeLocation: (id: string) => void,
  ) => {
    if (viewMode !== 'day' && viewMode !== 'week') return null;
    const showLocation = enabled && activeLocations.length > 1;
    if (isDesktopFilterDialog || isPhone) {
      const draftDaylight = enabled && location && viewMode === 'day'
        ? getCalendarDaylightTimes(currentDate, location.latitude, location.longitude, organisationSettings?.timezone || 'Australia/Melbourne')
        : null;
      if (!showLocation && !draftDaylight) return null;
      return (
        <div className="space-y-2 px-2 py-1.5 pl-[3.25rem] text-xs text-slate-600 dark:text-slate-300">
          {showLocation && (
            <label className="block font-semibold">
              Daylight location
              <select value={location?.id || ''} onChange={event => changeLocation(event.target.value)}
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-800">
                {activeLocations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          )}
          {draftDaylight && location && (
            <p>Daylight at {location.name} · Sunrise {formatCalendarMinute(draftDaylight.sunriseMinutes)} · Sunset {formatCalendarMinute(draftDaylight.sunsetMinutes)}</p>
          )}
        </div>
      );
    }
    const currentDaylight = viewMode === 'day' ? getDaylightTimesForDate(currentDate) : null;

    return (
      <div className={`flex min-w-0 flex-wrap items-center gap-1.5 ${showLocation ? 'w-full sm:w-auto' : ''}`}>
        <label
          className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-50 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100 dark:hover:bg-[#262b33] ${!location ? 'cursor-not-allowed opacity-55' : ''}`}
          title={location
            ? `Grey out time before sunrise and after sunset at ${location.name}`
            : 'Add an active organisation location with coordinates to calculate daylight'}
        >
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => changeEnabled(event.target.checked)}
            disabled={!location}
            className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <Sun className="h-3.5 w-3.5 text-amber-500" />
          <span>Shade non-daylight</span>
          {enabled && currentDaylight && (
            <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-slate-600 dark:bg-slate-700 dark:text-slate-200 xl:inline">
              {formatCalendarMinute(currentDaylight.sunriseMinutes)}–{formatCalendarMinute(currentDaylight.sunsetMinutes)}
            </span>
          )}
        </label>

        {showLocation && (
          <FilterSelect
            value={location?.id || ''}
            onChange={(event) => changeLocation(event.target.value)}
            aria-label="Daylight calculation location"
            title="Location used to calculate sunrise and sunset"
            className="w-40 min-w-0 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100"
          >
            {activeLocations.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </FilterSelect>
        )}
      </div>
    );
  };

  const getManagedResources = (filter: CalendarFilters['resourceFilter']): ManagedResource[] => {
    const result: ManagedResource[] = [];

    if (filter !== 'instructors') {
      displayAircraft.forEach(a => result.push({ id: a.id, name: a.registration, type: 'aircraft', status: a.status }));
    }
    if (filter !== 'aircraft') {
      displayInstructors.forEach(i => result.push({ id: i.id, name: i.name || i.email, type: 'instructor' }));
    }

    return result;
  };

  const renderFilterControls = () => {
    const draft = isPhone || isDesktopFilterDialog ? filterDraft : null;
    const shown = draft?.filters ?? filters;
    const shownHiddenIds = draft?.hiddenIds ?? hiddenIds;
    const shownOrder = draft?.orderedIds ?? orderedIds;
    const managedResources = viewMode === 'day' ? getManagedResources(shown.resourceFilter) : [];
    const shownDaylightLocation = activeLocations.find(item => item.id === shown.daylightLocationId) || primaryLocation;
    const change = <K extends keyof CalendarFilters>(key: K, value: CalendarFilters[K]) => {
      if (!draft) {
        setFilter(key, value);
        return;
      }
      setFilterDraft(current => current && { ...current, filters: { ...current.filters, [key]: value } });
    };
    const changeHidden = (id: string, hidden: boolean) => {
      if (!draft) {
        if (hidden) handleHideResource(id);
        else handleShowResource(id);
        return;
      }
      setFilterDraft(current => {
        if (!current) return current;
        const next = new Set(current.hiddenIds);
        if (hidden) next.add(id);
        else next.delete(id);
        return { ...current, hiddenIds: next };
      });
    };
    const showAll = () => {
      if (draft) setFilterDraft(current => current && { ...current, hiddenIds: new Set() });
      else handleShowAllResources();
    };
    const showManagedResources = () => {
      const managedIds = new Set(managedResources.map(resource => resource.id));
      const remaining = (ids: Set<string>) => new Set([...ids].filter(id => !managedIds.has(id)));
      if (draft) {
        setFilterDraft(current => current && { ...current, hiddenIds: remaining(current.hiddenIds) });
      } else {
        const next = remaining(hiddenIds);
        setHiddenIds(next);
        persistResourceLayout(next, orderedIds);
      }
    };
    const reorder = (newOrder: string[]) => {
      if (draft) setFilterDraft(current => current && { ...current, orderedIds: newOrder });
      else handleReorderResources(newOrder);
    };
    const buildChips = (values: CalendarFilters, hidden: Set<string>) => {
      const chips: { label: string; clear: () => void }[] = [];
      if (viewMode === 'day' && values.resourceFilter !== 'both' && values.resourceFilter !== 'all') {
        chips.push({ label: values.resourceFilter === 'aircraft' ? 'Aircraft only' : 'Instructors only', clear: () => change('resourceFilter', 'both') });
      }
      if (viewMode === 'day' && hidden.size) chips.push({ label: `${hidden.size} resources hidden`, clear: showAll });
      if (!values.showWaitlistedBookings) chips.push({ label: 'Waitlist hidden', clear: () => change('showWaitlistedBookings', true) });
      if (!values.showPendingBookings) chips.push({ label: 'Pending hidden', clear: () => change('showPendingBookings', true) });
      if (values.showCancelledBookings) chips.push({ label: 'Cancelled shown', clear: () => change('showCancelledBookings', false) });
      if (isTimelineView && values.show24Hours) chips.push({ label: '24-hour day', clear: () => change('show24Hours', false) });
      if (isTimelineView && !values.showUnavailableBlocks) chips.push({ label: 'Unavailable hidden', clear: () => change('showUnavailableBlocks', true) });
      if (values.hideAllDayUnavailableResources && viewMode === 'day') chips.push({ label: 'All-day unavailable hidden', clear: () => change('hideAllDayUnavailableResources', false) });
      const highlightDefault = calendarSettings?.highlight_unlogged_bookings ?? defaultCalendarFilters.highlightUnlogged;
      if (values.highlightUnlogged !== highlightDefault) chips.push({
        label: values.highlightUnlogged ? 'Unlogged highlighted' : 'Unlogged highlight off',
        clear: () => change('highlightUnlogged', highlightDefault),
      });
      if (isTimelineView && values.showDaylightOverlay && shownDaylightLocation) chips.push({ label: 'Daylight shading', clear: () => {
        change('showDaylightOverlay', false);
        change('daylightLocationId', primaryLocation?.id || '');
      } });
      if (viewMode === 'week' && (getWeekResourceChoice(values.selectedAircraftId, displayAircraft) || getWeekResourceChoice(values.selectedInstructorId, displayInstructors))) {
        chips.push({ label: 'Week resources selected', clear: () => {
          change('selectedAircraftId', defaultCalendarFilters.selectedAircraftId);
          change('selectedInstructorId', defaultCalendarFilters.selectedInstructorId);
        } });
      }
      if (isTimelineView && showSupervisionDetails && !values.showSupervisionBlocks) chips.push({ label: 'Supervision hidden', clear: () => change('showSupervisionBlocks', true) });
      if (isTimelineView && values.timeSpacing !== 'auto') {
        chips.push({ label: values.timeSpacing === 'compact' ? 'Compact spacing' : 'Comfortable spacing', clear: () => change('timeSpacing', 'auto') });
      }
      return chips;
    };
    const chips = buildChips(shown, shownHiddenIds);
    const apply = () => {
      if (!draft) return;
      (Object.keys(filters) as (keyof CalendarFilters)[]).forEach(key => {
        if (draft.filters[key] !== draft.initialFilters[key]) setFilter(key, draft.filters[key]);
      });
      const visibilityChanged = draft.hiddenIds !== draft.initialHiddenIds;
      const orderChanged = draft.orderedIds !== draft.initialOrder;
      if (visibilityChanged || orderChanged) {
        const nextHiddenIds = visibilityChanged ? new Set(hiddenIds) : hiddenIds;
        if (visibilityChanged) {
          draft.initialHiddenIds.forEach(id => { if (!draft.hiddenIds.has(id)) nextHiddenIds.delete(id); });
          draft.hiddenIds.forEach(id => { if (!draft.initialHiddenIds.has(id)) nextHiddenIds.add(id); });
        }
        const nextOrder = orderChanged
          ? [...draft.orderedIds, ...orderedIds.filter(id => !draft.initialOrder.includes(id) && !draft.orderedIds.includes(id))]
          : orderedIds;
        setHiddenIds(nextHiddenIds);
        setOrderedIds(nextOrder);
        persistResourceLayout(nextHiddenIds, nextOrder);
      }
    };

    const filterProps = {
      onReset: () => chips.forEach(chip => chip.clear()),
      onRefresh: onRefresh ? () => void handleCalendarRefresh() : undefined,
      resourceTabs: viewMode === 'day' ? {
        selected: shown.resourceFilter,
        controls: <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label="Calendar resource type">
            {([['both', 'All'], ['aircraft', 'Aircraft'], ['instructors', 'Instructors']] as const).map(([value, label]) => <button
              key={value} type="button" aria-pressed={shown.resourceFilter === value || (value === 'both' && shown.resourceFilter === 'all')}
              onClick={() => change('resourceFilter', value)} className={`min-h-11 flex-1 rounded-md px-2 text-xs font-semibold ${shown.resourceFilter === value || (value === 'both' && shown.resourceFilter === 'all') ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-600 dark:text-white' : 'text-slate-500 dark:text-slate-300'}`}
            >{label}</button>)}
        </div>,
      } : undefined,
      resources: viewMode === 'week'
        ? renderResourceSelectors(shown.selectedAircraftId, shown.selectedInstructorId, id => change('selectedAircraftId', id), id => change('selectedInstructorId', id))
        : viewMode === 'day' ? <ResourceManagerPanel resources={managedResources} hiddenIds={shownHiddenIds} orderedIds={shownOrder}
            onHide={id => changeHidden(id, true)} onShow={id => changeHidden(id, false)} onShowAll={showManagedResources} onReorder={reorder}
            compact={isKioskMode} inline={isPhone || isDesktopFilterDialog} enableDrag={isDesktopFilterDialog || undefined} /> : null,
      bookingOptions: [
        { icon: ListOrdered, label: 'Waitlisted bookings', description: 'Include bookings waiting for a place.', checked: shown.showWaitlistedBookings, onChange: (value: boolean) => change('showWaitlistedBookings', value) },
        { icon: Hourglass, label: 'Pending bookings', description: 'Include bookings awaiting approval.', checked: shown.showPendingBookings, onChange: (value: boolean) => change('showPendingBookings', value) },
        { icon: CalendarX, label: 'Cancelled bookings', description: 'Show cancelled bookings for reference.', checked: shown.showCancelledBookings, onChange: (value: boolean) => change('showCancelledBookings', value) },
        { icon: ClipboardList, label: 'Highlight unlogged', description: 'Make flights awaiting a log easier to find.', checked: shown.highlightUnlogged, onChange: (value: boolean) => change('highlightUnlogged', value) },
      ],
      displayOptions: [
        ...(isTimelineView ? [
          { icon: Clock, label: 'Show 24 hours', description: 'Display midnight to midnight.', checked: shown.show24Hours, onChange: (value: boolean) => change('show24Hours', value) },
          { icon: CalendarOff, label: 'Unavailable time', description: 'Show roster and downtime shading.', checked: shown.showUnavailableBlocks, onChange: (value: boolean) => change('showUnavailableBlocks', value) },
        ] : []),
        ...(viewMode === 'day' ? [{ icon: EyeOff, label: 'Hide all-day unavailable', description: 'Hide all-day unavailable resources. Keep instructors with bookings on the calendar.', checked: shown.hideAllDayUnavailableResources, onChange: (value: boolean) => change('hideAllDayUnavailableResources', value) }] : []),
        ...(isTimelineView && showSupervisionDetails ? [{ icon: ShieldCheck, label: 'Supervision', description: 'Show assignments in instructor columns.', checked: shown.showSupervisionBlocks, onChange: (value: boolean) => change('showSupervisionBlocks', value) }] : []),
        ...((isPhone || isDesktopFilterDialog) && (viewMode === 'day' || viewMode === 'week') ? [{
          icon: Sun,
          label: 'Shade non-daylight',
          description: shownDaylightLocation ? 'Shade time before sunrise and after sunset.' : 'Set up a location with coordinates to use daylight shading.',
          checked: shown.showDaylightOverlay,
          disabled: !shownDaylightLocation,
          onChange: (value: boolean) => change('showDaylightOverlay', value),
        }] : []),
      ],
      daylight: renderDaylightControls(shown.showDaylightOverlay, shownDaylightLocation, value => change('showDaylightOverlay', value), id => change('daylightLocationId', id)),
    };
    const draftActions = {
      onOpen: () => setFilterDraft({ filters, hiddenIds, orderedIds, initialFilters: filters, initialHiddenIds: hiddenIds, initialOrder: orderedIds }),
      onClose: () => setFilterDraft(null),
      onApply: apply,
    };
    const activeChips = buildChips(filters, hiddenIds);
    const spacingDescriptions = {
      auto: 'Adapts the timeline to your window.',
      compact: 'Fits all displayed columns and hours on one screen.',
      comfortable: 'Gives each booking more space to show details.',
    };
    const displayControls = isTimelineView && <fieldset className="mb-2 rounded-lg border border-slate-200 px-3 pb-3 dark:border-slate-700">
        <legend className="px-1 text-sm font-semibold text-slate-800 dark:text-slate-100">Time spacing</legend>
        <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {([['auto', 'Auto'], ['compact', 'Compact'], ['comfortable', 'Comfortable']] as const).map(([value, label]) => (
            <label key={value} className="cursor-pointer">
              <input type="radio" name="calendar-time-spacing" checked={shown.timeSpacing === value}
                onChange={() => change('timeSpacing', value)} className="peer sr-only" />
              <span className="grid min-h-9 place-items-center rounded-md px-1 text-xs font-semibold text-slate-600 peer-checked:bg-white peer-checked:text-blue-700 peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 dark:text-slate-300 dark:peer-checked:bg-slate-600 dark:peer-checked:text-white">
                {label}
              </span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{spacingDescriptions[shown.timeSpacing]}</p>
      </fieldset>;

    if (!isDesktopFilterDialog) return <CalendarFilterBar key={isPhone ? 'phone' : 'kiosk'} {...filterProps} chips={chips}
      displayControls={displayControls} mobile={isPhone ? { ...draftActions, activeCount: activeChips.length } : undefined} />;

    return <DesktopCalendarFilterBar {...filterProps} {...draftActions} chips={activeChips} canReset={chips.length > 0}
      displayControls={displayControls} />;
  };

  const selectMobileCalendarDate = (date: Date) => {
    if (viewMode === 'day' && isSameDay(date, currentDate)) return;
    setCurrentDate(date);
    setDatePickerMonth(date);
    handleViewModeChange('day', date);
  };

  const phoneTimeHeading = <span className="calendar-time-heading text-[10px] font-medium text-gray-600 dark:text-slate-300 md:hidden">Time</span>;

  const renderCalendarColumnScroll = () => {
    if (!isDesktopFilterDialog || fitsTimeline || floatingHeader.maxScrollLeft <= 1 || !isTimelineView) return null;
    const { scrollLeft, maxScrollLeft } = floatingHeader;
    const position = Math.max(0, Math.min(Math.round(scrollLeft), maxScrollLeft));
    const scrollByColumns = (direction: number, page: boolean) => {
      const grid = resourceCalendarGridRef.current;
      if (!grid) return;
      const columnWidth = viewMode === 'day' ? dayResourceWidth : weekResourceColumnWidth;
      const step = page ? Math.max(columnWidth, grid.clientWidth - timeColumnWidth - columnWidth) : columnWidth;
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      grid.scrollBy({ left: direction * step, behavior });
    };
    const updatePosition = (left: number) => {
      const grid = resourceCalendarGridRef.current;
      if (!grid) return;
      grid.scrollLeft = left;
      setFloatingHeader(current => current.scrollLeft === grid.scrollLeft ? current : { ...current, scrollLeft: grid.scrollLeft });
    };
    return (
      <div data-calendar-column-scroll role="group" aria-label="Calendar column navigation"
        className="flex shrink-0 items-center gap-2 border border-slate-200 bg-slate-50 px-2 dark:border-slate-700 dark:bg-[#20242c]"
        style={{ height: CALENDAR_COLUMN_SCROLL_HEIGHT }}>
        <span className="shrink-0 text-xs font-semibold text-slate-700 dark:text-slate-200">Scroll columns</span>
        <button type="button" aria-label="Scroll calendar left" title="Scroll calendar left" disabled={position <= 1}
          className="calendar-column-scroll-button" onClick={() => scrollByColumns(-1, true)}><ChevronLeft className="h-4 w-4" /></button>
        <input
          type="range"
          aria-label="Scroll calendar columns"
          aria-valuetext={`${Math.round(position / maxScrollLeft * 100)}% across the calendar`}
          min={0}
          max={maxScrollLeft}
          value={position}
          onChange={event => updatePosition(Number(event.target.value))}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const columnWidth = viewMode === 'day' ? dayResourceWidth : weekResourceColumnWidth;
            updatePosition(position + (event.key === 'ArrowLeft' ? -columnWidth : columnWidth));
          }}
          className="calendar-column-scroll-slider min-w-0 flex-1"
        />
        <button type="button" aria-label="Scroll calendar right" title="Scroll calendar right" disabled={position >= maxScrollLeft - 1}
          className="calendar-column-scroll-button" onClick={() => scrollByColumns(1, true)}><ChevronRight className="h-4 w-4" /></button>
      </div>
    );
  };

  const renderAircraftHeading = (id: string, registration: string, makeModel?: string) => {
    if (!isKioskMode) return <AircraftCalendarMenu aircraftId={id} registration={registration} onFlightLogSaved={() => { void refreshCalendarBookings(); }} />;

    return (
      <span className="kiosk-aircraft-heading flex w-full min-w-0 flex-col leading-tight">
        <span className="calendar-resource-title break-words text-xs font-semibold text-gray-900 dark:text-white">{registration}</span>
        {makeModel && <span className="kiosk-aircraft-model text-gray-600 dark:text-gray-300">{makeModel}</span>}
      </span>
    );
  };

  const renderDayResourceHeading = (resource: Resource, progress?: number) => {
    const floating = progress !== undefined;
    const compactness = progress ?? 0;
    const status = resource.status === 'serviceable' ? undefined : resource.status;
    const kioskAircraft = isKioskMode && resource.type === 'aircraft';
    const name = resource.type === 'aircraft'
      ? renderAircraftHeading(resource.id, resource.name, resource.subtitle)
      : <span title={resource.name} className="calendar-resource-title min-w-0 whitespace-normal break-words text-xs font-semibold text-gray-900 dark:text-white">{resource.name}</span>;

    return (
      <div
        key={resource.id}
        className={`calendar-day-resource-heading flex min-w-0 md:grid flex-col justify-center border-r border-gray-200 bg-gray-50 text-center dark:border-[#363b45] dark:bg-[#171a21] ${kioskAircraft ? 'kiosk-day-aircraft-heading' : ''} ${floating ? '' : 'min-h-11 p-0.5 md:h-[88px] md:p-2'}`}
        style={floating ? { padding: 8 - compactness * 4 } : undefined}
      >
        <div className="calendar-day-resource-name flex min-w-0 items-center justify-center gap-1"
          style={floating && isPhone ? { marginBottom: 4 - compactness * 2 } : undefined}>
          {!kioskAircraft && (
            <span className="shrink-0 text-gray-600 dark:text-gray-300"
              style={floating ? { transform: `scale(${1 - compactness * 0.12})` } : undefined}>
              {resource.icon}
            </span>
          )}
          {name}
          {floating && status && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" style={{ opacity: compactness }} />}
        </div>
        <div className={`calendar-day-resource-date hidden text-xs font-medium md:block ${isToday(currentDate) ? 'text-blue-600 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'}`}>
          {format(currentDate, 'EEE d')}
        </div>
        <div
          className={`calendar-day-resource-status overflow-hidden text-xs capitalize text-red-600 dark:text-red-400 ${status ? 'mt-1 md:mt-0' : 'hidden md:block'}`}
          style={floating ? { height: 16 * (1 - compactness), opacity: 1 - compactness, marginTop: isPhone ? 4 * (1 - compactness) : undefined } : undefined}
          aria-hidden={status ? undefined : true}
        >
          {status}
        </div>
      </div>
    );
  };

  const renderFloatingResourceHeader = () => {
    if (isFullscreen || !floatingHeader.visible || floatingHeader.width <= 0 || floatingHeader.contentWidth <= 0) return null;

    const contentOffset = floatingHeader.gridLeft - floatingHeader.left - floatingHeader.scrollLeft;
    const transitionProgress = floatingHeader.progress;
    const columnScroll = renderCalendarColumnScroll();
    const stickyHeaderHeight = floatingHeader.height + (columnScroll ? CALENDAR_COLUMN_SCROLL_HEIGHT : 0);
    const shellStyle: React.CSSProperties = {
      left: floatingHeader.left,
      top: floatingHeader.top,
      width: floatingHeader.width,
      height: stickyHeaderHeight,
      boxShadow: `0 8px 18px rgba(15, 23, 42, ${0.04 + transitionProgress * 0.12})`,
      transition: 'height 90ms ease-out, box-shadow 160ms ease-out',
      willChange: 'height',
    };
    const contentStyle: React.CSSProperties = {
      width: floatingHeader.contentWidth,
      transform: `translate3d(${contentOffset}px, 0, 0)`,
    };

    if (viewMode === 'day') {
      const resources = getAllResources();
      const minWidth = timeColumnWidth + resources.length * dayResourceWidth;
      return (
        <div
          data-calendar-floating-resource-header="day"
          data-calendar-floating-resource-header-progress={transitionProgress.toFixed(3)}
          className="fixed z-[35] overflow-hidden border-x border-b border-gray-300 bg-white dark:border-[#363b45] dark:bg-[#171a21]"
          style={{ ...shellStyle, height: stickyHeaderHeight + (isPhone ? PHONE_DAY_DATE_STRIP_HEIGHT : 0) }}
        >
          {columnScroll}
          {isPhone && <div className="flex items-center gap-1 border-b border-slate-200 px-1 dark:border-slate-700">
            <span className="shrink-0 px-1 text-xs font-semibold text-slate-600 dark:text-slate-300" aria-hidden="true">{format(currentDate, 'MMM')}</span>
            <MobileCalendarDateStrip date={currentDate} onDate={selectMobileCalendarDate} />
          </div>}
          <div style={contentStyle}>
            <div
              className="grid"
              style={{
                gridTemplateColumns: `${timeColumnWidth}px repeat(${resources.length}, minmax(${dayResourceWidth}px, 1fr))`,
                minWidth,
                height: floatingHeader.height,
                transition: 'height 90ms ease-out',
              }}
            >
              <div
                className="relative flex min-w-0 items-center justify-center overflow-hidden border-r border-gray-200 bg-gray-50 text-center dark:border-[#363b45] dark:bg-[#20242c]"
                style={{ padding: isPhone ? 0 : `${8 - transitionProgress * 4}px`, transform: `translateX(${-contentOffset}px)`, zIndex: 1 }}
              >
                  <span
                    className="absolute left-1/2 top-1/2 hidden whitespace-nowrap text-xs font-medium text-gray-500 dark:text-gray-400 md:block"
                    style={{
                      opacity: Math.max(0, 1 - transitionProgress * 2),
                      transform: 'translate(-50%, -50%) rotate(-90deg)',
                    }}
                  >
                    Local time
                  </span>
                  <span
                    className="absolute left-1/2 top-1/2 hidden whitespace-nowrap text-[11px] font-medium text-gray-500 dark:text-gray-400 md:block"
                    style={{
                      opacity: Math.max(0, (transitionProgress - 0.25) / 0.75),
                      transform: 'translate(-50%, -50%) rotate(-90deg)',
                    }}
                  >
                    Local
                  </span>
                  {phoneTimeHeading}
              </div>
              {resources.map(resource => renderDayResourceHeading(resource, transitionProgress))}
            </div>
          </div>
        </div>
      );
    }

    if (viewMode === 'week') {
      const weekDays = getWeekDays();
      const selectedAircraft = selectedAircraftId
        ? displayAircraft.find(item => item.id === selectedAircraftId)
        : undefined;
      const selectedInstructor = selectedInstructorId
        ? displayInstructors.find(item => item.id === selectedInstructorId)
        : undefined;
      const columnsPerDay = Number(Boolean(selectedAircraft)) + Number(Boolean(selectedInstructor));
      const totalColumns = weekDays.length * columnsPerDay;
      const minWidth = timeColumnWidth + totalColumns * weekResourceColumnWidth;
      if (totalColumns === 0) return null;
      const dayBandHeight = (isCompactCalendar ? 24 : 32) - transitionProgress * 14;
      const resourceBandHeight = floatingHeader.height - dayBandHeight;

      return (
        <div
          data-calendar-floating-resource-header="week"
          data-calendar-floating-resource-header-progress={transitionProgress.toFixed(3)}
          className="fixed z-[35] overflow-hidden border-x border-b border-gray-300 bg-white dark:border-[#363b45] dark:bg-[#171a21]"
          style={shellStyle}
        >
          {columnScroll}
          <div style={contentStyle}>
            <div
              className="grid"
              style={{
                gridTemplateColumns: `${timeColumnWidth}px repeat(${totalColumns}, minmax(${weekResourceColumnWidth}px, 1fr))`,
                gridTemplateRows: `${dayBandHeight}px ${resourceBandHeight}px`,
                minWidth,
                height: floatingHeader.height,
                transition: 'height 90ms ease-out, grid-template-rows 90ms ease-out',
              }}
            >
              <div
                className="relative flex items-center justify-center overflow-hidden border-r border-gray-200 bg-gray-50 text-gray-500 dark:border-[#363b45] dark:bg-[#20242c] dark:text-gray-400"
                style={{ gridColumn: 1, gridRow: '1 / span 2', transform: `translateX(${-contentOffset}px)`, zIndex: 1 }}
              >
                  <span
                    className="absolute left-1/2 top-1/2 hidden whitespace-nowrap text-xs font-medium md:block"
                    style={{ opacity: Math.max(0, 1 - transitionProgress * 2), transform: 'translate(-50%, -50%) rotate(-90deg)' }}
                  >
                    Local time
                  </span>
                  <span
                    className="absolute left-1/2 top-1/2 hidden whitespace-nowrap text-[10px] font-medium md:block"
                    style={{ opacity: Math.max(0, (transitionProgress - 0.25) / 0.75), transform: 'translate(-50%, -50%) rotate(-90deg)' }}
                  >
                    Local
                  </span>
                  {phoneTimeHeading}
              </div>
              {weekDays.flatMap((day, dayIndex) => {
                const firstColumn = dayIndex * columnsPerDay + 2;
                const dayColumns: React.ReactNode[] = [
                  <div
                    key={`${day.toISOString()}-floating-day`}
                    className={`flex min-w-0 items-center justify-center border-r border-gray-200 bg-gray-100 px-1 font-semibold dark:border-[#363b45] dark:bg-[#20242c] ${isToday(day) ? 'text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-200'}`}
                    style={{
                      gridColumn: `${firstColumn} / span ${columnsPerDay}`,
                      gridRow: 1,
                      fontSize: `${11 - transitionProgress}px`,
                    }}
                  >
                    {format(day, transitionProgress > 0.65 ? 'EEE d' : 'EEE d MMM')}
                  </div>,
                ];
                let resourceColumnOffset = 0;

                if (selectedAircraft) {
                  dayColumns.push(
                    <div
                      key={`${day.toISOString()}-floating-aircraft`}
                      className="flex min-w-0 flex-col items-center justify-center border-r border-gray-200 bg-gray-50 px-1 text-center dark:border-[#363b45] dark:bg-[#171a21]"
                      style={{ gridColumn: firstColumn + resourceColumnOffset, gridRow: 2 }}
                    >
                      <span className="flex w-full min-w-0 flex-col items-center justify-center gap-0.5">
                        {!isKioskMode && <Plane className="h-3.5 w-3.5 shrink-0" />}
                        {renderAircraftHeading(selectedAircraft.id, selectedAircraft.registration, [selectedAircraft.make, selectedAircraft.model].filter(Boolean).join(' '))}
                        {selectedAircraft.status && selectedAircraft.status !== 'serviceable' && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                        )}
                      </span>
                      <span
                        className={`overflow-hidden text-[10px] font-medium ${isToday(day) ? 'text-blue-600 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'}`}
                        style={{ height: `${15 * (1 - transitionProgress)}px`, opacity: 1 - transitionProgress }}
                      >
                        {format(day, 'EEE d')}
                      </span>
                    </div>
                  );
                  resourceColumnOffset += 1;
                }

                if (selectedInstructor) {
                  dayColumns.push(
                    <div
                      key={`${day.toISOString()}-floating-instructor`}
                      className="flex min-w-0 flex-col items-center justify-center border-r border-gray-200 bg-gray-50 px-1 text-center dark:border-[#363b45] dark:bg-[#171a21]"
                      style={{ gridColumn: firstColumn + resourceColumnOffset, gridRow: 2 }}
                    >
                      <span className="flex w-full min-w-0 flex-col items-center justify-center gap-0.5">
                        <User className="h-3.5 w-3.5 shrink-0" />
                        <span className="calendar-resource-title min-w-0 whitespace-normal break-words text-xs font-semibold text-gray-900 dark:text-white">{selectedInstructor.name || selectedInstructor.email}</span>
                      </span>
                      <span
                        className={`overflow-hidden text-[10px] font-medium ${isToday(day) ? 'text-blue-600 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'}`}
                        style={{ height: `${15 * (1 - transitionProgress)}px`, opacity: 1 - transitionProgress }}
                      >
                        {format(day, 'EEE d')}
                      </span>
                    </div>
                  );
                }

                return dayColumns;
              })}
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  const renderDayView = () => {
    const timeSlots = getTimeSlots();
    const resources = getAllResources();

    return (
      <div className={isKioskMode ? 'kiosk-calendar-grid-wrap p-2' : 'p-2 xl:p-3'}>
        {resources.length === 0 && !initialCalendarLoading && (
          <p role="status" className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300">No resources match the current filters.</p>
        )}
        {renderCalendarColumnScroll()}
        <div ref={resourceCalendarGridRef} role="region" aria-label="Booking calendar time grid" aria-description="Swipe to scroll. Hold a free time to select, a booking to move it, or a grip to resize it." data-calendar-day-grid tabIndex={0} className={`resource-calendar-grid relative overflow-x-auto overflow-y-hidden rounded-lg border border-gray-200 bg-white dark:border-[#2c2f36] dark:bg-[#171a21] ${isKioskMode ? 'calendar-grid-kiosk' : ''}`}>
          {/* Fixed header */}
          <div ref={resourceCalendarHeaderRef} className="sticky top-0 z-40 bg-white border-b border-gray-200">
            <div
              className="grid"
              style={{
                gridTemplateColumns: `${timeColumnWidth}px repeat(${resources.length}, minmax(${dayResourceWidth}px, 1fr))`,
                minWidth: `${timeColumnWidth + resources.length * dayResourceWidth}px`,
              }}
            >
              <div className="calendar-time-corner sticky left-0 z-40 flex min-h-11 md:h-[88px] items-center justify-center border-r border-gray-200 bg-gray-50 md:p-2">
                {phoneTimeHeading}
                <span className="hidden -rotate-90 whitespace-nowrap text-xs font-medium text-gray-500 md:inline">Local time</span>
              </div>

              {resources.map(resource => renderDayResourceHeading(resource))}
            </div>
          </div>

          {/* Time slots and resource columns */}
          <div
            className="relative"
            style={{
              display: 'grid',
              gridTemplateColumns: `${timeColumnWidth}px repeat(${resources.length}, minmax(${dayResourceWidth}px, 1fr))`,
              gridTemplateRows: fitsTimeline ? `repeat(${timeSlots.length}, minmax(0, 1fr))` : `repeat(${timeSlots.length}, ${slotHeight}px)`,
              height: fitsTimeline ? timeSlots.length * slotHeight : undefined,
              minWidth: `${timeColumnWidth + resources.length * dayResourceWidth}px`,
            }}
          >
            {/* Current Time Indicator */}
            <CurrentTimeIndicator
              isVisible={isToday(currentDate) && (calendarSettings?.show_current_time_indicator ?? true)}
              startHour={calendarStartHour}
              endHour={calendarEndHour}
              timeColumnWidth={timeColumnWidth}
              verticalLabel={isPhone}
            />

            {timeSlots.map((slot, slotIndex) => {
              const snapDuration = calendarSettings?.snap_duration || 15;
              const slotsPerHour = 60 / snapDuration;
              const { minute } = getTimeFromSlot(slot);
              const isHourStart = minute === 0;
              const labelSpan = timeLabelSlotSpan(slotsPerHour);
              const timeLabel = isHourStart && (!fitsTimeline || slotIndex % labelSpan === 0) ? formatHourLabel(slot) : '';
              const resourceBorderClasses = `${
                isHourStart ? ' border-t border-gray-200' : ''
              }`;

              return (
                <React.Fragment key={slot}>
                  {/* Time label */}
                  {timeLabel && (
                    <div
                      className="calendar-time-label sticky left-0 z-30 bg-white border-r border-gray-200 border-t border-gray-200 pr-1 md:pr-2 flex items-start justify-end"
                      style={{
                        gridColumn: 1,
                        gridRow: `${slotIndex + 1} / span ${fitsTimeline ? Math.min(labelSpan, timeSlots.length - slotIndex) : slotsPerHour}`,
                        paddingTop: isPhone ? 0 : 2,
                      }}
                    >
                      <span className="text-[11px] font-semibold leading-none text-gray-600 dark:text-slate-300 md:text-xs">{timeLabel}</span>
                    </div>
                  )}

                  {/* Resource columns */}
                  {resources.map((resource, resourceIndex) => {
                    const unavailability = getUnavailabilityForSlot(
                      resource.id,
                      resource.type,
                      slot,
                      currentDate
                    );
                    const outsideDaylight = isTimeSlotOutsideDaylight(slot, currentDate);

                    const dragRangeMeta = getTimeSlotDragRangeMeta(
                      slot,
                      resource.id,
                      resource.type
                    );
                    const isInDragRange = dragRangeMeta.active;
                    const hourIndex = Math.floor(slot / slotsPerHour);
                    const isAlternateHour = hourIndex % 2 === 1;
                    const cursorClass = unavailability
                      ? 'cursor-not-allowed'
                      : 'cursor-pointer';
                    const backgroundClass = showUnavailableBlocks && unavailability
                      ? ''
                      : isInDragRange
                      ? 'calendar-slot-selected bg-blue-100'
                      : isAlternateHour
                      ? 'calendar-slot-alt bg-blue-50 hover:bg-blue-100'
                      : 'calendar-slot-base hover:bg-gray-50';
                    const borderClasses = resourceBorderClasses;
                    const selectionPreviewStyle = getTimeSlotSelectionPreviewStyle(dragRangeMeta);

                    return (
                      <div
                        key={`${resource.id}-${slot}`}
                        data-calendar-slot="true"
                        data-slot={slot}
                        data-resource-id={resource.id}
                        data-resource-type={resource.type}
                        data-date={currentDate.toISOString()}
                        data-day-index=""
                        className={`calendar-slot-cell border-r border-gray-200 relative${borderClasses} ${cursorClass} ${backgroundClass} ${outsideDaylight ? 'calendar-slot-non-daylight' : ''}`}
                        style={{
                          height: slotHeight,
                          gridColumn: resourceIndex + 2,
                          gridRow: slotIndex + 1,
                          touchAction: 'manipulation',
                          ...selectionPreviewStyle,
                        }}
                        onClick={() => {
                          if (Date.now() < suppressSlotClickUntilRef.current) return;
                          if (!unavailability) {
                            handleTimeSlotClick(
                              slot,
                              resource.id,
                              resource.type,
                              currentDate
                            );
                          }
                        }}
                        onMouseDown={() =>
                          !unavailability && !draggedBooking &&
                          handleMouseDown(
                            slot,
                            resource.id,
                            resource.type,
                            currentDate
                          )
                        }
                        onMouseUp={() => handleMouseUp(currentDate)}
                        onPointerDown={(event) =>
                          !unavailability &&
                          handleTouchSlotPointerDown(
                            event,
                            slot,
                            resource.id,
                            resource.type,
                            currentDate
                          )
                        }
                        onMouseEnter={(e) => {
                          if (draggedBooking || resizingBooking) {
                            handleBookingDragOver(e, slot, resource.id, resource.type, currentDate);
                          } else {
                            handleMouseEnter(
                              slot,
                              resource.id,
                              resource.type
                            );
                          }
                        }}
                        onDragOver={(event) => {
                          if (draggedSupervisionBooking && resource.type === 'instructor') {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = 'move';
                          }
                        }}
                        onDrop={(event) => {
                          if (resource.type === 'instructor') handleSupervisionDrop(event, resource.id);
                        }}
                      />
                    );
                  })}
                </React.Fragment>
              );
            })}

            {timeSlots.map((slot, slotIndex) => {
              const { minute } = getTimeFromSlot(slot);
              if (minute !== 30) return null;

              return (
                <div
                  key={`half-hour-line-${slot}`}
                  className="pointer-events-none relative z-[2] border-t border-dotted border-gray-300"
                  style={{
                    gridColumn: '1 / -1',
                    gridRow: slotIndex + 1,
                    alignSelf: 'start',
                  }}
                />
              );
            })}

            {resources.map((resource, resourceIndex) =>
              getUnavailabilityPeriods(currentDate)
                .filter(
                  (period) =>
                    period.resourceId === resource.id &&
                    period.resourceType === resource.type &&
                    showUnavailableBlocks
                )
                .map((period) => {
                  const position = getPeriodPosition(period.startTime, period.endTime, currentDate);
                  if (!position) return null;
                  const blockStyle = getUnavailabilityBlockStyle(position);
                  return (
                    <div
                      key={`unavailable-${resource.id}-${period.id || period.reason}-${period.startTime.getTime()}-${period.endTime.getTime()}`}
                      {...getUnavailabilityBlockProps(period)}
                      style={{
                        gridColumn: resourceIndex + 2,
                        gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                        marginTop: position.marginTop,
                        background: getCalendarUnavailabilityBackground(period.source, period.availableForSupervision),
                        ...blockStyle,
                      }}
                    >
                      {renderUnavailabilityLabel(period, blockStyle.height)}
                    </div>
                  );
                })
            )}

            {/* Staff-only, non-blocking supervision allocations. */}
            {resources.map((resource, resourceIndex) => resource.type === 'instructor'
              ? getSupervisionMarkerLayoutsForResource(resource.id, currentDate)
                .map(layout => renderSupervisionCalendarBlock(layout.item, resourceIndex, resource.id, resource.id, layout.lane))
              : null)}

            {/* Render bookings as grid items */}
            {resources.map((resource, resourceIndex) => {
              const resourceBookings = getBookingsForResource(resource.id, resource.type, currentDate);
              const lanes = getBookingLanesForDay(resourceBookings, currentDate);
              return resourceBookings.map((booking) => {
                const position = getBookingPosition(booking, currentDate);
                if (!position) return null;
                const canMoveBooking = !position.clipped && canUseBookingActions(booking) && canDragOrResizeBooking(booking);
                const isBeingDragged = draggedBooking?.id === booking.id || resizingBooking?.booking.id === booking.id;
                const isBeingResized = resizingBooking?.booking.id === booking.id;
                const bookingCardDensity = getBookingCardDensity(booking);
                return (
                  <div
                    key={`${booking.id}-${resource.id}`}
                    data-booking-element
                    data-booking-id={booking.id}
                    {...getBookingActionProps(booking)}
                    data-calendar-cancelled-booking={isCancelledBooking(booking) || undefined}
                    data-calendar-compact-booking={!isKioskMode && isPhone && bookingCardDensity === 'name-only' ? true : undefined}
                    aria-current={booking.id === notificationFocusBookingId ? 'true' : undefined}
                    className={`${getBookingColorClasses(booking)} ${getBookingAttentionClasses(booking)} ${getNotificationFocusClasses(booking)} calendar-booking-card relative text-xs ${getBookingCardPadding(bookingCardDensity)} rounded-md shadow-sm overflow-hidden cursor-move transition-colors z-10 border-2 ${
                      isBeingDragged
                        ? 'opacity-30 pointer-events-none'
                        : ''
                    } ${isBeingResized ? 'pointer-events-none' : ''} group`}
                    style={{
                      gridColumn: resourceIndex + 2,
                      gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                      marginTop: position.marginTop,
                      ...getBookingBlockStyle(position),
                      ...lanes.get(booking.id),
                      touchAction: 'manipulation',
                    }}
                    title={getBookingCardTitle(booking)}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      if (canMoveBooking) {
                        startBookingDragIntent(e, booking, resource.type);
                      }
                    }}
                    onPointerDown={(event) => {
                      if (canMoveBooking) handleTouchBookingPointerDown(event, booking, resource.type);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();

                      setPendingBookingDrag(null);

                      // If drag already started, cancel it
                      if (draggedBooking) {
                        setDraggedBooking(null);
                        setDraggedBookingOriginal(null);
                        setDragPreview(null);
                        return;
                      }

                      if (wasResizing || wasMovingBooking) {
                        return;
                      }

                      if (canUseBookingActions(booking)) {
                        openBookingActionMenu(booking, { x: e.clientX, y: e.clientY });
                      }
                    }}
                    onDragOver={(event) => {
                      if (draggedSupervisionBooking && resource.type === 'instructor') {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                      }
                    }}
                    onDrop={(event) => {
                      if (resource.type === 'instructor') handleSupervisionDrop(event, resource.id);
                    }}
                  >
                    {showSupervisionDetails
                      && booking.supervisionRequired
                      && booking.supervisionStatus === 'pending'
                      && canAssignManualSupervision(booking) && (
                      <span
                        draggable
                        role="button"
                        tabIndex={0}
                        onMouseDown={event => event.stopPropagation()}
                        onPointerDown={event => event.stopPropagation()}
                        onDragStart={event => handleSupervisionDragStart(event, booking)}
                        onDragEnd={() => setDraggedSupervisionBooking(null)}
                        onClick={event => {
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: event.clientX, y: event.clientY });
                        }}
                        onKeyDown={event => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: window.innerWidth / 2, y: window.innerHeight / 2 });
                        }}
                        className="absolute right-1 top-1 z-30 flex h-6 w-6 cursor-ew-resize items-center justify-center rounded-md border border-orange-500 bg-orange-50 text-orange-700 shadow-sm"
                        title="Drag this supervision requirement to an authorised senior instructor"
                        aria-label="Allocate a supervisor"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                      </span>
                    )}
                    {canMoveBooking && (
                      <>
                        <div
                          className="calendar-resize-handle absolute top-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            startBookingDragIntent(e, booking, resource.type, 'top');
                          }}
                          onPointerDown={(event) => {
                            handleTouchBookingPointerDown(event, booking, resource.type, 'resize-top');
                          }}
                          title="Drag to change start time"
                        />
                        <div
                          className="calendar-resize-handle absolute bottom-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            startBookingDragIntent(e, booking, resource.type, 'bottom');
                          }}
                          onPointerDown={(event) => {
                            handleTouchBookingPointerDown(event, booking, resource.type, 'resize-bottom');
                          }}
                          title="Drag to change end time"
                        />
                      </>
                    )}
                    {renderBookingContent(booking, resource.type, bookingCardDensity)}
                  </div>
                );
              });
            })}

            {/* Render drag preview */}
            {dragPreview && (draggedBooking || resizingBooking) && resources.map((resource, resourceIndex) => {
              if (resource.id !== dragPreview.resourceId || resource.type !== dragPreview.resourceType) {
                return null;
              }

              const booking = draggedBooking || resizingBooking?.booking;
              const previewPosition = getBookingPosition({
                ...booking!,
                startTime: dragPreview.startTime,
                endTime: dragPreview.endTime
              }, currentDate);
              if (!previewPosition) return null;

              return (
                <div
                  key={`preview-${resource.id}`}
                  className="relative z-20 overflow-hidden rounded border-2 border-dashed border-blue-300 bg-blue-700 p-2 text-xs text-white opacity-90 shadow-lg"
                  style={{
                    gridColumn: resourceIndex + 2,
                    gridRow: `${previewPosition.gridRowStart} / ${previewPosition.gridRowEnd}`,
                    marginTop: previewPosition.marginTop,
                    ...getBookingBlockStyle(previewPosition),
                    pointerEvents: 'none'
                  }}
                >
                  <div className="font-medium text-xs truncate">
                    {resource.type === 'aircraft'
                      ? resource.name
                      : 'Lesson'}
                  </div>
                  <div className="text-xs opacity-75 truncate">
                    {format(dragPreview.startTime, 'HH:mm')} - {format(dragPreview.endTime, 'HH:mm')}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderWeekView = () => {
    const weekDays = getWeekDays();
    const timeSlots = getTimeSlots();
    const selectedResources = getSelectedResources();

    if (selectedResources.length === 0) {
      return (
        <div className="p-6">
          <div className="text-center py-12 bg-white rounded-lg shadow-md border border-gray-200">
            <div className="text-gray-400 mb-4">
              <Plane className="h-16 w-16 mx-auto mb-2" />
            </div>
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              Select Resources
            </h3>
            <p className="text-gray-600">
              Please select at least one aircraft or instructor to view the week
              schedule.
            </p>
          </div>
        </div>
      );
    }

    // Calculate columns: each day has either 1 or 2 columns based on resource selection
    const hasAircraft = selectedAircraftId !== '';
    const hasInstructor = selectedInstructorId !== '';
    const columnsPerDay =
      hasAircraft && hasInstructor ? 2 : 1;
    const totalColumns = weekDays.length * columnsPerDay;
    const weekGridTemplateColumns = `${timeColumnWidth}px repeat(${totalColumns}, minmax(${weekResourceColumnWidth}px, 1fr))`;
    const selectedAircraft = hasAircraft
      ? aircraft.find((a) => a.id === selectedAircraftId)
      : undefined;
    const selectedInstructor = hasInstructor
      ? displayInstructors.find((i) => i.id === selectedInstructorId)
      : undefined;

    return (
      <div className={isKioskMode ? 'kiosk-calendar-grid-wrap p-2' : 'p-3 sm:p-6 md:p-2 xl:p-3'}>
        {renderCalendarColumnScroll()}
        {!fitsTimeline && <p className="mb-2 text-xs text-gray-500 md:hidden">Swipe across for days and resources. Times stay on the left.</p>}
        <div ref={resourceCalendarGridRef} role="region" aria-label="Booking calendar time grid" tabIndex={0} className={`resource-calendar-grid relative overflow-x-auto overflow-y-hidden rounded-lg border border-gray-200 bg-white dark:border-[#2c2f36] dark:bg-[#171a21] ${isKioskMode ? 'calendar-grid-kiosk' : ''}`}>
          {/* Fixed header */}
          <div ref={resourceCalendarHeaderRef} className="sticky top-0 z-40 border-b border-gray-200 bg-white">
            <div
              className="grid"
              style={{
                gridTemplateColumns: weekGridTemplateColumns,
                gridTemplateRows: isKioskMode && !fitsTimeline ? '32px 72px' : 'var(--portal-week-day-heading, 32px) var(--portal-week-resource-heading, 72px)',
                minWidth: `${timeColumnWidth + totalColumns * weekResourceColumnWidth}px`,
              }}
            >
              <div
                className="calendar-time-corner sticky left-0 z-40 flex items-center justify-center border-r border-gray-200 bg-gray-50 md:p-1"
                style={{ gridColumn: 1, gridRow: '1 / span 2' }}
              >
                {phoneTimeHeading}
                <span className="hidden -rotate-90 whitespace-nowrap text-xs font-medium text-gray-500 md:inline">Local time</span>
              </div>

              {weekDays.map((day, dayIndex) => {
                const firstColumn = dayIndex * columnsPerDay + 2;
                const dayColumns = [
                  <div
                    key={`${dayIndex}-day`}
                    className={`flex min-w-0 items-center justify-center border-r border-gray-200 bg-gray-100 px-1 text-[11px] font-semibold ${
                      isToday(day) ? 'text-blue-700' : 'text-gray-700'
                    }`}
                    style={{
                      gridColumn: `${firstColumn} / span ${columnsPerDay}`,
                      gridRow: 1,
                    }}
                  >
                    {fitsTimeline ? <span className="truncate">{format(day, 'EEE d')}</span> : format(day, 'EEE d MMM')}
                  </div>,
                ];
                let resourceColumnOffset = 0;

                // Add aircraft column if selected
                if (hasAircraft && selectedAircraft) {
                    dayColumns.push(
                      <div
                        key={`${dayIndex}-aircraft`}
                        className="calendar-week-resource-heading flex min-w-0 flex-col justify-center border-r border-gray-200 bg-gray-50 px-1 py-2 text-center"
                        style={{
                          gridColumn: firstColumn + resourceColumnOffset,
                          gridRow: 2,
                        }}
                      >
                        <div className="flex min-w-0 flex-col items-center justify-center gap-0.5 mb-1">
                          {!isKioskMode && <Plane className="h-3.5 w-3.5 flex-shrink-0" />}
                          {renderAircraftHeading(selectedAircraft.id, selectedAircraft.registration, [selectedAircraft.make, selectedAircraft.model].filter(Boolean).join(' '))}
                        </div>
                        <div
                          className={`text-[10px] font-medium ${
                            isToday(day)
                              ? 'text-blue-600'
                              : 'text-gray-500'
                          }`}
                        >
                          {format(day, 'EEE d')}
                        </div>
                        {selectedAircraft.status &&
                          selectedAircraft.status !== 'serviceable' && (
                            <div className="mt-1 truncate text-[10px] capitalize text-red-600">
                              {selectedAircraft.status}
                            </div>
                          )}
                      </div>
                    );
                  resourceColumnOffset++;
                }

                // Add instructor column if selected
                if (hasInstructor && selectedInstructor) {
                    dayColumns.push(
                      <div
                        key={`${dayIndex}-instructor`}
                        className="calendar-week-resource-heading flex min-w-0 flex-col justify-center border-r border-gray-200 bg-gray-50 px-1 py-2 text-center"
                        style={{
                          gridColumn: firstColumn + resourceColumnOffset,
                          gridRow: 2,
                        }}
                      >
                        <div className="flex min-w-0 flex-col items-center justify-center gap-0.5 mb-1">
                          <User className="h-3.5 w-3.5 flex-shrink-0" />
                          <span className="calendar-resource-title min-w-0 whitespace-normal break-words text-xs font-semibold text-gray-900">
                            {selectedInstructor.name}
                          </span>
                        </div>
                        <div
                          className={`text-[10px] font-medium ${
                            isToday(day)
                              ? 'text-blue-600'
                              : 'text-gray-500'
                          }`}
                        >
                          {format(day, 'EEE d')}
                        </div>
                      </div>
                    );
                }

                return dayColumns;
              })}
            </div>
          </div>

          {/* Time slots and resource columns */}
          <div
            className="relative"
            style={{
              display: 'grid',
              gridTemplateColumns: weekGridTemplateColumns,
              gridTemplateRows: fitsTimeline ? `repeat(${timeSlots.length}, minmax(0, 1fr))` : `repeat(${timeSlots.length}, ${slotHeight}px)`,
              height: fitsTimeline ? timeSlots.length * slotHeight : undefined,
              minWidth: `${timeColumnWidth + totalColumns * weekResourceColumnWidth}px`,
            }}
          >
            {/* Current Time Indicator - show on today only */}
            <CurrentTimeIndicator
              isVisible={weekDays.some((day) => isToday(day)) && (calendarSettings?.show_current_time_indicator ?? true)}
              startHour={calendarStartHour}
              endHour={calendarEndHour}
              timeColumnWidth={timeColumnWidth}
              verticalLabel={isPhone}
            />

            {timeSlots.map((slot, slotIndex) => {
              const snapDuration = calendarSettings?.snap_duration || 15;
              const slotsPerHour = 60 / snapDuration;
              const { minute } = getTimeFromSlot(slot);
              const isHourStart = minute === 0;
              const labelSpan = timeLabelSlotSpan(slotsPerHour);
              const timeLabel = isHourStart && (!fitsTimeline || slotIndex % labelSpan === 0) ? formatHourLabel(slot) : '';
              const resourceBorderClasses = `${
                isHourStart ? ' border-t border-gray-200' : ''
              }`;

              return (
                <React.Fragment key={slot}>
                  {/* Time label */}
                  {timeLabel && (
                    <div
                      className="calendar-time-label sticky left-0 z-30 bg-white border-r border-gray-200 border-t border-gray-200 pr-2 flex items-start justify-end"
                      style={{
                        gridColumn: 1,
                        gridRow: `${slotIndex + 1} / span ${fitsTimeline ? Math.min(labelSpan, timeSlots.length - slotIndex) : slotsPerHour}`,
                        paddingTop: isPhone ? 0 : 2,
                      }}
                    >
                      <span className="text-xs font-semibold text-gray-500 leading-none">{timeLabel}</span>
                    </div>
                  )}

                  {/* Resource columns for each day */}
                  {weekDays.map((day, dayIndex) => {
                    const daySlots = [];
                    let columnOffset = 0;
                    const hourIndex = Math.floor(slot / slotsPerHour);
                    const isAlternateHour = hourIndex % 2 === 1;
                    const borderClasses = resourceBorderClasses;

                    // Add aircraft column if selected
                    if (hasAircraft) {
                      const unavailability = getUnavailabilityForSlot(
                        selectedAircraftId,
                        'aircraft',
                        slot,
                        day
                      );
                      const outsideDaylight = isTimeSlotOutsideDaylight(slot, day);

                      const dragRangeMeta = getTimeSlotDragRangeMeta(
                        slot,
                        selectedAircraftId,
                        'aircraft',
                        dayIndex
                      );
                      const isInDragRange = dragRangeMeta.active;
                      const columnIndex = dayIndex * columnsPerDay + columnOffset;
                      const cursorClass = unavailability
                        ? 'cursor-not-allowed'
                        : 'cursor-pointer';
                      const backgroundClass = showUnavailableBlocks && unavailability
                        ? ''
                        : isInDragRange
                        ? 'calendar-slot-selected bg-blue-100'
                        : isAlternateHour
                        ? 'calendar-slot-alt bg-blue-50 hover:bg-blue-100'
                        : 'calendar-slot-base hover:bg-gray-50';
                      const selectionPreviewStyle = getTimeSlotSelectionPreviewStyle(dragRangeMeta);

                      daySlots.push(
                        <div
                          key={`${dayIndex}-aircraft-${slot}`}
                          data-calendar-slot="true"
                          data-slot={slot}
                          data-resource-id={selectedAircraftId}
                          data-resource-type="aircraft"
                          data-date={day.toISOString()}
                          data-day-index={dayIndex}
                          className={`calendar-slot-cell border-r border-gray-200 relative${borderClasses} ${cursorClass} ${backgroundClass} ${outsideDaylight ? 'calendar-slot-non-daylight' : ''}`}
                          style={{
                            height: slotHeight,
                            gridColumn: columnIndex + 2,
                            gridRow: slotIndex + 1,
                            touchAction: 'manipulation',
                            ...selectionPreviewStyle,
                          }}
                          onClick={() => {
                            if (Date.now() < suppressSlotClickUntilRef.current) return;
                            if (!unavailability) {
                              handleTimeSlotClick(
                                slot,
                                selectedAircraftId,
                                'aircraft',
                                day
                              );
                            }
                          }}
                          onMouseDown={() =>
                            !unavailability && !draggedBooking &&
                            handleMouseDown(
                              slot,
                              selectedAircraftId,
                              'aircraft',
                              day,
                              dayIndex
                            )
                          }
                          onMouseUp={() => handleMouseUp(day)}
                          onPointerDown={(event) =>
                            !unavailability &&
                            handleTouchSlotPointerDown(
                              event,
                              slot,
                              selectedAircraftId,
                              'aircraft',
                              day,
                              dayIndex
                            )
                          }
                          onMouseEnter={(e) => {
                            if (draggedBooking || resizingBooking) {
                              handleBookingDragOver(e, slot, selectedAircraftId, 'aircraft', day);
                            } else {
                              handleMouseEnter(
                                slot,
                                selectedAircraftId,
                                'aircraft',
                                dayIndex
                              );
                            }
                          }}
                        />
                      );
                      columnOffset++;
                    }

                    // Add instructor column if selected
                    if (hasInstructor) {
                      const unavailability = getUnavailabilityForSlot(
                        selectedInstructorId,
                        'instructor',
                        slot,
                        day
                      );
                      const outsideDaylight = isTimeSlotOutsideDaylight(slot, day);

                      const dragRangeMeta = getTimeSlotDragRangeMeta(
                        slot,
                        selectedInstructorId,
                        'instructor',
                        dayIndex
                      );
                      const isInDragRange = dragRangeMeta.active;
                      const columnIndex = dayIndex * columnsPerDay + columnOffset;
                      const cursorClass = unavailability
                        ? 'cursor-not-allowed'
                        : 'cursor-pointer';
                      const backgroundClass = showUnavailableBlocks && unavailability
                        ? ''
                        : isInDragRange
                        ? 'calendar-slot-selected bg-blue-100'
                        : isAlternateHour
                        ? 'calendar-slot-alt bg-blue-50 hover:bg-blue-100'
                        : 'calendar-slot-base hover:bg-gray-50';
                      const selectionPreviewStyle = getTimeSlotSelectionPreviewStyle(dragRangeMeta);

                      daySlots.push(
                        <div
                          key={`${dayIndex}-instructor-${slot}`}
                          data-calendar-slot="true"
                          data-slot={slot}
                          data-resource-id={selectedInstructorId}
                          data-resource-type="instructor"
                          data-date={day.toISOString()}
                          data-day-index={dayIndex}
                          className={`calendar-slot-cell border-r border-gray-200 relative${borderClasses} ${cursorClass} ${backgroundClass} ${outsideDaylight ? 'calendar-slot-non-daylight' : ''}`}
                          style={{
                            height: slotHeight,
                            gridColumn: columnIndex + 2,
                            gridRow: slotIndex + 1,
                            touchAction: 'manipulation',
                            ...selectionPreviewStyle,
                          }}
                          onClick={() => {
                            if (Date.now() < suppressSlotClickUntilRef.current) return;
                            if (!unavailability) {
                              handleTimeSlotClick(
                                slot,
                                selectedInstructorId,
                                'instructor',
                                day
                              );
                            }
                          }}
                          onMouseDown={() =>
                            !unavailability && !draggedBooking &&
                            handleMouseDown(
                              slot,
                              selectedInstructorId,
                              'instructor',
                              day,
                              dayIndex
                            )
                          }
                          onMouseUp={() => handleMouseUp(day)}
                          onPointerDown={(event) =>
                            !unavailability &&
                            handleTouchSlotPointerDown(
                              event,
                              slot,
                              selectedInstructorId,
                              'instructor',
                              day,
                              dayIndex
                            )
                          }
                          onMouseEnter={(e) => {
                            if (draggedBooking || resizingBooking) {
                              handleBookingDragOver(e, slot, selectedInstructorId, 'instructor', day);
                            } else {
                              handleMouseEnter(
                                slot,
                                selectedInstructorId,
                                'instructor',
                                dayIndex
                              );
                            }
                          }}
                          onDragOver={(event) => {
                            if (draggedSupervisionBooking) {
                              event.preventDefault();
                              event.dataTransfer.dropEffect = 'move';
                            }
                          }}
                          onDrop={(event) => handleSupervisionDrop(event, selectedInstructorId)}
                        />
                      );
                    }

                    return daySlots;
                  })}
                  </React.Fragment>
                );
              })}

            {timeSlots.map((slot, slotIndex) => {
              const { minute } = getTimeFromSlot(slot);
              if (minute !== 30) return null;

              return (
                <div
                  key={`week-half-hour-line-${slot}`}
                  className="pointer-events-none relative z-[2] border-t border-dotted border-gray-300"
                  style={{
                    gridColumn: '1 / -1',
                    gridRow: slotIndex + 1,
                    alignSelf: 'start',
                  }}
                />
              );
            })}

            {weekDays.map((day, dayIndex) => {
              const overlays: React.ReactNode[] = [];
              let columnOffset = 0;

              if (hasAircraft && showUnavailableBlocks) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                getUnavailabilityPeriods(day)
                  .filter(
                    (period) =>
                      period.resourceId === selectedAircraftId &&
                      period.resourceType === 'aircraft'
                  )
                  .forEach((period) => {
                    const position = getPeriodPosition(period.startTime, period.endTime, day);
                    if (!position) return;
                    const blockStyle = getUnavailabilityBlockStyle(position);
                    overlays.push(
                      <div
                        key={`week-unavailable-aircraft-${dayIndex}-${period.id || period.reason}-${period.startTime.getTime()}-${period.endTime.getTime()}`}
                        {...getUnavailabilityBlockProps(period)}
                        style={{
                          gridColumn: columnIndex + 2,
                          gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                          marginTop: position.marginTop,
                          background: getCalendarUnavailabilityBackground(period.source, period.availableForSupervision),
                          ...blockStyle,
                        }}
                      >
                        {renderUnavailabilityLabel(period, blockStyle.height)}
                      </div>
                    );
                  });
              }
              if (hasAircraft) columnOffset++;

              if (hasInstructor && showUnavailableBlocks) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                getUnavailabilityPeriods(day)
                  .filter(
                    (period) =>
                      period.resourceId === selectedInstructorId &&
                      period.resourceType === 'instructor'
                  )
                  .forEach((period) => {
                    const position = getPeriodPosition(period.startTime, period.endTime, day);
                    if (!position) return;
                    const blockStyle = getUnavailabilityBlockStyle(position);
                    overlays.push(
                      <div
                        key={`week-unavailable-instructor-${dayIndex}-${period.id || period.reason}-${period.startTime.getTime()}-${period.endTime.getTime()}`}
                        {...getUnavailabilityBlockProps(period)}
                        style={{
                          gridColumn: columnIndex + 2,
                          gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                          marginTop: position.marginTop,
                          background: getCalendarUnavailabilityBackground(period.source, period.availableForSupervision),
                          ...blockStyle,
                        }}
                      >
                        {renderUnavailabilityLabel(period, blockStyle.height)}
                      </div>
                    );
                  });
              }

              return overlays;
            })}

            {/* Staff-only supervision layer for the selected instructor. */}
            {hasInstructor && weekDays.map((day, dayIndex) => {
              const columnIndex = dayIndex * columnsPerDay + (hasAircraft ? 1 : 0);
              return getSupervisionMarkerLayoutsForResource(selectedInstructorId, day)
                .map(layout => renderSupervisionCalendarBlock(
                  layout.item,
                  columnIndex,
                  selectedInstructorId,
                  `${dayIndex}-${selectedInstructorId}`,
                  layout.lane,
                ));
            })}

            {/* Render bookings as grid items */}
            {weekDays.map((day, dayIndex) => {
              const bookingElements: React.ReactNode[] = [];
              let columnOffset = 0;

              // Add aircraft bookings if selected
              if (hasAircraft) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                const aircraftBookings = getBookingsForResource(
                  selectedAircraftId,
                  'aircraft',
                  day
                );
                const lanes = getBookingLanesForDay(aircraftBookings, day);

                aircraftBookings.forEach((booking) => {
                  const position = getBookingPosition(booking, day);
                  if (!position) return;
                  const canMoveBooking = !position.clipped && canUseBookingActions(booking) && canDragOrResizeBooking(booking);
                  const isBeingDragged = draggedBooking?.id === booking.id || resizingBooking?.booking.id === booking.id;
                  const isBeingResized = resizingBooking?.booking.id === booking.id;
                  const bookingCardDensity = getBookingCardDensity(booking);
                  bookingElements.push(
                    <div
                      key={`${booking.id}-${dayIndex}-aircraft`}
                      data-booking-element
                      data-booking-id={booking.id}
                      {...getBookingActionProps(booking)}
                      data-calendar-cancelled-booking={isCancelledBooking(booking) || undefined}
                      data-calendar-compact-booking={!isKioskMode && isPhone && bookingCardDensity === 'name-only' ? true : undefined}
                      aria-current={booking.id === notificationFocusBookingId ? 'true' : undefined}
                      className={`${getBookingColorClasses(booking)} ${getBookingAttentionClasses(booking)} ${getNotificationFocusClasses(booking)} calendar-booking-card relative text-xs ${getBookingCardPadding(bookingCardDensity)} rounded-md shadow-sm overflow-hidden cursor-move transition-colors z-10 border-2 ${
                        isBeingDragged ? 'opacity-30 pointer-events-none' : ''
                      } ${isBeingResized ? 'pointer-events-none' : ''} group`}
                      style={{
                        gridColumn: columnIndex + 2,
                        gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                        marginTop: position.marginTop,
                        ...getBookingBlockStyle(position),
                        ...lanes.get(booking.id),
                        touchAction: 'manipulation',
                      }}
                    title={getBookingCardTitle(booking)}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        if (canMoveBooking) {
                          startBookingDragIntent(e, booking, 'aircraft');
                        }
                      }}
                      onPointerDown={(event) => {
                        if (canMoveBooking) handleTouchBookingPointerDown(event, booking, 'aircraft');
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingBookingDrag(null);
                        if (draggedBooking) {
                          setDraggedBooking(null);
                          setDraggedBookingOriginal(null);
                          setDragPreview(null);
                          return;
                        }
                        if (wasResizing || wasMovingBooking) {
                          return;
                        }

                        if (canUseBookingActions(booking)) {
                          openBookingActionMenu(booking, { x: e.clientX, y: e.clientY });
                        }
                      }}
                    >
                      {showSupervisionDetails
                        && booking.supervisionRequired
                        && booking.supervisionStatus === 'pending'
                        && canAssignManualSupervision(booking) && (
                        <span
                          draggable
                          role="button"
                          tabIndex={0}
                          onMouseDown={event => event.stopPropagation()}
                          onPointerDown={event => event.stopPropagation()}
                          onDragStart={event => handleSupervisionDragStart(event, booking)}
                          onDragEnd={() => setDraggedSupervisionBooking(null)}
                        onClick={event => {
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: event.clientX, y: event.clientY });
                        }}
                        onKeyDown={event => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: window.innerWidth / 2, y: window.innerHeight / 2 });
                        }}
                        className="absolute right-1 top-1 z-30 flex h-6 w-6 cursor-ew-resize items-center justify-center rounded-md border border-orange-500 bg-orange-50 text-orange-700 shadow-sm"
                          title="Drag this supervision requirement to an authorised senior instructor"
                          aria-label="Allocate a supervisor"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {canMoveBooking && (
                        <>
                          <div
                            className="calendar-resize-handle absolute top-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              startBookingDragIntent(e, booking, 'aircraft', 'top');
                            }}
                            onPointerDown={(event) => {
                              handleTouchBookingPointerDown(event, booking, 'aircraft', 'resize-top');
                            }}
                            title="Drag to change start time"
                          />
                          <div
                            className="calendar-resize-handle absolute bottom-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              startBookingDragIntent(e, booking, 'aircraft', 'bottom');
                            }}
                            onPointerDown={(event) => {
                              handleTouchBookingPointerDown(event, booking, 'aircraft', 'resize-bottom');
                            }}
                            title="Drag to change end time"
                          />
                        </>
                      )}
                      {renderBookingContent(booking, 'aircraft', bookingCardDensity)}
                    </div>
                  );
                });
                columnOffset++;
              }

              // Add instructor bookings if selected
              if (hasInstructor) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                const instructorBookings = getBookingsForResource(
                  selectedInstructorId,
                  'instructor',
                  day
                );
                const lanes = getBookingLanesForDay(instructorBookings, day);

                instructorBookings.forEach((booking) => {
                  const position = getBookingPosition(booking, day);
                  if (!position) return;
                  const canMoveBooking = !position.clipped && canUseBookingActions(booking) && canDragOrResizeBooking(booking);
                  const isBeingDragged = draggedBooking?.id === booking.id || resizingBooking?.booking.id === booking.id;
                  const isBeingResized = resizingBooking?.booking.id === booking.id;
                  const bookingCardDensity = getBookingCardDensity(booking);
                  bookingElements.push(
                    <div
                      key={`${booking.id}-${dayIndex}-instructor`}
                      data-booking-element
                      data-booking-id={booking.id}
                      {...getBookingActionProps(booking)}
                      data-calendar-cancelled-booking={isCancelledBooking(booking) || undefined}
                      data-calendar-compact-booking={!isKioskMode && isPhone && bookingCardDensity === 'name-only' ? true : undefined}
                      aria-current={booking.id === notificationFocusBookingId ? 'true' : undefined}
                      className={`${getBookingColorClasses(booking)} ${getBookingAttentionClasses(booking)} ${getNotificationFocusClasses(booking)} calendar-booking-card relative text-xs ${getBookingCardPadding(bookingCardDensity)} rounded-md shadow-sm overflow-hidden cursor-move transition-colors z-10 border-2 ${
                        isBeingDragged ? 'opacity-30 pointer-events-none' : ''
                      } ${isBeingResized ? 'pointer-events-none' : ''} group`}
                      style={{
                        gridColumn: columnIndex + 2,
                        gridRow: `${position.gridRowStart} / ${position.gridRowEnd}`,
                        marginTop: position.marginTop,
                        ...getBookingBlockStyle(position),
                        ...lanes.get(booking.id),
                        touchAction: 'manipulation',
                      }}
                      title={getBookingCardTitle(booking)}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        if (canMoveBooking) {
                          startBookingDragIntent(e, booking, 'instructor');
                        }
                      }}
                      onPointerDown={(event) => {
                        if (canMoveBooking) handleTouchBookingPointerDown(event, booking, 'instructor');
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingBookingDrag(null);
                        if (draggedBooking) {
                          setDraggedBooking(null);
                          setDraggedBookingOriginal(null);
                          setDragPreview(null);
                          return;
                        }
                        if (wasResizing || wasMovingBooking) {
                          return;
                        }

                        if (canUseBookingActions(booking)) {
                          openBookingActionMenu(booking, { x: e.clientX, y: e.clientY });
                        }
                      }}
                      onDragOver={(event) => {
                        if (draggedSupervisionBooking) {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = 'move';
                        }
                      }}
                      onDrop={(event) => handleSupervisionDrop(event, selectedInstructorId)}
                    >
                      {showSupervisionDetails
                        && booking.supervisionRequired
                        && booking.supervisionStatus === 'pending'
                        && canAssignManualSupervision(booking) && (
                        <span
                          draggable
                          role="button"
                          tabIndex={0}
                          onMouseDown={event => event.stopPropagation()}
                          onPointerDown={event => event.stopPropagation()}
                          onDragStart={event => handleSupervisionDragStart(event, booking)}
                          onDragEnd={() => setDraggedSupervisionBooking(null)}
                        onClick={event => {
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: event.clientX, y: event.clientY });
                        }}
                        onKeyDown={event => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          event.stopPropagation();
                          openBookingActionMenu(booking, { x: window.innerWidth / 2, y: window.innerHeight / 2 });
                        }}
                        className="absolute right-1 top-1 z-30 flex h-6 w-6 cursor-ew-resize items-center justify-center rounded-md border border-orange-500 bg-orange-50 text-orange-700 shadow-sm"
                          title="Drag this supervision requirement to an authorised senior instructor"
                          aria-label="Allocate a supervisor"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {canMoveBooking && (
                        <>
                          <div
                            className="calendar-resize-handle absolute top-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              startBookingDragIntent(e, booking, 'instructor', 'top');
                            }}
                            onPointerDown={(event) => {
                              handleTouchBookingPointerDown(event, booking, 'instructor', 'resize-top');
                            }}
                            title="Drag to change start time"
                          />
                          <div
                            className="calendar-resize-handle absolute bottom-0 left-0 right-0 h-4 cursor-ns-resize hover:bg-white hover:bg-opacity-30 z-20 pointer-events-auto md:h-2"
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              startBookingDragIntent(e, booking, 'instructor', 'bottom');
                            }}
                            onPointerDown={(event) => {
                              handleTouchBookingPointerDown(event, booking, 'instructor', 'resize-bottom');
                            }}
                            title="Drag to change end time"
                          />
                        </>
                      )}
                      {renderBookingContent(booking, 'instructor', bookingCardDensity)}
                    </div>
                  );
                });
              }

              return bookingElements;
            })}

            {/* Render drag preview */}
            {dragPreview && (draggedBooking || resizingBooking) && weekDays.map((day, dayIndex) => {
              const previewElements = [];
              let columnOffset = 0;
              const booking = draggedBooking || resizingBooking?.booking;

              // Check if preview is on this day
              if (!isSameDay(dragPreview.startTime, day)) {
                return null;
              }

              // Add aircraft preview if selected and matches
              if (hasAircraft && dragPreview.resourceType === 'aircraft' && dragPreview.resourceId === selectedAircraftId) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                const previewPosition = getBookingPosition({
                  ...booking!,
                  startTime: dragPreview.startTime,
                  endTime: dragPreview.endTime
                }, day);
                if (!previewPosition) return null;

                previewElements.push(
                  <div
                    key={`preview-${dayIndex}-aircraft`}
                    className="relative z-20 overflow-hidden rounded border-2 border-dashed border-blue-300 bg-blue-700 p-2 text-xs text-white opacity-90 shadow-lg"
                    style={{
                      gridColumn: columnIndex + 2,
                      gridRow: `${previewPosition.gridRowStart} / ${previewPosition.gridRowEnd}`,
                      marginTop: previewPosition.marginTop,
                      ...getBookingBlockStyle(previewPosition),
                      pointerEvents: 'none'
                    }}
                  >
                    <div className="font-medium text-xs truncate">Aircraft</div>
                    <div className="text-xs opacity-75 truncate">
                      {format(dragPreview.startTime, 'HH:mm')} - {format(dragPreview.endTime, 'HH:mm')}
                    </div>
                  </div>
                );
              }
              columnOffset = hasAircraft ? 1 : 0;

              // Add instructor preview if selected and matches
              if (hasInstructor && dragPreview.resourceType === 'instructor' && dragPreview.resourceId === selectedInstructorId) {
                const columnIndex = dayIndex * columnsPerDay + columnOffset;
                const previewPosition = getBookingPosition({
                  ...booking!,
                  startTime: dragPreview.startTime,
                  endTime: dragPreview.endTime
                }, day);
                if (!previewPosition) return null;

                previewElements.push(
                  <div
                    key={`preview-${dayIndex}-instructor`}
                    className="relative z-20 overflow-hidden rounded border-2 border-dashed border-blue-300 bg-blue-700 p-2 text-xs text-white opacity-90 shadow-lg"
                    style={{
                      gridColumn: columnIndex + 2,
                      gridRow: `${previewPosition.gridRowStart} / ${previewPosition.gridRowEnd}`,
                      marginTop: previewPosition.marginTop,
                      ...getBookingBlockStyle(previewPosition),
                      pointerEvents: 'none'
                    }}
                  >
                    <div className="font-medium text-xs truncate">Instructor</div>
                    <div className="text-xs opacity-75 truncate">
                      {format(dragPreview.startTime, 'HH:mm')} - {format(dragPreview.endTime, 'HH:mm')}
                    </div>
                  </div>
                );
              }

              return previewElements;
            })}
          </div>
        </div>
      </div>
    );
  };

  const listRangeButtonClassName = `rounded-lg border border-gray-300 bg-white py-2 font-bold text-gray-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-200 dark:hover:border-blue-500 dark:hover:bg-blue-950/40 ${isPhonePilotList ? 'min-w-0 whitespace-nowrap px-0.5 text-[clamp(0.625rem,3.15vw,0.75rem)]' : 'px-3 text-xs'}`;
  const listDateInputClassName = `min-h-10 rounded-lg border border-gray-300 bg-white py-2 font-medium text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900 ${isPhonePilotList ? 'w-full min-w-0 px-2 text-base' : 'px-3 text-sm'}`;

  const renderListView = () => (
    <div className="calendar-list-view border-t border-gray-200 bg-gray-50 dark:border-[#2c2f36] dark:bg-[#11141a]">
      <div className="border-b border-gray-200 bg-white px-3 py-4 dark:border-[#2c2f36] dark:bg-[#171a21] sm:px-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h3 className="text-base font-bold text-gray-950 dark:text-gray-100">Bookings by date range</h3>
            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
              {filteredListBookings.length} booking{filteredListBookings.length === 1 ? '' : 's'} {filteredListBookings.length === 1 ? 'matches' : 'match'} the selected range and filters.
            </p>
          </div>
          <div
            className={isPhonePilotList
              ? 'grid grid-cols-[minmax(0,0.75fr)_minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1.1fr)] gap-1'
              : 'flex flex-wrap gap-2'}
            role="group"
            aria-label="Date range shortcuts"
          >
            {[
              { label: 'Today', days: 1 },
              { label: 'Next 7 days', days: 7 },
              { label: 'Next 30 days', days: 30 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  const start = new Date();
                  setCalendarListRange(start, addDays(start, preset.days - 1));
                }}
                className={listRangeButtonClassName}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const today = new Date();
                setCalendarListRange(startOfMonth(today), endOfMonth(today));
              }}
              className={listRangeButtonClassName}
            >
              This month
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
          <div className={isPhonePilotList ? 'col-span-full grid grid-cols-2 gap-2' : 'contents'}>
            <label className="flex min-w-0 flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
              From
              <input
                type="date"
                value={listStartDate}
                max={listEndDate || undefined}
                onChange={(event) => updateListStartDate(event.target.value)}
                className={listDateInputClassName}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
              To
              <input
                type="date"
                value={listEndDate}
                min={listStartDate || undefined}
                onChange={(event) => updateListEndDate(event.target.value)}
                className={listDateInputClassName}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300 sm:col-span-2 lg:col-span-2 2xl:col-span-2">
            Search
            <span className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={listSearchQuery}
                onChange={(event) => setListSearchQuery(event.target.value)}
                placeholder="Name, aircraft, location, notes or booking ID"
                className="min-h-10 w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
              />
            </span>
          </label>
          {!isPhonePilotList && (
            <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
              Pilot / Student
              <SearchableSelect
                value={listPilotChoice}
                onChange={(event) => setListPilotFilter(event.target.value)}
                className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
              >
                <option value="">All pilots/students</option>
                {user && !pilotOptions.some((pilot) => pilot.id === user.id) && (
                  <option value={user.id}>{user.name || user.email || 'Logged in user'}</option>
                )}
                {pilotOptions.map((pilot) => (
                  <option key={pilot.id} value={pilot.id}>
                    {pilot.id === user?.id ? `${pilot.name} (me)` : pilot.name}
                  </option>
                ))}
              </SearchableSelect>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
            Instructor
            <SearchableSelect
              value={listInstructorChoice}
              onChange={(event) => setListInstructorFilter(event.target.value)}
              className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
            >
              <option value="">All instructors</option>
              {displayInstructors.map((instructor) => (
                <option key={instructor.id} value={instructor.id}>{instructor.name}</option>
              ))}
            </SearchableSelect>
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
            Aircraft / Resource
            <SearchableSelect
              value={listResourceChoice}
              onChange={(event) => setListResourceFilter(event.target.value)}
              className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
            >
              <option value="">All resources</option>
              <option value="ground">Ground sessions</option>
              {aircraftForLookup
                .filter((item) => !item.isArchived)
                .sort((left, right) => left.registration.localeCompare(right.registration))
                .map((item) => (
                  <option key={item.id} value={item.id}>{item.registration}</option>
                ))}
            </SearchableSelect>
          </label>
          {!isPhonePilotList && (
            <>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                Booking type
                <SearchableSelect
                  value={listBookingTypeFilter}
                  onChange={(event) => setListBookingTypeFilter(event.target.value as CalendarListBookingType)}
                  className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
                >
                  <option value="all">All booking types</option>
                  <option value="flight">Flights</option>
                  <option value="ground">Ground sessions</option>
                  <option value="guest">Guest / casual</option>
                </SearchableSelect>
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                Status
                <SearchableSelect
                  value={listStatusFilter}
                  onChange={(event) => setListStatusFilter(event.target.value as CalendarListStatus)}
                  className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
                >
                  <option value="all">All statuses</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="pending_approval">{isKioskMode ? 'Pending' : 'Pending approval'}</option>
                  {showSupervisionDetails && <option value="pending_supervision">Needs supervision</option>}
                  <option value="waitlist">Waitlist</option>
                  <option value="logged">Logged</option>
                  <option value="not_logged">Not logged</option>
                  <option value="completed">Completed</option>
                  <option value="no-show">No-show</option>
                  <option value="cancelled">Cancelled</option>
                </SearchableSelect>
              </label>
            </>
          )}
          <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
            Order
            <SearchableSelect
              value={listSort}
              onChange={(event) => setListSort(event.target.value as CalendarListSort)}
              className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-900"
            >
              <option value="ascending">Earliest first</option>
              <option value="descending">Latest first</option>
            </SearchableSelect>
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={clearCalendarListFilters}
              className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold text-gray-700 transition-colors hover:bg-gray-100 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-200 dark:hover:bg-[#262b33]"
            >
              Clear filters
            </button>
          </div>
        </div>

        {!listDateRangeValid && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            Choose a valid From and To date before viewing bookings.
          </p>
        )}
      </div>

      <div className="divide-y divide-gray-200 bg-white dark:divide-[#2c2f36] dark:bg-[#171a21]">
        {filteredListBookings.map((booking) => {
          const isPast = isPastBooking(booking);
          const isLogged = isBookingFlightLogged(booking);
          const isCancelled = isCancelledBooking(booking);
          const instructorName = getInstructorName(booking);
          const notes = canSeePrivateBookingDetails(booking) ? truncateNotes(booking.notes, 96) : '';
          let statusLabel = booking.status.replaceAll('_', ' ');
          if (isCancelled) statusLabel = 'Cancelled';
          else if (booking.hasConflict) statusLabel = 'Waitlist';
          else if (isKioskMode && (booking.status === 'pending_approval' || booking.status === 'pending_supervision')) statusLabel = 'Pending';
          else if (booking.status === 'pending_supervision') statusLabel = 'Needs supervision';
          else if (isLogged) statusLabel = 'Logged';
          else if (isPast && booking.status === 'confirmed') statusLabel = 'Unlogged';

          return (
            <div
              key={booking.id}
              className="calendar-list-booking grid grid-cols-1 gap-3 px-4 py-3 text-sm transition-colors hover:bg-gray-50 dark:hover:bg-[#11141a] md:grid-cols-[9rem_minmax(0,1fr)_auto] md:items-center sm:px-5"
            >
              <div>
                <div className="font-bold text-gray-950 dark:text-gray-100">{format(new Date(booking.startTime), 'EEE, dd MMM yyyy')}</div>
                <div className="text-xs font-medium text-gray-500 dark:text-gray-400">{formatBookingTimeRange(booking)}</div>
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {renderHirerName(booking, 'font-bold text-gray-950 dark:text-gray-100')}
                  {booking.isGuestBooking && (
                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-200">Guest</span>
                  )}
                  <span className="text-gray-300 dark:text-gray-600">|</span>
                  <span className="font-medium text-gray-700 dark:text-gray-200">{getAircraftName(booking)}</span>
                  {instructorName && (
                    <>
                      <span className="text-gray-300 dark:text-gray-600">|</span>
                      <span className="text-gray-600 dark:text-gray-300">{instructorName}</span>
                    </>
                  )}
                  {booking.location && (
                    <>
                      <span className="text-gray-300 dark:text-gray-600">|</span>
                      <span className="text-gray-500 dark:text-gray-400">{booking.location}</span>
                    </>
                  )}
                </div>
                {notes && <div className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">{notes}</div>}
              </div>

              <div className="flex flex-wrap items-center gap-2 md:justify-end">
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  isCancelled
                    ? 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                    : booking.hasConflict
                      ? 'bg-red-100 text-red-700'
                      : booking.status === 'pending_approval' || (booking.status === 'pending_supervision' && isKioskMode)
                      ? 'bg-amber-100 text-amber-700'
                      : booking.status === 'pending_supervision' && showSupervisionDetails
                        ? 'bg-orange-100 text-orange-700'
                      : isLogged
                          ? 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-200'
                          : isPast
                            ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200'
                            : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-200'
                }`}>
                  {statusLabel}
                </span>
                <button
                  type="button"
                  onClick={() => showListBookingOnCalendar(booking)}
                  className="rounded-md border border-blue-200 bg-white px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-[#11141a] dark:text-blue-200 dark:hover:bg-blue-950/40"
                >
                  View day
                </button>
                {canViewLoggedBooking(booking) && (
                  <button
                    type="button"
                    onClick={() => setViewedBooking(booking)}
                    className="rounded-md border border-blue-200 bg-white px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-[#11141a] dark:text-blue-200 dark:hover:bg-blue-950/40"
                  >
                    View booking
                  </button>
                )}
                {canUseBookingActions(booking) && (
                  <button
                    type="button"
                    onClick={(event) => {
                      openBookingActionMenu(booking, { x: event.clientX, y: event.clientY });
                    }}
                    className="rounded-md border border-gray-300 px-2.5 py-1 text-xs font-bold text-gray-700 hover:bg-gray-100 dark:border-[#363b45] dark:text-gray-200 dark:hover:bg-[#262b33]"
                  >
                    Actions
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {filteredListBookings.length === 0 && (
          <div className="px-4 py-10 text-center">
            <Plane className="mx-auto h-8 w-8 text-gray-300 dark:text-gray-600" />
            <h3 className="mt-2 text-sm font-bold text-gray-900 dark:text-gray-100">No bookings found</h3>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {listDateRangeValid ? 'Try a wider date range or clear one of the filters.' : 'Choose a valid date range.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );

  const getDateRangeText = () => {
    if (viewMode === 'list') {
      const start = parseCalendarDateParam(listStartDate);
      const end = parseCalendarDateParam(listEndDate);
      if (!start || !end) return 'Choose booking date range';
      if (isSameDay(start, end)) return format(start, 'EEEE, MMMM d, yyyy');
      return start.getFullYear() === end.getFullYear()
        ? `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`
        : `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
    }
    if (viewMode === 'day') {
      return format(currentDate, fitsTimeline ? 'EEE d MMM yyyy' : 'EEEE, MMMM d, yyyy');
    } else if (viewMode === 'week') {
      const weekDays = getWeekDays();
      const start = weekDays[0];
      const end = weekDays[weekDays.length - 1];
      if (fitsTimeline) return `${format(start, 'd MMM')} – ${format(end, 'd MMM')}`;
      return `${format(start, 'MMM d')} - ${format(end, 'MMM d, yyyy')}`;
    }
    return format(currentDate, 'MMMM yyyy');
  };

  const renderDatePicker = () => {
    const weekStartsOn = calendarSettings?.week_starts_on === 'sunday' ? 0 : 1;
    const monthStart = startOfMonth(datePickerMonth);
    const monthEnd = endOfMonth(datePickerMonth);
    const calendarStart = startOfWeek(monthStart, { weekStartsOn });
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn });
    const pickerDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd });
    const weekdayLabels = Array.from({ length: 7 }, (_, index) =>
      format(addDays(calendarStart, index), 'EEE')
    );
    const selectedPickerDate = viewMode === 'list'
      ? parseCalendarDateParam(listStartDate)
      : currentDate;

    return (
      <div
        ref={datePickerRef}
        className="absolute left-1/2 top-full z-50 mt-3 w-[min(22rem,calc(var(--portal-viewport-width)-2rem))] -translate-x-1/2 rounded-2xl border border-gray-200 bg-white p-4 text-left shadow-2xl dark:border-[#363b45] dark:bg-[#171a21]"
        role="dialog"
        aria-modal="false"
        aria-label="Choose calendar date"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDatePickerMonth((date) => subMonths(date, 1))}
            className="rounded-full p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="text-center">
            <p className="text-base font-bold text-gray-950 dark:text-gray-100">
              {format(datePickerMonth, 'MMMM yyyy')}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {viewMode === 'list' ? 'Choose the range start date' : 'Choose a day to jump to'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDatePickerMonth((date) => addMonths(date, 1))}
            className="rounded-full p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {weekdayLabels.map((label) => (
            <div key={label} className="py-1 text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {label}
            </div>
          ))}
          {pickerDays.map((day) => {
            const isSelected = Boolean(selectedPickerDate && isSameDay(day, selectedPickerDate));
            const isOutsideMonth = day.getMonth() !== datePickerMonth.getMonth();
            const isCurrentDay = isToday(day);

            if (isPhone && viewMode === 'day' && isOutsideMonth) return <span key={day.toISOString()} aria-hidden="true" />;
            return (
              <button
                key={day.toISOString()}
                type="button"
                onClick={() => {
                  if (viewMode === 'list') {
                    const currentStart = parseCalendarDateParam(listStartDate);
                    const currentEnd = parseCalendarDateParam(listEndDate);
                    const rangeLength = currentStart && currentEnd
                      ? Math.max(1, differenceInCalendarDays(currentEnd, currentStart) + 1)
                      : 30;
                    setCalendarListRange(day, addDays(day, rangeLength - 1));
                  } else if (isPhone && viewMode === 'day') {
                    selectMobileCalendarDate(day);
                  } else {
                    setCurrentDate(day);
                  }
                  setShowDatePicker(false);
                }}
                className={`flex h-10 items-center justify-center rounded-xl text-sm font-semibold transition-colors ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-sm'
                    : isCurrentDay
                      ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-200 dark:ring-blue-800'
                      : isOutsideMonth
                        ? 'text-gray-300 hover:bg-gray-50 hover:text-gray-500 dark:text-gray-600 dark:hover:bg-[#11141a] dark:hover:text-gray-300'
                        : 'text-gray-800 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-[#262b33]'
                }`}
              >
                {format(day, 'd')}
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex justify-between gap-2 border-t border-gray-100 pt-3 dark:border-[#2c2f36]">
          <button
            type="button"
            onClick={() => goToToday()}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 dark:border-[#363b45] dark:text-gray-100 dark:hover:bg-[#262b33]"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setShowDatePicker(false)}
            className="rounded-lg px-3 py-2 text-sm font-semibold text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
          >
            Close
          </button>
        </div>
      </div>
    );
  };

  const handleNextAvailableSlotSelected = (slot: NextAvailableSlot) => {
    const start = new Date(slot.slot_start);
    const end = new Date(slot.slot_end);
    onNewBookingWithTime?.(
      start,
      format(start, 'HH:mm'),
      format(end, 'HH:mm'),
      slot.aircraft_id,
      'aircraft',
      {
        aircraftId: slot.aircraft_id,
        instructorId: slot.instructor_id,
        location: slot.location_name,
        locationId: slot.location_id,
      }
    );
    setCurrentDate(start);
    setShowNextAvailableSlot(false);
  };

  const handleCalendarRefresh = async () => {
    await Promise.all([
      refreshCalendarBookings(),
      refetchAvailability(),
      refreshAircraftDowntime(),
      refetchAircraft(),
      refetchCalendarSettings(),
      ...(!isKioskMode ? [refetchUserPreferences(true)] : []),
    ]);
    retrySavingFilters();
  };

  const renderCalendarDisplayControls = () => (
    <div className="calendar-display-controls flex items-start justify-end gap-2">
      {viewMode !== 'list' && <div className="min-w-0 flex-1">{renderFilterControls()}</div>}
      {(!isPhone || isFullscreen) && <button
        ref={fullscreenTrigger}
        type="button"
        onClick={() => void toggleCalendarFullscreen()}
        aria-label={isFullscreen ? 'Exit full screen' : 'Full screen calendar'}
        aria-pressed={isFullscreen}
        title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen calendar'}
        className="inline-flex min-h-14 shrink-0 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100"
      >
        {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
        <span className="hidden sm:inline">{isFullscreen ? 'Exit full screen' : 'Full screen'}</span>
      </button>}
    </div>
  );

  const renderStandardControls = () => (
    <div className="space-y-2 sm:space-y-3">
      <MobileCalendarNavigation date={currentDate} weekStartsOn={calendarSettings?.week_starts_on === 'sunday' ? 0 : 1} monthOnly={viewMode === 'day'}
        onDate={selectMobileCalendarDate}
        onChooseDate={() => { setDatePickerMonth(currentDate); setShowDatePicker(value => !value); }}
        onNewBooking={() => onNewBooking(currentDate)} onFindSlot={() => setShowNextAvailableSlot(true)} />
      <div className="relative md:hidden">{showDatePicker && isPhone && renderDatePicker()}</div>
      <div className="md:hidden">{renderViewModeGroup()}</div>
      <div className="portal-calendar-toolbar-frame hidden md:block">
        <div className="portal-calendar-toolbar grid min-w-0 items-center gap-x-3 gap-y-2">
          <div className="portal-calendar-actions flex min-w-0 flex-wrap items-center gap-2">
            <button
              onClick={() => onNewBooking(currentDate)}
              aria-label="New Booking"
              className="inline-flex min-h-10 w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-600 px-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 sm:w-auto sm:gap-2 sm:px-4"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">New Booking</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNextAvailableSlot(true)}
              aria-label="Find next slot"
              className="inline-flex min-h-10 w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-blue-200 bg-white px-3 text-sm font-bold text-blue-700 shadow-sm transition-colors hover:bg-blue-50 dark:border-blue-800 dark:bg-[#171a21] dark:text-blue-200 dark:hover:bg-blue-950/40 sm:w-auto"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">Find next slot</span>
            </button>
          </div>

          <div className="portal-calendar-date flex min-w-0 items-center justify-center gap-2">
            <button
              onClick={() => navigateDate('prev')}
              className="rounded-full p-2 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
              aria-label="Previous date range"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="relative min-w-0 flex-1 max-w-xl">
              <button
                type="button"
                onClick={() => setShowDatePicker((value) => !value)}
                className="flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 text-center text-sm font-bold text-gray-900 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100 dark:hover:bg-[#262b33] sm:min-h-12 sm:text-base"
                aria-expanded={showDatePicker}
                aria-haspopup="dialog"
                title="Choose date"
              >
                <CalendarDays className="h-4 w-4 flex-shrink-0 text-blue-500" />
                <span className="truncate">{getDateRangeText()}</span>
              </button>
              {showDatePicker && !isPhone && renderDatePicker()}
            </div>
            <button
              onClick={() => navigateDate('next')}
              className="rounded-full p-2 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
              aria-label="Next date range"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="portal-calendar-views flex min-w-0 justify-end">
            {renderViewModeGroup()}
          </div>
        </div>
      </div>

      {renderCalendarDisplayControls()}
    </div>
  );

  const renderKioskControls = () => (
    <div className="kiosk-calendar-controls space-y-3">
      <div className="kiosk-calendar-toolbar grid items-center gap-x-4 gap-y-2">
        <div className="kiosk-calendar-actions flex justify-start">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onNewBooking(currentDate)}
              aria-label="New Booking"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-blue-600 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">New Booking</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNextAvailableSlot(true)}
              aria-label="Find next slot"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-blue-200 bg-white px-4 text-sm font-bold text-blue-700 shadow-sm hover:bg-blue-50 dark:border-blue-800 dark:bg-[#171a21] dark:text-blue-200"
            >
              <Search className="h-4 w-4" />
              <span>Find next slot</span>
            </button>
          </div>
        </div>

        <div className="kiosk-calendar-date flex min-w-0 items-center justify-center gap-2">
          <button
            onClick={() => navigateDate('prev')}
            className="rounded-full p-3 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
            aria-label="Previous date range"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <div className="relative min-w-0 flex-1 max-w-2xl">
            <button
              type="button"
              onClick={() => setShowDatePicker((value) => !value)}
              className="kiosk-calendar-date-button flex min-h-12 w-full min-w-0 items-center justify-center gap-3 rounded-2xl border border-gray-200 bg-white px-5 text-center text-xl font-bold text-gray-900 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100 dark:hover:bg-[#262b33] xl:min-h-14 xl:text-2xl"
              aria-expanded={showDatePicker}
              aria-haspopup="dialog"
              title="Choose date"
            >
              <CalendarDays className="h-6 w-6 flex-shrink-0 text-blue-500" />
              <span className="truncate">{getDateRangeText()}</span>
            </button>
            {showDatePicker && renderDatePicker()}
          </div>
          <button
            onClick={() => navigateDate('next')}
            className="rounded-full p-3 text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-[#262b33] dark:hover:text-white"
            aria-label="Next date range"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </div>

        <div className="kiosk-calendar-views flex min-w-0 justify-end">
          {renderViewModeGroup()}
        </div>
      </div>

      {renderCalendarDisplayControls()}
    </div>
  );

  const renderCalendarColourLegend = () => (
    <div
      className={`shrink-0 border-t border-gray-200 bg-gray-50 dark:border-[#2c2f36] dark:bg-[#11141a] ${isKioskMode ? 'px-4 py-2.5' : 'px-3 py-2.5 sm:px-6'}`}
      role="note"
      aria-label="Calendar colour legend"
    >
      <div className="flex flex-nowrap items-center gap-x-4 overflow-x-auto pb-1 text-[11px] font-semibold text-gray-600 dark:text-gray-300 sm:flex-wrap sm:gap-y-2 sm:overflow-visible sm:pb-0 sm:text-xs">
        <span className="font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">Booking colours</span>
        {CALENDAR_BOOKING_LEGEND
          .filter(item => item.label !== 'Needs supervision')
          .map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className={`h-3.5 w-3.5 shrink-0 rounded border-2 ${item.classes}`} aria-hidden="true" />
            {isKioskMode && item.label === 'Pending approval' ? 'Pending' : item.label}
          </span>
        ))}
        {showSupervisionDetails && (
          <>
            <span className="hidden h-4 w-px bg-gray-300 dark:bg-gray-600 sm:block" aria-hidden="true" />
            <span className="font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">Supervision</span>
            {CALENDAR_SUPERVISION_LEGEND.map(item => (
              <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded border-2 ${item.classes}`}
                  style={item.pattern === 'diagonal' ? {
                    backgroundImage: 'repeating-linear-gradient(135deg, rgba(249,115,22,0.24) 0 3px, transparent 3px 7px)',
                  } : undefined}
                  aria-hidden="true"
                />
                {item.label}
              </span>
            ))}
          </>
        )}
        <span className="hidden h-4 w-px bg-gray-300 dark:bg-gray-600 sm:block" aria-hidden="true" />
        <span className="font-extrabold uppercase tracking-wide text-gray-500 dark:text-gray-400">Calendar shading</span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="h-3.5 w-3.5 shrink-0 rounded border border-violet-500" style={{ background: getCalendarUnavailabilityBackground('aircraft-downtime') }} aria-hidden="true" />
          Aircraft downtime
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="calendar-downtime-legend-swatch h-3.5 w-3.5 shrink-0 rounded border border-orange-500" aria-hidden="true" />
          Off duty
        </span>
        <span className="inline-flex items-center gap-1.5" title={isKioskMode ? 'Booking with a Busy instructor requires confirmation.' : 'Booking with a Busy instructor requires confirmation. They can still supervise within their normal limits.'}>
          <span className="h-3.5 w-3.5 shrink-0 rounded border border-cyan-600" style={{ background: getCalendarUnavailabilityBackground('absence', true) }} aria-hidden="true" />
          {isKioskMode ? 'Busy' : 'Busy · can supervise'}
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="calendar-unavailable-legend-swatch h-3.5 w-3.5 shrink-0 rounded border border-gray-500" aria-hidden="true" />
          Rostered unavailable
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="calendar-daylight-legend-swatch h-3.5 w-3.5 shrink-0 rounded border border-slate-500" aria-hidden="true" />
          Non-daylight (when enabled)
        </span>
      </div>
    </div>
  );

  return (
    <div data-calendar-layout data-calendar-density={isCompactCalendar ? 'compact' : undefined} data-calendar-spacing={isTimelineView ? filters.timeSpacing : undefined} data-calendar-fullscreen={isFullscreen ? 'true' : undefined} className={isKioskMode ? 'kiosk-calendar-layout flex min-h-0 select-none flex-col overflow-visible bg-white dark:bg-[#0f1117]' : 'portal-calendar-layout select-none overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-[#2c2f36] dark:bg-[#171a21]'}>
      <div className={isKioskMode ? 'relative z-10 shrink-0 border-b border-gray-200 bg-white px-4 py-2.5 dark:border-[#2c2f36] dark:bg-[#0f1117]' : 'border-b border-gray-200 bg-white p-3 dark:border-[#2c2f36] dark:bg-[#171a21] sm:p-4 md:px-3 md:py-2.5'}>
        {isKioskMode && !isPhone ? renderKioskControls() : renderStandardControls()}
      </div>

      {renderFloatingResourceHeader()}
      {bookingsError && (
        <p role="alert" className="bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          Latest bookings could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void refreshCalendarBookings()}>Retry</button>
        </p>
      )}
      {viewMode !== 'list' && aircraftDowntimeError && (
        <p role="status" className="bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          Aircraft downtime could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void refreshAircraftDowntime()}>Retry</button>
        </p>
      )}

      {initialCalendarLoading && !calendarLoaded.current ? (
        <PortalSectionLoader message={isKioskMode ? 'Loading kiosk calendar' : 'Loading the calendar'} />
      ) : <div className={isKioskMode ? 'kiosk-calendar-content' : undefined}>
        {viewMode === 'day' && renderDayView()}
        {viewMode === 'week' && renderWeekView()}
        {viewMode === 'list' && renderListView()}
        {viewMode === 'month' && (
        <MonthView
          currentDate={currentDate}
          bookings={bookings}
          aircraft={displayAircraft}
          aircraftDowntime={aircraftDowntime}
          instructors={displayInstructors}
          defaultAircraftId={preferredAircraftId}
          resourcePreference={filtersReady ? {
            type: filters.monthResourceType,
            id: filters.monthResourceId,
            onChange: (type, id) => {
              setFilter('monthResourceType', type);
              setFilter('monthResourceId', id);
            },
          } : undefined}
          onDayClick={(date) => {
            setCurrentDate(date);
            handleViewModeChange('day', date);
          }}
          weekStartsOn={calendarSettings?.week_starts_on === 'sunday' ? 0 : 1}
          showWeekends={calendarSettings?.show_weekends ?? true}
          startHour={calendarStartHour}
          endHour={calendarEndHour}
          passesBookingFilters={passesCalendarFilters}
          getUnavailablePeriods={(resource, day) => isResourceUnavailableAllDay(resource, day)
            ? [calendarDayWindow(day, calendarStartHour, calendarEndHour)]
            : getUnavailabilityPeriods(day).filter(period =>
              period.resourceType === resource.type && period.resourceId === resource.id && !isBusyPeriod(period),
            )}
          getBookingColorClasses={booking => `${getBookingColorClasses(booking)} ${getBookingAttentionClasses(booking)}`}
          renderBookingSummary={isKioskMode ? renderKioskBookingSummary : undefined}
        />
        )}
      </div>}

      {fitsTimeline ? (
        <details className="shrink-0 border-t border-gray-200 bg-gray-50 dark:border-[#2c2f36] dark:bg-[#11141a]">
          <summary className="cursor-pointer px-2 py-1 text-xs font-semibold text-gray-600 dark:text-gray-300">Calendar colour legend</summary>
          {renderCalendarColourLegend()}
        </details>
      ) : renderCalendarColourLegend()}

      {(actionMenuBooking || bookingMenuLoading) && (
        <div
          className="fixed inset-0 z-40"
          onPointerDown={(e) => {
            e.stopPropagation();
            bookingMenuOpenTokenRef.current += 1;
            setActionMenuBooking(null);
            setBookingMenuLoading(null);
          }}
          onClick={(e) => e.stopPropagation()}
        />
      )}

      {bookingMenuLoading && !actionMenuBooking && (
        <div
          className="booking-menu-loading fixed z-50 min-w-[210px] rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-700 shadow-xl dark:border-[#363b45] dark:bg-[#171a21] dark:text-gray-100"
          style={{
            left: Math.min(Math.max(bookingMenuLoading.x / bookingMenuScale, 8), Math.max(8, window.innerWidth / bookingMenuScale - 230)),
            top: Math.min(Math.max(bookingMenuLoading.y / bookingMenuScale, 8), Math.max(8, window.innerHeight / bookingMenuScale - 72)),
          }}
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            <span>Loading booking...</span>
          </div>
        </div>
      )}

      {actionMenuBooking && (
        <BookingActionMenu
          booking={actionMenuBooking}
          allowAddToCalendar={false}
          bookingSummary={isKioskMode ? getBookingCardTitle(actionMenuBooking) : undefined}
          calendarAircraftLabel={(() => {
            const calendarAircraft = aircraft.find(item => item.id === actionMenuBooking.aircraftId);
            return isPrivateAircraft(actionMenuBooking.aircraftId) ? getAircraftName(actionMenuBooking) : calendarAircraft ? [calendarAircraft.registration, calendarAircraft.make, calendarAircraft.model].filter(Boolean).join(' ') : undefined;
          })()}
          position={actionMenuPosition}
          canDelete={canUseBookingActions(actionMenuBooking)}
          canEdit={canUseBookingActions(actionMenuBooking) && (isStaffCalendarUser || !actionMenuBooking.externalInstructorName)}
          onViewBooking={canViewLoggedBooking(actionMenuBooking)
            ? () => setViewedBooking(actionMenuBooking)
            : undefined}
          canLogFlight={canUseBookingActions(actionMenuBooking)}
          onAcceptSupervision={showSupervisionDetails && canAcceptManualSupervision(actionMenuBooking)
            ? async () => {
                try {
                  const result = await acceptManualSupervision(actionMenuBooking);
                  toast.success(`${result.supervisingInstructorName} is now confirmed as the supervisor`);
                  bookingMenuOpenTokenRef.current += 1;
                  setActionMenuBooking(null);
                  setBookingMenuLoading(null);
                } catch (error) {
                  toast.error(error instanceof Error
                    ? error.message
                    : 'The supervision commitment could not be saved.');
                }
              }
            : undefined}
          acceptingSupervision={acceptingBookingId === actionMenuBooking.id}
          onAcknowledgeSupervision={showSupervisionDetails && canAcknowledgeManualSupervision(actionMenuBooking)
            ? async () => {
                try {
                  await acknowledgeManualSupervision(actionMenuBooking);
                  toast.success('Supervision assignment acknowledged');
                  bookingMenuOpenTokenRef.current += 1;
                  setActionMenuBooking(null);
                  setBookingMenuLoading(null);
                } catch (error) {
                  toast.error(error instanceof Error
                    ? error.message
                    : 'The supervision acknowledgement could not be saved.');
                }
              }
            : undefined}
          acknowledgingSupervision={acknowledgingBookingId === actionMenuBooking.id}
          onAssignSupervisor={showSupervisionDetails && canAssignManualSupervision(actionMenuBooking)
            ? async (supervisorId, availabilityReason) => {
                try {
                  const result = await assignManualSupervision(actionMenuBooking, supervisorId, availabilityReason);
                  toast.success(`${result.supervisingInstructorName} has been allocated and notified`);
                  bookingMenuOpenTokenRef.current += 1;
                  setActionMenuBooking(null);
                  setBookingMenuLoading(null);
                } catch (error) {
                  toast.error(error instanceof Error
                    ? error.message
                    : 'The supervisor could not be allocated.');
                  throw error;
                }
              }
            : undefined}
          supervisorOptions={showSupervisionDetails ? getAssignableSupervisors(actionMenuBooking) : undefined}
          assigningSupervisor={assigningBookingId === actionMenuBooking.id}
          currentSupervisorName={getSupervisingInstructorName(actionMenuBooking)}
          onEdit={() => {
            if (isBookingFlightLogged(actionMenuBooking)) {
              toast.error('Delete the flight log before editing this booking');
              return;
            }
            if (onEditBooking) {
              const bookingToEdit = actionMenuBooking;
              const bookingDate = format(new Date(bookingToEdit.startTime), 'yyyy-MM-dd');
              setCurrentDate(new Date(`${bookingDate}T12:00:00`));
              setActionMenuBooking(null);
              if (bookingToEdit.paymentType === 'Scholarship') {
                setScholarshipEdit({ bookingId: bookingToEdit.id, cancel: false });
                return;
              }
              window.setTimeout(() => onEditBooking(bookingToEdit), 0);
            }
          }}
          onLogFlight={() => {
            if (actionMenuBooking.bookingKind === 'ground') {
              setFlightLogBooking(actionMenuBooking);
              setShowGroundSessionLogModal(true);
              return;
            }
            openCreateFlightLog(actionMenuBooking);
          }}
          onEditFlightLog={() => {
            if (actionMenuBooking.bookingKind === 'ground') {
              setFlightLogBooking(actionMenuBooking);
              setShowGroundSessionLogModal(true);
              return;
            }
            setFlightLogBooking(actionMenuBooking);
            setFlightLogMode('edit');
            setShowFlightLogModal(true);
          }}
          onDeleteFlightLog={() => {
            if (actionMenuBooking.bookingKind === 'ground') {
              void handleDeleteBookingGroundSessionLog(actionMenuBooking);
              return;
            }
            void handleDeleteBookingFlightLog(actionMenuBooking);
          }}
          onDelete={() => {
            if (isBookingFlightLogged(actionMenuBooking)) {
              toast.error('Delete the flight log before deleting this booking');
              return;
            }
            if (onDeleteBooking) {
              const bookingToDelete = actionMenuBooking;
              setActionMenuBooking(null);
              setCancellationBooking(bookingToDelete);
            }
          }}
          onRestore={
            onRestoreBooking && (isStaffCalendarUser || !actionMenuBooking.externalInstructorName) && (actionMenuBooking.status === 'cancelled' || actionMenuBooking.deletedAt)
              ? () => {
                  const bookingToRestore = actionMenuBooking;
                  void Promise.resolve(onRestoreBooking(bookingToRestore.id))
                    .then(() => {
                      setActionMenuBooking(null);
                    })
                    .catch((error) => {
                      if (!(error instanceof BusyBookingCancelled)) console.error('Error reinstating booking from action menu:', error);
                    });
                }
              : undefined
          }
          onViewHirerProfile={!isKioskMode && canUseBookingActions(actionMenuBooking) && !actionMenuBooking.isGuestBooking && (actionMenuBooking.studentId || actionMenuBooking.pilotId)
            ? () => {
                const hirerId = actionMenuBooking.studentId || actionMenuBooking.pilotId;
                if (!hirerId) return;
                setActionMenuBooking(null);
                navigate(`/students/${hirerId}`);
              }
            : undefined}
          onConvertGuestToMember={!isKioskMode && isStaffCalendarUser && actionMenuBooking.isGuestBooking
            ? () => {
                const bookingToConvert = actionMenuBooking;
                setActionMenuBooking(null);
                setGuestPromotionBooking(bookingToConvert);
              }
            : undefined}
          onApprove={
            onApproveBooking && canApproveCalendarBooking(actionMenuBooking)
              ? () => void Promise.resolve(onApproveBooking(actionMenuBooking.id)).catch(error => {
                  if (!(error instanceof BusyBookingCancelled)) console.error('Error approving booking from action menu:', error);
                })
              : undefined
          }
          isFlightLogged={isBookingFlightLogged(actionMenuBooking)}
          canApprove={canApproveCalendarBooking(actionMenuBooking)}
          onClose={() => {
            bookingMenuOpenTokenRef.current += 1;
            setActionMenuBooking(null);
            setBookingMenuLoading(null);
          }}
        />
      )}

      {viewedBooking && canViewLoggedBooking(viewedBooking) && (
        <LoggedBookingDetailsDialog
          booking={viewedBooking}
          hirerName={getHirerName(viewedBooking)}
          instructorName={getInstructorName(viewedBooking)}
          aircraftName={viewedBooking.bookingKind !== 'ground' && viewedBooking.aircraftId ? getAircraftName(viewedBooking) : undefined}
          supervisorName={getSupervisingInstructorName(viewedBooking)}
          onClose={() => setViewedBooking(null)}
        />
      )}

      {supervisionActionBooking && (() => {
        const coverage = getSupervisionCoverageWindow(supervisionActionBooking);
        const calendarAircraft = aircraft.find(item => item.id === supervisionActionBooking.aircraftId);
        const aircraftLabel = calendarAircraft
          ? [calendarAircraft.registration, calendarAircraft.make, calendarAircraft.model].filter(Boolean).join(' ')
          : undefined;
        return (
          <SupervisionActionModal
            booking={supervisionActionBooking}
            instructorName={getInstructorName(supervisionActionBooking) || 'Instructor'}
            supervisorName={getSupervisingInstructorName(supervisionActionBooking)}
            coverageStart={coverage.startTime}
            coverageEnd={coverage.endTime}
            aircraftLabel={aircraftLabel}
            canAcknowledge={canAcknowledgeManualSupervision(supervisionActionBooking)}
            acknowledging={acknowledgingBookingId === supervisionActionBooking.id}
            onAcknowledge={async () => {
              try {
                await acknowledgeManualSupervision(supervisionActionBooking);
                toast.success('Supervision assignment acknowledged');
                setSupervisionActionBooking(null);
              } catch (error) {
                toast.error(error instanceof Error
                  ? error.message
                  : 'The supervision acknowledgement could not be saved.');
              }
            }}
            canReallocate={canAssignManualSupervision(supervisionActionBooking)}
            supervisors={getAssignableSupervisors(supervisionActionBooking)}
            assigning={assigningBookingId === supervisionActionBooking.id}
            onAssign={async (supervisorId, availabilityReason) => {
              try {
                const result = await assignManualSupervision(supervisionActionBooking, supervisorId, availabilityReason);
                toast.success(`${result.supervisingInstructorName} has been allocated and notified`);
                setSupervisionActionBooking(null);
              } catch (error) {
                toast.error(error instanceof Error
                  ? error.message
                  : 'The supervisor could not be reallocated.');
                throw error;
              }
            }}
            onClose={() => setSupervisionActionBooking(null)}
          />
        );
      })()}

      {pendingSupervisionReassignment && (
        <SupervisionReassignmentModal
          booking={pendingSupervisionReassignment.booking}
          currentSupervisorName={getSupervisingInstructorName(pendingSupervisionReassignment.booking)}
          nextSupervisorName={pendingSupervisionReassignment.supervisorName}
          assigning={assigningBookingId === pendingSupervisionReassignment.booking.id}
          onClose={() => setPendingSupervisionReassignment(null)}
          onConfirm={async () => {
            try {
              const result = await assignManualSupervision(
                pendingSupervisionReassignment.booking,
                pendingSupervisionReassignment.supervisorId,
              );
              toast.success(`${result.supervisingInstructorName} has been allocated and notified`);
              setPendingSupervisionReassignment(null);
              setDraggedSupervisionBooking(null);
            } catch (error) {
              toast.error(error instanceof Error
                ? error.message
                : 'The supervisor could not be reallocated.');
            }
          }}
        />
      )}

      {dutyOverrideRequest && <SupervisionDutyOverrideModal request={dutyOverrideRequest} />}

      {guestPromotionBooking && (
        <GuestPromotionModal
          source={{
            bookingId: guestPromotionBooking.id,
            name: guestPromotionBooking.guestName || 'Visitor',
            email: guestPromotionBooking.guestEmail || '',
            phone: guestPromotionBooking.guestPhone,
          }}
          users={users}
          onClose={() => setGuestPromotionBooking(null)}
          onComplete={async (memberId) => {
            setGuestPromotionBooking(null);
            await refreshCalendarBookings();
            navigate(`/students/${memberId}`);
          }}
        />
      )}

      {showFlightLogModal && flightLogBooking && (
        <Suspense fallback={<PortalActionLoader message="Opening the flight log form" />}>
          <FlightLogModal
            isKioskMode={isKioskMode}
            booking={{
              ...flightLogBooking,
              studentId: flightLogBooking.studentId || flightLogBooking.pilotId || '',
              aircraftId: flightLogBooking.aircraftId || '',
            }}
            mode={flightLogMode}
            flightLogId={getBookingFlightLogId(flightLogBooking)}
            aircraft={aircraft.find(resource => resource.id === flightLogBooking.aircraftId)}
            users={users}
            onApproveBooking={onApproveBooking}
            onClose={() => {
              setShowFlightLogModal(false);
              setFlightLogBooking(null);
              setFlightLogMode('create');
            }}
            onSuccess={() => {
              setShowFlightLogModal(false);
              setFlightLogBooking(null);
              setFlightLogMode('create');
            }}
          />
        </Suspense>
      )}

      {showGroundSessionLogModal && flightLogBooking && (
        <Suspense fallback={<PortalActionLoader message="Opening the ground session log form" />}>
          <GroundSessionLogModal
            isKioskMode={isKioskMode}
            booking={flightLogBooking}
            mode={flightLogBooking.groundSessionLog ? 'edit' : 'create'}
            groundSessionLogId={getBookingGroundSessionLogId(flightLogBooking)}
            onClose={() => {
              setShowGroundSessionLogModal(false);
              setFlightLogBooking(null);
            }}
            onSuccess={() => {
              setShowGroundSessionLogModal(false);
              setFlightLogBooking(null);
              void refreshCalendarBookings();
            }}
          />
        </Suspense>
      )}

      {(scholarshipEdit || cancellationBooking?.paymentType === 'Scholarship') && (
        <ScholarshipCalendarEditor bookingId={scholarshipEdit?.bookingId || cancellationBooking!.id}
          cancel={scholarshipEdit?.cancel ?? true}
          onClose={() => { setScholarshipEdit(null); setCancellationBooking(null); }}
          onSaved={() => { setScholarshipEdit(null); setCancellationBooking(null); void refreshCalendarBookings(); }} />
      )}
      {cancellationBooking && cancellationBooking.paymentType !== 'Scholarship' && onDeleteBooking && (
        <BookingCancellationModal
          booking={cancellationBooking}
          onClose={() => setCancellationBooking(null)}
          onConfirm={async (input) => {
            await onDeleteBooking(cancellationBooking.id, input);
            setCancellationBooking(null);
          }}
        />
      )}

      <NextAvailableSlotModal
        isOpen={showNextAvailableSlot}
        initialDate={currentDate}
        aircraft={displayAircraft.filter((item) => item.status === 'serviceable')}
        instructors={displayInstructors}
        locations={activeLocations}
        primaryLocation={primaryLocation}
        onClose={() => setShowNextAvailableSlot(false)}
        onSelect={handleNextAvailableSlotSelected}
      />

      {downtimeEditor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={() => {
            if (downtimeEditorBusy) return;
            closeInstructorDowntimeEditor();
          }}
        >
          <div
            className="max-h-[calc(var(--portal-viewport-height)-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-[#363b45] dark:bg-[#171a21]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="downtime-editor-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="border-b border-gray-200 px-5 py-4 dark:border-[#363b45]">
              <h3 id="downtime-editor-title" className="text-base font-bold text-gray-950 dark:text-gray-100">
                {confirmingDowntimeDelete ? 'Delete temporary off period?' : 'Edit temporary off period'}
              </h3>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                {displayInstructors.find((item) => item.id === downtimeEditor.userId)?.name || 'Instructor downtime'}
              </p>
            </div>

            {confirmingDowntimeDelete ? (
              <div className="space-y-4 p-5">
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
                  <p className="font-bold">{downtimeEditor.recurrenceSeriesId ? 'This removes only the selected event.' : 'This removes the downtime entirely.'}</p>
                  <p className="mt-1">
                    {downtimeEditor.startDate === downtimeEditor.endDate
                      ? downtimeEditor.startDate
                      : `${downtimeEditor.startDate} to ${downtimeEditor.endDate}`}
                    {downtimeEditor.startTime && downtimeEditor.endTime
                      ? `, ${downtimeEditor.startTime}–${downtimeEditor.endTime}`
                      : ', all day'}
                    {' · '}{downtimeEditor.reason || 'Temporary off period'}
                  </p>
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmingDowntimeDelete(false)}
                    disabled={Boolean(downtimeEditorBusy)}
                    className="rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                  >
                    Keep downtime
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteInstructorDowntime()}
                    disabled={Boolean(downtimeEditorBusy)}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {downtimeEditorBusy === 'delete' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Delete permanently
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (downtimeRecurrence.enabled) {
                    void handleUpdateRecurringInstructorDowntime();
                  } else {
                    void handleUpdateInstructorDowntime();
                  }
                }}
              >
                <div className="space-y-4 p-5">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                      Start date
                      <input
                        type="date"
                        value={downtimeEditor.startDate}
                        max={downtimeEditor.endDate || undefined}
                        onChange={(event) => setDowntimeEditor((current) => current ? { ...current, startDate: event.target.value } : current)}
                        className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                        required
                      />
                    </label>
                    <label className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                      End date
                      <input
                        type="date"
                        value={downtimeEditor.endDate}
                        min={downtimeEditor.startDate || undefined}
                        onChange={(event) => setDowntimeEditor((current) => current ? { ...current, endDate: event.target.value } : current)}
                        className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                        required
                      />
                    </label>
                  </div>

                  <label className="flex min-h-11 items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold text-gray-700 dark:border-[#363b45] dark:bg-[#11141a] dark:text-gray-200">
                    <input
                      type="checkbox"
                      checked={!downtimeEditor.startTime && !downtimeEditor.endTime}
                      onChange={(event) => setDowntimeEditor((current) => current ? {
                        ...current,
                        startTime: event.target.checked ? undefined : `${calendarStartHour.toString().padStart(2, '0')}:00`,
                        endTime: event.target.checked
                          ? undefined
                          : calendarEndHour >= 24
                            ? '23:59'
                            : `${calendarEndHour.toString().padStart(2, '0')}:00`,
                      } : current)}
                      className="h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
                    />
                    All-day downtime
                  </label>

                  {Boolean(downtimeEditor.startTime || downtimeEditor.endTime) && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                        Start time
                        <input
                          type="time"
                          value={downtimeEditor.startTime || ''}
                          onChange={(event) => setDowntimeEditor((current) => current ? { ...current, startTime: event.target.value } : current)}
                          className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                          required
                        />
                      </label>
                      <label className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                        End time
                        <input
                          type="time"
                          value={downtimeEditor.endTime || ''}
                          min={downtimeEditor.startTime || undefined}
                          onChange={(event) => setDowntimeEditor((current) => current ? { ...current, endTime: event.target.value } : current)}
                          className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                          required
                        />
                      </label>
                    </div>
                  )}

                  {(downtimeEditor.availableForSupervision || canKeepSupervising(downtimeEditor.userId, downtimeEditor.startDate, downtimeEditor.endDate)) && (
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Availability during this period">
                      <button type="button" aria-pressed={!downtimeEditor.availableForSupervision}
                        title="Off duty: blocks lessons and automatic supervision allocation. Does not change duty-clock hours."
                        onClick={() => setDowntimeEditor(current => current ? { ...current, availableForSupervision: false } : current)}
                        className={`min-h-11 min-w-0 rounded-lg border px-3 py-2 text-sm font-semibold ${!downtimeEditor.availableForSupervision ? 'bg-gray-900 text-white' : 'bg-white text-gray-800'}`}>Off duty</button>
                      <button type="button" aria-pressed={!!downtimeEditor.availableForSupervision}
                        disabled={!canKeepSupervising(downtimeEditor.userId, downtimeEditor.startDate, downtimeEditor.endDate)}
                        title="Bookings during Busy periods require confirmation. You can still supervise within your roster, authorisation and duty limits."
                        onClick={() => setDowntimeEditor(current => current ? { ...current, availableForSupervision: true } : current)}
                        className={`min-h-11 min-w-0 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${downtimeEditor.availableForSupervision ? 'bg-blue-700 text-white' : 'bg-white text-gray-800'}`}>Busy</button>
                    </div>
                  )}
                  <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200">
                    Reason
                    <input
                      type="text"
                      value={downtimeEditor.reason || ''}
                      onChange={(event) => setDowntimeEditor((current) => current ? { ...current, reason: event.target.value } : current)}
                      className="mt-1.5 w-full rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                      placeholder="Temporary off period"
                      maxLength={200}
                      required
                    />
                  </label>
                  {downtimeEditor.recurrenceSeriesId && (
                    <fieldset className="rounded-xl border border-gray-200 px-3 pb-1 dark:border-[#363b45]">
                      <legend className="px-1 text-sm font-semibold text-gray-900 dark:text-gray-100">Apply changes to</legend>
                      <label className="flex min-h-10 items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                        <input type="radio" name="downtime-edit-scope" checked={downtimeEditScope === 'occurrence'}
                          onChange={() => setDowntimeEditScope('occurrence')} disabled={Boolean(downtimeEditorBusy)} />
                        This event
                      </label>
                      <label className="flex min-h-10 items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                        <input type="radio" name="downtime-edit-scope" checked={downtimeEditScope === 'series'}
                          onChange={() => setDowntimeEditScope('series')} disabled={Boolean(downtimeEditorBusy)} />
                        All events in this series
                      </label>
                      {downtimeEditScope === 'series' && (
                        <p className="pb-2 text-xs text-gray-600 dark:text-gray-300">Changes apply to past and future events, keeping their dates relative to the selected event.</p>
                      )}
                    </fieldset>
                  )}
                </div>

                <div className="flex flex-col gap-2 border-t border-gray-200 bg-gray-50 px-5 py-4 dark:border-[#363b45] dark:bg-[#11141a] sm:flex-row sm:items-center">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingDowntimeDelete(true)}
                      disabled={Boolean(downtimeEditorBusy)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-800 dark:bg-[#171a21] dark:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </button>
                    {!downtimeEditor.recurrenceSeriesId && <button
                      type="button"
                      onClick={openDowntimeRecurrenceOptions}
                      disabled={Boolean(downtimeEditorBusy)}
                      title="Copy this downtime into a repeating series"
                      aria-label="Recurring downtime options"
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-colors disabled:opacity-60 ${
                        downtimeRecurrence.enabled
                          ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300'
                          : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-100 dark:border-[#4b5563] dark:bg-[#171a21] dark:text-gray-200'
                      }`}
                    >
                      <Repeat2 className="h-4 w-4" />
                    </button>}
                  </div>
                  <div className="flex flex-1 flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      onClick={closeInstructorDowntimeEditor}
                      disabled={Boolean(downtimeEditorBusy)}
                      className="rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60 dark:border-[#4b5563] dark:bg-[#171a21] dark:text-gray-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={Boolean(downtimeEditorBusy)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-60"
                    >
                      {(downtimeEditorBusy === 'save' || downtimeEditorBusy === 'series') && <Loader2 className="h-4 w-4 animate-spin" />}
                      {downtimeRecurrence.enabled ? 'Save & create series' : downtimeEditScope === 'series' ? 'Save series' : 'Save changes'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          {showDowntimeRecurrenceModal && (
            <div
              className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
              onMouseDown={(event) => {
                event.stopPropagation();
                if (!downtimeEditorBusy) setShowDowntimeRecurrenceModal(false);
              }}
            >
              <div
                className="max-h-[calc(var(--portal-viewport-height)-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-[#363b45] dark:bg-[#171a21]"
                role="dialog"
                aria-modal="true"
                aria-labelledby="recurring-downtime-title"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4 dark:border-[#363b45]">
                  <div>
                    <h3 id="recurring-downtime-title" className="text-lg font-bold text-gray-950 dark:text-gray-100">
                      Recurring downtime
                    </h3>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{downtimeRecurrenceSummary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDowntimeRecurrenceModal(false)}
                    disabled={Boolean(downtimeEditorBusy)}
                    className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-60 dark:text-gray-300 dark:hover:bg-[#252a34]"
                    aria-label="Close recurring downtime options"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-5 px-5 py-4">
                  <div className="rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-100">
                    The selected downtime is the first event. New events use the same duration, times and reason. You can confirm any matching older entries to include them in the series.
                  </div>

                  <section>
                    <h4 className="mb-2 text-sm font-bold text-gray-900 dark:text-gray-100">Repeats every</h4>
                    <div className="grid grid-cols-[110px_1fr] gap-3">
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={downtimeRecurrence.interval}
                        onChange={(event) => setDowntimeRecurrence(current => ({
                          ...current,
                          interval: Math.max(1, Math.min(12, Number(event.target.value) || 1)),
                        }))}
                        className="rounded-xl border border-gray-300 bg-white px-3 py-3 text-lg font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                      />
                      <SearchableSelect
                        value={downtimeRecurrence.frequency}
                        onChange={(event) => setDowntimeRecurrence(current => ({
                          ...current,
                          frequency: event.target.value as DowntimeRecurrenceFrequency,
                        }))}
                        className="rounded-xl border border-gray-300 bg-white px-3 py-3 text-lg font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                      >
                        <option value="daily">day</option>
                        <option value="weekly">week</option>
                        <option value="monthly">month</option>
                      </SearchableSelect>
                    </div>
                  </section>

                  {downtimeRecurrence.frequency === 'weekly' && (
                    <section>
                      <h4 className="mb-2 text-sm font-bold text-gray-900 dark:text-gray-100">Repeats on</h4>
                      <div className="flex flex-wrap gap-2">
                        {[
                          { short: 'S', full: 'Sunday' },
                          { short: 'M', full: 'Monday' },
                          { short: 'T', full: 'Tuesday' },
                          { short: 'W', full: 'Wednesday' },
                          { short: 'T', full: 'Thursday' },
                          { short: 'F', full: 'Friday' },
                          { short: 'S', full: 'Saturday' },
                        ].map((day, index) => {
                          const selected = downtimeRecurrence.weekdays.includes(index);
                          return (
                            <button
                              key={day.full}
                              type="button"
                              aria-label={`${selected ? 'Remove' : 'Add'} ${day.full}`}
                              aria-pressed={selected}
                              onClick={() => setDowntimeRecurrence(current => {
                                const next = selected
                                  ? current.weekdays.filter(weekday => weekday !== index)
                                  : [...current.weekdays, index].sort((a, b) => a - b);
                                return { ...current, weekdays: next.length > 0 ? next : [index] };
                              })}
                              className={`flex h-11 w-11 items-center justify-center rounded-full border text-sm font-bold transition-colors ${
                                selected
                                  ? 'border-orange-600 bg-orange-600 text-white'
                                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-200'
                              }`}
                            >
                              {day.short}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  <section>
                    <h4 className="mb-2 text-sm font-bold text-gray-900 dark:text-gray-100">Ends</h4>
                    <div className="space-y-3">
                      {[
                        { value: 'on', label: 'On' },
                        { value: 'after', label: 'After' },
                      ].map(option => (
                        <label key={option.value} className="flex min-h-12 items-center gap-3 rounded-xl border border-gray-200 px-3 py-2 dark:border-[#363b45]">
                          <input
                            type="radio"
                            name="downtime-recurrence-end-mode"
                            checked={downtimeRecurrence.endMode === option.value}
                            onChange={() => setDowntimeRecurrence(current => ({
                              ...current,
                              endMode: option.value as DowntimeRecurrenceEndMode,
                            }))}
                            className="h-4 w-4 text-orange-600 focus:ring-orange-500"
                          />
                          <span className="min-w-14 text-sm font-semibold text-gray-800 dark:text-gray-100">{option.label}</span>
                          {option.value === 'on' && (
                            <input
                              type="date"
                              min={offsetDateInputValue(downtimeEditor.startDate, 1) || undefined}
                              value={downtimeRecurrence.untilDate}
                              onChange={(event) => setDowntimeRecurrence(current => ({ ...current, untilDate: event.target.value }))}
                              className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                            />
                          )}
                          {option.value === 'after' && (
                            <span className="flex min-w-0 flex-1 items-center gap-2">
                              <input
                                type="number"
                                min={2}
                                max={maxRecurrenceOccurrences}
                                value={downtimeRecurrence.count}
                                onChange={(event) => setDowntimeRecurrence(current => ({
                                  ...current,
                                  count: Math.max(2, Math.min(maxRecurrenceOccurrences, Number(event.target.value) || 2)),
                                }))}
                                className="w-20 rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 dark:border-[#4b5563] dark:bg-[#11141a] dark:text-gray-100"
                              />
                              <span className="text-sm text-gray-600 dark:text-gray-300">periods</span>
                            </span>
                          )}
                        </label>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">Up to {maxRecurrenceOccurrences} total periods per series, including the first. Change this in Settings → Booking Rules.</p>
                  </section>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-5 py-4 dark:border-[#363b45]">
                  <button
                    type="button"
                    onClick={() => {
                      setDowntimeRecurrence(buildDefaultDowntimeRecurrence());
                      setShowDowntimeRecurrenceModal(false);
                    }}
                    className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 dark:border-[#4b5563] dark:text-gray-100 dark:hover:bg-[#252a34]"
                  >
                    No repeat
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...downtimeRecurrence, enabled: true };
                      const validationError = getDowntimeRecurrenceValidationError(next, downtimeEditor.startDate, maxRecurrenceOccurrences);
                      if (validationError) {
                        toast.error(validationError);
                        return;
                      }
                      const occurrences = buildRecurringDowntimeOccurrences(downtimeEditor, next, maxRecurrenceOccurrences);
                      if (occurrences.length < 2) {
                        toast.error('This repeat pattern does not reach another date. Extend the end date or change the interval.');
                        return;
                      }
                      setDowntimeRecurrence(next);
                      setShowDowntimeRecurrenceModal(false);
                    }}
                    className="rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {recurringInteraction && (
        <RecurringBookingInteractionModal
          booking={recurringInteraction.booking}
          action={recurringInteraction.action}
          onClose={() => setRecurringInteraction(null)}
          onSelect={(scope) => {
            const pending = recurringInteraction;
            setRecurringInteraction(null);
            applyBookingInteractionUpdate(pending.booking, pending.updates, pending.action, scope);
          }}
        />
      )}

      {aircraftDowntimeSelection && (
        <AircraftDowntimeDialog
          selection={aircraftDowntimeSelection}
          registration={aircraftForLookup.find(item => item.id === aircraftDowntimeSelection.aircraftId)?.registration || 'Aircraft'}
          types={calendarSettings?.aircraft_downtime_types ?? DEFAULT_AIRCRAFT_DOWNTIME_TYPES}
          onCreateBooking={() => {
            const { aircraftId, start, end } = aircraftDowntimeSelection;
            const date = parseCalendarDateParam(start.slice(0, 10));
            if (!date) return;
            const endTime = end.slice(0, 10) === start.slice(0, 10) ? end.slice(11, 16) : '24:00';
            if (openBookingFormForSelection(date, start.slice(11, 16), endTime, aircraftId, 'aircraft')) setAircraftDowntimeSelection(null);
          }}
          onClose={() => setAircraftDowntimeSelection(null)}
          onSaved={() => { setAircraftDowntimeSelection(null); void refreshAircraftDowntime(); }}
        />
      )}

      {downtimeChoice && (
        <CalendarTimeSlotDialog
          title="Instructor Time Slot"
          summary={`${format(downtimeChoice.date, 'MMM d, yyyy')} · ${downtimeChoice.startTime} - ${downtimeChoice.endTime}`}
          bookingDescription="Book a student or pilot with this instructor."
          busy={creatingDowntime}
          onCreateBooking={() => {
            if (openBookingFormForSelection(
              downtimeChoice.date,
              downtimeChoice.startTime,
              downtimeChoice.endTime,
              downtimeChoice.instructorId,
              'instructor',
            )) setDowntimeChoice(null);
          }}
          onCancel={() => setDowntimeChoice(null)}
        >
          <div className="rounded-md border border-gray-200 p-3 dark:border-slate-700">
            <label className="block text-sm font-medium text-gray-700 dark:text-slate-200">
              Downtime reason
              <input
                type="text"
                value={downtimeReason}
                onChange={(event) => setDowntimeReason(event.target.value)}
                className="mt-2 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                placeholder="Temporary off period"
              />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Availability during this period">
              <button
                type="button"
                onClick={() => void handleCreateInstructorDowntime(false)}
                disabled={creatingDowntime}
                title="Off duty: unavailable for lessons and automatic supervision allocation. This does not clock you off or change recorded duty hours."
                className="min-h-11 min-w-0 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600"
              >
                Off duty
              </button>
              {canKeepSupervising(downtimeChoice.instructorId, format(downtimeChoice.date, 'yyyy-MM-dd')) && (
                <button type="button" disabled={creatingDowntime} onClick={() => void handleCreateInstructorDowntime(true)}
                  title="Bookings during Busy periods require confirmation. You can still supervise within your roster, authorisation and duty limits."
                  className="min-h-11 min-w-0 rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50">
                  Busy
                </button>
              )}
            </div>
          </div>
        </CalendarTimeSlotDialog>
      )}
    </div>
  );
};
