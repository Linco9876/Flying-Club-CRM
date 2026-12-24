import { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import type { MembershipFinancialPeriod } from '../../types';
import { InvoiceAmounts, InvoiceReviewDialog, invoiceAction, invoiceField, invoicePrimary } from '../Billing/InvoiceReviewControls';

export function ManualMembershipInvoiceButton({ period, memberName, onCreated }: {
  period: MembershipFinancialPeriod; memberName: string; onCreated: () => Promise<unknown>;
}) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [open, setOpen] = useState(false);
  const [dueDate, setDueDate] = useState(period.dueDate > today ? period.dueDate : today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const submitting = useRef(false);
  const scholarshipCents = Math.round((period.scholarshipContributionAmount ?? 0) * 100);
  const totalCents = Math.round(period.amountDue * 100);

  async function create() {
    if (submitting.current || !dueDate || dueDate < today) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const { data, error: failure } = await supabase.functions.invoke('xero-sync', { body: {
        action: 'manual-membership-invoice', periodId: period.id, expectedAmount: period.amountDue, dueDate, confirm: true,
      } });
      if (failure) throw new Error(await getSupabaseFunctionErrorMessage(failure, 'Could not create the membership invoice.'));
      if (data?.error) throw new Error(data.error);
      if (!data?.invoiceId) throw new Error('Xero did not confirm an invoice. Refresh before retrying.');
      setResult(`Invoice ${data.invoiceNumber || data.invoiceId} is ready in Xero.`);
      clearXeroReadCache();
      await onCreated().catch(() => setError('Xero confirmed the invoice. Refresh the membership details to see it.'));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not create the membership invoice.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (period.paymentFirst) return null;
  return <>
    <button type="button" onClick={() => { setOpen(true); setError(''); }} className={invoiceAction}>Review membership invoice</button>
    {open && <InvoiceReviewDialog title="Review membership invoice"
      subtitle={`${memberName} · ${period.financialYearStart.slice(0, 4)}/${period.financialYearEnd.slice(2, 4)}`}
      busy={busy} onClose={() => setOpen(false)}>
      <InvoiceAmounts rows={[
        ...(scholarshipCents ? [{ label: 'Membership fee', cents: totalCents - scholarshipCents }, { label: 'Scholarship contribution', cents: scholarshipCents }] : []),
        { label: 'Invoice total incl. GST', cents: totalCents },
      ]} />
      <label className="block font-medium">Due date
        <input type="date" className={invoiceField} min={today} value={dueDate} disabled={busy || Boolean(result)}
          onChange={event => setDueDate(event.target.value)} />
      </label>
      {!result && <p className="text-slate-600 dark:text-slate-300">After approval, apply prepaid funds separately or match the payment in Xero.</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {result && <p role="status" className="text-green-800 dark:text-green-200">{result}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className={invoiceAction}>{result ? 'Close' : 'Cancel'}</button>
        {!result && <button type="button" disabled={busy || !dueDate || dueDate < today} onClick={() => void create()} className={invoicePrimary}>
          {busy ? 'Checking Xero…' : 'Approve and create Xero invoice'}
        </button>}
      </div>
    </InvoiceReviewDialog>}
  </>;
}
