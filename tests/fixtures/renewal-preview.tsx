import React from 'react';
import { createRoot } from 'react-dom/client';
import RenewalPage from '../../src/components/Membership/RenewalPage';
import { MembershipRenewalAdmin } from '../../src/components/Membership/MembershipRenewalAdmin';
import { type RequestFn } from '../../src/components/Membership/renewalClient';
import '../../src/index.css';
const query = new URLSearchParams(location.search);
const scenario = query.get('case') || '';
const offer: any = {
  name: 'Alex Taylor',
  membership: 'Full',
  periodId: 'demo',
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
  prepaid: Number(query.get('credit') ?? 7000),
  auto: scenario === 'auto' || query.get('credit') === '0',
  guardianRequired: scenario === 'junior',
  former: scenario === 'former',
  failed: scenario === 'failed',
  reference: 'BFC-EXAMPLE',
};
if (scenario === 'resume') Object.assign(offer, { state: 'checkout', open: false, link: '#fixture' });
let pays = 0;
const fixture: RequestFn = async (action, body = {}) => {
  if (action === 'preview') {
    return {
      year: 2027,
      today: offer.today,
      config: { from: null, account: '', name: '', bsb: '' },
      samples: { 'upcoming-30': { subject: 'Invitation', html: '<p>Preview</p>' } },
      list: ['paid', 'due', 'processing', 'transfer', 'failed', 'cancelled', 'due'].map((state, i) => ({
        name: [
          'Alex Taylor',
          'Sam Guest',
          'Kit Lewis',
          'Lee Knight',
          'Chris Davis',
          'Charlie Smith',
          'Casey Young',
        ][i],
        state,
        id: String(i),
        product: i === 6 ? 'Junior' : 'Full',
        fee: i === 6 ? 7500 : 15000,
        gift: 0,
        issues: i === 6 ? ['Guardian needed'] : [],
        junior: i === 6,
        exit: i === 5 ? { status: 'requested', effective: '2027-07-01', refund: 2500, donation: 1000 } : null,
      })),
    };
  }
  if (action === 'close-checkout') Object.assign(offer, { state: undefined, open: true, link: null });
  if (action === 'stop') offer.auto = false;
  if (action === 'exit-quote') {
    return {
      available: scenario === 'unknown' ? null : offer.prepaid,
      verified: scenario !== 'expired-login',
      refundReady: scenario !== 'no-key',
    };
  }
  if (action === 'exit') {
    return {
      exit: {
        effective: body.effective,
        status: body.review ? 'review' : 'requested',
        donation: body.donation,
        refund: body.review ? 0 : offer.prepaid - Number(body.donation),
      },
    };
  }
  if (action === 'pay') {
    if (++pays !== 1) throw new Error('Duplicate payment');
    if (scenario === 'stale') throw new Error('Your credit changed. Refresh or choose another method.');
    Object.assign(offer, {
      ...body,
      open: false,
      invoice: 'DEMO',
      paid: body.method === 'credit',
      state: body.method === 'bank' ? 'transfer' : 'processing',
      bank: body.method === 'bank' ? { name: 'Demo flying club', bsb: '------', account: '--------' } : null,
      card: { start: offer.start, end: offer.end },
    });
  }
  if (action === 'refresh-payment') offer.paid = true;
  if (action === 'refresh-credit') offer.prepaid = 17500;
  return { ...offer };
};
createRoot(document.getElementById('root')!).render(
  scenario === 'admin'
    ? (
      <div className='mx-auto max-w-5xl p-4'>
        <MembershipRenewalAdmin api={fixture} />
      </div>
    )
    : <RenewalPage api={fixture} />,
);
