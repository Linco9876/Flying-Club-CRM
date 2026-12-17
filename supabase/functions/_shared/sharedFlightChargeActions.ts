import { ManualFlightReviewError } from './manualFlightInvoiceQuote.ts';
import { flightInvoiceFields, readFlightInvoiceSubmission, recoverIssuedFlightInvoice, submitNumberedFlightInvoice } from './xeroFlightInvoiceFormat.ts';
import { membershipLocalDate } from './membershipRenewal.ts';
import { readFlightInvoicePolicy } from './manualFlightInvoicePolicy.ts';
import { hasSharedFlightBillingScope, verifySharedFlightInvoice } from './sharedFlightBilling.ts';

interface SharedFlightBillingDependencies {
  getFlight: (id: string) => Promise<any>;
  getInvoice: (id: string) => Promise<any>;
  request: (args: { path: string; method?: string; body?: Record<string, unknown>; idempotencyKey?: string }) => Promise<any>;
  assertNoHold: (flightId: string) => Promise<void>;
  allocateCredit: (invoiceId: string, contactId: string, amount: number) =>
    Promise<{ applied: number; allocations: Array<Record<string, unknown>> }>;
  makeInvoice: (flight: any, share: any, amounts: {
    contactId: string; totalCents: number; shareCents: number; legacyNumber?: string;
  }) => Promise<Record<string, unknown>>;
}

const clean = (value: unknown) => String(value ?? '').trim();

