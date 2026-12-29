import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { Plug } from 'lucide-react';
import { StripeIntegrationCard } from './StripeIntegrationCard';
import { XeroIntegrationCard } from './XeroIntegrationCard';
import { FinancialProviderStatus } from '../Billing/FinancialProviderStatus';

interface IntegrationsSettingsProps {
  canEdit: boolean;
  onFormChange: () => void;
}

export const IntegrationsSettings: React.FC<IntegrationsSettingsProps> = ({ canEdit, onFormChange }) => {
  const { user } = useAuth();
  if (!(user?.roles?.length ? user.roles : [user?.role]).includes('admin')) return null;
  return (
    <div className="space-y-6 p-3 sm:p-6">
      <div>
        <h2 className="text-xl font-semibold text-gray-900 mb-2 flex items-center">
          <Plug className="h-5 w-5 mr-2" />
          Integrations
        </h2>
        <p className="text-gray-600">Check the club’s payment and accounting services and manage how they work together.</p>
      </div>

      <FinancialProviderStatus showRefresh />
      <XeroIntegrationCard canEdit={canEdit} onFormChange={onFormChange} />
      <StripeIntegrationCard canEdit={canEdit} />
    </div>
  );
};
