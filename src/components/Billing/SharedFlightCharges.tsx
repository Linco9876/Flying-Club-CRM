import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { FlightObservations } from './FlightObservations';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

type ChargeAction = 'create-shared-flight-invoice' | 'apply-shared-flight-credit' | 'refresh-shared-flight-invoice';

interface Share {
  id: string;
  flight_log_id: string;
  amount_cents: number;
  amount_due_cents: number | null;
  xero_invoice_number: string | null;
  xero_invoice_status: string | null;
  credit_review_required: boolean;
  payer: { name: string } | null;
  flight: { start_time: string; observations?: string | null; private_aircraft_registration?: string; aircraft: { registration: string } | null } | null;
}

const pageSize = 24;
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const flightDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Sydney' });

export function SharedFlightCharges({ xeroConnected, manualBillingAvailable, postingPaused, creditPaused }: {
  xeroConnected: boolean; manualBillingAvailable: boolean; postingPaused?: boolean; creditPaused?: boolean;
}) {
  const [params] = useSearchParams();
  const flightId = params.get('flight') ?? '';
  const [page, setPage] = useState(0);
  const [shares, setShares] = useState<Share[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ shareId: string; error?: string; message?: string }>();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    const load = async () => {
      const query = supabase.from('flight_charge_shares')
        .select('id,flight_log_id,amount_cents,amount_due_cents,xero_invoice_number,xero_invoice_status,credit_review_required,payer:users!flight_charge_shares_payer_id_fkey(name),flight:flight_logs(start_time,observations,private_aircraft_registration,aircraft:aircraft_id(registration))')
        .order('created_at', { ascending: false }).order('flight_log_id').order('payer_order');
      const { data, error } = await (flightId ? query.eq('flight_log_id', flightId) : query.range(page * pageSize, (page + 1) * pageSize - 1));
      if (!active) return;
      if (error) setLoadError('Shared flight charges could not be loaded.');
      else setShares((data ?? []) as unknown as Share[]);
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [page, revision, flightId]);

  async function runAction(share: Share, action: ChargeAction) {
    const applyingCredit = action === 'apply-shared-flight-credit';
    const createInvoice = action === 'create-shared-flight-invoice';
    const payer = share.payer?.name || 'this payer';
    if (createInvoice && !window.confirm(postingPaused ? `Check Xero for an existing invoice for ${payer}?`
      : `Create a Xero invoice for ${payer} for ${aud.format(share.amount_cents / 100)}?`)) return;
    if (applyingCredit && !window.confirm(`Apply available prepaid credit from ${payer} to their invoice, up to ${aud.format((share.amount_due_cents ?? 0) / 100)}?`)) return;

    setBusy(share.id);
    setFeedback(undefined);
    try {
      const { data, error } = await supabase.functions.invoke('xero-sync', { body: {
        action, shareId: share.id, confirm: true,
        expectedCents: applyingCredit ? share.amount_due_cents : share.amount_cents,
      } });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'The Xero action could not be completed.'));
      if (data?.error) throw new Error(data.error);
      setFeedback({ shareId: share.id, message: applyingCredit
        ? data.creditApplied > 0 ? `Applied ${aud.format(data.creditApplied)} in prepaid credit.` : 'No prepaid credit was applied.'
        : createInvoice ? `Invoice ${data.invoiceNumber} is linked in Xero.` : 'Invoice status refreshed.' });
    } catch (error) {
      setFeedback({ shareId: share.id, error: error instanceof Error ? error.message : 'The Xero action failed.' });
    } finally {
      setBusy(null);
      setRevision(value => value + 1);
    }
  }

  if (loading && !shares.length) return <PortalSectionLoader compact message="Loading shared flight charges" />;
  if (loadError) return <p role="alert" className="text-sm">{loadError}{' '}
    <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Try again</button>
  </p>;

  const groups = new Map<string, Share[]>();
  for (const share of shares) {
    groups.set(share.flight_log_id, [...(groups.get(share.flight_log_id) ?? []), share]);
  }
  const actionClass = 'min-h-10 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-slate-600';
  return (
    <div className="space-y-4">
      {flightId && <Link className="text-sm font-semibold text-blue-700 underline dark:text-blue-300"
        to="/financial-dashboard?view=shared-flights" onClick={() => setPage(0)}>Show all shared flight charges</Link>}
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Create each invoice and apply prepaid credit in separate steps. The two payers share one flight log.
      </p>
      {postingPaused && <p className="text-sm text-amber-800 dark:text-amber-200">New shared flight invoices are paused in Xero settings.</p>}
      {creditPaused && <p className="text-sm text-amber-800 dark:text-amber-200">Prepaid credit allocation is paused in Xero settings.</p>}
      {!manualBillingAvailable && <p className="text-sm text-amber-800 dark:text-amber-200">
        Connect the verified club Xero organisation with invoice and payment permissions to use these controls.
      </p>}
      {!groups.size && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm dark:border-slate-700 dark:bg-slate-900">There are no shared flight charges on this page.</p>}
      {[...groups].map(([flightId, flightShares]) => {
        const flight = flightShares[0]?.flight;
        if (!flight) return null;
        return <section key={flightId} className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
          <h3 className="bg-slate-50 px-4 py-3 text-sm font-semibold dark:bg-slate-800">
            {flight.private_aircraft_registration || flight.aircraft?.registration || 'Flight'} · {flightDate.format(new Date(flight.start_time))}
          </h3>
          {flight.observations?.trim() && <div className="p-4">
            <FlightObservations observations={flight.observations} />
          </div>}
          {flightShares.map(share => (
            <div key={share.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{share.payer?.name || 'Member'}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {share.xero_invoice_number
                      ? `${share.xero_invoice_number} · ${share.amount_due_cents === 0 ? 'Paid' : aud.format((share.amount_due_cents ?? share.amount_cents) / 100) + ' outstanding'}`
                      : 'Awaiting invoice'}
                  </p>
                </div>
                <p className="font-semibold tabular-nums">{aud.format(share.amount_cents / 100)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!share.xero_invoice_number ? <button type="button" className={actionClass}
                  disabled={loading || busy !== null || !manualBillingAvailable}
                  onClick={() => void runAction(share, 'create-shared-flight-invoice')}>{postingPaused ? 'Recover existing Xero invoice' : 'Create Xero invoice'}</button> : <>
                  <button type="button" className={actionClass}
                    disabled={loading || busy !== null || !manualBillingAvailable || creditPaused || share.credit_review_required || !share.amount_due_cents}
                    onClick={() => void runAction(share, 'apply-shared-flight-credit')}>Apply prepaid credit</button>
                  <button type="button" className={actionClass} disabled={loading || busy !== null || !xeroConnected}
                    onClick={() => void runAction(share, 'refresh-shared-flight-invoice')}>Refresh invoice</button>
                </>}
              </div>
              {busy === share.id && <p role="status" className="text-sm">Contacting Xero…</p>}
              {share.credit_review_required && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
                The previous credit attempt needs review in Xero before taking further credit.
              </p>}
              {feedback?.shareId === share.id && <p role={feedback.error ? 'alert' : 'status'} className="text-sm">
                {feedback.error || feedback.message}
              </p>}
            </div>
          ))}
        </section>;
      })}
      {!flightId && (page > 0 || shares.length === pageSize) && <div className="flex gap-2">
        <button type="button" className={actionClass} disabled={page === 0 || loading || busy !== null}
          onClick={() => setPage(value => value - 1)}>Previous</button>
        <button type="button" className={actionClass} disabled={shares.length < pageSize || loading || busy !== null}
          onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
    </div>
  );
}
