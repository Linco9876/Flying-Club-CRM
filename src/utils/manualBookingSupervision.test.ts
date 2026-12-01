import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Booking } from '../types';
import {
  authorisationCoversBooking,
  canAcknowledgeBookingSupervision,
  canOfferCfiSupervisorAllocation,
  canOfferManualBookingSupervision,
  getAuthorisedSupervisorsForBooking,
  getSupervisionCoverageWindow,
  type InstructorSupervisionRequirement,
  type SeniorInstructorAuthorisation,
} from './manualBookingSupervision.ts';

const booking = (overrides: Partial<Booking> = {}): Booking => ({
  id: 'booking-1',
  instructorId: 'trainee-1',
  studentId: 'student-1',
  aircraftId: 'aircraft-1',
  startTime: new Date('2026-09-10T00:00:00.000Z'),
  endTime: new Date('2026-09-10T01:30:00.000Z'),
  paymentType: 'account',
  status: 'pending_supervision',
  bookingKind: 'flight',
  location: 'Bendigo',
  supervisionRequired: true,
  supervisionStatus: 'pending',
  ...overrides,
});

const authorisation = (
  overrides: Partial<SeniorInstructorAuthorisation> = {},
): SeniorInstructorAuthorisation => ({
  instructor_id: 'senior-1',
  is_active: true,
  locations: ['Bendigo'],
  activity_types: ['flight'],
  remote_supervision_allowed: false,
  effective_from: '2026-01-01',
  effective_to: null,
  qualification_expires_on: '2027-01-01',
  ...overrides,
});

test('an authorised senior can accept an uncovered future booking', () => {
  assert.equal(canOfferManualBookingSupervision(
    booking(),
    'senior-1',
    [authorisation()],
    new Date('2026-09-01T00:00:00.000Z'),
  ), true);
});

test('the trainee, expired authorisations and already covered bookings are not offered the action', () => {
  const now = new Date('2026-09-01T00:00:00.000Z');
  assert.equal(canOfferManualBookingSupervision(
    booking(),
    'trainee-1',
    [authorisation({ instructor_id: 'trainee-1' })],
    now,
  ), false);
  assert.equal(canOfferManualBookingSupervision(
    booking(),
    'senior-1',
    [authorisation({ qualification_expires_on: '2026-09-09' })],
    now,
  ), false);
  assert.equal(canOfferManualBookingSupervision(
    booking({ supervisionStatus: 'assigned', supervisingInstructorId: 'senior-2' }),
    'senior-1',
    [authorisation()],
    now,
  ), false);
});

test('authorisation activity and location scope are enforced without case sensitivity', () => {
  assert.equal(authorisationCoversBooking(
    authorisation({ locations: ['BENDIGO'], activity_types: ['FLIGHT'] }),
    booking({ location: 'Bendigo' }),
  ), true);
  assert.equal(authorisationCoversBooking(
    authorisation({ locations: ['Shepparton'] }),
    booking({ location: 'Bendigo' }),
  ), false);
  assert.equal(authorisationCoversBooking(
    authorisation({ activity_types: ['ground'] }),
    booking(),
  ), false);
});

test('past, cancelled and logged bookings cannot receive a new promise', () => {
  const eligible = [authorisation()];
  assert.equal(canOfferManualBookingSupervision(
    booking(),
    'senior-1',
    eligible,
    new Date('2026-09-11T00:00:00.000Z'),
  ), false);
  assert.equal(canOfferManualBookingSupervision(
    booking({ status: 'cancelled' }),
    'senior-1',
    eligible,
    new Date('2026-09-01T00:00:00.000Z'),
  ), false);
  assert.equal(canOfferManualBookingSupervision(
    booking({ flight_logged: true }),
    'senior-1',
    eligible,
    new Date('2026-09-01T00:00:00.000Z'),
  ), false);
  assert.equal(canOfferManualBookingSupervision(
    booking({ bookingKind: 'ground', ground_session_logged: true }),
    'senior-1',
    [authorisation({ activity_types: ['ground'] })],
    new Date('2026-09-01T00:00:00.000Z'),
  ), false);
});

