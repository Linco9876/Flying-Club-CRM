import { isVoucherPaymentMethod } from '../../utils/billing';

export interface FlightLogPaymentRecord {
  id: string;
  payment_type: string | null;
  payment_status: string | null;
  total_cost: number | string | null;
  calculated_cost: number | string | null;
  xero_invoice_number: string | null;
  xero_invoice_status: string | null;
}

export interface FlightLogReceipt {
  id: string;
  flight_log_id: string;
  amount: number | string;
  verified_status: string | null;
  payment_methods: { name: string } | null;
}

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function AircraftFlightLogPayment({ payment, receipts, emptyText }: {
  payment?: FlightLogPaymentRecord;
  receipts?: FlightLogReceipt[];
  emptyText?: string;
}) {
  const recorded = (receipts ?? []).filter(receipt => Number.isFinite(Number(receipt.amount)) && Number(receipt.amount) > 0);
  const cost = Number(payment?.calculated_cost ?? payment?.total_cost);
  const charge = Number.isFinite(cost) && cost > 0 ? cost : null;
  const method = payment?.payment_type?.trim() || null;
  const paidInXero = payment?.xero_invoice_status?.toUpperCase() === 'PAID';
  const paid = payment?.payment_status === 'paid';
  const voucher = isVoucherPaymentMethod(method);
  const verifiedTotal = recorded.reduce((total, receipt) =>
    receipt.verified_status === 'verified' ? total + Number(receipt.amount) : total, 0);
  const paidAmount = verifiedTotal > 0 ? verifiedTotal : paid && !paidInXero && !voucher ? charge : null;

  if (!recorded.length && !payment?.payment_status && !paidInXero && !payment?.xero_invoice_number && !method && charge === null) {
    return emptyText ? <p className="text-xs text-slate-600 dark:text-slate-300">{emptyText}</p> : null;
  }

  const status = paidInXero ? 'Paid in Xero'
    : paid ? (voucher ? 'Covered by voucher' : 'Paid')
    : payment?.payment_status === 'free' ? 'No charge'
    : ['pending', 'unpaid'].includes(payment?.payment_status || '') ? (paidAmount === null ? 'Payment pending' : 'Balance pending')
    : null;

  return (
    <div className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {paidAmount !== null
          ? <strong className="font-semibold text-slate-900 dark:text-slate-100">{paidInXero ? 'Verified portal receipts' : 'Paid'} {currency.format(paidAmount)}</strong>
          : charge !== null && !voucher
            ? <strong className="font-semibold text-slate-900 dark:text-slate-100">Recorded charge {currency.format(charge)}</strong>
            : null}
        {status && (status !== 'Paid' || paidAmount === null) && <span>{status}</span>}
        {method && <span className="break-words">{method}</span>}
        {payment?.xero_invoice_number && <span className="break-all">Invoice {payment.xero_invoice_number}</span>}
      </p>
      {recorded.length > 0 && (
        <ul aria-label="Recorded payments" className="space-y-0.5">
          {recorded.map(receipt => (
            <li key={receipt.id} className="break-words">
              {receipt.payment_methods?.name || 'Method unavailable'} · {currency.format(Number(receipt.amount))}
              {receipt.verified_status === 'verified' ? ' · Verified' : ' · Awaiting verification'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
