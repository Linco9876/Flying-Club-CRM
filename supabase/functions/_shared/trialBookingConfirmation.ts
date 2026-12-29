import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const recordTrialBookingConfirmationDelivery = async ({
  adminClient,
  booking,
  recipientEmail,
  recipientName,
}: {
  adminClient: SupabaseClient;
  booking: { bookingId?: string; startTime?: string; endTime?: string };
  recipientEmail: string;
  recipientName: string;
}) => {
  if (!booking?.bookingId || !booking?.startTime || !recipientEmail) return;
  const sentAt = new Date().toISOString();
  // The guest calendar also queues a delayed time-change notification.
  // Record the successful tailored email against that exact pending change
  // so the worker does not send a second message a few minutes later.
  const { data: recorded, error: recordError } = await adminClient.from("guest_booking_email_deliveries")
    .update({ status: "sent", sent_at: sentAt, updated_at: sentAt, attempt_count: 1, last_error: null })
    .eq("booking_id", booking.bookingId).eq("delivery_kind", "confirmation")
    .eq("recipient_email", recipientEmail.trim().toLowerCase())
    .eq("booking_start_time", booking.startTime).eq("booking_end_time", booking.endTime)
    .in("status", ["pending", "retry"]).select("id");
  if (recordError) console.error("Could not mark guest booking update sent", recordError);
  if (recorded?.length) return;
  const startEpoch = Math.floor(new Date(booking.startTime).getTime() / 1000);
  const { error } = await adminClient.from("guest_booking_email_deliveries").upsert({
    booking_id: booking.bookingId,
    delivery_kind: "confirmation",
    recipient_email: recipientEmail.trim().toLowerCase(),
    recipient_name: recipientName || null,
    booking_start_time: booking.startTime,
    booking_end_time: booking.endTime || null,
    scheduled_for: sentAt,
    status: "sent",
    source: "trial_voucher_confirmation",
    dedupe_key: `confirmation:${booking.bookingId}:${recipientEmail.trim().toLowerCase()}:${startEpoch}`,
    attempt_count: 1,
    next_attempt_at: sentAt,
    processing_started_at: null,
    sent_at: sentAt,
    last_error: null,
    updated_at: sentAt,
  }, { onConflict: "dedupe_key" });
  if (error) {
    // The tailored confirmation has already been delivered. Recording failure
    // must not tell the guest that their successful email failed.
    console.error("Could not record trial booking confirmation delivery", error);
  }
};
