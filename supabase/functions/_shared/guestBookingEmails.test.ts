import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  buildBookingScheduleChangeRows,
  buildGuestBookingEmail,
  buildInstructorScheduleEmail,
  buildGuestReviewRequestEmail,
  guestBookingEmailRetryDelaySeconds,
  shouldSuppressGuestReminder,
} from "./guestBookingEmails.ts";

const details = {
  guestName: "Robin Guest",
  startTime: "2026-08-20T00:00:00.000Z",
  endTime: "2026-08-20T01:30:00.000Z",
  status: "confirmed",
  aircraftLabel: "24-4852 Tecnam P92",
  instructorName: "Lincoln Cottingham",
  location: "Bendigo",
  calendarUrl: "https://portal.bendigoflyingclub.com.au/calendar-booking?event=test",
  contactEmail: "flying@bendigoflyingclub.com.au",
  contactPhone: "(03) 5443 8395",
} as const;

Deno.test("confirmation email includes clear operational details", () => {
  const email = buildGuestBookingEmail({ ...details, kind: "confirmation" });
  assertStringIncludes(email.subject, "Bendigo Flying Club booking details");
  assertStringIncludes(email.text, "24-4852 Tecnam P92");
  assertStringIncludes(email.text, "Lincoln Cottingham");
});

Deno.test("confirmation and reminder bodies contain the five booking fields regardless of status", () => {
  for (const kind of ["confirmation", "day_prior_reminder"] as const) {
    const email = buildGuestBookingEmail({ ...details, kind });
    assertEquals(email.text.split("\n").map(line => line.split(":")[0]), ["Date", "Time", "Aircraft", "Instructor", "Location"]);
    for (const status of ["pending_approval", "pending_supervision"]) {
      assertEquals(buildGuestBookingEmail({ ...details, kind, status }), email);
    }
    assert(!/supervis|awaiting|confirmed|\bstatus\b/i.test(email.html));
  }
});

Deno.test("day-prior reminder has a direct, readable subject", () => {
  const email = buildGuestBookingEmail({ ...details, kind: "day_prior_reminder" });
  assertStringIncludes(email.subject, "flight is tomorrow");
  assertStringIncludes(email.subject, "Reminder");
});

Deno.test("booking time update clearly states the new date and time", () => {
  const email = buildGuestBookingEmail({
    ...details,
    kind: "booking_update",
    previousStartTime: "2026-08-19T00:30:00.000Z",
    previousEndTime: "2026-08-19T02:00:00.000Z",
  });
  assertStringIncludes(email.subject, "Updated:");
  assertStringIncludes(email.subject, "Thursday 20 August 2026");
  assertStringIncludes(email.text, "date or time");
  assertStringIncludes(email.text, "What changed:");
  assertStringIncludes(email.text, "Was: Wednesday 19 August 2026");
  assertStringIncludes(email.text, "Now: Thursday 20 August 2026");
  assertStringIncludes(email.text, "Was: 10:30 am - 12:00 pm");
  assertStringIncludes(email.text, "Now: 10:00 am - 11:30 am");
  assertStringIncludes(email.text, "Date: Thursday 20 August 2026");
  assertStringIncludes(email.text, "Time: 10:00 am");
  assertStringIncludes(email.html, "Your booking has been updated");
  assertStringIncludes(email.html, "What changed");
  assertStringIncludes(email.html, "<strong>Was:</strong>");
  assertStringIncludes(email.html, "<strong>Now:</strong>");
});

Deno.test("change summary includes only schedule fields that actually changed", () => {
  assertEquals(buildBookingScheduleChangeRows({
    previousStartTime: "2026-08-20T00:30:00.000Z",
    previousEndTime: "2026-08-20T02:00:00.000Z",
    startTime: details.startTime,
    endTime: details.endTime,
  }), [{
    label: "Time",
    before: "10:30 am - 12:00 pm",
    after: "10:00 am - 11:30 am",
  }]);
  assertEquals(buildBookingScheduleChangeRows({
    previousStartTime: null,
    previousEndTime: null,
    startTime: details.startTime,
    endTime: details.endTime,
  }), []);
});

Deno.test("reminder suppression uses a strict rolling twelve-hour window", () => {
  const now = new Date("2026-08-19T09:00:00.000Z");
  assertEquals(shouldSuppressGuestReminder("2026-08-19T08:59:59.000Z", now), true);
  assertEquals(shouldSuppressGuestReminder("2026-08-18T21:00:01.000Z", now), true);
  assertEquals(shouldSuppressGuestReminder("2026-08-18T21:00:00.000Z", now), false);
  assertEquals(shouldSuppressGuestReminder(null, now), false);
});

Deno.test("delivery retries back off and remain bounded", () => {
  assertEquals(guestBookingEmailRetryDelaySeconds(1), 60);
  assertEquals(guestBookingEmailRetryDelaySeconds(3), 900);
  assertEquals(guestBookingEmailRetryDelaySeconds(99), 14_400);
});

