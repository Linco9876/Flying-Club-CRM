import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { TestTube2 } from 'lucide-react';
import { useFinancialProviders } from '../../context/financialProviderState';

export const StripeTestModeBanner: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { user } = useAuth();
  const isAdmin = (user?.roles?.length ? user.roles : [user?.role]).includes('admin');
  const { capabilities } = useFinancialProviders();
  if (!capabilities.stripe.paymentsAvailable || capabilities.stripe.mode !== 'test') {
    return null;
  }

  return (
    <div className={`rounded-xl border border-amber-300 bg-amber-50 text-amber-950 shadow-sm ${compact ? 'px-3 py-2 text-xs' : 'px-4 py-3 text-sm'}`}>
      <div className="flex items-start gap-2">
        <TestTube2 className="mt-0.5 h-4 w-4 flex-none text-amber-700" />
        <div>
          <p className="font-bold">{isAdmin ? 'Stripe Test Mode' : 'Test payments'}</p>
          <p className="mt-0.5">{isAdmin ? 'Payments created here use Stripe test credentials. No real card money will move.' : 'This is a test payment. No money will be charged.'}</p>
        </div>
      </div>
    </div>
  );
};
