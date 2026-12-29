import {
  nextPendingAccountClaimWindow,
  PENDING_ACCOUNT_CLAIM_COOLDOWN_MS,
  PENDING_ACCOUNT_CLAIM_WINDOW_MS,
  pendingAccountClaimIsAvailable,
  pendingAccountClaimIsWithinWindowLimit,
} from "./pendingPortalAccount.ts";

const table = "trial_voucher_setup_reservations";
type Attempt = { reserved_at: string | null; window_started_at: string; attempt_count: number };

function waitSeconds(row: Attempt, now: number) {
  const next = row.reserved_at ? Date.parse(row.reserved_at) + PENDING_ACCOUNT_CLAIM_COOLDOWN_MS : 0;
  const window = pendingAccountClaimIsWithinWindowLimit(row.attempt_count, row.window_started_at, now)
    ? 0
    : Date.parse(row.window_started_at) + PENDING_ACCOUNT_CLAIM_WINDOW_MS;
  return Math.max(1, Math.ceil((Math.max(next, window) - now) / 1000));
}

// Acquire before asking Auth for a link. Generating a replacement can invalidate
// the email already in the recipient's inbox, even if the new email isn't sent.
export async function sendVoucherSetupOnce(
  client: any,
  userId: string,
  send: () => Promise<boolean>,
  now = Date.now(),
) {
  const load = async (): Promise<Attempt | null> => {
    const { data, error } = await client.from(table)
      .select("reserved_at,window_started_at,attempt_count").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return data;
  };
  const prior = await load();
  if (
    prior && (!pendingAccountClaimIsAvailable(prior.reserved_at, now) ||
      !pendingAccountClaimIsWithinWindowLimit(prior.attempt_count, prior.window_started_at, now))
  ) {
    return { setupEmailSent: false, retryAfterSeconds: waitSeconds(prior, now) };
  }
  const window = nextPendingAccountClaimWindow(prior?.attempt_count, prior?.window_started_at, now);
  const attempt = {
    reserved_at: new Date(now).toISOString(),
    window_started_at: window.windowStartedAt,
    attempt_count: window.claimCount,
  };
  let write;
  if (!prior) {
    write = client.from(table).insert({ user_id: userId, ...attempt });
  } else {
    const update = client.from(table).update(attempt).eq("user_id", userId)
      .eq("attempt_count", prior.attempt_count).eq("window_started_at", prior.window_started_at);
    write = prior.reserved_at ? update.eq("reserved_at", prior.reserved_at) : update.is("reserved_at", null);
  }
  const { data, error } = await write.select("user_id").maybeSingle();
  if (error && error.code !== "23505") throw error;
  if (error || !data) {
    const winner = await load();
    return { setupEmailSent: false, retryAfterSeconds: waitSeconds(winner || attempt, now) };
  }
  const setupEmailSent = await send();
  if (!setupEmailSent) {
    // A definite failure permits a retry, but still counts toward the daily cap.
    // If the outcome is unknown (network timeout), retain the reservation.
    const { error: releaseError } = await client.from(table).update({ reserved_at: null })
      .eq("user_id", userId).eq("reserved_at", attempt.reserved_at);
    if (releaseError) throw releaseError;
    if (pendingAccountClaimIsWithinWindowLimit(attempt.attempt_count, attempt.window_started_at, now)) {
      return { setupEmailSent: false };
    }
  }
  return { setupEmailSent, retryAfterSeconds: waitSeconds(attempt, now) };
}
