import React, { useMemo, useRef, useState } from 'react';
import { Eye, RotateCcw, X } from 'lucide-react';
import RenewalPage from './RenewalPage';
import { type Offer, type RequestFn, secondary } from './renewalClient';

// Deliberately separate from the member API. Nothing from the preview is sent or stored.
function simulation(balance: number): RequestFn {
  const sample: Offer = {
    name: 'Alex Taylor',
    membership: 'Full',
    periodId: 'preview',
    fee: 15000,
    minimum: 100,
    methods: ['credit', 'card', 'becs', 'bank'],
    canSave: true,
    open: true,
    today: '2027-06-05',
    start: '2027-07-01',
    due: '2027-07-01',
    end: '2028-06-30',
    paidThrough: '2027-07-01',
    prepaid: balance,
    auto: true,
    paid: false,
    reference: 'BFC-EXAMPLE',
    gift: 0,
    credit: 0,
    remaining: null,
  };
  function finish() {
    sample.state = 'paid';
    sample.remaining = 0;
    sample.paid = true;
    sample.invoice = 'EXAMPLE';
    sample.card = { start: sample.start, end: sample.end };
  }
  return async (action, body = {}) => {
    switch (action) {
      case 'offer':
      case 'visit':
      case 'refresh-credit':
        break;
      case 'stop':
        sample.auto = false;
        break;
      case 'exit-quote':
        return { available: balance, verified: true, refundReady: true };
      case 'exit':
        return {
          exit: {
            id: 'preview',
            effective: body.effective,
            status: body.review ? 'review' : balance ? 'requested' : 'complete',
            available: balance,
            refund: body.review ? 0 : balance - Number(body.donation),
            donation: body.donation,
          },
        };
      case 'pay':
        sample.open = false;
        sample.gift = Number(body.gift);
        sample.credit = Number(body.credit);
        sample.remaining = sample.fee + sample.gift - sample.credit;
        sample.auto = sample.auto || body.recurring === true;
        if (body.method === 'bank') {
          sample.bank = { name: 'Example only', bsb: '------', account: '--------' };
          sample.invoice = 'EXAMPLE';
          sample.state = 'transfer';
        } else if (body.method === 'credit') finish();
        else sample.state = 'processing';
        break;
      case 'refresh-payment':
        finish();
        break;
      default:
        throw new Error('This action is unavailable in the preview.');
    }
    return { ...sample };
  };
}

export default function RenewalWalkthrough() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [balance, setBalance] = useState(7000);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);

  const reset = () => {
    setVersion((v) => v + 1);
    dialog.current?.scrollTo(0, 0);
  };
  return (
    <>
      <button
        type='button'
        className={secondary}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Eye size={18} />Preview member experience
      </button>
      <dialog
        aria-labelledby='renewal-demo'
        ref={dialog}
        onClose={() => {
          setOpen(false);
          reset();
        }}
        className='m-auto w-full max-w-6xl max-h-[96dvh] overflow-auto overscroll-contain rounded-xl bg-slate-50 p-0 shadow-xl backdrop:bg-slate-950/70 dark:bg-slate-950'
      >
        <div className='sticky top-0 z-20 flex flex-wrap items-center gap-3 bg-blue-950 p-4 text-white'>
          <div className='min-w-0 flex-1 basis-60'>
            <h2 id='renewal-demo' className='font-bold'>Member preview · Sample data</h2>
            <p className='text-sm text-blue-100'>No payments, invoices, emails or changes to memberships.</p>
          </div>
          <select
            aria-label='Sample prepaid credit'
            className='min-h-11 rounded-lg bg-white px-2 text-sm text-slate-950'
            value={balance}
            onChange={(e) => {
              setBalance(Number(e.target.value));
              reset();
            }}
          >
            <option value={7000}>$70 credit</option>
            <option value={20000}>$200 credit</option>
            <option value={0}>No credit</option>
          </select>
          <button
            type='button'
            aria-label='Reset preview'
            title='Reset preview'
            onClick={reset}
            className='rounded-lg p-3 hover:bg-white/15'
          >
            <RotateCcw size={18} />
          </button>
          <button
            type='button'
            aria-label='Close preview'
            title='Close preview'
            onClick={() => dialog.current?.close()}
            className='rounded-lg p-3 hover:bg-white/15'
          >
            <X size={18} />
          </button>
        </div>
        {open && <Demo key={version} balance={balance} />}
      </dialog>
    </>
  );
}
function Demo({ balance }: { balance: number }) {
  const api = useMemo(() => simulation(balance), [balance]);
  return <RenewalPage preview api={api} />;
}
