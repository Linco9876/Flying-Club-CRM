import { useId, useState } from 'react';
import { Wallet } from 'lucide-react';
import type { XeroCreditHistoryEntry } from '../../lib/xeroMemberBalance';

const initialCount = 6;
const labels = { overpayment: 'Overpayment', prepayment: 'Prepayment', credit_note: 'Credit note' };

export function XeroCreditHistory({ entries, dateLocale = 'en-AU' }: {
  entries: XeroCreditHistoryEntry[];
  dateLocale?: string;
}) {
  const titleId = useId();
  const [visibleCount, setVisibleCount] = useState(initialCount);
  const formatDate = (date: string) => date
    ? new Date(`${date}T12:00:00`).toLocaleDateString(dateLocale)
    : 'Date unavailable';

  return (
    <section aria-labelledby={titleId} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-[#2c2f36] dark:bg-[#171a21]">
      <div className="flex items-start gap-3 border-b border-gray-200 p-4 dark:border-[#2c2f36] sm:px-5">
        <span className="rounded-lg bg-blue-50 p-2 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200">
          <Wallet className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 id={titleId} className="font-semibold text-gray-900 dark:text-gray-100">Funds &amp; credit history</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">Funds added, credit notes issued and amounts applied to invoices in Xero.</p>
        </div>
      </div>
      {entries.length ? (
        <ul className="divide-y divide-gray-100 dark:divide-[#2c2f36]">
          {entries.slice(0, visibleCount).map(entry => {
            const formatMoney = new Intl.NumberFormat('en-AU', { style: 'currency', currency: entry.currency }).format;
            return (
              <li key={entry.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                  <div>
                    <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{labels[entry.kind]}</p>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{formatDate(entry.date)}</p>
                  </div>
                  <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm tabular-nums sm:text-right">
                    <div>
                      <dt className="text-xs text-gray-500 dark:text-gray-400">{entry.kind === 'credit_note' ? 'Issued' : 'Added'}</dt>
                      <dd className="mt-0.5 font-semibold text-gray-900 dark:text-gray-100">{formatMoney(entry.total)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-gray-500 dark:text-gray-400">Remaining</dt>
                      <dd className="mt-0.5 font-semibold text-gray-900 dark:text-gray-100">{formatMoney(entry.remaining)}</dd>
                    </div>
                  </dl>
                </div>
                {entry.allocations.length > 0 && (
                  <details className="mt-2 text-sm">
                    <summary className="w-fit cursor-pointer rounded font-medium text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300">
                      Credit applied · {formatMoney(entry.allocations.reduce((sum, allocation) => sum + allocation.amount, 0))}
                    </summary>
                    <ul className="mt-2 space-y-1 border-l-2 border-gray-200 pl-3 dark:border-slate-700">
                      {entry.allocations.map(allocation => (
                        <li key={allocation.id} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-xs text-gray-600 dark:text-gray-300">
                          <span>{formatDate(allocation.date)}{allocation.invoiceNumber && ` · ${allocation.invoiceNumber}`}</span>
                          <span className="font-semibold tabular-nums">{formatMoney(allocation.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="p-4 text-sm text-gray-500 dark:text-gray-400 sm:px-5">No funds added or credit notes recorded in Xero yet.</p>}
      {visibleCount < entries.length && (
        <div className="border-t border-gray-100 p-4 dark:border-[#2c2f36] sm:px-5">
          <button type="button" onClick={() => setVisibleCount(count => count + initialCount)}
            className="rounded text-sm font-semibold text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300">
            Show older entries
          </button>
        </div>
      )}
    </section>
  );
}