test('a CFI can allocate or reassign an authorised supervisor on a future booking', () => {
  const now = new Date('2026-09-01T00:00:00.000Z');
  assert.equal(canOfferCfiSupervisorAllocation(booking(), true, now), true);
  assert.equal(canOfferCfiSupervisorAllocation(booking(), false, now), false);
  assert.equal(canOfferCfiSupervisorAllocation(
    booking({ supervisionStatus: 'assigned', supervisingInstructorId: 'senior-1' }),
    true,
    now,
  ), true);
  assert.equal(canOfferCfiSupervisorAllocation(
    booking({ supervisionStatus: 'acknowledged', supervisingInstructorId: 'senior-1' }),
    true,
    now,
  ), true);
  assert.equal(canOfferCfiSupervisorAllocation(
    booking({ flight_logged: true }),
    true,
    now,
  ), false);
});

test('the CFI selector contains only active authorisations that cover the booking', () => {
  assert.deepEqual(getAuthorisedSupervisorsForBooking(
    booking(),
    [
      authorisation({ instructor_id: 'senior-2' }),
      authorisation({ instructor_id: 'senior-1' }),
      authorisation({ instructor_id: 'senior-3', locations: ['Shepparton'] }),
      authorisation({ instructor_id: 'trainee-1' }),
    ],
    [
      { id: 'senior-1', name: 'Zara Senior' },
      { id: 'senior-2', name: 'Alex Senior' },
      { id: 'senior-3', name: 'Wrong Location' },
      { id: 'trainee-1', name: 'Booking Instructor' },
    ],
  ), [
    { id: 'senior-2', name: 'Alex Senior' },
    { id: 'senior-1', name: 'Zara Senior' },
  ]);
});

test('the existing supervisor is omitted from the reassignment selector', () => {
  assert.deepEqual(getAuthorisedSupervisorsForBooking(
    booking({ supervisionStatus: 'assigned', supervisingInstructorId: 'senior-1' }),
    [authorisation(), authorisation({ instructor_id: 'senior-2' })],
    [
      { id: 'senior-1', name: 'Current Supervisor' },
      { id: 'senior-2', name: 'Replacement Supervisor' },
    ],
  ), [{ id: 'senior-2', name: 'Replacement Supervisor' }]);
});

test('only the allocated supervisor can acknowledge a new assignment', () => {
  const assigned = booking({ supervisionStatus: 'assigned', supervisingInstructorId: 'senior-1' });
  assert.equal(canAcknowledgeBookingSupervision(assigned, 'senior-1'), true);
  assert.equal(canAcknowledgeBookingSupervision(assigned, 'senior-2'), false);
  assert.equal(canAcknowledgeBookingSupervision(
    booking({ supervisionStatus: 'acknowledged', supervisingInstructorId: 'senior-1' }),
    'senior-1',
  ), false);
});

test('calendar supervision blocks include the configured briefing and debriefing window', () => {
  const requirement: InstructorSupervisionRequirement = {
    instructor_id: 'trainee-1',
    supervision_required: true,
    activity_types: ['flight'],
    locations: ['Bendigo'],
    preflight_minutes: 20,
    postflight_minutes: 15,
    effective_from: '2026-01-01',
    effective_to: null,
  };
  const window = getSupervisionCoverageWindow(booking(), [requirement]);
  assert.equal(window.startTime.toISOString(), '2026-09-09T23:40:00.000Z');
  assert.equal(window.endTime.toISOString(), '2026-09-10T01:45:00.000Z');
});

