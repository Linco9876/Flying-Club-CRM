import { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import type { MembershipFinancialPeriod } from '../../types';
import { InvoiceCreditReview, InvoiceReviewDialog, invoiceAction, invoiceMoney, type InvoiceCreditAmounts } from '../Billing/InvoiceReviewControls';

type Preview = { requestId: string; invoiceId: string; invoiceNumber: string; amountDue: number; availableCredit: number; maximumAmount: number };

export function ApplyMembershipCreditButton({ period, memberName, onApplied }: {
  period: MembershipFinancialPeriod; memberName: string; onApplied: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const submitting = useRef(false);

  async function invoke<T>(body: Record<string, unknown>): Promise<T> {
    const { data, error: failure } = await supabase.functions.invoke('xero-sync', { body: { ...body, periodId: period.id } });
    if (failure) throw new Error(await getSupabaseFunctionErrorMessage(failure, 'Could not check or apply prepaid credit.'));
    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function show() {
    if (submitting.current) return;
    submitting.current = true;
    setOpen(true);
    setBusy(true);
    setError('');
    setResult('');
    setPreview(undefined);
    try {
      setPreview(await invoke<Preview>({ action: 'preview-membership-credit' }));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load prepaid credit.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function apply({ amountCents }: InvoiceCreditAmounts) {
    if (submitting.current || !preview) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const data = await invoke<{ applied: number; remaining: number }>({
        action: 'apply-membership-credit', requestId: preview.requestId, invoiceId: preview.invoiceId,
        expectedDue: preview.amountDue, amount: amountCents / 100, confirm: true,
      });
      setResult(`Applied ${invoiceMoney(Math.round(data.applied * 100))} in Xero. ${invoiceMoney(Math.round(data.remaining * 100))} remains due.`);
      clearXeroReadCache();
      await onApplied().catch(() => setError('Xero confirmed the credit. Refresh the membership details to see its updated balance.'));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not apply prepaid credit.');
      setPreview(undefined);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    <button type="button" onClick={() => void show()} className={invoiceAction}>Review prepaid credit</button>
    {open && <InvoiceReviewDialog title="Review account credit"
      subtitle={[memberName, `Membership ${period.financialYearStart.slice(0, 4)}/${period.financialYearEnd.slice(2, 4)}`, preview?.invoiceNumber].filter(Boolean).join(' · ')}
      busy={busy} onClose={() => setOpen(false)}>
      {busy && !preview && <p role="status">Checking the invoice and prepaid funds in Xero…</p>}
      {preview && !result && <>
        <InvoiceCreditReview key={preview.requestId} busy={busy} maxCents={Math.round(preview.maximumAmount * 100)}
          balance={{ dueCents: Math.round(preview.amountDue * 100), prepaidCents: Math.round(preview.availableCredit * 100), noteCents: 0 }}
          onApply={amounts => void apply(amounts)} />
        <p className="text-slate-600 dark:text-slate-300">Membership invoices use existing overpayments or prepayments.</p>
      </>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {result && <p role="status" className="rounded-lg bg-green-50 p-3 text-green-800 dark:bg-green-950 dark:text-green-200">{result}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {!busy && !result && !preview && <button type="button" className={invoiceAction} onClick={() => void show()}>Refresh credit</button>}
        <button type="button" className={invoiceAction} disabled={busy} onClick={() => setOpen(false)}>Close</button>
      </div>
    </InvoiceReviewDialog>}
  </>;
}
