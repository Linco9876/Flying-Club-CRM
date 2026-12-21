import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { usesManualInvoiceReview } from '../../utils/flightInvoiceReviewDate';
import { can } from '../../utils/rbac';
import { AircraftFlightLogPayment, type FlightLogPaymentRecord, type FlightLogReceipt } from '../Aircraft/AircraftFlightLogPayment';

interface FlightLogPaymentDetailsProps {
  flightLogId: string;
  startTime: string;
  studentId: string;
  voucherBooking?: boolean;
}

interface SavedPayment extends FlightLogPaymentRecord {
  flight_type_id: string | null;
  invoice_rate_type_id: string | null;
  invoice_delivery_preference: string | null;
  has_shared_charge: boolean;
  comments: string | null;
}

type Details = {
  payment: FlightLogPaymentRecord;
  receipts: FlightLogReceipt[];
  rateName?: string;
  proposed: boolean;
  sharedCharge: boolean;
  delivery: string | null;
  reviewNotes: string[];
};

export function FlightLogPaymentDetails({ flightLogId, startTime, studentId, voucherBooking }: FlightLogPaymentDetailsProps) {
  const { user } = useAuth();
  const viewAll = can(user, 'view-billing');
  const viewOwn = user?.id === studentId && can(user, 'view-billing', 'own');
  const visible = usesManualInvoiceReview(startTime) && (viewAll || viewOwn);
  const [result, setResult] = useState<{ flightLogId: string; details?: Details; error?: boolean }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!visible) return;
    const request = new AbortController();
    const load = async () => {
      try {
        const flightQuery = supabase.from('flight_logs')
          .select('id,payment_type,payment_status,total_cost,calculated_cost,xero_invoice_number,xero_invoice_status,flight_type_id,invoice_rate_type_id,invoice_delivery_preference,has_shared_charge,comments')
          .eq('id', flightLogId).not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test');
        const flight = await (viewAll ? flightQuery : flightQuery.eq('student_id', studentId))
          .abortSignal(request.signal).maybeSingle();
        if (flight.error || !flight.data) throw flight.error ?? new Error('Payment record unavailable');
        const payment: SavedPayment = flight.data;
        const rateId = payment.flight_type_id ?? payment.invoice_rate_type_id;

        const receiptQuery = supabase.from('account_transactions')
          .select('id,flight_log_id,amount,verified_status,payment_methods(name)')
          .eq('flight_log_id', flightLogId).eq('type', 'flight_charge')
          .in('verified_status', ['verified', 'pending']).not('is_test_mode', 'is', true)
          .or('stripe_mode.is.null,stripe_mode.neq.test')
          .order('created_at').order('id');
        const [rate, receipts] = await Promise.all([
          rateId ? supabase.from('flight_types').select('name').eq('id', rateId).abortSignal(request.signal).maybeSingle() : { data: null, error: null },
          payment.has_shared_charge ? { data: [], error: null } :
            (viewAll ? receiptQuery : receiptQuery.eq('user_id', studentId))
              .abortSignal(request.signal).overrideTypes<FlightLogReceipt[], { merge: false }>(),
        ]);
        if (rate.error || receipts.error) throw rate.error ?? receipts.error;
        if (request.signal.aborted) return;
        setResult({ flightLogId, details: {
          payment,
          receipts: receipts.data ?? [],
          rateName: rate.data?.name,
          proposed: !payment.flight_type_id && Boolean(payment.invoice_rate_type_id),
          sharedCharge: payment.has_shared_charge,
          delivery: payment.invoice_delivery_preference,
          reviewNotes: (payment.comments ?? '').split('\n').filter(line =>
            line.startsWith('Goboko billing review: ') || line.startsWith('Billing split for review: ')),
        } });
      } catch {
        if (!request.signal.aborted) setResult({ flightLogId, error: true });
      }
    };
    void load();
    return () => request.abort();
  }, [visible, viewAll, studentId, flightLogId, attempt]);

  if (!visible) return null;
  const current = result?.flightLogId === flightLogId ? result : undefined;
  const details = current?.details;

  return (
    <section aria-label="Payment details" className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800/50">
      <h3 className="font-semibold text-slate-900 dark:text-slate-100">Payment details</h3>
      {!current && <p role="status" className="text-slate-600 dark:text-slate-300">Loading payment details…</p>}
      {current?.error && <p className="text-slate-600 dark:text-slate-300">Payment details could not be loaded.{' '}
        <button type="button" className="font-medium underline" onClick={() => {
          setResult(undefined);
          setAttempt(value => value + 1);
        }}>Try again</button>
      </p>}
      {details && <>
        {details.rateName && <p>{details.proposed ? 'Proposed billing rate' : 'Billing rate'} <strong>{details.rateName}</strong></p>}
        {details.sharedCharge ? <p>Shared flight charge. {viewAll
          ? <Link to={`/financial-dashboard?view=shared-flights&flight=${encodeURIComponent(flightLogId)}`} className="font-medium underline">View payer invoices</Link>
          : <Link to="/billing" className="font-medium underline">View your invoice</Link>}</p> :
          <AircraftFlightLogPayment payment={details.payment} receipts={details.receipts}
            emptyText={voucherBooking ? 'Covered by linked voucher' : 'No payment recorded.'} />}
        {details.delivery && !details.sharedCharge && <p className="text-xs text-slate-600 dark:text-slate-300">
          {details.delivery === 'stripe_link' ? 'Stripe payment link requested' : 'Xero invoice email requested'}
        </p>}
        {details.reviewNotes.map(note => <p key={note} className="break-words text-xs text-slate-600 dark:text-slate-300">{note}</p>)}
        {viewAll && !voucherBooking && !details.sharedCharge && <Link to={`/financial-dashboard?view=flight-invoices&flight=${encodeURIComponent(flightLogId)}`} className="inline-block text-xs font-medium text-blue-700 underline dark:text-blue-300">
          Review in Financial Dashboard
        </Link>}
      </>}
    </section>
  );
}
