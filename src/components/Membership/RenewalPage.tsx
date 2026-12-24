import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  CalendarDays,
  Check,
  Clock3,
  CreditCard,
  Heart,
  Landmark,
  LockKeyhole,
  Plane,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  amount,
  box,
  date,
  inputClass,
  money,
  muted,
  type Offer,
  panel,
  primary,
  type RenewalMethod,
  type RequestFn,
  requestRenewal,
  secondary,
} from './renewalClient';
import { CancellationReceipt, RenewalCancellation } from './RenewalCancellation';

const styles = {
  credit: [Wallet, 'Prepaid credit'],
  card: [CreditCard, 'Card or digital wallet'],
  becs: [Landmark, 'Bank direct debit (BECS)'],
  bank: [Banknote, 'Bank transfer'],
} as const;
function MembershipCard({ offer }: { offer: Offer }) {
  if (!offer.card) return null;
  return (
    <section
      aria-label='Digital membership card'
      className='mx-auto max-w-md space-y-5 rounded-2xl bg-slate-950 p-6 text-white shadow-lg print:border print:bg-white print:text-black'
    >
      <div className='flex items-center gap-3 font-bold'>
        <Plane className='text-sky-400' />Bendigo Flying Club
      </div>
      <div>
        <h3 className='text-xl font-bold'>{offer.name}</h3>
        <p>{offer.membership} member</p>
      </div>
      <p className='text-sm'>{date(offer.card.start)} – {date(offer.card.end)}</p>
      <button
        className='min-h-11 rounded-lg border border-white/30 px-4 text-sm font-semibold print:hidden'
        onClick={() => window.print()}
      >
        Print or save as PDF
      </button>
    </section>
  );
}
function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className='flex justify-between gap-4'>
      <dt>{label}</dt>
      <dd className='font-semibold tabular-nums'>{value}</dd>
    </div>
  );
}
function Checkout(
  { offer: o, busy, submit, refresh, error, preview }: {
    preview: boolean;
    offer: Offer;
    busy: boolean;
    submit: (values: Record<string, unknown>) => void;
    refresh: () => void;
    error: string;
  },
) {
  const [gift, setGift] = useState('');
  const [other, setOther] = useState(false);
  const [use, setUse] = useState(true);
  const [choice, setChoice] = useState<Exclude<RenewalMethod, 'credit'>>();
  const [annual, setAnnual] = useState(false);
  const [repeatGift, setRepeatGift] = useState(false);
  const [first, setFirst] = useState(false);
  const value = amount(gift);
  const valid = Number.isFinite(value) && (!value || o.minimum != null && value >= o.minimum);
  const total = o.fee + (valid ? value : 0);
  const credit = use ? Math.min(total, o.prepaid ?? 0) : 0;
  const left = total - credit;
  const choices = o.methods.filter((m) => m !== 'credit');
  const method = left === 0
    ? 'credit'
    : choice && choices.includes(choice)
    ? choice
    : choices.length === 1
    ? choices[0]
    : undefined;
  const save = o.canSave && (method === 'card' || method === 'becs');
  function resetConsent() {
    setAnnual(false);
    setRepeatGift(false);
    setFirst(false);
  }
  const tooSmall = save && left < 50;
  const recurring = annual && save;
  return (
    <form
      className='grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(19rem,1fr)]'
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && valid && method && !tooSmall) {
          submit({
            confirm: true,
            method,
            fee: o.fee,
            credit,
            gift: value,
            recurring,
            recurringGift: recurring && repeatGift && value > 0,
            creditFirst: recurring && first,
          });
        }
      }}
    >
      <div className='space-y-5'>
        <section className={panel + ' space-y-4'}>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h2 className='text-xl font-bold'>How would you like to pay?</h2>
            <button
              type='button'
              onClick={refresh}
              disabled={busy}
              className='inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-blue-700 dark:text-blue-300'
            >
              <RefreshCw size={15} />Refresh credit
            </button>
          </div>
          <div className='rounded-xl border border-blue-200 bg-blue-50 p-4 text-blue-950 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100'>
            <div className='flex items-center justify-between gap-2'>
              <span className='flex items-center gap-2 font-bold'>
                <Wallet size={19} />Available prepaid credit
              </span>
              <strong>{o.prepaid === null ? 'Unavailable' : money(o.prepaid)}</strong>
            </div>
            {o.prepaid !== null && o.checkedAt && (
              <p className='mt-1 text-sm'>
                Checked {new Date(o.checkedAt).toLocaleString('en-AU', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Australia/Melbourne',
                })} · Melbourne
              </p>
            )}
            {o.prepaid !== null && o.prepaid > 0 && (
              <label className='mt-2 flex min-h-11 items-center gap-3'>
                <input
                  type='checkbox'
                  className={box}
                  checked={use}
                  onChange={(e) => {
                    setUse(e.target.checked);
                    resetConsent();
                  }}
                />Use {money(Math.min(total, o.prepaid))} towards this renewal
              </label>
            )}
            {credit > 0 && (
              <p className='mt-1 text-sm'>{money((o.prepaid ?? 0) - credit)} will remain available.</p>
            )}
            {o.prepaid === null && (
              <p className='mt-2 text-sm'>Refresh to check your funds or choose another payment method.</p>
            )}
          </div>
          {left > 0
            ? (
              <fieldset className='space-y-2'>
                <legend className='mb-2 text-sm font-semibold'>
                  {credit ? 'Pay the remaining ' + money(left) : 'Choose a payment method'}
                </legend>
                {choices.map((id) => {
                  const [Icon, label] = styles[id];
                  return (
                    <label
                      key={id}
                      className={'flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-4 font-medium ' +
                        (id === method
                          ? 'border-blue-600 ring-1 ring-blue-600'
                          : 'border-slate-300 dark:border-slate-600')}
                    >
                      <input
                        className={box}
                        name='pay'
                        type='radio'
                        checked={method === id}
                        onChange={() => {
                          setChoice(id);
                          resetConsent();
                        }}
                      />
                      <Icon className='shrink-0' size={20} />
                      {label}
                    </label>
                  );
                })}
                {!choices.length && <p>Please contact the club to arrange payment.</p>}
                {tooSmall && (
                  <p role='alert'>For less than $0.50, choose bank transfer or switch off prepaid credit.</p>
                )}
                {method === 'bank' && (
                  <p className={muted}>
                    We’ll issue your invoice and show the club’s bank details and your payment reference. Your
                    membership renews once the payment is matched.
                  </p>
                )}
                {method === 'becs' && (
                  <p className={muted}>
                    You’ll authorise a direct debit securely with Stripe. Confirmation may take several business
                    days.
                  </p>
                )}
                {method === 'card' && (
                  <p className={muted}>Apple Pay and Google Pay are available on supported devices.</p>
                )}
              </fieldset>
            )
            : (
              <p className='flex gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300'>
                <Check size={18} />Your prepaid funds cover the full amount.
              </p>
            )}
          {save && (
            <div className='space-y-3 border-t pt-4'>
              <label className='flex items-start gap-3'>
                <input
                  type='checkbox'
                  className={box}
                  checked={annual}
                  onChange={(e) => {
                    resetConsent();
                    setAnnual(e.target.checked);
                  }}
                />
                <span>
                  <strong>Renew automatically each year</strong>
                  <span className={'mt-1 block ' + muted}>
                    Save this payment method for annual renewal. We’ll notify you before each charge. You can
                    switch this off at any time.
                  </span>
                </span>
              </label>
              {recurring && (
                <label className='flex items-center gap-3'>
                  <input
                    className={box}
                    type='checkbox'
                    checked={first}
                    onChange={(e) => setFirst(e.target.checked)}
                  />Use prepaid funds first each year
                </label>
              )}
            </div>
          )}
        </section>
        {o.minimum !== null && (
          <section className={panel + ' space-y-3'}>
            <h2 className='flex items-center gap-2 text-lg font-bold'>
              <Heart className='shrink-0 text-violet-600' size={21} />Help a future pilot take flight
            </h2>
            <p className={muted}>
              An optional gift to the club scholarship program helps someone take their first flying lessons. It
              will be listed separately on your invoice.
            </p>
            <div className='flex flex-wrap gap-2'>
              {['10', '25', '50', 'Other'].map((v) => {
                const selected = v === 'Other' ? other : !other && gift === v;
                return (
                  <button
                    key={v}
                    type='button'
                    aria-pressed={selected}
                    className={secondary +
                      ' aria-pressed:border-violet-600 aria-pressed:ring-1 aria-pressed:ring-violet-600'}
                    onClick={() => {
                      setOther(!selected && v === 'Other');
                      setGift(selected || v === 'Other' ? '' : v);
                      setRepeatGift(false);
                    }}
                  >
                    {v === 'Other' ? v : '+$' + v}
                  </button>
                );
              })}
            </div>
            {other && (
              <label className='block'>
                Gift amount ($)<input
                  type='text'
                  className={inputClass}
                  value={gift}
                  inputMode='decimal'
                  onChange={(e) => {
                    setGift(e.target.value);
                    setRepeatGift(false);
                  }}
                />
              </label>
            )}
            {!valid && <p role='alert'>Enter at least {money(o.minimum)} with up to two decimal places.</p>}
            {value > 0 && recurring && (
              <label className='flex items-center gap-3'>
                <input
                  className={box}
                  type='checkbox'
                  checked={repeatGift}
                  onChange={(e) => setRepeatGift(e.target.checked)}
                />Include this {money(value)} gift each year
              </label>
            )}
          </section>
        )}
      </div>
      <aside className={panel + ' space-y-5 lg:sticky lg:top-6'}>
        <h2 className='text-xl font-bold'>Your renewal</h2>
        <div>
          <strong>{o.membership} membership</strong>
          <p className={muted}>{date(o.start)} – {date(o.end)}</p>
        </div>
        <dl className='space-y-3 text-sm' aria-live='polite'>
          <Line label='Annual fee' value={money(o.fee)} />
          {valid && value > 0 && <Line label='Scholarship gift' value={money(value)} />}
          {credit > 0 && <Line label='Prepaid funds' value={'−' + money(credit)} />}
          <div className='border-t pt-4 text-lg font-bold'>
            <Line label={left ? 'Left to pay' : 'Extra payment'} value={money(left)} />
          </div>
        </dl>
        {error && <p role='alert' className='text-sm font-semibold text-red-700 dark:text-red-300'>{error}</p>}
        <button type='submit' className={primary + ' w-full'} disabled={busy || !valid || !method || tooSmall}>
          {busy
            ? 'Checking…'
            : method === 'credit'
            ? 'Renew using ' + money(credit) + ' credit'
            : method === 'bank'
            ? 'Create invoice for bank transfer'
            : method
            ? 'Continue to pay ' + money(left)
            : 'Choose how to pay'}
          <ArrowRight className='shrink-0' size={18} />
        </button>
        <p className={muted + ' flex items-start gap-2'}>
          <LockKeyhole className='mt-1 shrink-0' size={15} />
          {method === 'bank'
            ? 'Your transfer reference will appear next.'
            : 'We’ll confirm your renewal once payment is verified.'}
        </p>
        {!preview && (
          <a
            className='inline-flex min-h-11 items-center text-sm font-semibold underline'
            href='/membership#change-membership'
          >
            Change membership type
          </a>
        )}
      </aside>
    </form>
  );
}