Deno.test("review request is attractive, neutral and gives every guest both feedback paths", () => {
  const email = buildGuestReviewRequestEmail({
    guestName: "Robin Guest",
    businessName: "Example Flying Club",
    flightDate: details.endTime,
    aircraftLabel: details.aircraftLabel,
    instructorName: details.instructorName,
    reviewUrl: "https://g.page/r/example/review",
    privateFeedbackEmail: "feedback@example.com",
    unsubscribeUrl: "https://example.supabase.co/functions/v1/guest-review-preferences?token=123",
  });
  assertEquals(email.subject, "How was your flight with Example Flying Club?");
  assertStringIncludes(email.text, "honest feedback");
  assertStringIncludes(email.text, "feedback@example.com");
  assertStringIncludes(email.text, "Unsubscribe");
  assertStringIncludes(email.html, "Leave a Google review");
  assertStringIncludes(email.html, "Send private feedback");
  assertStringIncludes(email.html, "We&rsquo;d love your feedback!");
  assertStringIncludes(email.html, 'data-bfc-email-branding-slot="true"');
  assertStringIncludes(email.html, "The Example Flying Club Team");
  assertStringIncludes(email.html, 'aria-label="Leave an honest Google review"');
  assertStringIncludes(email.html, 'aria-label="Send private feedback by email"');
  assertStringIncludes(email.html, '<table role="presentation" align="center"');
  assertStringIncludes(email.html, 'data-review-action="google"');
  assertStringIncludes(email.html, 'data-review-action="private"');
  assertStringIncludes(email.html, 'valign="middle" height="50"');
  assertStringIncludes(email.html, 'height="12" style="height:12px;font-size:0;line-height:0;"');
  assert(!email.html.includes('class="context-chip"'));
  assert(!email.html.includes("display:inline-block;width:28px"));
  assertStringIncludes(email.html, "positive, negative or somewhere in between");
  assert(!email.html.toLowerCase().includes("frowny"));
  assert(!email.html.toLowerCase().includes("5-star review"));
});

Deno.test("review test is unmistakably marked and cannot unsubscribe its recipient", () => {
  const email = buildGuestReviewRequestEmail({
    guestName: "Admin",
    businessName: "Example Flying Club",
    flightDate: details.endTime,
    reviewUrl: "https://search.google.com/local/writereview?placeid=test",
    privateFeedbackEmail: "feedback@example.com",
    unsubscribeUrl: "https://example.supabase.co/functions/v1/guest-review-preferences?test=1",
    isTest: true,
  });
  assertStringIncludes(email.subject, "Test:");
  assertStringIncludes(email.html, "NO VISITOR WAS CONTACTED");
  assertStringIncludes(email.text, "preview");
});

