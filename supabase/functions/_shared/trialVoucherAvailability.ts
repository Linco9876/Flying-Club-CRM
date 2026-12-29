import { trialVoucherSlotMinutes, VOUCHER_SELF_BOOKING_MIN_LEAD_DAYS, VOUCHER_SELF_BOOKING_LOOKAHEAD_DAYS } from "./trialVoucherTerms.ts";
import { aircraftMatchesTrialVoucherProduct, instructorHasTrialVoucherAircraftEndorsement } from "./trialVoucherReadiness.ts";
import { formatCalendarMinute, getCalendarDaylightTimes } from "./calendarDaylight.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const addMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);
const pad = (value: number) => String(value).padStart(2, "0");
const overlaps = (aStart: Date | string, aEnd: Date | string, bStart: Date | string, bEnd: Date | string) =>
  new Date(aStart) < new Date(bEnd) && new Date(aEnd) > new Date(bStart);
const VOUCHER_TIME_ZONE = "Australia/Sydney";
type LocalDateParts = { year: number; month: number; day: number };
type ActiveRosterLocation = { id: string; latitude: number; longitude: number };

export class AvailabilityRequestError extends Error {}

const localDateFormatter = new Intl.DateTimeFormat("en-AU", {
  timeZone: VOUCHER_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const localDateTimeFormatter = new Intl.DateTimeFormat("en-AU", {
  timeZone: VOUCHER_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const datePartsFromFormatter = (formatter: Intl.DateTimeFormat, date: Date) => {
  const parts = formatter.formatToParts(date);
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second"),
  };
};

const localDatePartsForInstant = (date: Date): LocalDateParts => {
  const parts = datePartsFromFormatter(localDateFormatter, date);
  return { year: parts.year, month: parts.month, day: parts.day };
};

const localDateKey = (parts: LocalDateParts) => `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;

const addLocalDays = (parts: LocalDateParts, days: number): LocalDateParts =>
  localDatePartsForInstant(new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12, 0, 0, 0)));

const localDayOffset = (from: LocalDateParts, to: LocalDateParts) => Math.round(
  (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000,
);

const parseLocalDateKey = (value: unknown): LocalDateParts | null => {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const verified = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (
    verified.getUTCFullYear() !== parts.year ||
    verified.getUTCMonth() !== parts.month - 1 ||
    verified.getUTCDate() !== parts.day
  ) return null;
  return parts;
};

export const voucherAvailabilityWindow = (now = new Date()) => {
  const today = localDatePartsForInstant(now);
  return {
    startDate: localDateKey(addLocalDays(today, VOUCHER_SELF_BOOKING_MIN_LEAD_DAYS)),
    endDate: localDateKey(addLocalDays(today, VOUCHER_SELF_BOOKING_LOOKAHEAD_DAYS)),
  };
};

const requestedAvailabilityDay = (value: unknown, now = new Date()) => {
  if (value == null || String(value).trim() === "") return null;
  const requested = parseLocalDateKey(value);
  if (!requested) throw new AvailabilityRequestError("Choose a valid availability date");
  const today = localDatePartsForInstant(now);
  const offset = localDayOffset(today, requested);
  if (offset < VOUCHER_SELF_BOOKING_MIN_LEAD_DAYS || offset > VOUCHER_SELF_BOOKING_LOOKAHEAD_DAYS) {
    throw new AvailabilityRequestError("That date is outside the online booking window");
  }
  return { parts: requested };
};

const timeZoneOffsetMinutesAt = (date: Date) => {
  const parts = datePartsFromFormatter(localDateTimeFormatter, date);
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
  return (localAsUtc - date.getTime()) / 60_000;
};

const zonedLocalTimeToUtc = (parts: LocalDateParts, hour: number, minute: number) => {
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, 0, 0);
  const firstOffset = timeZoneOffsetMinutesAt(new Date(localAsUtc));
  const firstUtc = new Date(localAsUtc - firstOffset * 60_000);
  const finalOffset = timeZoneOffsetMinutesAt(firstUtc);
  return new Date(localAsUtc - finalOffset * 60_000);
};

export const slotLocalSummary = (start: Date | string, end: Date | string) => {
  const startDate = new Date(start);
  const endDate = new Date(end);
  const localParts = localDatePartsForInstant(startDate);
  const dateLong = new Intl.DateTimeFormat("en-AU", {
    timeZone: VOUCHER_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(startDate);
  const dateShort = new Intl.DateTimeFormat("en-AU", {
    timeZone: VOUCHER_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(startDate);
  const timeFormatter = new Intl.DateTimeFormat("en-AU", {
    timeZone: VOUCHER_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  });

  return {
    localDateKey: localDateKey(localParts),
    localDateLabel: dateLong,
    localDateShortLabel: dateShort,
    localTimeLabel: `${timeFormatter.format(startDate)} - ${timeFormatter.format(endDate)}`,
    timeZone: VOUCHER_TIME_ZONE,
  };
};

const timeForLocalDate = (day: LocalDateParts, time: string, fallbackHour: number, fallbackMinute = 0) => {
  const [hourRaw, minuteRaw] = String(time || "").slice(0, 5).split(":").map(Number);
  const hour = Number.isFinite(hourRaw) ? hourRaw : fallbackHour;
  const minute = Number.isFinite(minuteRaw) ? minuteRaw : fallbackMinute;
  return zonedLocalTimeToUtc(day, hour, minute);
};

const absenceBlocksTime = (absence: any, start: Date, end: Date) => {
  const day = localDatePartsForInstant(start);
  const startDate = localDateKey(day);
  if (startDate < absence.start_date || startDate > absence.end_date) return false;
  const absenceStart = timeForLocalDate(day, absence.start_time || "00:00", 0);
  const absenceEnd = timeForLocalDate(day, absence.end_time || "23:59", 23, 59);
  return overlaps(start, end, absenceStart, absenceEnd);
};

const instructorWindowsForDate = ({
  day,
  dayOfWeek,
  instructorId,
  schedules,
  scheduleChanges,
  locations,
}: {
  day: LocalDateParts;
  dayOfWeek: number;
  instructorId: string;
  schedules: any[];
  scheduleChanges: any[];
  locations: ActiveRosterLocation[];
}) => {
  const dayKey = localDateKey(day);
  const matchingChange = (scheduleChanges || [])
    .filter((change: any) =>
      (change.user_id === instructorId || change.instructor_id === instructorId) &&
      Number(change.day_of_week) === dayOfWeek &&
      String(change.effective_from || change.change_date || "") <= dayKey
    )
    .sort((a: any, b: any) =>
      String(b.effective_from || b.change_date || "").localeCompare(String(a.effective_from || a.change_date || ""))
    )[0];

  const schedule = matchingChange || (schedules || []).find((weekly: any) =>
    (weekly.user_id === instructorId || weekly.instructor_id === instructorId) &&
    Number(weekly.day_of_week) === dayOfWeek
  );

  if (!schedule?.is_available) return [];

  if (schedule.daylight_hours) {
    const location = schedule.location_id
      ? locations.find(item => item.id === schedule.location_id)
      : locations[0];
    if (!location) return [];
    const daylight = getCalendarDaylightTimes(
      new Date(day.year, day.month - 1, day.day),
      location.latitude,
      location.longitude,
      VOUCHER_TIME_ZONE,
    );
    if (!daylight) return [];
    const firstSlot = Math.ceil(daylight.sunriseMinutes / 30) * 30;
    if (firstSlot >= daylight.sunsetMinutes) return [];
    return [[formatCalendarMinute(firstSlot), formatCalendarMinute(daylight.sunsetMinutes)]];
  }

  return [
    [schedule.start_time, schedule.end_time],
    [schedule.afternoon_start_time || schedule.start_time_2, schedule.afternoon_end_time || schedule.end_time_2],
  ].filter(([start, end]) => start && end);
};

type BookingResources = { aircraft: any[]; endorsements: any[] };

export const buildAvailableSlots = async (
  adminClient: SupabaseClient,
  product: any,
  requestedDate: unknown,
  resources?: BookingResources,
) => {
  const blockMinutes = trialVoucherSlotMinutes(Number(product.duration_minutes));
  // The product array is the admin's priority order. A database IN query
  // does not preserve it, so look up people's details separately by ID.
  const instructorIds = [...new Set<string>(product.instructor_ids || [])];
  const allowedAircraftIds = new Set<string>(product.aircraft_ids || []);
  if (!blockMinutes || instructorIds.length === 0 || allowedAircraftIds.size === 0) return [];

  const aircraftIds = Array.from(allowedAircraftIds);
  const now = new Date();
  const requestedDay = requestedAvailabilityDay(requestedDate, now);
  if (!requestedDay) return [];
  const queryStart = zonedLocalTimeToUtc(requestedDay.parts, 0, 0);
  const nextDay = addLocalDays(requestedDay.parts, 1);
  const queryEnd = zonedLocalTimeToUtc(nextDay, 0, 0);
  const requestedDateKey = localDateKey(requestedDay.parts);
  const resourceFilter = [
    `aircraft_id.in.(${aircraftIds.join(",")})`,
    `instructor_id.in.(${instructorIds.join(",")})`,
  ].join(",");
  const instructorFilter = [
    `user_id.in.(${instructorIds.join(",")})`,
    `instructor_id.in.(${instructorIds.join(",")})`,
  ].join(",");

  const [
    { data: aircraftRows, error: aircraftError },
    { data: bookings, error: bookingsError },
    { data: schedules, error: schedulesError },
    { data: scheduleChanges, error: scheduleChangesError },
    { data: absences, error: absencesError },
    { data: users, error: usersError },
    { data: roles, error: rolesError },
    { data: endorsements, error: endorsementsError },
    { data: activeHolds, error: activeHoldsError },
    { data: aircraftDowntime, error: aircraftDowntimeError },
    { data: locations, error: locationsError },
  ] = await Promise.all([
    resources ? { data: resources.aircraft, error: null } : adminClient.from("aircraft").select("id,registration,make,model,status,required_endorsement_type,is_archived").in("id", aircraftIds),
    adminClient
      .from("bookings")
      .select("id,aircraft_id,instructor_id,start_time,end_time,status,deleted_at,has_conflict")
      .is("deleted_at", null)
      .in("status", ["confirmed", "pending_approval"])
      .gt("end_time", queryStart.toISOString())
      .lt("start_time", queryEnd.toISOString())
      .or(resourceFilter),
    adminClient.from("instructor_weekly_schedules").select("*").or(instructorFilter),
    adminClient.from("instructor_schedule_changes").select("*").or(instructorFilter),
    adminClient
      .from("instructor_absences")
      .select("*")
      .or(instructorFilter)
      .lte("start_date", requestedDateKey)
      .gte("end_date", requestedDateKey),
    adminClient.from("users").select("id,name,role,is_active,is_senior_instructor").in("id", instructorIds),
    adminClient.from("user_roles").select("user_id").in("user_id", instructorIds).in("role", ["instructor", "senior_instructor"]),
    resources ? { data: resources.endorsements, error: null } : adminClient
      .from("endorsements")
      .select("student_id,type,expiry_date,is_active")
      .in("student_id", instructorIds),
    adminClient
      .from("trial_flight_vouchers")
      .select("id,held_aircraft_id,held_instructor_id,held_start_time,held_end_time,hold_expires_at")
      .eq("checkout_intent", "book_now")
      .eq("payment_status", "pending")
      .gt("hold_expires_at", now.toISOString())
      .gt("held_end_time", queryStart.toISOString())
      .lt("held_start_time", queryEnd.toISOString()),
    adminClient.from("aircraft_downtime").select("aircraft_id,starts_at,ends_at").in("aircraft_id", aircraftIds)
      .is("cancelled_at", null).gt("ends_at", queryStart.toISOString()).lt("starts_at", queryEnd.toISOString()),
    adminClient.from("duty_clock_locations").select("id,latitude,longitude").eq("is_active", true)
      .order("is_primary", { ascending: false }).order("name"),
  ]);

  if (aircraftError) throw aircraftError;
  if (bookingsError) throw bookingsError;
  if (schedulesError) throw schedulesError;
  if (scheduleChangesError) throw scheduleChangesError;
  if (absencesError) throw absencesError;
  if (usersError) throw usersError;
  if (rolesError) throw rolesError;
  if (endorsementsError) throw endorsementsError;
  if (activeHoldsError) throw activeHoldsError;
  if (aircraftDowntimeError) throw aircraftDowntimeError;
  if (locationsError) throw locationsError;

  const eligibleAircraft = (aircraftRows || [])
    .filter((aircraft: any) => aircraft.status === "serviceable")
    .filter((aircraft: any) => aircraft.is_archived !== true)
    .filter((aircraft: any) => aircraftMatchesTrialVoucherProduct(aircraft, product))
    .sort((a: any, b: any) => String(a.registration || "").localeCompare(String(b.registration || "")));
  const assignedRoles = new Set((roles || []).map(row => row.user_id));
  const userMap = new Map((users || [])
    .filter(user => user.is_active !== false && (
      user.role === "instructor" || user.role === "senior_instructor" || user.is_senior_instructor || assignedRoles.has(user.id)
    ))
    .map(user => [user.id, user.name]));
  const endorsementsByInstructor = new Map<string, any[]>();
  (endorsements || []).forEach((endorsement: any) => {
    const instructorEndorsements = endorsementsByInstructor.get(endorsement.student_id) || [];
    instructorEndorsements.push(endorsement);
    endorsementsByInstructor.set(endorsement.student_id, instructorEndorsements);
  });
  const activeBookings = (bookings || []).filter((booking: any) =>
    new Date(booking.end_time) > queryStart &&
    new Date(booking.start_time) < queryEnd
  );

  const day = requestedDay.parts;
  const dayOfWeek = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  const roster = instructorIds.filter(id => userMap.has(id)).map(instructorId => ({
    instructorId,
    windows: instructorWindowsForDate({
      day, dayOfWeek, instructorId,
      schedules: schedules || [],
      scheduleChanges: scheduleChanges || [],
      locations: locations || [],
    }).map(([start, end]) => ({
      from: timeForLocalDate(day, start, 9),
      to: timeForLocalDate(day, end, 17),
    })),
  }));

  // Shifts can start at different minutes. A 09:15 shift can still cover
  // a 09:30 slot offered by a colleague. Rank everyone for each start.
  const starts = new Set<number>();
  for (const { windows } of roster) {
    for (const { from, to } of windows) {
      for (let start = from; addMinutes(start, blockMinutes) <= to; start = addMinutes(start, 30)) {
        starts.add(start.getTime());
      }
    }
  }

  const slots = [];
  const aircraftUseCount = new Map<string, number>();
  for (const time of [...starts].sort((a, b) => a - b)) {
    const start = new Date(time);
    const end = addMinutes(start, blockMinutes);
    if (start < addMinutes(now, 120) || end >= queryEnd) continue;
    const conflicts = activeBookings.filter(booking => overlaps(start, end, booking.start_time, booking.end_time));
    const holds = (activeHolds || []).filter(hold => overlaps(start, end, hold.held_start_time, hold.held_end_time));
    const freeAircraft = eligibleAircraft
      .filter(candidate =>
        !(aircraftDowntime || []).some(period =>
          period.aircraft_id === candidate.id && overlaps(start, end, period.starts_at, period.ends_at)
        ) &&
        !conflicts.some(booking => booking.aircraft_id === candidate.id) &&
        !holds.some(hold => hold.held_aircraft_id === candidate.id)
      )
      // Keep registration order for equal use counts.
      .sort((a, b) => (aircraftUseCount.get(a.id) || 0) - (aircraftUseCount.get(b.id) || 0));
    if (!freeAircraft.length) continue;

    for (const { instructorId, windows } of roster) {
      if (!windows.some(({ from, to }) => start >= from && end <= to)) continue;
      if ((absences || []).some(absence =>
        (absence.user_id === instructorId || absence.instructor_id === instructorId) && absenceBlocksTime(absence, start, end)
      )) continue;
      if (conflicts.some(booking => booking.instructor_id === instructorId) ||
          holds.some(hold => hold.held_instructor_id === instructorId)) continue;

      const aircraft = freeAircraft.find(candidate =>
        instructorHasTrialVoucherAircraftEndorsement(instructorId, candidate, endorsementsByInstructor, requestedDateKey)
      );
      if (!aircraft) continue;
      aircraftUseCount.set(aircraft.id, (aircraftUseCount.get(aircraft.id) || 0) + 1);
      slots.push({
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        ...slotLocalSummary(start, end),
        aircraftId: aircraft.id,
        aircraftLabel: `${aircraft.registration} ${aircraft.make || ""} ${aircraft.model || ""}`.trim(),
        instructorId,
        instructorName: userMap.get(instructorId) || "Instructor",
      });
      break;
    }
  }
  return slots;
};

// Guests select a time. Resolve the current assignment again on submission,
// including Stripe checkout, so a stale browser cannot override priority.
export const resolveVoucherSlot = async (
  adminClient: SupabaseClient,
  product: any,
  start: Date,
  resources?: BookingResources,
) => {
  const slots = await buildAvailableSlots(adminClient, product, localDateKey(localDatePartsForInstant(start)), resources);
  return slots.find(slot => slot.startTime === start.toISOString());
};