export async function processSharedFlightCharge(
  adminClient: any,
  ctx: any,
  action: string,
  body: any,
  actorId: string,
  deps: SharedFlightBillingDependencies,
) {
  const shareId = clean(body.shareId);
  const tenantId = clean(ctx.connection.tenant_id);
  const creating = action === 'create-shared-flight-invoice';
  const allocating = action === 'apply-shared-flight-credit';
  const policy = readFlightInvoicePolicy(ctx.settings);
  if (allocating && !policy.creditEnabled) throw new ManualFlightReviewError('Flight invoice credit allocation is paused in Xero settings.');
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(shareId)) {
    throw new ManualFlightReviewError('Choose a valid payer share.');
  }
  if (!tenantId || tenantId !== ctx.connection.expected_tenant_id || ctx.connection.disconnected_at) {
    throw new ManualFlightReviewError('Connect the verified Bendigo Flying Club Xero organisation.');
  }
  if (creating || allocating) {
    if (body.confirm !== true) throw new ManualFlightReviewError('Confirm this action for the selected payer.');
    // Like manual membership billing, these explicit actions are scoped to their own invoices.
    // They do not grant permission to the general posting or automatic flight billing paths.
    if (!['inventory_only', 'draft_only', 'posting'].includes(ctx.connection.connection_mode)
      || !hasSharedFlightBillingScope(ctx.connection.scope)) {
      throw new ManualFlightReviewError('Connect the verified club Xero organisation with invoice and payment permissions.');
    }
  }

  const token = crypto.randomUUID();
  const expired = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data: share, error: claimError } = await adminClient.from('flight_charge_shares')
    .update({ operation_token: token, operation_started_at: new Date().toISOString() })
    .eq('id', shareId).or(`operation_token.is.null,operation_started_at.lt.${expired}`)
    .select('*').maybeSingle();
  if (claimError) throw claimError;
  if (!share) throw new ManualFlightReviewError('This payer share is unavailable or another action is running. Refresh and try again.');

  const saveShare = async (changes: Record<string, unknown>) => {
    const { data, error } = await adminClient.from('flight_charge_shares').update(changes)
      .eq('id', shareId).eq('operation_token', token).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new ManualFlightReviewError('The payer share changed while this action was running. Refresh and reconcile Xero.');
  };
  const { request, getInvoice, getFlight, assertNoHold, allocateCredit, makeInvoice } = deps;

  try {
    const flight = await getFlight(share.flight_log_id);
    if (!flight.has_shared_charge || flight.is_test_mode || flight.stripe_mode === 'test' || flight.xero_invoice_id) {
      throw new ManualFlightReviewError('This flight is not eligible for shared Xero billing.');
    }
    const totalCents = Math.round(Number(flight.calculated_cost) * 100);
    const shareCents = Number(share.amount_cents);
    if (creating && body.expectedCents !== shareCents) throw new ManualFlightReviewError('Confirm the current amount for this payer.');
    const { data: member, error: memberError } = await adminClient.from('users')
      .select('is_active, xero_contact_id, xero_tenant_id').eq('id', share.payer_id).single();
    if (memberError) throw memberError;
    const contactId = clean(member.xero_contact_id);
    if (!contactId || (member.xero_tenant_id && member.xero_tenant_id !== tenantId) ||
      (creating && !member.is_active)) {
      throw new ManualFlightReviewError('Link this payer to an active contact in the verified Xero organisation.');
    }
    if ((share.xero_contact_id && share.xero_contact_id !== contactId) ||
      (share.xero_tenant_id && share.xero_tenant_id !== tenantId)) {
      throw new ManualFlightReviewError('This share is already linked to a different Xero contact or organisation. Review it before continuing.');
    }
    await assertNoHold(flight.id);

    const legacyNumber = `BFC-FS-${shareId}`;
    const operation = { db: adminClient, tenantId, operationId: `flight-share-${shareId}`, request };
    const fields = flightInvoiceFields(flight.id, shareId);
    let invoice = share.xero_invoice_id ? await getInvoice(share.xero_invoice_id) : null;
    if (!invoice && creating && !share.xero_invoice_id) {
      const { data: counterpart, error: counterpartError } = await adminClient.from('flight_charge_shares')
        .select('payer_id, amount_cents, xero_contact_id, payer:users!flight_charge_shares_payer_id_fkey(xero_contact_id)')
        .eq('flight_log_id', flight.id).neq('id', shareId).single();
      if (counterpartError) throw counterpartError;
      const otherPayer = Array.isArray(counterpart.payer) ? counterpart.payer[0] : counterpart.payer;
      if (counterpart.xero_contact_id === contactId || otherPayer?.xero_contact_id === contactId) {
        throw new ManualFlightReviewError('Each payer needs a different Xero contact.');
      }
      if (shareCents + Number(counterpart.amount_cents) !== totalCents) {
        throw new ManualFlightReviewError('The two shares no longer match the saved flight total.');
      }
      // A previous fixed-number submission must finish with the number
      // it started with. New submissions record their own durable marker.
      const continueLegacy = share.invoiced_by && !await readFlightInvoiceSubmission(operation);
      invoice = await recoverIssuedFlightInvoice({
        ...operation, readInvoice: getInvoice, contactId,
        flightDate: membershipLocalDate(new Date(flight.start_time)),
        sourceUrl: continueLegacy ? undefined : fields.Url,
        legacyNumber: continueLegacy ? legacyNumber : undefined,
      });
      if (!invoice) {
        if (!policy.postingEnabled) throw new ManualFlightReviewError('Flight invoice posting is paused in Xero settings.');
        const contact = (await request({ path: `Contacts/${encodeURIComponent(contactId)}` }))?.Contacts?.[0];
        if (contact?.ContactID !== contactId || contact.ContactStatus !== 'ACTIVE') {
          throw new ManualFlightReviewError('The selected payer needs an active Xero contact.');
        }
        const payload = await makeInvoice(flight, share, {
          contactId, totalCents, shareCents, ...(continueLegacy && { legacyNumber }),
        });
        await saveShare({ xero_contact_id: contactId, xero_tenant_id: tenantId, invoiced_by: share.invoiced_by ?? actorId });
        invoice = continueLegacy ? (await request({
          method: 'POST', path: 'Invoices', idempotencyKey: operation.operationId, body: { Invoices: [payload] },
        }))?.Invoices?.[0] : await submitNumberedFlightInvoice({
          ...operation, payload: { ...payload, ...fields },
        });
      }
    }

    if (!invoice) throw new ManualFlightReviewError('Create this payer’s Xero invoice before applying credit.');
    const expected = {
      number: share.xero_invoice_number ?? (share.xero_invoice_id ? legacyNumber : undefined),
      contactId, totalCents: shareCents, invoiceId: share.xero_invoice_id,
    };
    let dueCents = verifySharedFlightInvoice(invoice, expected);
    const invoiceNumber = invoice.InvoiceNumber;
    let creditApplied = 0;
    if (allocating && dueCents > 0) {
      if (!share.xero_invoice_id) throw new ManualFlightReviewError('Create the invoice before applying credit.');
      if (share.credit_review_required) {
        throw new ManualFlightReviewError('The previous credit attempt needs reconciliation in Xero. Refresh this invoice after reviewing it.');
      }
      if (!Number.isSafeInteger(body.expectedCents) || dueCents > body.expectedCents) {
        throw new ManualFlightReviewError('The outstanding balance changed. Refresh the invoice and confirm the amount again.');
      }
      // Persist the hold before Xero writes so a timeout cannot silently repeat an allocation.
      await saveShare({ credit_review_required: true });
      const result = await allocateCredit(invoice.InvoiceID, contactId, dueCents / 100);
      creditApplied = result.applied;
      await saveShare({
        credit_allocations: [...share.credit_allocations, ...result.allocations.map(allocation => ({
          ...allocation, appliedBy: actorId, appliedAt: new Date().toISOString(),
        }))],
        credit_review_required: false,
      });
      invoice = await getInvoice(invoice.InvoiceID);
      dueCents = verifySharedFlightInvoice(invoice, { ...expected, number: invoiceNumber });
    }

    await saveShare({
      xero_invoice_id: invoice.InvoiceID, xero_invoice_number: invoice.InvoiceNumber,
      xero_invoice_status: invoice.Status, amount_due_cents: dueCents,
      xero_contact_id: contactId, xero_tenant_id: tenantId,
      ...(creating ? { invoiced_by: share.invoiced_by ?? actorId } : {}),
    });
    return { invoiceNumber: invoice.InvoiceNumber, amountDueCents: dueCents, creditApplied };
  } finally {
    const { error } = await adminClient.from('flight_charge_shares')
      .update({ operation_token: null, operation_started_at: null }).eq('id', shareId).eq('operation_token', token);
    if (error) console.error('Could not release the shared flight billing lease', error.message);
  }
}
