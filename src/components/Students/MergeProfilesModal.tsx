import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Check, CheckCircle2, Loader2, Merge, Search, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';

type Kind = 'user' | 'visitor';
type Side = 'keep' | 'other';
type Candidate = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  role: string;
  created_at: string;
};
type Preview = {
  previewId: string | null;
  login: string | null;
  options: Record<string, Record<Side, string | null> & { selected: Side }>;
  details: Record<string, string | null>;
  blockers: string[];
  counts: Record<string, number>;
  portalBalances: [number, number, number] | null;
  xero: {
    keep: string | null;
    other: string | null;
    keepId: string | null;
    otherId: string | null;
    snapshot: { checkedAt: string; creditCents: number; dueCents: number } | null;
  };
};
const labels: Record<string, string> = {
  name: 'Name',
  email: 'Email',
  mobile_phone: 'Mobile',
  phone: 'Phone',
  home_phone: 'Home phone',
  work_phone: 'Work phone',
  address: 'Address',
  date_of_birth: 'Date of birth',
  alternate_phone: 'Alternate phone',
  occupation: 'Occupation',
  emergency_contact: 'Emergency contact',
};
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50';
const primary = button + ' bg-blue-600 text-white hover:bg-blue-700';
const muted = 'text-slate-600 dark:text-slate-300';
const line = 'border-slate-200 dark:border-slate-700';
const sides: Side[] = ['keep', 'other'];
const titles = ['Find profiles', 'Choose details', 'Review'];

async function request<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc('admin_contact_merge', { p_request: body });
  if (error || !data) {
    if (error?.code === 'P0001') throw new Error(error.message);
    throw new Error(
      body.action === 'confirm'
        ? 'The result could not be confirmed. Refresh the directory and check both profiles before trying again.'
        : 'Could not load the profiles. Check your connection and try again.',
    );
  }
  return data as T;
}

