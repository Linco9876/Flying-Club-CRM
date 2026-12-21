export const isXeroFlightOverpaymentAdjustment = (reference: unknown) =>
  typeof reference === 'string' && / \/ flight correction [0-9a-f]{16}$/i.test(reference.trim());

export class XeroCreditCorrectionError extends Error {
  readonly status = 409;
}

/** Serialize portal credit spending for a Xero contact, including retries across invoices. */
export async function claimXeroCreditContact(db: any, contactId: string) {
  const token = crypto.randomUUID();
  const { data: claimed, error } = await db.rpc('claim_membership_invoice', { p_invoice_id: contactId, p_token: token });
  if (error) throw error;
  if (!claimed) throw new XeroCreditCorrectionError('Xero prepaid credit is already being updated. Please try again shortly.');
  return async () => {
    const { error: releaseError } = await db.from('membership_invoice_locks').delete()
      .eq('invoice_id', contactId).eq('token', token);
    if (releaseError) console.error('Xero credit lock release failed', releaseError.message);
  };
}

export async function assertNoXeroCreditCorrection(db: any, contactId: string, flightId?: string) {
  const pending = await Promise.all(['quote->overpaymentOperation->>contactId', 'quote->invoiceEdit->>heldContactId'].map(field => {
    const query = db.from('manual_flight_invoice_reviews').select('flight_log_id')
      .eq('status', 'correction_required').eq(field, contactId);
    if (flightId) query.neq('flight_log_id', flightId);
    return query.limit(1);
  }));
  for (const { data, error } of pending) {
    if (error) throw error;
    if (data?.length) throw new XeroCreditCorrectionError('This Xero prepaid balance has an invoice correction in progress. Try again after the club completes it.');
  }
}

export async function withXeroCreditContact<T>(db: any, contactId: string, allocate: () => Promise<T>) {
  const release = await claimXeroCreditContact(db, contactId);
  try {
    await assertNoXeroCreditCorrection(db, contactId);
    return await allocate();
  } finally {
    await release();
  }
}
