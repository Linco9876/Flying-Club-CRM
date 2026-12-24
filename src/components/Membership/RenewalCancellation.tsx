import React, { useState } from 'react';
import { Banknote, Heart, ShieldCheck } from 'lucide-react';
import {
  amount,
  box,
  date,
  type Exit,
  inputClass,
  money,
  muted,
  type Offer,
  panel,
  primary,
  type RequestFn,
  secondary,
} from './renewalClient';

export function CancellationReceipt({ result }: { result: Exit }) {
  const future =
    result.effective > new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());
  return (
    <section className={panel + ' space-y-3'} aria-live='polite'>
      <ShieldCheck className='text-emerald-600' size={32} />
      <h2 className='text-2xl font-bold'>{future ? 'Renewal cancelled' : 'Membership cancelled'}</h2>
      <p>Your membership {future ? 'ends' : 'ended'} on {date(result.effective)}. Automatic renewal is off.</p>
      {result.status === 'review' && (
        <p>
          We’ll review your credit and any pending payments, then contact you. No funds have been donated or
          refunded.
        </p>
      )}
      {result.donation > 0 && (
        <p>Thank you for choosing to give {money(result.donation)} to the scholarship program.</p>
      )}
      {result.refund > 0 && (
        <p>
          {result.status === 'processed' ? 'Refund processed' : 'Refund requested'} ·{' '}
          {money(result.refund)}. Please allow up to 10 business days for the funds to reach your account. If
          you haven’t received the funds or heard from us by then, please contact the club.
        </p>
      )}
      <p className={muted}>Thank you for being part of Bendigo Flying Club. You’re always welcome back.</p>
    </section>
  );
}
export function RenewalCancellation(
  { offer, request, back, done, preview = false }: {
    preview?: boolean;
    offer: Offer;
    request: RequestFn;
    back: () => void;
    done: (x: Exit) => void;
  },
) {
  const [when, setWhen] = useState(offer.paidThrough ? 'end' : 'now');
  const [quote, setQuote] = useState<{ available: number | null; refundReady: boolean; verified: boolean }>();
  const [choice, setChoice] = useState('');
  const [gift, setGift] = useState('');
  const [feedback, setFeedback] = useState('');
  const [bank, setBank] = useState(
    preview
      ? { name: 'Sample only', bsb: '000000', account: '00000000', confirm: '00000000' }
      : { name: '', bsb: '', account: '', confirm: '' },
  );
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const effective = when === 'now' ? offer.today : offer.paidThrough;
  const available = quote?.available ?? 0;
  const review = quote?.available === null || choice === 'review';
  const donation = choice === 'donate' ? available : choice === 'split' ? amount(gift) : 0;
  const refund = review ? 0 : available - donation;
  const validBank = bank.name.trim().length >= 2 && /^\d{6}$/.test(bank.bsb) &&
    /^\d{5,10}$/.test(bank.account) && bank.account === bank.confirm;
  const valid = review || !available ||
    Boolean(
      choice && Number.isFinite(donation) && (choice !== 'split' || donation > 0 && donation < available) &&
        (!donation || consent) && (!refund || validBank),
    );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (quote && !valid) return;
      if (!quote) {
        setQuote(await request('exit-quote'));
        return;
      }
      const result = await request('exit', {
        when,
        effective,
        confirm: true,
        review,
        feedback,
        available,
        donation,
        giftConsent: consent,
        ...(refund ? { bank } : {}),
      });
      done(result.exit);
    } catch (e) {
      setError((e as Error).message);
      setQuote(undefined);
      setChoice('');
      setConsent(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className={panel + ' mx-auto max-w-2xl space-y-5'}>
      <h2 className='text-xl font-bold'>When would you like to finish?</h2>
      <p className={muted}>
        Cancelling stops future automatic payments. Payments already submitted may still settle. You can also
        keep your membership and simply switch off automatic renewal.
      </p>
      <fieldset className='space-y-3' disabled={busy}>
        <legend className='sr-only'>Membership end date</legend>
        {offer.paidThrough && (
          <label className='flex items-center gap-3'>
            <input
              type='radio'
              name='when'
              className={box}
              checked={when === 'end'}
              onChange={() => setWhen('end')}
            />Don’t renew · keep membership through{' '}
            {date(new Date(Date.parse(offer.paidThrough) - 86400000).toISOString())}
          </label>
        )}
        <label className='flex items-center gap-3'>
          <input
            type='radio'
            name='when'
            className={box}
            checked={when === 'now'}
            onChange={() => setWhen('now')}
          />Resign today · {date(offer.today)}
        </label>
      </fieldset>
      <label className='block font-semibold'>
        Anything you’d like us to know? (optional)<textarea
          className={inputClass}
          maxLength={500}
          rows={2}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
        />
      </label>
      {quote && (
        <div className='space-y-4 border-t pt-4' aria-live='polite'>
          {quote.available === null
            ? (
              <p>
                We need to review your credit and any pending charges. You can still cancel. The club will
                follow up.
              </p>
            )
            : available === 0
            ? <p>You have no available prepaid credit to return.</p>
            : (
              <>
                <h3 className='text-lg font-bold'>{money(available)} in available prepaid funds</h3>
                <p className={muted}>
                  A gift to the club scholarship program can help a new pilot begin their aviation journey. The
                  choice is yours.
                </p>
                {!quote.verified && (
                  <p>Sign in again to give us payment instructions, or request a review below.</p>
                )}
                <fieldset className='space-y-2'>
                  <legend className='sr-only'>Choose what happens to your prepaid funds</legend>
                  {([['donate', 'Donate my balance', Heart], ['refund', 'Request a refund', Banknote], [
                    'split',
                    'Donate part and refund the rest',
                    Heart,
                  ], ['review', 'Ask the club to contact me', ShieldCheck]] as const).map(
                    ([id, label, Icon]) => {
                      if (id === 'split' && available < 2) return null;
                      if (id !== 'review' && (!quote.verified || !quote.refundReady && id !== 'donate')) {
                        return null;
                      }
                      return (
                        <label
                          key={id}
                          className='flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-3'
                        >
                          <input
                            className={box}
                            type='radio'
                            name='choice'
                            checked={choice === id}
                            onChange={() => {
                              setChoice(id);
                              setConsent(false);
                            }}
                          />
                          <Icon size={18} />
                          {label}
                        </label>
                      );
                    },
                  )}
                </fieldset>
                {choice === 'split' && (
                  <label className='block'>
                    Donation amount ($)<input
                      className={inputClass}
                      inputMode='decimal'
                      value={gift}
                      onChange={(e) => {
                        setGift(e.target.value);
                        setConsent(false);
                      }}
                      required
                    />
                  </label>
                )}
                {choice === 'split' && !(donation > 0 && donation < available) && (
                  <p>Choose an amount between $0.01 and {money(available - 1)}.</p>
                )}
                {donation > 0 && donation <= available && (
                  <label className='flex items-center gap-2'>
                    <input
                      type='checkbox'
                      className={box}
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />I confirm my gift of {money(donation)}.
                  </label>
                )}
                {choice && refund > 0 && (
                  <fieldset className='space-y-3'>
                    <legend className='font-bold'>Return {money(refund)} to my bank account</legend>
                    {(['name', 'bsb', 'account', 'confirm'] as const).map((key) => (
                      <label key={key} className='block'>
                        {({
                          name: 'Account holder name',
                          bsb: 'BSB (6 digits)',
                          account: 'Account number',
                          confirm: 'Confirm account number',
                        })[key]}
                        <input
                          required
                          readOnly={preview}
                          autoComplete='off'
                          className={inputClass}
                          inputMode={key === 'name' ? 'text' : 'numeric'}
                          value={bank[key]}
                          minLength={key === 'name' ? 2 : 5}
                          maxLength={key === 'name' ? 100 : key === 'bsb' ? 6 : 10}
                          pattern={key === 'name' ? undefined : key === 'bsb' ? '[0-9]{6}' : '[0-9]{5,10}'}
                          onChange={(e) =>
                            setBank({
                              ...bank,
                              [key]: key === 'name' ? e.target.value : e.target.value.replace(/\D/g, ''),
                            })}
                        />
                      </label>
                    ))}
                    {bank.confirm && bank.account !== bank.confirm && (
                      <p role='alert'>The account numbers don’t match.</p>
                    )}
                    <p className={muted}>
                      The finance team will verify your request. Please allow up to 10 business days for your
                      refund. If you haven’t received it or heard from us by then, please contact the club.
                    </p>
                  </fieldset>
                )}
              </>
            )}
          <p className='font-semibold'>Your membership will end on {date(effective!)}.</p>
        </div>
      )}
      {error && <p role='alert'>{error}</p>}
      <div className='flex flex-wrap gap-3'>
        <button type='button' className={secondary} disabled={busy} onClick={back}>Keep membership</button>
        <button
          className={quote
            ? 'min-h-12 rounded-xl bg-red-700 px-5 py-3 font-semibold text-white disabled:opacity-50'
            : primary}
          disabled={busy || !!quote && !valid}
        >
          {busy ? 'Checking…' : quote ? 'Confirm cancellation' : 'Check my credit'}
        </button>
      </div>
    </form>
  );
}
