import React from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';

export interface XeroMappingVersion {
  id: string;
  version: number;
  status: 'draft' | 'approved' | 'retired';
  effective_from: string | null;
  approval_note: string | null;
  xero_mapping_entries?: Array<{
    purpose: string;
    metadata?: { config?: { itemCode?: string }; source?: string };
    xero_object_id: string;
    xero_code: string | null;
    xero_name: string | null;
    tax_type: string | null;
    impact_preview: {
      grossAmount?: number;
      netAmount?: number;
      gstAmount?: number;
    };
  }>;
}

export interface AccountingReviewRow {
  key: string;
  label: string;
  source: string;
  required: boolean;
  state: string;
  config: {
    accountCode: string;
    accountId: string;
    accountType: string;
    itemCode: string;
    taxType: string;
    voucherRevenueAccountCode?: string;
    stripe_payment_account_code?: string;
  };
  issues: string[];
}

const taxNames: Record<string, string> = {
  OUTPUT: 'GST on income',
  BASEXCLUDED: 'BAS excluded',
  NONE: 'No GST',
  EXEMPTOUTPUT: 'GST-free income',
};

type ReviewListProps = {
  rows: AccountingReviewRow[];
  target?: AccountingReviewRow;
  accounts: { accountId: string; name: string }[];
};

export function XeroReviewList({ rows, target, accounts }: ReviewListProps) {
  // A link from an invoice must always land on a visible mapping.
  const canGroup = (row: AccountingReviewRow) => row !== target && row.state === 'Approved' && !row.issues.length;
  const unchanged = rows.filter(canGroup);
  const groupApproved = unchanged.length > 5;
  const visibleRows = groupApproved ? rows.filter((row) => !canGroup(row)) : rows;
  const remaining = rows.filter((row) => row.state !== 'Approved' || row.issues.length).length;
  return (
    <div className="mt-4 text-sm text-gray-700 dark:text-gray-200">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h4 className="font-semibold text-gray-900 dark:text-gray-100">Transaction types</h4>
        <span className="tabular-nums">
          {rows.length - remaining} of {rows.length} approved
        </span>
        {remaining > 0 && (
          <span className="rounded-full bg-amber-50 px-2 py-1 font-medium text-amber-900">
            {remaining} to review
          </span>
        )}
      </div>
      {visibleRows.length > 0 && <ReviewTable rows={visibleRows} target={target} accounts={accounts} />}
      {groupApproved && (
        <details className="group/approved mt-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg border border-gray-200 px-4 py-2 font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-blue-600 dark:border-slate-700 dark:text-blue-300 [&::-webkit-details-marker]:hidden">
            Approved mappings ({unchanged.length})
            <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 group-open/approved:rotate-180" />
          </summary>
          <div className="mt-2">
            <ReviewTable rows={unchanged} accounts={accounts} />
          </div>
        </details>
      )}
    </div>
  );
}

