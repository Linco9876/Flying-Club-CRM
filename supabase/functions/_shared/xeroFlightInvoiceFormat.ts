import { ManualFlightReviewError, cleanFlightText as clean, validFlightUuid as uuid } from './manualFlightInvoiceQuote.ts';

type Request = (args: {
  path: string;
  method?: string;
  body?: Record<string, unknown>;
  idempotencyKey?: string;
}) => Promise<any>;

export function flightInvoiceFields(flightId: string, shareId?: string) {
  const url = new URL('https://portal.bendigoflyingclub.com.au/financial-dashboard');
  url.searchParams.set('view', shareId ? 'shared-flights' : 'flight-invoices');
  url.searchParams.set('flight', flightId);
  if (shareId) url.searchParams.set('share', shareId);
  return { Reference: 'Flight', Url: url.toString() };
}

export function flightHireDescription(rateName: string) {
  switch (clean(rateName).toLowerCase().replace(/[\s_-]/g, '')) {
    case 'prepaid': return 'Aircraft Hire Prepaid';
    case 'payg': return 'Aircraft Hire PAYG';
    default: return clean(rateName) || 'Aircraft Hire';
  }
}

type InvoiceOperation = {
  db: any;
  tenantId: string;
  operationId: string;
  request: Request;
};

export async function recoverIssuedFlightInvoice({
  db, tenantId, operationId, request, readInvoice, contactId, flightDate, sourceUrl, legacyNumber,
}: InvoiceOperation & {
  readInvoice: (id: string) => Promise<any>;
  contactId: string;
  flightDate: string;
  sourceUrl?: string;
  legacyNumber?: string;
}) {
  // The operation log captures successful Xero responses even if the portal
  // loses the response before linking the invoice to a flight.
  if (sourceUrl) {
    const { data: issued, error } = await db.from('xero_operation_log')
      .select('response_summary').eq('tenant_id', tenantId).eq('operation_id', operationId)
      .eq('status', 'confirmed').maybeSingle();
    if (error) throw error;
    const invoiceId = issued?.response_summary?.apiPayload?.Invoices?.[0]?.InvoiceID;
    if (uuid(invoiceId)) {
      const invoice = await readInvoice(invoiceId);
      if (invoice?.InvoiceID !== invoiceId) throw new ManualFlightReviewError('Check the previously issued invoice in Xero.');
      return invoice;
    }
  }

  if (legacyNumber) {
    const where = encodeURIComponent(`InvoiceNumber=="${legacyNumber}"`);
    const found = (await request({ path: `Invoices?where=${where}` }))?.Invoices;
    if (!Array.isArray(found) || found.length > 1) {
      throw new ManualFlightReviewError('Could not verify a unique invoice number in Xero.');
    }
    if (found.length) return found[0];
  }
  if (!sourceUrl) return null;

  // Xero's contact and date filters keep recovery bounded. Match the full
  // internal flight URL locally so the printed reference can remain "Flight".
  const dateParts = flightDate.split('-').map(Number).join(',');
  const where = encodeURIComponent(`Contact.ContactID==Guid("${contactId}")&&Date==DateTime(${dateParts})&&Type=="ACCREC"`);
  const invoices = (await request({ path: `Invoices?where=${where}&page=1` }))?.Invoices;
  if (!Array.isArray(invoices) || invoices.length >= 100) {
    throw new ManualFlightReviewError('Check the payer’s invoices in Xero before trying again.');
  }

  const matches = invoices.filter((invoice: any) => clean(invoice.Url) === sourceUrl);
  if (matches.length > 1 || (matches.length === 1 && !uuid(matches[0].InvoiceID))) {
    throw new ManualFlightReviewError('Could not verify a unique invoice for this flight in Xero.');
  }
  if (!matches.length) return null;
  const invoice = await readInvoice(matches[0].InvoiceID);
  if (invoice?.InvoiceID !== matches[0].InvoiceID) throw new ManualFlightReviewError('Check the linked flight invoice in Xero.');
  return invoice;
}

export async function readFlightInvoiceSubmission({ db, tenantId, operationId }: Omit<InvoiceOperation, 'request'>) {
  const { data, error } = await db.from('xero_operation_log').select('status')
    .eq('tenant_id', tenantId).eq('operation_id', `submission:${operationId}`).maybeSingle();
  if (error) throw error;
  return data;
}

export async function submitNumberedFlightInvoice({
  db, tenantId, operationId, request, payload,
}: InvoiceOperation & { payload: Record<string, unknown> }) {
  const markerId = `submission:${operationId}`;
  const marker = await readFlightInvoiceSubmission({ db, tenantId, operationId });
  if (marker && marker.status !== 'failed') {
    throw new ManualFlightReviewError('The previous invoice submission is still unconfirmed. Check the flight in Xero before issuing another invoice.');
  }

  // Keep this marker separate from request telemetry. If the connection is
  // lost or the edge function stops mid-request, a retry can recover a found
  // invoice but cannot create a second invoice with a freshly allocated number.
  const submission = {
    tenant_id: tenantId,
    operation_id: markerId,
    action: 'Submit flight invoice with Xero numbering',
    status: 'submitted',
    updated_at: new Date().toISOString(),
  };
  const reservation = marker
    ? db.from('xero_operation_log').update(submission)
      .eq('tenant_id', tenantId).eq('operation_id', markerId).eq('status', 'failed')
    : db.from('xero_operation_log').insert(submission);
  const { data: reserved, error: reserveError } = await reservation.select('operation_id').maybeSingle();
  if (reserveError && reserveError.code !== '23505') throw reserveError;
  if (!reserved) throw new ManualFlightReviewError('Another invoice submission is in progress. Check Xero before trying again.');

  try {
    const result = await request({
      method: 'POST', path: 'Invoices?unitdp=4', idempotencyKey: operationId, body: { Invoices: [payload] },
    });
    return result?.Invoices?.[0];
  } catch (error) {
    const status = error instanceof Error && 'status' in error ? error.status : undefined;
    if (status === 400 || status === 401 || status === 403 || status === 422 || status === 429) {
      const { error: markError } = await db.from('xero_operation_log').update({
        status: 'failed', updated_at: new Date().toISOString(),
      }).eq('tenant_id', tenantId).eq('operation_id', markerId);
      if (markError) console.error('Could not record rejected Xero invoice submission', markError.message);
    }
    throw error;
  }
}
