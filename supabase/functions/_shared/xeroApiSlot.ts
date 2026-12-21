type XeroBudgetReason = 'provider_pause' | 'background_budget' | 'daily_budget';

type XeroRateError = Error & {
  status: 429;
  retryAfterSeconds: number;
  retryAt?: string;
  reason?: XeroBudgetReason;
};

export function xeroWorkload(workflow: string, method: string, path: string) {
  // Only record the collection name. Path suffixes can contain contact or invoice IDs.
  const collection = path.split(/[/?]/, 1)[0].toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return `${workflow}:${method.toLowerCase()}:${collection || 'other'}`;
}

export function isXeroRateError(error: unknown): error is XeroRateError {
  return error instanceof Error && 'status' in error && error.status === 429;
}

export function xeroRateLimitMessage(error: XeroRateError, now = Date.now()) {
  const retryAt = error.retryAt ?? (Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds > 0
    ? new Date(now + error.retryAfterSeconds * 1000).toISOString() : undefined);
  if (retryAt && Number.isFinite(Date.parse(retryAt)) && Date.parse(retryAt) - now > 5 * 60_000) {
    const local = new Intl.DateTimeFormat('en-AU', {
      timeZone: 'Australia/Melbourne', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
    }).format(new Date(retryAt));
    return `Xero is at its request limit. Try again after ${local} Bendigo time.`;
  }
  return 'Xero is temporarily limiting requests. Try again shortly.';
}

export async function waitForXeroSlot(
  client: any,
  limits: { minute: number; day: number; spacing: number; maxWait: number },
  sleep: (ms: number) => Promise<unknown>,
  { workload, background = false }: { workload: string; background?: boolean },
) {
  if (!client) throw Object.assign(new Error('Xero request scheduling is unavailable.'), { status: 503 });
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await client.rpc('claim_budgeted_xero_api_slot', {
      max_calls_per_minute: limits.minute, max_calls_per_day: limits.day, spacing_ms: limits.spacing,
      is_background: background, request_workload: workload,
    });
    if (error) throw Object.assign(new Error('Xero request scheduling is unavailable. Please try again shortly.'), { status: 503 });
    if (data?.granted === true) return;
    const delay = Math.max(250, Number(data?.waitMs || limits.spacing || 1000));
    if (delay > limits.maxWait || data?.reason === 'background_budget' || data?.reason === 'daily_budget') {
      const seconds = Math.ceil(delay / 1000);
      throw Object.assign(new Error(`Xero is busy. Please retry in about ${seconds} seconds.`), {
        status: 429, retryAfterSeconds: seconds, retryAt: data?.waitUntil, reason: data?.reason,
      });
    }
    await sleep(delay);
  }
  throw Object.assign(new Error('Xero is busy. Please retry in about 30 seconds.'), { status: 429, retryAfterSeconds: 30 });
}
