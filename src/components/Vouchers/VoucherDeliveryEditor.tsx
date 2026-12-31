import React, { useRef, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import type { TrialFlightVoucher } from '../../types';
import { deliveryTimeInput, deliveryTimeIso } from '../../utils/voucherDeliveryTime';

interface Props {
  voucher: TrialFlightVoucher;
  onSave: (voucher: TrialFlightVoucher, name: string, email: string, sendAt: string | null) => Promise<void>;
}

export function RecipientEmailHint({ email, onChange }: { email: string; onChange: (email: string) => void }) {
  const suggested = email.trim().replace(/@gmail\.com\.[a-z]+$/i, '@gmail.com');
  return suggested !== email.trim() ? (
    <button type="button" onClick={() => onChange(suggested)}
      className="mt-1 block break-all text-left text-xs font-semibold text-amber-800 underline dark:text-amber-200">
      Did you mean {suggested}?
    </button>
  ) : null;
}

const input = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base font-normal text-gray-950 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100';

export function VoucherDeliveryEditor({ voucher, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [scheduled, setScheduled] = useState(false);
  const [time, setTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const paid = voucher.paymentStatus === 'paid';

  const open = () => {
    const date = voucher.recipientDeliveryAt;
    const future = !!date && date.getTime() > Date.now();
    setName(voucher.recipientName ?? '');
    setEmail(voucher.recipientEmail ?? '');
    setScheduled(future);
    setTime(future ? deliveryTimeInput(date) : '');
    setError('');
    dialog.current?.showModal();
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return setError('Enter a valid recipient email address.');
    }
    const original = voucher.recipientDeliveryAt;
    const sendAt = scheduled && original && time === deliveryTimeInput(original)
      ? original.toISOString() : scheduled ? deliveryTimeIso(time) : null;
    if (scheduled && (!sendAt || Date.parse(sendAt) <= Date.now())) {
      return setError('Choose a valid future date and time in Bendigo.');
    }
    setError('');
    setSaving(true);
    try {
      await onSave(voucher, name, email, sendAt ?? null);
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delivery could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <button type="button" onClick={open} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-500/40 dark:bg-gray-900 dark:text-blue-200">
      <Pencil className="h-4 w-4" /> Edit delivery
    </button>
    <dialog ref={dialog} aria-label="Edit voucher delivery" onCancel={event => { if (saving) event.preventDefault(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-0 text-left text-sm font-normal text-gray-900 shadow-xl backdrop:bg-slate-950/50 dark:bg-[#191e27] dark:text-gray-100">
      <form onSubmit={save} onChange={() => setError('')} className="p-5 sm:p-6">
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Edit delivery</h3>
              <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-gray-800"><X className="h-5 w-5" /></button>
            </div>
            <p className="text-gray-600 dark:text-gray-300">{paid ? 'Paid' : 'Awaiting payment'} · {voucher.productName}</p>
          </div>
          <label className="block font-semibold">Recipient name <span className="font-normal">(optional)</span>
            <input className={input} value={name} onChange={e => setName(e.target.value)} maxLength={200} autoComplete="off" />
          </label>
          <div>
            <label className="block font-semibold">Recipient email
              <input className={input} type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} autoComplete="off" />
            </label>
            <RecipientEmailHint email={email} onChange={setEmail} />
          </div>
          <label className="block font-semibold">Send voucher
            <select className={input} value={scheduled ? 'later' : 'first'} onChange={e => setScheduled(e.target.value === 'later')}>
              <option value="first">{paid ? 'As soon as possible' : 'When payment is confirmed'}</option>
              <option value="later">At a scheduled time</option>
            </select>
          </label>
          {scheduled && <label className="block font-semibold">Delivery date and time (Bendigo)
            <input type="datetime-local" className={input} required value={time} onChange={e => setTime(e.target.value)} />
          </label>}
          <p className="rounded-lg bg-blue-50 p-3 leading-5 text-blue-900 dark:bg-blue-900/30 dark:text-blue-100">
            {paid ? scheduled ? 'The voucher will be emailed at the new time.' : 'Saving queues the voucher for the next email run.'
              : 'The payment link stays the same. The voucher will only be emailed after payment.'}
            {!paid && scheduled && ' If payment comes through later, it will be sent then.'}
          </p>
          {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-1 font-semibold">
            <button type="button" className="min-h-11 rounded-lg border border-gray-300 px-3" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="min-h-11 rounded-lg bg-blue-600 px-4 text-white hover:bg-blue-700 disabled:opacity-60">
              {saving ? 'Saving…' : paid && !scheduled ? 'Save and queue email' : 'Save changes'}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  </>;
}