export default function RenewalPage(
  props: { api?: RequestFn; preview?: false } | { api: RequestFn; preview: true },
) {
  const { preview = false, api = requestRenewal } = props;
  const id = new URLSearchParams(window.location.search).get('renewal') || 'mine';
  const request = useCallback<RequestFn>((action, fields) => api(action, { ...fields, periodId: id }), [
    api,
    id,
  ]);
  const [offer, setOffer] = useState<Offer>();
  const [cancel, setCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const run = useCallback(async (action: string, fields?: Record<string, unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await request(action, fields);
      if (result.redirect && !preview) {
        window.location.assign(result.redirect);
        return;
      }
      const next = action === 'offer' || action === 'refresh-credit' ? result : await request('offer');
      setOffer(next);
      if (action === 'stop') setMessage('Automatic renewal is off. Your membership is unchanged.');
      if (action === 'offer' && next.open) void request('visit').catch(() => {});
      if (action === 'pay') title.current?.focus();
    } catch (e) {
      if (action === 'pay') {
        try {
          setOffer(await request('offer'));
        } catch {
          setOffer(undefined);
        }
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [request, preview]);
  useEffect(() => {
    void run('offer');
  }, [run]);
  const o = offer;
  const pending = !!o?.state &&
    ['checkout', 'processing', 'starting', 'received', 'posting', 'review', 'transfer'].includes(o.state);
  useEffect(() => {
    if (preview || !pending || !location.search.includes('payment=return')) return;
    const timer = setTimeout(() => void run('refresh-payment'), 1200);
    return () => clearTimeout(timer);
  }, [pending, run, preview]);
  const toggle = (v: boolean) => {
    setCancel(v);
    setError('');
    title.current?.focus();
    if (preview) title.current?.closest('dialog')?.scrollTo(0, 0);
    else window.scrollTo(0, 0);
  };
  return (
    <main className='min-h-screen bg-slate-50 pb-12 text-slate-950 dark:bg-slate-950 dark:text-white'>
      <div className='mx-auto max-w-5xl space-y-5 px-4 sm:px-7'>
        {!preview && (
          <nav className='flex min-h-16 items-center justify-between gap-4 text-sm print:hidden'>
            <a href='/membership' className='flex items-center gap-2 font-semibold'>
              <ArrowLeft size={18} />My membership
            </a>
            <a href='tel:+61497977974' className='font-semibold underline'>0497 977 974</a>
          </nav>
        )}
        <header className='relative isolate overflow-hidden rounded-2xl bg-slate-950 p-6 text-white sm:p-9 print:hidden'>
          <img
            alt=''
            src='/trial-flight-bendigo.webp'
            className='absolute inset-0 -z-20 h-full w-full object-cover object-[50%_74%] opacity-80'
          />
          <div className='absolute inset-0 -z-10 bg-gradient-to-r from-slate-950 via-slate-950/80 to-slate-950/10' />
          <p className='flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-blue-100'>
            <Plane size={18} />Bendigo Flying Club
          </p>
          <h1
            ref={title}
            tabIndex={-1}
            className='mt-4 scroll-mt-48 max-w-xl text-3xl font-bold tracking-tight focus:outline-none sm:text-4xl'
          >
            {cancel
              ? 'Manage membership'
              : o?.exit
              ? 'Thank you for flying with us'
              : o?.paid
              ? 'Membership confirmed'
              : o?.open
              ? 'Another year of flying awaits'
              : 'Your membership'}
          </h1>
          {o?.name && (
            <p className='mt-3 flex flex-wrap items-center gap-2 text-base'>
              <span>{o.name}</span>
              {o.open && (
                <>
                  <CalendarDays className='ml-2' size={17} />Due {date(o.due)}
                </>
              )}
            </p>
          )}
        </header>
        {!o && busy && <p role='status'>Checking your membership…</p>}
        {error && !o?.open && (
          <p role='alert' className={panel}>
            {error} <button className={secondary} onClick={() => run('offer')}>Check again</button>
          </p>
        )}
        {message && <p role='status' className={panel}>{message}</p>}
        {o && (o.exit
          ? (
            <>
              <CancellationReceipt result={o.exit} />
              {o.former && <a className={primary} href='/membership-join'>Rejoin the club</a>}
            </>
          )
          : o.guardianRequired
          ? (
            <p className={panel}>
              A verified parent or guardian can manage this junior membership. Contact the club to confirm their
              email address.
            </p>
          )
          : o.former
          ? (
            <section className={panel}>
              <h2 className='text-xl font-bold'>Welcome back</h2>
              <p className='my-3'>Use your existing account to apply again.</p>
              <a className={primary} href='/membership-join'>Rejoin the club</a>
            </section>
          )
          : cancel
          ? (
            <RenewalCancellation
              preview={preview}
              offer={o}
              request={request}
              back={() => toggle(false)}
              done={(exit) => {
                toggle(false);
                setOffer({ ...o, exit });
              }}
            />
          )
          : (
            <>
              {o.auto && o.open && (
                <p className={panel}>
                  Automatic renewal is on. If you pay now, we’ll skip the automatic payment for this year.
                </p>
              )}
              {o.failed && (
                <p role='alert' className={panel}>
                  Your last payment didn’t complete. Please check your details or choose another way to pay.
                </p>
              )}
              {o.paid
                ? (
                  <div className='space-y-4'>
                    <p className='text-center font-medium'>
                      Thank you for supporting the club. {o.invoice && 'Invoice ' + o.invoice}
                    </p>
                    <MembershipCard offer={o} />
                  </div>
                )
                : pending
                ? (
                  <section className={panel + ' space-y-4'} aria-live='polite'>
                    <h2 className='flex items-center gap-2 text-xl font-bold'>
                      <Clock3 size={22} />
                      {o.bank
                        ? 'Awaiting bank transfer'
                        : o.state === 'review'
                        ? 'We’re checking your payment'
                        : o.state === 'checkout'
                        ? 'Your checkout is open'
                        : 'Payment processing'}
                    </h2>
                    {o.bank
                      ? (
                        <>
                          <dl className='max-w-lg space-y-3'>
                            <Line label='Amount' value={money(o.remaining ?? o.fee + o.gift - o.credit)} />
                            <Line label='Account name' value={o.bank.name} />
                            <Line label='BSB' value={o.bank.bsb} />
                            <Line label='Account number' value={o.bank.account} />
                            <Line label='Reference' value={o.reference} />
                            <Line label='Invoice' value={o.invoice || 'Pending'} />
                          </dl>
                          <p>
                            Use the exact reference above. If you’ve transferred the money, please wait for
                            confirmation.
                          </p>
                        </>
                      )
                      : <p>Don’t pay again. We’ll confirm your renewal once your payment has been verified.</p>}
                    <div className='flex flex-wrap gap-3'>
                      {o.link && (
                        <>
                          <a className={primary} href={o.link}>Resume checkout</a>
                          <button
                            className={secondary}
                            disabled={busy}
                            onClick={() => run('close-checkout', { confirm: true })}
                          >
                            Choose another payment method
                          </button>
                        </>
                      )}
                      <button className={secondary} disabled={busy} onClick={() => run('refresh-payment')}>
                        Check payment status
                      </button>
                    </div>
                  </section>
                )
                : o.open
                ? (
                  <Checkout
                    preview={preview}
                    offer={o}
                    busy={busy}
                    submit={(fields) => run('pay', fields)}
                    refresh={() => run('refresh-credit')}
                    error={error}
                  />
                )
                : (
                  <>
                    <p className={panel}>
                      {o.needsLink
                        ? 'Please contact the club to link your billing account before paying.'
                        : 'There’s no renewal due right now.'}
                    </p>
                    <MembershipCard offer={o} />
                  </>
                )}
              <div className='flex flex-wrap items-center justify-between gap-3 print:hidden'>
                {o.auto && (
                  <button className={secondary} disabled={busy} onClick={() => run('stop')}>
                    Stop automatic renewal
                  </button>
                )}
                <button
                  className='min-h-11 text-sm font-semibold underline'
                  disabled={busy}
                  onClick={() => toggle(true)}
                >
                  Cancel membership
                </button>
              </div>
            </>
          ))}
        {!preview && (
          <footer className={muted + ' text-center print:hidden'}>
            Need a hand? <a className='underline' href='mailto:bfc@bendigoflyingclub.com.au'>Email the club</a>
            {' '}
            or call <a href='tel:+61497977974' className='underline'>0497 977 974</a>.
          </footer>
        )}
      </div>
    </main>
  );
}