function ReviewTable({ rows, target, accounts }: ReviewListProps) {
  return (
    <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-slate-700 dark:border-slate-700">
      <div
        aria-hidden="true"
        className="integration-review-heading rounded-t-lg bg-gray-50 px-4 py-3 font-semibold text-gray-600 dark:bg-slate-800 dark:text-gray-300"
      >
        <span>Transaction</span>
        <span>Account</span>
        <span>Item</span>
        <span>GST</span>
        <span>Status</span>
      </div>
      {rows.map((row) => {
        const { config } = row;
        const account = accounts.find((a) => a.accountId === config.accountId)?.name || config.accountType;
        return (
          <article
            key={row.key}
            className={`px-4 py-3.5 ${row === target ? 'bg-blue-50 ring-1 ring-inset ring-blue-500 dark:bg-blue-950/40' : ''}`}
          >
            <div className="integration-review-row">
              <div>
                <h5 className="font-semibold text-gray-900 dark:text-gray-100">{row.label}</h5>
                <p className="mt-1 text-gray-600 dark:text-gray-300">{row.required ? 'Required' : 'Optional'}</p>
              </div>
              <dl className="integration-review-value">
                <dt className="text-gray-600 dark:text-gray-300">Account</dt>
                <dd>
                  {config.accountCode || 'Not configured'}
                  {account && <span className="block text-gray-600 dark:text-gray-300">{account}</span>}
                </dd>
              </dl>
              <dl className="integration-review-value">
                <dt className="text-gray-600 dark:text-gray-300">Item</dt>
                <dd>{config.itemCode || 'No item code used'}</dd>
              </dl>
              <dl className="integration-review-value">
                <dt className="text-gray-600 dark:text-gray-300">GST</dt>
                <dd>
                  {config.taxType || 'Not configured'}
                  <span className="block text-gray-600 dark:text-gray-300">{taxNames[config.taxType]}</span>
                </dd>
              </dl>
              <div>
                <span
                  className={`inline-block max-w-full rounded-lg px-2 py-1 text-center font-medium ${row.state === 'Approved' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}
                >
                  {row.state}
                </span>
              </div>
            </div>
            {row.key === 'voucher' && config.voucherRevenueAccountCode && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Stripe clearing · {config.stripe_payment_account_code || 'Choose a clearing bank account'}
                </span>
                <span>Redemption income · {config.voucherRevenueAccountCode}</span>
                <span>No GST on the receipt or redemption journal.</span>
              </div>
            )}
            <p className="mt-2 break-words text-gray-600 dark:text-gray-300">Change in {row.source}</p>
            {row.issues.map((issue) => (
              <p key={issue} className="mt-2 flex gap-2 rounded-lg bg-amber-50 p-3 text-amber-900">
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{issue}</span>
              </p>
            ))}
          </article>
        );
      })}
    </div>
  );
}

export function MappingHistory({ versions }: { versions: XeroMappingVersion[] }) {
  return (
    <section className="mt-5 text-sm">
      <h4 className="mb-2 font-semibold text-gray-900 dark:text-gray-100">Saved settings and approval history</h4>
      <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-slate-700 dark:border-slate-700">
        {versions.map((version) => (
          <details key={version.id} className="group/version text-gray-700 dark:text-gray-200">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3 hover:bg-gray-50 focus-visible:outline-blue-600 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">Mapping version {version.version}</span>
                  <span
                    className={`rounded-full px-2 py-1 font-medium capitalize ${version.status === 'approved' ? 'bg-emerald-50 text-emerald-800' : version.status === 'draft' ? 'bg-amber-50 text-amber-900' : 'bg-gray-100 text-gray-700'}`}
                  >
                    {version.status}
                  </span>
                </span>
                <span className="mt-1 block text-gray-600 dark:text-gray-300">
                  {version.xero_mapping_entries?.length || 0} saved transaction types
                  {version.effective_from &&
                    ' · Effective ' + new Date(version.effective_from).toLocaleDateString('en-AU')}
                </span>
              </span>
              <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 group-open/version:rotate-180" />
            </summary>
            <div className="break-words px-4 pb-4">
              <p className="mb-2 rounded-lg bg-gray-50 p-3 dark:bg-slate-800">
                {version.approval_note || 'No approval recorded'}
              </p>
              <ul className="divide-y divide-gray-200 dark:divide-slate-700">
                {version.xero_mapping_entries?.map((entry, index) => (
                  <li key={index} className="py-2">
                    <p className="font-semibold">{entry.xero_name || entry.purpose}</p>
                    <p>
                      Account {entry.xero_code || '—'} · GST {entry.tax_type || '—'} · Item{' '}
                      {entry.metadata?.config?.itemCode || 'None'}
                    </p>
                    <p className="mt-1 text-gray-600 dark:text-gray-300">
                      {entry.metadata?.source || 'Legacy review. Check against current settings.'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