function Finder({ kind, selected, onPick }: { kind: Kind; selected: Candidate[]; onPick: (item: Candidate) => void }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [message, setMessage] = useState('');
  const term = search.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const rows = await request<Candidate[]>({ action: 'search', kind, search: term });
        if (active) {
          setResults(rows);
          setMessage(rows.length ? '' : 'No profiles found. Try a different spelling or email.');
        }
      } catch (error) {
        if (active) setMessage((error as Error).message);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [term, kind]);

  return (
    <div>
      <label className="mb-2 block text-sm font-semibold" htmlFor="merge-search">
        {selected.length ? 'Find the duplicate' : 'Find the profile to keep'}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
        <input
          id="merge-search"
          type="search"
          autoComplete="off"
          placeholder="Name, email or phone"
          maxLength={120}
          value={search}
          className={`min-h-11 w-full rounded-lg border bg-transparent pl-9 pr-3 text-base focus:ring-2 focus:ring-blue-500 ${line}`}
          onChange={(e) => {
            setSearch(e.target.value);
            if (term !== e.target.value.trim()) {
              setResults([]);
              setMessage('Searching…');
            }
          }}
        />
      </div>
      {term.length >= 2 && (
        <div aria-live="polite" className="mt-2">
          {message && <p className={`py-2 text-sm ${muted}`}>{message}</p>}
          {results.map((item) => {
            const chosen = selected.some((row) => row.id === item.id);
            return (
              <button
                type="button"
                key={item.id}
                disabled={chosen}
                onClick={() => onPick(item)}
                className={`flex w-full items-center gap-3 border-b p-3 text-left hover:bg-blue-50 disabled:opacity-50 dark:hover:bg-slate-800 ${line}`}
              >
                <span className="min-w-0 flex-1 break-words">
                  <strong className="text-sm">{item.name}</strong>
                  <span className={`ml-2 text-xs capitalize ${muted}`}>{item.active ? item.role : 'Archived'}</span>
                  <span className={`block text-sm ${muted}`}>
                    {[item.email, item.phone].filter(Boolean).join(' · ')}
                  </span>
                  <span className={`block text-xs ${muted}`}>
                    Added {new Date(item.created_at).toLocaleDateString('en-AU')} · {item.id.slice(0, 8)}
                  </span>
                </span>
                {chosen ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <span className="text-sm font-semibold text-blue-700 dark:text-blue-300">Select</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Impact({ preview }: { preview: Preview }) {
  const { portalBalances, counts, xero } = preview;
  const history = Object.entries(counts).filter(([, count]) => count > 0);
  const contactId = xero.keepId || xero.otherId;
  return (
    <div className="space-y-4">
      <section>
        <h3 className="mb-2 font-semibold">History moving from the duplicate</h3>
        {history.length ? (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {history.map(([key, n]) => (
              <div key={key} className={`flex flex-wrap justify-between gap-1 rounded-lg border px-3 py-2 ${line}`}>
                <dt className={muted}>{key}</dt>
                <dd className="font-semibold">{n}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={muted}>No linked records to move.</p>
        )}
      </section>
      <section className={`space-y-2 rounded-xl border bg-slate-50 p-4 dark:bg-slate-800 ${line}`}>
        <h3 className="font-semibold">Balances and invoices</h3>
        {portalBalances && (
          <p>
            Portal balance <strong>{money.format(portalBalances[2])}</strong> ({money.format(portalBalances[0])} +{' '}
            {money.format(portalBalances[1])})
          </p>
        )}
        <p>
          {contactId ? (
            <>
              Xero contact <strong>{xero.keep || xero.other || 'Linked'}</strong> · {contactId.slice(-8)}
            </>
          ) : (
            'Neither profile has a linked Xero contact.'
          )}
        </p>
        {contactId &&
          (xero.snapshot ? (
            <p>
              Saved Xero credit <strong>{money.format(xero.snapshot.creditCents / 100)}</strong> · Outstanding{' '}
              {money.format(xero.snapshot.dueCents / 100)}
              <span className={`block text-xs ${muted}`}>
                Checked {new Date(xero.snapshot.checkedAt).toLocaleString('en-AU')}
              </span>
            </p>
          ) : (
            <p>No saved Xero balance. Check Xero if you need to verify the amount.</p>
          ))}
        <p className={muted}>
          Xero balances stay separate. This won’t change any invoice, apply credit or move money in Xero.
        </p>
      </section>
    </div>
  );
}

export function MergeProfilesModal({ onClose, onMerged }: { onClose: () => void; onMerged: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const [kind, setKind] = useState<Kind>('user');
  const [selected, setSelected] = useState<Candidate[]>([]);
  const [step, setStep] = useState(0);
  const [choices, setChoices] = useState<Record<string, Side>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
    content.current?.focus();
  }, [step, error, done]);
  const reset = (items: Candidate[]) => {
    setSelected(items);
    setPreview(null);
    setChecked(false);
    setChoices({});
    setError('');
  };
  const advance = async () => {
    if (pending.current || selected.length !== 2) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const body = { kind, keepId: selected[0].id, otherId: selected[1].id, choices };
    try {
      if (step === 2 && preview?.previewId && checked) {
        const result = await request<{ name: string }>({
          ...body,
          action: 'confirm',
          confirmed: true,
          previewId: preview.previewId,
        });
        setDone(result.name);
        onMerged();
      } else if (step !== 2) {
        const next = await request<Preview>({ ...body, action: 'preview' });
        setPreview(next);
        setChecked(false);
        setStep(next.blockers.length ? 1 : step + 1);
      }
    } catch (e) {
      setError((e as Error).message);
      setChecked(false);
      if (step === 2) setStep(1);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const blocked = step === 1 && Boolean(preview?.blockers.length);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="merge-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending.current) onClose();
      }}
      className="m-auto w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-2xl bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex max-h-[90dvh] flex-col text-sm">
        <header className={`flex items-center gap-3 border-b px-4 py-3 sm:px-6 ${line}`}>
          <span className="rounded-xl bg-blue-50 p-2 text-blue-700">
            <Merge className="h-5 w-5" />
          </span>
          <h2 id="merge-title" className="flex-1 text-lg font-semibold">
            Merge profiles
          </h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="rounded-lg p-3">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div
          ref={content}
          tabIndex={-1}
          className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6"
        >
          {done ? (
            <div role="status" className="space-y-3 py-4 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <h3 className="text-lg font-semibold">Profiles merged</h3>
              <p className="break-words">
                The selected details and history are now under <strong>{done}</strong>.
              </p>
            </div>
          ) : (
            <>
              <ol className="grid grid-cols-3 gap-2">
                {titles.map((title, i) => (
                  <li
                    key={title}
                    aria-current={i === step ? 'step' : undefined}
                    className={`border-t-4 pt-2 text-xs font-semibold sm:text-sm ${i <= step ? 'border-blue-600 text-blue-700 dark:text-blue-300' : line + ' ' + muted}`}
                  >
                    {i + 1}. {title}
                  </li>
                ))}
              </ol>
              {error && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">
                  {error}
                </p>
              )}
              {step === 0 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                    {(['user', 'visitor'] as Kind[]).map((k) => (
                      <button
                        type="button"
                        key={k}
                        disabled={busy}
                        aria-pressed={kind === k}
                        className={`min-h-10 rounded-lg font-medium ${kind === k ? 'bg-white text-blue-800 shadow-sm dark:bg-slate-700 dark:text-white' : muted}`}
                        onClick={() => {
                          if (k !== kind) {
                            setKind(k);
                            reset([]);
                          }
                        }}
                      >
                        {k === 'user' ? 'Portal users' : 'Visitors'}
                      </button>
                    ))}
                  </div>
                  <p className={muted}>
                    {kind === 'user'
                      ? 'Keep the login the member uses. The duplicate will close.'
                      : 'Choose two visitor records for the same person. Original booking details stay on file.'}
                  </p>
                </div>
              )}
              {selected.length > 0 && (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {selected.map((item, i) => (
                      <div
                        key={item.id}
                        className={`flex min-w-0 items-start gap-2 rounded-xl border p-3 ${i === 0 ? 'border-blue-300 bg-blue-50 dark:bg-blue-950' : line}`}
                      >
                        <div className="min-w-0 flex-1 break-words">
                          <span className={`text-xs font-semibold ${muted}`}>{i === 0 ? 'Keep' : 'Duplicate'}</span>
                          <p className="font-semibold">{item.name}</p>
                          <p className={muted}>{item.email || item.phone || item.id.slice(0, 8)}</p>
                        </div>
                        {step === 0 && (
                          <button
                            type="button"
                            aria-label={'Remove ' + item.name}
                            disabled={busy}
                            className="p-2"
                            onClick={() => reset(selected.filter((s) => s !== item))}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {step === 0 && selected.length === 2 && (
                    <button
                      type="button"
                      disabled={busy}
                      className={button + ' text-blue-700 dark:text-blue-300'}
                      onClick={() => reset([...selected].reverse())}
                    >
                      <ArrowLeftRight className="h-4 w-4" />
                      Swap profiles
                    </button>
                  )}
                </div>
              )}
              {step === 0 && selected.length < 2 && (
                <Finder
                  key={kind + selected.length}
                  kind={kind}
                  selected={selected}
                  onPick={(item) => reset([...selected, item])}
                />
              )}
              {step === 1 && preview && (
                <>
                  {blocked && (
                    <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-4 text-amber-950">
                      <h3 className="flex items-center gap-2 font-semibold">
                        <AlertTriangle className="h-5 w-5" />
                        Merge paused
                      </h3>
                      {preview.blockers.map((issue) => (
                        <p key={issue}>{issue}</p>
                      ))}
                      {preview.xero.keepId && preview.xero.otherId && (
                        <p>
                          {preview.xero.keep} · {preview.xero.keepId.slice(-8)} / {preview.xero.other} ·{' '}
                          {preview.xero.otherId.slice(-8)}
                        </p>
                      )}
                    </div>
                  )}
                  {!blocked && (
                    <>
                      <p className={muted}>
                        Select the details to keep. Matching and missing details are handled automatically.
                      </p>
                      {Object.entries(labels).map(([key, label]) => {
                        const row = preview.options[key];
                        if (!row || (!row.keep && !row.other)) return null;
                        if (!row.keep || !row.other || row.keep === row.other)
                          return (
                            <div key={key} className="grid grid-cols-[40%_1fr] gap-3">
                              <span className={muted}>{label}</span>
                              <strong className="min-w-0 break-words font-medium">{row.keep || row.other}</strong>
                            </div>
                          );
                        return (
                          <fieldset key={key}>
                            <legend className="mb-1.5 font-medium">{label}</legend>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {sides.map((side) => {
                                const chosen = (choices[key] || row.selected) === side;
                                return (
                                  <label
                                    key={side}
                                    className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 ${chosen ? 'border-blue-500 bg-blue-50 dark:bg-blue-950' : line}`}
                                  >
                                    <input
                                      type="radio"
                                      disabled={busy}
                                      name={key}
                                      value={side}
                                      checked={chosen}
                                      onChange={() => setChoices({ ...choices, [key]: side })}
                                    />
                                    <span className="min-w-0 break-words">{row[side]}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </fieldset>
                        );
                      })}
                    </>
                  )}
                </>
              )}
              {step === 2 && preview && (
                <>
                  <section>
                    <h3 className="mb-2 font-semibold">After merging</h3>
                    <dl className={`space-y-2 rounded-xl border p-4 ${line}`}>
                      {preview.login && (
                        <div className="grid grid-cols-[40%_1fr] gap-3">
                          <dt className={muted}>Login email</dt>
                          <dd className="min-w-0 break-words">{preview.login}</dd>
                        </div>
                      )}
                      {Object.entries(labels)
                        .filter(([key]) => preview.details[key])
                        .map(([key, label]) => (
                          <div key={key} className="grid grid-cols-[40%_1fr] gap-3">
                            <dt className={muted}>{label}</dt>
                            <dd className="min-w-0 break-words">{preview.details[key]}</dd>
                          </div>
                        ))}
                    </dl>
                  </section>
                  <Impact preview={preview} />
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-amber-50 p-4 text-amber-950">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      disabled={busy}
                      checked={checked}
                      onChange={(e) => setChecked(e.target.checked)}
                    />
                    <span>
                      These records belong to the same person.{' '}
                      {kind === 'user'
                        ? 'The duplicate login will close. The retained login and permissions stay the same. '
                        : 'The duplicate visitor will be archived. '}
                      I understand this can’t be undone here.
                    </span>
                  </label>
                </>
              )}
            </>
          )}
        </div>
        <footer className={`flex items-center justify-between gap-2 border-t px-4 py-3 sm:px-6 ${line}`}>
          {done ? (
            <button type="button" className={primary + ' ml-auto'} onClick={onClose}>
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                className={button}
                onClick={() => {
                  if (!step) onClose();
                  else {
                    setError('');
                    setChecked(false);
                    setStep(step - 1);
                  }
                }}
              >
                {step ? 'Back' : 'Cancel'}
              </button>
              {!blocked && (
                <button
                  type="button"
                  disabled={busy || selected.length !== 2 || (step === 2 && !checked)}
                  className={primary}
                  onClick={() => void advance()}
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {['Choose details', 'Preview merge', 'Merge profiles'][step]}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
