import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { accountCreditSummary } from '../../utils/balancePresentation';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useState } from 'react';
import { User, ArrowUpDown, Eye, Plus, AlertCircle, CheckCircle, Search } from 'lucide-react';
import { useBillingAccounts } from '../../hooks/useBillingAccounts';
import { useBillingSettings } from '../../hooks/useBillingSettings';
import { AccountHistoryModal } from './AccountHistoryModal';
import { StudentFileLink } from '../Students/StudentFileLink';

type BillingHook = ReturnType<typeof useBillingAccounts>;

interface TopUpModalProps {
  userId: string;
  userName: string;
  onClose: () => void;
  onConfirm: (amount: number, description: string, paymentMethodId?: string, transactionDate?: string) => Promise<void>;
  paymentMethods: { id: string; name: string; active: boolean; allowAccountTopup?: boolean }[];
}

const TopUpModal: React.FC<TopUpModalProps> = ({ userId, userName, onClose, onConfirm, paymentMethods }) => {
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('Account top-up');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [transactionDate, setTransactionDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(amount);
    if (!parsed || parsed < 1000 || parsed % 1000 !== 0) return;
    setSaving(true);
    try {
      await onConfirm(parsed, description, paymentMethodId || undefined, transactionDate);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="p-6 border-b border-gray-100">
          <h3 className="text-lg font-semibold text-gray-900">Add Top-up</h3>
          <p className="text-sm text-gray-500 mt-0.5">
            <StudentFileLink studentId={userId} name={userName} />
          </p>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Amount ($)</label>
            <input
              type="number"
              min="1000"
              step="1000"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="1000"
              required
              autoFocus
            />
          </div>
          <p className="text-xs text-gray-500">Prepaid clients need positive Xero credit. Top-ups can only be recorded in $1,000 increments.</p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Top-up Date</label>
            <input
              type="date"
              value={transactionDate}
              onChange={e => setTransactionDate(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
            <p className="mt-1 text-xs text-gray-500">Use this to backdate historical payments.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <input
              type="text"
              value={description}
              onChange={e => setDescription(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Payment Method</label>
            <SearchableSelect
              value={paymentMethodId}
              onChange={e => setPaymentMethodId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">— Select —</option>
              {paymentMethods.filter(pm => pm.active && pm.allowAccountTopup !== false).map(pm => (
                <option key={pm.id} value={pm.id}>{pm.name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !Number(amount) || Number(amount) < 1000 || Number(amount) % 1000 !== 0}
              className="flex-1 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              {saving ? 'Adding...' : 'Add Top-up'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const PilotAccountsTab: React.FC<{ billing: BillingHook }> = ({ billing }) => {
  const {
    pilotAccounts, pilotAccountsLoading, pilotBalancesLoading, pilotBalancesWarning,
    refreshPilotBalances, checkPilotBalance, addTopUp, xeroConnected,
  } = billing;
  const { paymentMethods } = useBillingSettings();
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<'name' | 'balance' | 'unpaidFlightCount'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [topUpUserId, setTopUpUserId] = useState<string | null>(null);
  const [checkingUserId, setCheckingUserId] = useState<string | null>(null);
  const [creditError, setCreditError] = useState<{ userId: string; message: string } | null>(null);

  const handleCheckCredit = async (userId: string) => {
    setCheckingUserId(userId);
    setCreditError(null);
    try {
      await checkPilotBalance(userId);
    } catch (error) {
      setCreditError({ userId, message: error instanceof Error ? error.message : 'Could not check Xero credit.' });
    } finally {
      setCheckingUserId(null);
    }
  };

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const query = search.trim().toLowerCase();
  const sorted = pilotAccounts.filter(account =>
    !query || `${account.name} ${account.email}`.toLowerCase().includes(query)
  ).sort((a, b) => {
    let av: any = a[sortField];
    let bv: any = b[sortField];
    if (sortField === 'name') { av = av.toLowerCase(); bv = bv.toLowerCase(); }
    if (av == null) av = Number.POSITIVE_INFINITY;
    if (bv == null) bv = Number.POSITIVE_INFINITY;
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const linkedAccounts = pilotAccounts.filter(account => account.xeroLinked);
  const unlinkedCount = pilotAccounts.length - linkedAccounts.length;
  const balanceSummary = accountCreditSummary(pilotAccounts);
  const totalBalance = balanceSummary.knownTotal;
  const lowBalanceCount = linkedAccounts.filter(account => account.balance !== null && account.balance < 100 && account.balance >= 0).length;
  const negativeCount = linkedAccounts.filter(account => account.balance !== null && account.balance < 0).length;
  const totalUnpaidFlights = linkedAccounts.reduce((sum, account) => sum + (account.unpaidFlightCount ?? 0), 0);

  const SortIcon = ({ field }: { field: typeof sortField }) => (
    <ArrowUpDown className={`h-3.5 w-3.5 ml-1 ${sortField === field ? 'text-blue-500' : 'text-gray-300'}`} />
  );

  const topUpAccount = pilotAccounts.find(a => a.userId === topUpUserId);
  const selectedAccount = pilotAccounts.find(a => a.userId === selectedUserId);

  if (pilotAccountsLoading) return <PortalSectionLoader message="Loading pilot accounts" />;

  return (
    <div className="space-y-6">
      {(pilotBalancesLoading || pilotBalancesWarning) && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800">
          <p>{pilotBalancesLoading ? 'Checking prepaid credit in Xero…' : pilotBalancesWarning}</p>
          {!pilotBalancesLoading && (
            <button type="button" disabled={checkingUserId !== null} onClick={() => void refreshPilotBalances()}
              className="rounded-md px-2 py-1 font-semibold text-blue-700 underline disabled:opacity-50 dark:text-blue-300">
              Retry all balances
            </button>
          )}
        </div>
      )}
      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Xero-linked accounts</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{linkedAccounts.length}</p>
          {unlinkedCount > 0 && <p className="mt-1 text-xs font-medium text-amber-700">{unlinkedCount} need setup</p>}
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Prepaid credit held</p>
          <p className={`text-2xl font-bold mt-1 ${totalBalance >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
            {pilotBalancesLoading ? 'Checking…' : xeroConnected && balanceSummary.complete ? `$${totalBalance.toFixed(2)}` : 'Unavailable'}
          </p>
          {!pilotBalancesLoading && balanceSummary.missing > 0 && <p className="mt-1 text-xs text-amber-700">{balanceSummary.missing} linked account balances could not be confirmed.</p>}
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Low / Negative</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">
            <span className="text-amber-500">{xeroConnected && balanceSummary.complete ? lowBalanceCount : '—'}</span>
            <span className="text-gray-300 mx-1">/</span>
            <span className="text-red-500">{xeroConnected && balanceSummary.complete ? negativeCount : '—'}</span>
          </p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-5">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">Unpaid Flights</p>
          <p className={`text-2xl font-bold mt-1 ${totalUnpaidFlights > 0 ? 'text-amber-600' : 'text-gray-900'}`}>
            {totalUnpaidFlights}
          </p>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 p-4 dark:border-slate-700">
          <label className="block w-full max-w-sm text-sm font-semibold">
            Search pilot accounts
            <span className="relative mt-1 block">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-500" aria-hidden="true" />
              <input type="search" value={search} onChange={event => setSearch(event.target.value)}
                placeholder="Name or email" className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 font-normal focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700 dark:bg-slate-900" />
            </span>
          </label>
          <p className="text-sm text-gray-600 dark:text-slate-300" aria-live="polite">{sorted.length} {sorted.length === 1 ? 'account' : 'accounts'}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="mobile-card-table min-w-full divide-y divide-gray-100">
            <thead>
              <tr className="bg-gray-50">
                <th
                  className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer select-none hover:text-gray-700"
                  onClick={() => handleSort('name')}
                >
                  <span className="flex items-center">Student <SortIcon field="name" /></span>
                </th>
                <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Email</th>
                <th
                  className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer select-none hover:text-gray-700"
                  onClick={() => handleSort('balance')}
                >
                  <span className="flex items-center">Prepaid credit <SortIcon field="balance" /></span>
                </th>
                <th
                  className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer select-none hover:text-gray-700"
                  onClick={() => handleSort('unpaidFlightCount')}
                >
                  <span className="flex items-center">Unpaid Flights <SortIcon field="unpaidFlightCount" /></span>
                </th>
                <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Transactions</th>
                <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-gray-400">{query ? 'No pilot accounts match your search.' : 'No pilot accounts found.'}</td>
                </tr>
              ) : (
                sorted.map(account => (
                  <tr key={account.userId} className="hover:bg-gray-50 transition-colors">
                    <td data-label="Pilot" className="px-5 py-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <div className="h-8 w-8 rounded-full bg-blue-100 flex items-center justify-center">
                          <User className="h-4 w-4 text-blue-600" />
                        </div>
                        <StudentFileLink
                          studentId={account.userId}
                          name={account.name}
                          className="text-sm font-medium text-gray-900"
                        />
                      </div>
                    </td>
                    <td data-label="Email" className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-500">{account.email}</td>
                    <td data-label="Xero credit" className="px-5 py-3.5">
                      {!account.xeroLinked ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                          <AlertCircle className="h-3.5 w-3.5" /> Xero setup required
                        </span>
                      ) : account.balance === null ? (
                        pilotBalancesLoading || checkingUserId === account.userId ? (
                          <span className="text-xs text-gray-500">Checking…</span>
                        ) : (
                          <div className="space-y-1">
                            <button type="button" disabled={checkingUserId !== null} onClick={() => void handleCheckCredit(account.userId)}
                              className="text-xs font-semibold text-blue-700 underline disabled:opacity-50 dark:text-blue-300">
                              Check credit<span className="sr-only"> for {account.name}</span>
                            </button>
                            {creditError?.userId === account.userId && <p role="alert" className="max-w-xs text-xs text-amber-700">{creditError.message}</p>}
                          </div>
                        )
                      ) : (
                        <>
                          <span className={`text-sm font-semibold ${
                            account.balance < 0 ? 'text-red-600' :
                            account.balance <= 0 ? 'text-amber-600' :
                            'text-green-600'
                          }`}>
                            ${account.balance.toFixed(2)}
                          </span>
                          {account.balance < 0 && (
                            <span className="ml-2 inline-flex items-center gap-0.5 text-xs text-red-500">
                              <AlertCircle className="h-3 w-3" /> Overdrawn
                            </span>
                          )}
                          {account.balance <= 0 && (
                            <span className="ml-2 text-xs text-amber-500">{xeroConnected ? 'Needs positive Xero credit' : 'Xero credit unavailable'}</span>
                          )}
                        </>
                      )}
                    </td>
                    <td data-label="Unpaid flights" className="px-5 py-3.5 whitespace-nowrap">
                      {!account.xeroLinked ? (
                        <span className="text-xs text-gray-400">Not shown</span>
                      ) : (account.unpaidFlightCount ?? 0) > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                          <AlertCircle className="h-3 w-3" />
                          {account.unpaidFlightCount} unpaid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-green-600">
                          <CheckCircle className="h-3 w-3" /> All clear
                        </span>
                      )}
                    </td>
                    <td data-label="Transactions" className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-600">
                      {account.xeroLinked ? account.totalTransactions : <span className="text-xs text-gray-400">Not shown</span>}
                      {account.xeroLinked && account.lastTransactionDate && (
                        <div className="text-xs text-gray-400">
                          Last: {new Date(account.lastTransactionDate).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td data-label="Actions" className="px-5 py-3.5 whitespace-nowrap">
                      {account.xeroLinked ? <div className="flex items-center gap-2">
                        <button
                          onClick={() => setTopUpUserId(account.userId)}
                          className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Top-up
                        </button>
                        <button
                          onClick={() => setSelectedUserId(account.userId)}
                          className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          History
                        </button>
                      </div> : (
                        <span className="text-xs text-gray-500">Link this person in Xero settings before using billing actions.</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Top-up modal */}
      {topUpUserId && topUpAccount?.xeroLinked && (
        <TopUpModal
          userId={topUpUserId}
          userName={topUpAccount.name}
          paymentMethods={paymentMethods}
          onClose={() => setTopUpUserId(null)}
          onConfirm={(amount, description, pmId, transactionDate) => addTopUp(topUpUserId, amount, description, pmId, transactionDate, { autoVerify: true })}
        />
      )}

      {/* Account history modal */}
      {selectedUserId && selectedAccount?.xeroLinked && (
        <AccountHistoryModal
          isOpen
          userId={selectedUserId}
          userName={selectedAccount.name}
          userEmail={selectedAccount.email}
          currentBalance={selectedAccount.balance}
          onClose={() => setSelectedUserId(null)}
        />
      )}
    </div>
  );
};
