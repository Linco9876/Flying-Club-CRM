import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
export const invoiceMoney = (cents: number) => currency.format(cents / 100);
export const invoiceAction = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800';
export const invoicePrimary = 'inline-flex min-h-10 items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50';
export const invoiceField = 'mt-1 block min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-600 dark:bg-slate-900';

export type InvoiceCreditAmounts = { expectedCents: number; amountCents: number; creditNoteCents: number };
export type InvoiceCreditBalance = { dueCents: number; prepaidCents: number; noteCents: number };

export function InvoiceReviewDialog({ title, subtitle, busy, onClose, children }: {
  title: string; subtitle: string; busy: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-lg overscroll-contain rounded-2xl border border-slate-200 bg-white p-0 text-slate-950 shadow-xl backdrop:bg-slate-950/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <header className="border-b border-slate-200 px-5 py-4 dark:border-slate-700">
      <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 break-words text-sm text-slate-600 dark:text-slate-300">{subtitle}</p>
    </header>
    <div className="space-y-4 p-5 text-sm">{children}</div>
  </dialog>;
}

export function InvoiceAmounts({ rows }: { rows: { label: string; cents: number }[] }) {
  return <dl className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800/70">
    {rows.map(({ label, cents }) => <div key={label} className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="font-semibold tabular-nums">{invoiceMoney(cents)}</dd>
    </div>)}
  </dl>;
}

const decimal = (cents: number) => (cents / 100).toFixed(2);
const toCents = (value: string) => /^\d+(\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : NaN;

export function InvoiceCreditReview({ balance, maxCents = balance.dueCents, requireFull = false, allowNotes = false, busy, onApply }: {
  balance: InvoiceCreditBalance;
  maxCents?: number;
  requireFull?: boolean;
  allowNotes?: boolean;
  busy: boolean;
  onApply: (amounts: InvoiceCreditAmounts) => void;
}) {
  const { dueCents, prepaidCents } = balance;
  const noteCents = allowNotes ? balance.noteCents : 0;
  const limit = Math.min(dueCents, maxCents);
  const [source, setSource] = useState<'prepaid' | 'notes' | 'split'>();
  const [amount, setAmount] = useState<string>();
  const [split, setSplit] = useState<{ prepaid: string; notes: string }>();
  const splitAllowed = noteCents > 0 && prepaidCents > 0;
  const needsSplit = requireFull && Math.max(prepaidCents, noteCents) < limit && prepaidCents + noteCents >= limit;
  const defaultSource = needsSplit ? 'split'
    : prepaidCents > 0 && (!requireFull || prepaidCents >= limit || noteCents === 0) ? 'prepaid' : 'notes';
  const sourceUnavailable = source === 'split' ? !splitAllowed
    : source === 'notes' ? noteCents <= 0 : source === 'prepaid' && prepaidCents <= 0;
  const mode = sourceUnavailable ? defaultSource : source ?? defaultSource;
  const enteredAmount = sourceUnavailable ? undefined : amount;
  const enteredSplit = sourceUnavailable ? undefined : split;
  useEffect(() => {
    if (sourceUnavailable) {
      setSource(undefined);
      setAmount(undefined);
      setSplit(undefined);
    }
  }, [sourceUnavailable]);
  const sourceLimit = Math.min(limit, mode === 'notes' ? noteCents : prepaidCents);
  const initialNotes = Math.min(noteCents, Math.max(Math.floor(limit / 2), limit - prepaidCents));
  const creditNoteCents = mode === 'split' ? toCents(enteredSplit?.notes ?? decimal(initialNotes))
    : mode === 'notes' ? (requireFull ? limit : toCents(enteredAmount ?? decimal(sourceLimit))) : 0;
  const fromPrepaid = mode === 'split' ? toCents(enteredSplit?.prepaid ?? decimal(Math.min(prepaidCents, limit - initialNotes)))
    : mode === 'prepaid' ? (requireFull ? limit : toCents(enteredAmount ?? decimal(sourceLimit))) : 0;
  const amountCents = creditNoteCents + fromPrepaid;
  const valid = Number.isSafeInteger(amountCents) && amountCents > 0 && amountCents <= limit &&
    creditNoteCents <= noteCents && fromPrepaid <= prepaidCents && (!requireFull || amountCents === limit);
  const hasCredit = prepaidCents + noteCents > 0;
  const changeSplit = (key: 'notes' | 'prepaid', value: string) =>
    setSplit(current => ({ notes: current?.notes ?? decimal(initialNotes),
      prepaid: current?.prepaid ?? decimal(Math.min(prepaidCents, limit - initialNotes)), [key]: value }));

  return <section className="space-y-3 text-sm" aria-label="Review account credit">
    <InvoiceAmounts rows={[
      { label: 'Invoice balance', cents: dueCents },
      { label: 'Available prepaid funds', cents: prepaidCents },
      ...(allowNotes ? [{ label: 'Available credit notes', cents: noteCents }] : []),
    ]} />
    {dueCents <= 0 ? <p role="status">This invoice has no outstanding balance.</p>
      : !hasCredit || limit <= 0 ? <p role="status">There is no eligible account credit available.</p>
      : <>
        {splitAllowed && <label className="block max-w-xs font-medium">
          Credit source
          <select className={invoiceField} disabled={busy} value={mode} onChange={event => {
            setSource(event.currentTarget.value as typeof source);
            setAmount(undefined);
            setSplit(undefined);
          }}>
            <option value="prepaid">Prepaid funds</option>
            <option value="notes">Credit notes</option>
            <option value="split">Split credit sources</option>
          </select>
        </label>}
        {mode === 'split' ? <div className="grid gap-3 sm:grid-cols-2">
          <label className="block min-w-0 font-medium">From prepaid funds
            <input inputMode="decimal" className={invoiceField} disabled={busy}
              value={enteredSplit?.prepaid ?? decimal(Math.min(prepaidCents, limit - initialNotes))}
              onChange={event => changeSplit('prepaid', event.target.value)} />
          </label>
          <label className="block min-w-0 font-medium">From credit notes
            <input inputMode="decimal" className={invoiceField} disabled={busy}
              value={enteredSplit?.notes ?? decimal(initialNotes)} onChange={event => changeSplit('notes', event.target.value)} />
          </label>
        </div> : !requireFull && <label className="block max-w-xs font-medium">Credit to apply
          <input inputMode="decimal" className={invoiceField} disabled={busy}
            value={enteredAmount ?? decimal(sourceLimit)} onChange={event => setAmount(event.target.value)} />
        </label>}
        {valid ? <p>Remaining invoice balance <strong>{invoiceMoney(dueCents - amountCents)}</strong></p>
          : <p role="status" className="text-amber-800 dark:text-amber-200">{requireFull
            ? `Select eligible credit covering ${invoiceMoney(limit)}.`
            : `Enter amounts within the available credit and the ${invoiceMoney(limit)} invoice limit.`}</p>}
        <button type="button" className={invoicePrimary} disabled={busy || !valid}
          onClick={() => onApply({ expectedCents: dueCents, amountCents, creditNoteCents })}>
          {busy ? 'Applying credit…' : valid ? `Apply ${invoiceMoney(amountCents)} ${creditNoteCents ? 'account' : 'prepaid'} credit` : 'Apply account credit'}
        </button>
      </>}
  </section>;
}
