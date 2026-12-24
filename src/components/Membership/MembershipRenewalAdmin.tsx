import RenewalWalkthrough from './RenewalWalkthrough';
import React, { useState } from 'react';
import { ChevronRight, Mail, ShieldCheck, Users } from 'lucide-react';
import {
  box,
  date,
  type Exit,
  inputClass,
  money,
  muted,
  panel,
  primary,
  type RequestFn,
  requestRenewal,
  secondary,
} from './renewalClient';

type Row = {
  id: string;
  period?: string;
  invoice?: string;
  name: string;
  product: string;
  state: string;
  fee: number;
  gift: number;
  guardian?: string;
  junior: boolean;
  issues: string[];
  exit?: Exit;
};
type Config = { name: string; bsb: string; account: string; from: number | null };
type Report = {
  list: Row[];
  today: string;
  year: number;
  enabled: boolean;
  stripe: boolean;
  delivery: boolean;
  checkout: boolean;
  config: Config;
  samples: Record<string, { subject: string; html: string }>;
};
const statuses: Record<string, string> = {
  paid: 'Renewed',
  due: 'Awaiting renewal',
  transfer: 'Bank transfer',
  processing: 'Processing',
  received: 'Payment received',
  posting: 'Posting',
  starting: 'Starting',
  checkout: 'Checkout open',
  failed: 'Payment failed',
  review: 'Review',
  cancelled: 'Cancelled',
  exempt: 'Fee exempt',
};
const totals = (rows: Row[], key: 'fee' | 'gift' = 'fee') => rows.reduce((s, r) => s + r[key], 0);
export function MembershipRenewalAdmin({ api = requestRenewal }: { api?: RequestFn } = {}) {
  const [report, setReport] = useState<Report>();
  const [config, setConfig] = useState<Config>();
  const [stage, setStage] = useState('upcoming-30');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, select] = useState('');
  const [field, setField] = useState('');
  const [verified, setVerified] = useState(false);
  const [bank, setBank] = useState<{ name: string; bsb: string; account: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const reset = () => {
    setBank(undefined);
    setField('');
    setVerified(false);
    setNotice('');
    setError('');
  };
  async function run(action = 'preview', fields: Record<string, unknown> = {}) {
    setBusy(true);
    setError('');
    setNotice('');
    setBank(undefined);
    try {
      if (action !== 'preview') {
        const result = await api(action, fields);
        if (result.bank) {
          setBank(result.bank);
          return;
        }
        reset();
        setNotice(
          action === 'test-letter'
            ? 'Test delivery requested.'
            : action === 'assist'
            ? 'Bank transfer requested. Check the invoice before accepting payment.'
            : 'Saved.',
        );
      }
      const data = await api('preview', { year: fields.year || report?.year });
      setReport(data);
      setConfig(data.config);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const list = report?.list || [];
  const paying = list.filter((r) => r.state !== 'exempt');
  const paid = list.filter((r) => r.state === 'paid');
  const refunds = list.filter((r) => r.exit && r.exit.refund > 0 && r.exit.status !== 'processed');
  const attention = (r: Row) =>
    r.issues.length > 0 || ['failed', 'review'].includes(r.state) ||
    r.exit && ['review', 'requested', 'approved'].includes(r.exit.status);
  const shown = list.filter((r) =>
    (filter === 'all' ||
      (filter === 'attention'
        ? attention(r)
        : filter === 'refunds'
        ? refunds.includes(r)
        : filter === 'juniors'
        ? r.junior
        : r.state === filter)) &&
    [r.name, r.product, r.invoice].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  );
  const row = shown.find((r) => r.id === selected);
  const preview = report?.samples[stage];
  const exit = row?.exit;
  return (
    <section className={panel + ' space-y-5'}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2 className='flex items-center gap-2 text-xl font-bold'>
            <Users size={20} />Annual renewals
          </h2>
          <p className={muted}>
            Preview eligibility, fees and messages without sending anything or issuing invoices.
          </p>
        </div>
        <RenewalWalkthrough />
        <button type='button' className={secondary} disabled={busy} onClick={() => run()}>
          {busy ? 'Checking…' : report ? 'Refresh' : 'Preview renewals'}
        </button>
      </div>
      {report && config && (
        <>
          <div className='flex flex-wrap items-center gap-3 text-sm'>
            <label className='font-semibold'>
              Year starting{' '}
              <select
                value={report.year}
                disabled={busy}
                className='rounded-md border bg-transparent py-2'
                onChange={(e) => {
                  reset();
                  select('');
                  void run('preview', { year: Number(e.target.value) });
                }}
              >
                {Array.from(
                  { length: Math.max(6, Number(report.today.slice(0, 4)) - 2023) },
                  (_, i) => 2027 + i,
                ).map((y) => <option key={y}>{y}</option>)}
              </select>
            </label>
            <span className='rounded-full bg-slate-100 px-3 py-1 text-slate-900'>
              {report.enabled ? 'Active' : 'Paused'}
            </span>
            <span>
              Delivery {report.delivery ? 'available' : 'locked'} · Stripe{' '}
              {report.stripe ? 'available' : 'unavailable'}
            </span>
          </div>
          <div className='grid grid-cols-2 gap-3 xl:grid-cols-4'>
            {[
              [
                'Renewed',
                paid.length + ' / ' + paying.length,
                paying.length ? Math.round(paid.length / paying.length * 100) + '% renewed' : 'No fees due',
              ],
              ['Membership fees', money(totals(paid)), money(totals(paying)) + ' at listed fees'],
              [
                'Scholarship gifts',
                money(totals(paid, 'gift')),
                list.filter((r) => r.state === 'transfer').length + ' awaiting transfer',
              ],
              [
                'Refunds requested',
                money(refunds.reduce((n, r) => n + r.exit!.refund, 0)),
                list.filter((r) => attention(r)).length + ' need attention',
              ],
            ].map(([name, value, description]) => (
              <div key={name} className='rounded-xl bg-slate-50 p-4 dark:bg-slate-800'>
                <div className={muted}>{name}</div>
                <div className='my-1 text-xl font-bold tabular-nums'>{value}</div>
                <div className={muted}>{description}</div>
              </div>
            ))}
          </div>
          <div className='flex flex-wrap items-end gap-3'>
            <label className='min-w-0 flex-1 text-sm font-semibold'>
              Search members<input
                value={search}
                className={inputClass}
                placeholder='Name, type or invoice'
                onChange={(e) => {
                  reset();
                  select('');
                  setSearch(e.target.value);
                }}
              />
            </label>
            <label className='text-sm font-semibold'>
              Show<select
                aria-label='Show'
                className={inputClass}
                value={filter}
                onChange={(e) => {
                  reset();
                  select('');
                  setFilter(e.target.value);
                }}
              >
                <option value='all'>Everyone</option>
                <option value='attention'>Needs attention</option>
                <option value='juniors'>Juniors</option>
                <option value='refunds'>Pending refunds</option>
                {Object.entries(statuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          </div>
          <div className='max-h-80 divide-y overflow-auto rounded-xl border'>
            {shown.map((r) => (
              <button
                type='button'
                key={r.id}
                className='grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 p-3 text-left text-sm hover:bg-slate-50 aria-expanded:bg-blue-50 dark:hover:bg-slate-800 dark:aria-expanded:bg-slate-800'
                aria-expanded={selected === r.id}
                disabled={busy}
                onClick={() => {
                  reset();
                  select(selected === r.id ? '' : r.id);
                }}
              >
                <span>
                  <strong>{r.name}</strong> · {r.product}
                  <span className='block text-xs'>{statuses[r.state]} {r.invoice}</span>
                  {attention(r) && (
                    <span className='block text-amber-800 dark:text-amber-200'>
                      {r.issues.join(' · ') ||
                        (r.exit ? 'Credit request · ' + r.exit.status : 'Check payment history')}
                    </span>
                  )}
                </span>
                <span className='font-semibold tabular-nums'>{money(r.fee)}</span>
                <ChevronRight size={16} />
              </button>
            ))}
            {!shown.length && <p className='p-4'>No matching memberships.</p>}
          </div>
          {row && (
            <section className='space-y-3 rounded-xl border border-blue-200 p-4'>
              <h3 className='font-bold'>{row.name} · {statuses[row.state]}</h3>
              {row.junior && !row.exit && (
                <>
                  <p className={muted}>
                    {row.guardian
                      ? 'Verified guardian · ' + row.guardian
                      : 'Confirm the parent or guardian’s identity and authority to manage this membership before linking their verified portal account.'}
                  </p>
                  <label className='block'>
                    Guardian’s portal email<input
                      type='email'
                      value={field}
                      onChange={(e) => {
                        setField(e.target.value);
                        setVerified(false);
                      }}
                      className={inputClass}
                    />
                  </label>
                  <label className='flex items-center gap-3'>
                    <input
                      type='checkbox'
                      className={box}
                      checked={verified}
                      onChange={(e) => setVerified(e.target.checked)}
                    />I verified this guardian’s identity and authority.
                  </label>
                  <button
                    className={secondary}
                    type='button'
                    disabled={busy || !verified || !field}
                    onClick={() => run('guardian', { membershipId: row.id, email: field, verified })}
                  >
                    Link guardian
                  </button>
                  {row.guardian && (
                    <button
                      className={secondary}
                      type='button'
                      disabled={busy}
                      onClick={() =>
                        window.confirm('Remove this guardian’s access?') &&
                        run('guardian', { membershipId: row.id, remove: true })}
                    >
                      Remove access
                    </button>
                  )}
                </>
              )}
              {exit
                ? (
                  <>
                    <p>Ends {date(exit.effective)} · {exit.status}</p>
                    <p>
                      Refund {money(exit.refund)} · Gift {money(exit.donation)}{' '}
                      {exit.refundDue && '· Follow up by ' + date(exit.refundDue)}
                    </p>
                    {exit.status !== 'complete' && exit.status !== 'processed' && (
                      <>
                        <label className='flex items-start gap-3'>
                          <input
                            type='checkbox'
                            className={box}
                            checked={verified}
                            onChange={(e) => setVerified(e.target.checked)}
                          />I checked the member’s identity, eligible credit, open invoices, unbilled flights
                          and any existing payment or refund.
                        </label>
                        {exit.status === 'requested'
                          ? (
                            <button
                              type='button'
                              className={secondary}
                              disabled={busy || !verified}
                              onClick={() => run('approve-return', { id: exit.id, confirm: true })}
                            >
                              Approve for processing
                            </button>
                          )
                          : (
                            <>
                              {exit.status === 'approved' && exit.refund > 0 && (
                                <button
                                  className={secondary}
                                  type='button'
                                  disabled={busy}
                                  onClick={() =>
                                    bank ? setBank(undefined) : run('reveal-bank', { id: exit.id })}
                                >
                                  {bank ? 'Hide bank details' : 'Show verified request details'}
                                </button>
                              )}
                              {bank && <p>{bank.name} · BSB {bank.bsb} · {bank.account}</p>}
                              <label className='block'>
                                Bank or accounting reference<input
                                  className={inputClass}
                                  value={field}
                                  onChange={(e) => setField(e.target.value)}
                                  placeholder='Do not enter bank details'
                                />
                              </label>
                              <p className={muted}>
                                Complete the transfer or scholarship allocation separately. Marking this request
                                processed removes the stored bank details.
                              </p>
                              <button
                                className={secondary}
                                type='button'
                                disabled={busy || !verified || field.trim().length < 3}
                                onClick={() =>
                                  window.confirm('Confirm processing is complete and remove bank details?') &&
                                  run('processed', { id: exit.id, reference: field, confirm: true })}
                              >
                                Mark processed
                              </button>
                            </>
                          )}
                      </>
                    )}
                  </>
                )
                : row.period && row.state === 'due' && report.enabled && config.bsb &&
                    (!row.junior || row.guardian)
                ? (
                  <>
                    <p>
                      Assist by phone or at the clubhouse. This issues an invoice for {money(row.fee)}{' '}
                      and provides bank transfer instructions. Staff cannot authorise a card or use the member’s
                      credit here.
                    </p>
                    <button
                      className={secondary}
                      type='button'
                      disabled={busy}
                      onClick={() =>
                        window.confirm(
                          'Has the member or verified guardian requested this bank transfer invoice?',
                        ) &&
                        run('assist', {
                          periodId: row.period,
                          confirm: true,
                          assistedConsent: true,
                          fee: row.fee,
                        })}
                    >
                      Assist with bank transfer
                    </button>
                  </>
                )
                : !row.junior && <p className={muted}>No payment action required here.</p>}
            </section>
          )}
          <details className='rounded-xl border p-4'>
            <summary className='cursor-pointer font-semibold'>Email previews</summary>
            <div className='mt-3 flex flex-wrap items-center gap-3'>
              <Mail size={18} />
              <select
                aria-label='Message preview'
                className={inputClass + ' max-w-xs'}
                value={stage}
                onChange={(e) => setStage(e.target.value)}
              >
                {Object.keys(report.samples).map((k) => (
                  <option key={k} value={k}>{k === 'upcoming-30' ? 'Renewal invitation' : k}</option>
                ))}
              </select>
              <button
                type='button'
                className={secondary}
                disabled={busy || !report.delivery}
                onClick={() =>
                  window.confirm('Send a sample invitation to your own admin email?') &&
                  run('test-letter', { confirm: true })}
              >
                Send test invitation to me
              </button>
            </div>
            {preview && (
              <>
                <p className='my-3 font-semibold'>{preview.subject}</p>
                <iframe
                  title='Email preview'
                  sandbox=''
                  referrerPolicy='no-referrer'
                  srcDoc={preview.html}
                  className='mx-auto h-[32rem] w-full max-w-xl rounded-lg bg-white'
                />
              </>
            )}
          </details>
          <details className='rounded-xl border p-4'>
            <summary className='cursor-pointer font-semibold'>Campaign settings</summary>
            <div className='mt-4 space-y-4'>
              <label className='block'>
                Show flying highlights from<select
                  className={inputClass}
                  value={config.from || ''}
                  onChange={(e) => setConfig({ ...config, from: Number(e.target.value) || null })}
                >
                  <option value=''>Off</option>
                  {Array.from({ length: 8 }, (_, i) => Math.max(2028, report.year) + i).map((y) => (
                    <option key={y} value={y}>Renewals starting July {y}</option>
                  ))}
                </select>
              </label>
              <p className={muted}>
                Only members with recorded flight hours will see their year in the logbook. The July 2027
                campaign always skips it.
              </p>
              <div className='grid gap-3 md:grid-cols-3'>
                {(['name', 'bsb', 'account'] as const).map((k) => (
                  <label key={k}>
                    {({ name: 'Club account name', bsb: 'Club BSB', account: 'Club account number' })[k]}
                    <input
                      className={inputClass}
                      value={config[k]}
                      onChange={(e) => setConfig({ ...config, [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <p className={muted}>
                Verify these details with the bookkeeper. Leaving all three blank hides bank transfers.
              </p>
              <button
                type='button'
                className={secondary}
                disabled={busy}
                onClick={() => run('settings', config)}
              >
                Save settings
              </button>
              <div className='flex flex-wrap items-center gap-3 border-t pt-4'>
                <ShieldCheck />
                <span>Campaign {report.enabled ? 'active' : 'paused'}</span>
                <button
                  type='button'
                  className={primary}
                  disabled={busy || !report.enabled && (!report.checkout || !report.delivery)}
                  onClick={() =>
                    window.confirm(
                      report.enabled
                        ? 'Pause annual reminders and collections?'
                        : 'Start scheduled invitations and authorised payments on the configured dates?',
                    ) && run('configure', { enabled: !report.enabled, confirm: true })}
                >
                  {report.enabled ? 'Pause campaign' : 'Enable campaign'}
                </button>
              </div>
            </div>
          </details>
        </>
      )}
      {error && <p role='alert' className='text-sm text-red-700 dark:text-red-300'>{error}</p>}
      {notice && <p role='status'>{notice}</p>}
    </section>
  );
}