Deno.test("database outbox is idempotent, scheduled and auditable", async () => {
  const migration = await Deno.readTextFile(
    "supabase/migrations/20260818130000_add_guest_booking_email_outbox.sql",
  );
  const worker = await Deno.readTextFile(
    "supabase/functions/guest-booking-emails/index.ts",
  );
  const timeUpdateMigration = await Deno.readTextFile(
    "supabase/migrations/20260819113000_email_guest_booking_time_updates.sql",
  );
  const changeSnapshotMigration = await Deno.readTextFile(
    "supabase/migrations/20260819130500_add_guest_booking_change_snapshots.sql",
  );
  const reviewMigration = await Deno.readTextFile(
    "supabase/migrations/20260908100000_add_guest_post_flight_review_requests.sql",
  );
  const reviewPreferences = await Deno.readTextFile(
    "supabase/functions/guest-review-preferences/index.ts",
  );
  const deploymentWorkflow = await Deno.readTextFile(
    ".github/workflows/deploy-production.yml",
  );
  const bookingForm = await Deno.readTextFile(
    "src/components/Bookings/BookingForm.tsx",
  );
  const voucherSender = await Deno.readTextFile(
    "supabase/functions/trial-voucher-public/index.ts",
  );
  const bookNowSender = await Deno.readTextFile(
    "supabase/functions/trial-voucher-stripe-webhook/index.ts",
  );
  const voucherDelivery = await Deno.readTextFile(
    "supabase/functions/_shared/trialBookingConfirmation.ts",
  );

  assertStringIncludes(migration, "guest_booking_email_deliveries");
  assertStringIncludes(migration, "unique");
  assertStringIncludes(migration, "interval '12 hours'");
  assertStringIncludes(migration, "day_prior_reminder");
  assertStringIncludes(migration, "09:00");
  assertStringIncludes(migration, "for update skip locked");
  assertStringIncludes(migration, "confirmation_in_flight.status in ('pending', 'processing', 'retry')");
  assertStringIncludes(migration, "trial_voucher_confirmation_fallback");
  assertStringIncludes(migration, "process-guest-booking-email-deliveries");
  assertStringIncludes(migration, "notification_push_worker_secret");
  assertStringIncludes(worker, "shouldSuppressGuestReminder");
  assertStringIncludes(worker, "brandPortalEmailHtml");
  assertStringIncludes(worker, "replyToEmail");
  assertStringIncludes(worker, "guest_review_requests_enabled");
  assertStringIncludes(worker, "buildGuestReviewRequestEmail");
  assertStringIncludes(worker, 'action === "send_review_test"');
  assertStringIncludes(worker, '"List-Unsubscribe"');
  assertStringIncludes(worker, 'deliverySnapshot.source === "booking_time_update"');
  assertStringIncludes(worker, 'kind: isBookingTimeUpdate ? "booking_update"');
  assertStringIncludes(worker, "previous_booking_start_time,previous_booking_end_time");
  assertStringIncludes(worker, "previousStartTime: isBookingTimeUpdate");
  for (const sender of [voucherSender, bookNowSender]) {
    assertStringIncludes(sender, "await recordTrialBookingConfirmationDelivery(");
  }
  const mail = await Deno.readTextFile("supabase/functions/_shared/sendTrialMail.ts");
  const templates = await Deno.readTextFile("supabase/functions/_shared/trialVoucherMail.ts");
  for (const sender of [voucherSender, bookNowSender]) {
    assertStringIncludes(sender, "await sendTrialMail(");
  }
  assertStringIncludes(mail, 'replyTo: { email: "bfc@bendigoflyingclub.com.au"');
  assertStringIncludes(templates, "tel:+61354438395");
  assertStringIncludes(voucherDelivery, "booking_end_time: booking.endTime || null");
  assertStringIncludes(voucherDelivery, '.eq("booking_end_time", booking.endTime)');
  assertStringIncludes(voucherDelivery, '.in("status", ["pending", "retry"])');
  assert(/rescheduleInfoFor[\s\S]{0,600}isUpdate: true/.test(voucherSender));
  assertStringIncludes(voucherSender, "previousStartTime: currentBooking.start_time");
  assertStringIncludes(voucherSender, "previousEndTime: currentBooking.end_time");
  assertStringIncludes(timeUpdateMigration, "after update of start_time, end_time");
  assertStringIncludes(timeUpdateMigration, "old.start_time is distinct from new.start_time");
  assertStringIncludes(timeUpdateMigration, "old.end_time is distinct from new.end_time");
  assertStringIncludes(timeUpdateMigration, "booking_end_time");
  assertStringIncludes(timeUpdateMigration, "booking_time_update");
  assertStringIncludes(changeSnapshotMigration, "previous_booking_start_time");
  assertStringIncludes(changeSnapshotMigration, "previous_booking_end_time");
  assertStringIncludes(changeSnapshotMigration, "delivery.source = 'booking_time_update'");
  assertStringIncludes(changeSnapshotMigration, "old.start_time");
  assertStringIncludes(changeSnapshotMigration, "old.end_time");
  assert(!timeUpdateMigration.includes("after update of instructor_id"));
  assert(!timeUpdateMigration.includes("after update of aircraft_id"));
  assert(!bookingForm.includes("Email the updated booking details?"));
  assert(!bookingForm.includes("staff-booking-update-email"));
  assertStringIncludes(bookingForm, "Visitor agreed to one post-flight feedback email");
  assertStringIncludes(reviewMigration, "guest_review_consent_at");
  assertStringIncludes(reviewMigration, "guest_review_request");
  assertStringIncludes(reviewMigration, "after insert or update of booking_id on public.flight_logs");
  assertStringIncludes(reviewMigration, "guest_review_email_suppressions");
  assertStringIncludes(reviewMigration.toLowerCase(), "flight log, consent, review settings or booking no longer qualifies");
  assertStringIncludes(reviewMigration, "interval '7 days'");
  assertStringIncludes(reviewPreferences, 'req.method === "GET"');
  assertStringIncludes(reviewPreferences, '["GET", "POST"]');
  assertStringIncludes(reviewPreferences, "Essential booking confirmations and reminders are not affected");
  assertStringIncludes(deploymentWorkflow, "Pre-deploy guest email workers for a race-free migration");
  assertStringIncludes(worker, "schema cache");
});


Deno.test("instructor schedule uses Bendigo time and escapes the names from bookings", () => {
  const email = buildInstructorScheduleEmail({
    recipientName: "Avery <Instructor>",
    businessName: "Bendigo Flying Club",
    scheduleDate: "2026-12-16",
    calendarUrl: "https://portal.bendigoflyingclub.com.au/calendar?date=2026-12-16",
    bookings: [
      { startTime: "2026-12-15T22:00:00Z", endTime: "2026-12-15T23:30:00Z", aircraftLabel: "VH-BIU", pilotName: "Pilot & Student", location: "Bendigo", status: null },
      { startTime: "2026-12-16T02:00:00Z", endTime: "2026-12-16T03:00:00Z", aircraftLabel: "Ground session", pilotName: null, location: null, status: "Pending approval" },
    ],
  });
  assertStringIncludes(email.subject, "16 December 2026");
  assertStringIncludes(email.text, "9:00");
  assertStringIncludes(email.text, "10:30");
  assertStringIncludes(email.text, "Pending approval");
  assertStringIncludes(email.html, "Pilot &amp; Student");
  assertStringIncludes(email.html, "Avery &lt;Instructor&gt;");
  assertStringIncludes(email.html, "calendar?date=2026-12-16");
});
