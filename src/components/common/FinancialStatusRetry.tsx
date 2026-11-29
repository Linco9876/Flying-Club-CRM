import React from 'react';
import { useFinancialProviders } from '../../context/financialProviderState';
import { useAuth } from '../../context/AuthContext';
import { hasAnyRole } from '../../utils/rbac';

export const FinancialStatusRetry: React.FC = () => {
  const { loading, refresh } = useFinancialProviders();
  const { user } = useAuth();
  const isAdmin = hasAnyRole(user, ['admin']);
  return (
    <span className="flex flex-col gap-2">
      <span>{isAdmin ? 'The portal could not check financial services. Your entries are still here.' : 'Your entries are still here. Try again to continue.'}</span>
      <button type="button" disabled={loading} onClick={() => void refresh()}
        className="self-start rounded-md border border-rose-300 bg-white px-3 py-2 font-semibold text-rose-900 disabled:opacity-50">
        {loading ? 'Checking…' : isAdmin ? 'Retry financial status' : 'Try again'}
      </button>
    </span>
  );
};
