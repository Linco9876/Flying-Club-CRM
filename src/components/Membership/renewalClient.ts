import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

export type RenewalMethod = 'credit' | 'card' | 'becs' | 'bank';
export type Exit = {
  id: string;
  effective: string;
  status: string;
  available: number | null;
  refund: number;
  donation: number;
  refundDue: string | null;
};
export interface Offer {
  periodId: string;
  name: string;
  membership: string;
  start: string;
  end: string;
  due: string;
  today: string;
  paidThrough?: string;
  prepaid: number | null;
  minimum: number | null;
  fee: number;
  gift: number;
  credit: number;
  remaining: number | null;
  methods: RenewalMethod[];
  open: boolean;
  canSave: boolean;
  auto: boolean;
  paid: boolean;
  failed?: boolean;
  checkedAt?: string;
  needsLink?: boolean;
  exit?: Exit;
  former?: boolean;
  guardianRequired?: boolean;
  state?: string;
  link?: string;
  reference: string;
  invoice?: string;
  card?: { start: string; end: string };
  bank?: { name: string; bsb: string; account: string };
}
export type RequestFn = (action: string, values?: Record<string, unknown>) => Promise<any>;
export const requestRenewal: RequestFn = async (action, values = {}) => {
  const { data, error } = await supabase.functions.invoke('membership-renewals', {
    body: { ...values, action },
  });
  if (error) {
    throw new Error(
      await getSupabaseFunctionErrorMessage(error, 'Please check your renewal status before trying again.'),
    );
  }
  if (!data || data.error) throw new Error(data?.error || 'Please contact the club.');
  return data;
};
export const money = (n: number) => (n / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
export const date = (s: string) =>
  s
    ? new Date(s.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-AU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Australia/Melbourne',
    })
    : '';
export const amount = (s: string) =>
  /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : s ? NaN : 0;
export const primary =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50';
export const secondary =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
export const panel =
  'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:p-6';
export const inputClass =
  'mt-1 block min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal text-slate-950 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
export const box = 'h-5 w-5 shrink-0 accent-blue-700';
export const muted = 'text-sm leading-6 text-slate-600 dark:text-slate-300';