test('database and booking actions preserve the safety contract', () => {
  const migration = readFileSync(
    'supabase/migrations/20260818110000_add_manual_booking_supervision_commitments.sql',
    'utf8',
  );
  const menu = readFileSync('src/components/Bookings/BookingActionMenu.tsx', 'utf8');
  const hook = readFileSync('src/hooks/useManualBookingSupervision.ts', 'utf8');
  const cfiMigration = readFileSync(
    'supabase/migrations/20260826100000_add_cfi_supervisor_allocation.sql',
    'utf8',
  );
  const allocationModal = readFileSync(
    'src/components/Bookings/SupervisorAssignmentModal.tsx',
    'utf8',
  );
  const reassignmentMigration = readFileSync(
    'supabase/migrations/20260903090000_support_calendar_supervision_reassignment.sql',
    'utf8',
  );
  const requirementRefreshMigration = readFileSync(
    'supabase/migrations/20260905153000_preserve_manual_supervision_on_requirement_refresh.sql',
    'utf8',
  );
  const uniqueInstructorCapacityMigration = readFileSync(
    'supabase/migrations/20260907120000_count_unique_instructors_for_supervision_capacity.sql',
    'utf8',
  );
  const deduplicatedWorkloadMigration = readFileSync(
    'supabase/migrations/20260908113000_deduplicate_supervision_duty_workload.sql',
    'utf8',
  );
  const calendar = readFileSync('src/components/Calendar/Calendar.tsx', 'utf8');
  const supervisionActionModal = readFileSync(
    'src/components/Bookings/SupervisionActionModal.tsx',
    'utf8',
  );
  const browserCalendar = readFileSync('src/utils/calendar.ts', 'utf8');
  const calendarFeed = readFileSync('supabase/functions/calendar-feed/index.ts', 'utf8');

  assert.match(migration, /create table if not exists public\.booking_supervision_commitments/i);
  assert.match(migration, /for update;/i, 'acceptance must lock the booking');
  assert.match(migration, /manual_supervisor_available_for_slot/i);
  assert.match(migration, /assess_instructor_duty_booking/i);
  assert.match(migration, /v_count < v_maximum/i);
  assert.match(migration, /manual_supervision_accepted/i);
  assert.match(migration, /rosterAvailabilityOverridden', true/i);
  assert.match(migration, /invalidate_manual_supervision_after_booking_change/i);
  assert.match(migration, /invalidate_manual_supervision_after_requirement_change/i);
  assert.match(menu, /I will supervise this booking/);
  assert.match(menu, /will be present and responsible/);
  assert.match(hook, /accept_booking_supervision/);
  assert.match(hook, /supervision-accepted/);
  assert.match(cfiMigration, /create or replace function public\.assign_booking_supervisor/i);
  assert.match(cfiMigration, /current_user_is_cfi\(\)/i);
  assert.match(cfiMigration, /for update;/i, 'CFI allocation must lock the booking');
  assert.match(cfiMigration, /manual_supervisor_available_for_slot/i);
  assert.match(cfiMigration, /rosterAvailabilityOverridden', true/i);
  assert.match(cfiMigration, /supervisorAcknowledgementRequired', true/i);
  assert.match(cfiMigration, /cfi_supervisor_allocated/i);
  assert.match(menu, /onAssignSupervisor/);
  assert.match(menu, /Assign supervisor/);
  assert.match(menu, /aria-label="Supervision actions"/);
  assert.doesNotMatch(menu, /data-mobile-supervision-actions/, 'mobile and desktop share the same supervision controls');
  assert.match(allocationModal, /asked to acknowledge the assignment/i);
  assert.match(hook, /assign_booking_supervisor/);
  assert.match(hook, /supervision-assigned/);
  assert.match(hook, /current_user_is_cfi/);
  assert.match(reassignmentMigration, /cfi_supervisor_reassigned/i);
  assert.match(reassignmentMigration, /supervision_status not in \('pending', 'assigned', 'acknowledged'\)/i);
  assert.match(requirementRefreshMigration, /old\.supervision_required is not distinct from new\.supervision_required/i);
  assert.match(requirementRefreshMigration, /old\.role_mandated is not distinct from new\.role_mandated/i);
  assert.match(requirementRefreshMigration, /update of supervision_required,[\s\S]*role_mandated or delete/i);
  assert.match(requirementRefreshMigration, /manual_supervisor_available_for_slot/i);
  assert.match(requirementRefreshMigration, /lastRequirementRevalidatedAt/i);
  assert.match(requirementRefreshMigration, /recoveredFromNoOpRequirementInvalidation/i);
  assert.match(requirementRefreshMigration, /end_reason = 'Instructor supervision requirement changed'/i);
  assert.match(uniqueInstructorCapacityMigration, /count\(distinct supervised\.instructor_id\)/i);
  assert.match(uniqueInstructorCapacityMigration, /union all[\s\S]*select p_trainee_instructor_id/i);
  assert.match(uniqueInstructorCapacityMigration, /count\(distinct booking\.instructor_id\)/i);
  assert.match(uniqueInstructorCapacityMigration, /private\.supervision_capacity_available_for_slot/i);
  assert.match(uniqueInstructorCapacityMigration, /public\.assess_instructor_duty_booking/i);
  assert.match(uniqueInstructorCapacityMigration, /public\.trial_voucher_instructor_available_for_slot/i);
  assert.match(uniqueInstructorCapacityMigration, /supervision_status = 'pending'/i);
  assert.match(deduplicatedWorkloadMigration, /private\.supervisor_scheduled_workload_hours/i);
  assert.match(deduplicatedWorkloadMigration, /max\(ends_at\) over/i);
  assert.match(deduplicatedWorkloadMigration, /group by interval_group/i);
  assert.match(deduplicatedWorkloadMigration, /warning_code\.code <> 'MAX_DAILY_BOOKED_FLIGHT'/i);
  assert.match(deduplicatedWorkloadMigration, /private\.supervisor_duty_available_for_slot/i);
  assert.match(deduplicatedWorkloadMigration, /private\.supervision_capacity_available_for_slot/i);
  assert.match(deduplicatedWorkloadMigration, /select private\.assert_function_permission_manifest\(\)/i);
  assert.match(calendar, /label:\s*'Supervision',\s*description:\s*'Show assignments in instructor columns\.'/i);
  assert.match(calendar, /Supervision strip – acknowledged/i);
  assert.match(calendar, /data-supervision-block/i);
  assert.match(calendar, /setSupervisionActionBooking\(booking\)/i);
  assert.match(calendar, /layoutSupervisionMarkers/i);
  assert.match(calendar, /width: '18px'/i);
  assert.match(supervisionActionModal, /Add supervision to my calendar/i);
  assert.match(supervisionActionModal, /cannot be edited here/i);
  assert.doesNotMatch(supervisionActionModal, /Edit Booking|Copy Booking|Log Flight|Delete Booking/i);
  assert.match(browserCalendar, /!showSupervision && booking\.status === 'pending_supervision'/i);
  assert.match(browserCalendar, /showSupervision && booking\.supervisingInstructorName/i);
  assert.match(calendarFeed, /!showSupervision && booking\.status === "pending_supervision"/i);
  assert.match(calendarFeed, /showSupervision && supervisor\?\.name/i);
});


test('CFI allocation remains available after an unlogged booking ends, but not for cancelled or logged sessions', () => {
  const later = new Date('2030-01-01T00:00:00Z');
  assert.equal(canOfferCfiSupervisorAllocation(booking(), true, later), true);
  assert.equal(canOfferCfiSupervisorAllocation(booking(), false, later), false);
  assert.equal(canOfferCfiSupervisorAllocation(booking({ status: 'cancelled' }), true, later), false);
  assert.equal(canOfferCfiSupervisorAllocation(booking({ flight_logged: true }), true, later), false);
  assert.equal(canOfferCfiSupervisorAllocation(booking({ ground_session_logged: true }), true, later), false);
});
