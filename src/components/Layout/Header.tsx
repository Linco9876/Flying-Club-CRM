import { lastBalanceCheck } from '../../utils/balancePresentation';
import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { CreditCard, Plane, User, LogOut } from 'lucide-react';
import { PortalSearch } from './PortalSearch';
import { NotificationBell } from './NotificationBell';
import { PwaInstallButton } from './PwaInstallButton';
import { useOrganisationSettings, usePortalUxSettings } from '../../hooks/useSettings';
import {
  fetchOwnXeroBalance,
  XERO_MEMBER_BALANCE_UPDATED_EVENT,
  XeroMemberBalance,
} from '../../lib/xeroMemberBalance';
import { useFinancialProviders } from '../../context/financialProviderState';
import { getPortalLayoutRect } from '../../utils/portalViewport';

const formatCurrency = (amount: number, decimals: number) =>
  new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(amount);

export const Header: React.FC = () => {
  const headerRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => document.documentElement.style.setProperty('--portal-header-height', `${getPortalLayoutRect(header).height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--portal-header-height');
    };
  }, []);
  const { user, logout } = useAuth();
  const { settings } = useOrganisationSettings();
  const { settings: portalSettings } = usePortalUxSettings();
  const { capabilities: financialProviders } = useFinancialProviders();
  const [balanceTime, setBalanceTime] = React.useState<string>();
  const [balance, setBalance] = React.useState<number | null>(null);
  const navigate = useNavigate();
  const businessName = settings?.club_name?.trim() || 'Bendigo Flying Club';
  const avatarUrl = user?.avatar?.trim();
  const balanceLabel = balance == null ? undefined : formatCurrency(balance, portalSettings.currency_decimals);

  React.useEffect(() => {
    let mounted = true;
    setBalance(null);

    const applyBalance = (data: XeroMemberBalance | null) => {
      if (!mounted || (data?.userId && data.userId !== user?.id)) return;
      const showLinkedBalance = Boolean(data?.connected && data?.linked);
      const netBalance = data?.netBalance ?? NaN;
      setBalanceTime(data?.checkedAt);
      setBalance(showLinkedBalance && Number.isFinite(netBalance) ? netBalance : null);
    };

    const handleBalanceUpdate = (event: Event) => {
      applyBalance((event as CustomEvent<XeroMemberBalance | null>).detail ?? null);
    };

    const fetchBalance = async () => {
      if (!user?.id || !financialProviders.xero.accountingAvailable) {
        if (mounted) {
          setBalance(null);
        }
        return;
      }

      try {
        const data = await fetchOwnXeroBalance();
        applyBalance(data);
      } catch (error) {
        if (!mounted) return;
        console.error('Failed to load header balance:', error);
        setBalance(null);
      }
    };

    window.addEventListener(XERO_MEMBER_BALANCE_UPDATED_EVENT, handleBalanceUpdate);
    fetchBalance();
    return () => {
      mounted = false;
      window.removeEventListener(XERO_MEMBER_BALANCE_UPDATED_EVENT, handleBalanceUpdate);
    };
  }, [financialProviders.xero.accountingAvailable, user?.id]);

  return (
    <header ref={headerRef} className="app-sticky-header sticky top-0 z-40 border-b border-gray-200/80 bg-white shadow-sm dark:border-[#2c2f36] dark:bg-[#171a21]">
      <div className="app-header-safe-area w-full px-3 sm:px-6 lg:px-8">
        <div className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5 lg:min-h-16 lg:py-0">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {settings?.logo_url ? (
              <div className="h-9 w-9 flex-shrink-0 overflow-hidden rounded-xl border border-gray-200 bg-white p-1 shadow-sm dark:border-[#363b45] dark:bg-[#11141a] sm:h-10 sm:w-10 lg:h-11 lg:w-11">
                <img
                  src={settings.logo_url}
                  alt={`${businessName} logo`}
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-blue-600 shadow-sm sm:h-10 sm:w-10 lg:h-11 lg:w-11">
                <Plane className="h-5 w-5 text-white lg:h-6 lg:w-6" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="line-clamp-2 text-sm font-bold leading-tight text-gray-950 dark:text-gray-100 min-[390px]:text-base sm:block sm:truncate lg:text-xl">{businessName}</h1>
              <p className="hidden text-xs text-gray-500 dark:text-gray-400 lg:block">Members Flight Management System</p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-1 sm:gap-3">
            {financialProviders.financeEnabled && <button type="button" onClick={() => navigate('/billing')} aria-label="Net credit less outstanding invoices" title={'Xero credit less outstanding invoices. ' + lastBalanceCheck(balanceTime)} className="hidden items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200 lg:inline-flex"><CreditCard className="h-4 w-4" /><span>{balanceLabel ? `Net ${balanceLabel}` : 'Billing'}</span></button>}
            <div className="hidden sm:block">
              <PwaInstallButton />
            </div>
            <PortalSearch />
            <NotificationBell />

            <div className="flex min-w-0 items-center gap-2">
              <div className="hidden min-w-0 text-right xl:block">
                <p className="max-w-40 truncate text-sm font-semibold leading-tight text-gray-900 dark:text-gray-100">{user?.name}</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-blue-600 shadow-sm ring-2 ring-white dark:ring-[#171a21]"
                aria-label="Open profile"
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt={`${user?.name || 'User'} avatar`} className="h-full w-full object-cover" />
                ) : (
                  <User className="h-5 w-5 text-white" />
                )}
              </button>
            </div>

            <button
              onClick={logout}
              className="hidden rounded-full border border-transparent p-2 text-gray-400 transition-colors hover:border-gray-200 hover:bg-gray-50 hover:text-gray-700 dark:hover:border-[#363b45] dark:hover:bg-[#11141a] dark:hover:text-gray-100 lg:block"
              title="Logout"
              aria-label="Logout"
            >
              <LogOut className="h-5 w-5 sm:h-4 sm:w-4" />
            </button>
          </div>

        </div>
      </div>
    </header>
  );
};
