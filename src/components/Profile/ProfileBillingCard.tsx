import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { useSavedBalanceUpdates } from '../../hooks/useSavedBalanceUpdates';
import { fetchUserXeroBalance, type XeroMemberBalance } from '../../lib/xeroMemberBalance';
import { confirmedMoney } from '../../utils/balancePresentation';

export function ProfileBillingCard({ userId, decimals = 2 }: { userId: string; decimals?: number }) {
  const { user } = useAuth();
  const isAdmin = (user?.roles?.length ? user.roles : [user?.role]).includes('admin');
  const { capabilities, loading, error } = useFinancialProviders();
  const enabled = !loading && !error && capabilities.xero.accountingAvailable;
  const [snapshot, setSnapshot] = useState<{ userId: string; data: XeroMemberBalance | null }>();
  const [revision, setRevision] = useState(0);
  useSavedBalanceUpdates(enabled, async () => setRevision(value => value + 1));

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void fetchUserXeroBalance(userId).then(data => {
      if (active) setSnapshot({ userId, data });
    }).catch(() => {
      if (active) setSnapshot({ userId, data: null });
    });
    return () => { active = false; };
  }, [enabled, userId, revision]);

  const current = snapshot?.userId === userId ? snapshot : undefined;
  const data = enabled && current?.data?.connected && current.data.linked ? current.data : null;
  if (!isAdmin && !data) return null;

  // Xero's netBalance includes credit notes. This shortcut only counts prepaid funds.
  const credit = confirmedMoney(data?.availableCredit);
  const due = confirmedMoney(data?.outstandingInvoiceTotal);
  const net = credit === null || due === null ? null : (Math.round(credit * 100) - Math.round(due * 100)) / 100;
  const pending = loading || (enabled && !current);
  const amount = net === null ? null : new Intl.NumberFormat('en-AU', {
    style: 'currency', currency: 'AUD', minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(net);

  return (
    <Link
      to="/billing"
      title="Prepaid credit minus outstanding invoices"
      className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-left text-white backdrop-blur-sm hover:bg-black/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span className="min-w-0">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-300">Net prepaid balance</span>
        <span className="mt-1 block break-words text-xl font-bold tabular-nums">
          {pending ? 'Loading…' : amount ?? 'Unavailable'}
        </span>
        <span className="sr-only">Open Balance &amp; billing</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-slate-300" aria-hidden="true" />
    </Link>
  );
}
