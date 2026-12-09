import { createContext, useContext, useEffect } from 'react';
import {
  disabledFinancialProviderCapabilities,
  type FinancialProviderCapabilities,
} from '../types/financialProviders';

export const FINANCIAL_PROVIDER_REFRESH_EVENT =
  'bfc-financial-provider-refresh';

export interface FinancialProviderContextValue {
  capabilities: FinancialProviderCapabilities;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  ensureLoaded: () => void;
}

export const FinancialProviderContext =
  createContext<FinancialProviderContextValue>({
    capabilities: disabledFinancialProviderCapabilities,
    loading: true,
    error: null,
    refresh: async () => undefined,
    ensureLoaded: () => undefined,
  });

export const requestFinancialProviderRefresh = () => {
  window.dispatchEvent(new Event(FINANCIAL_PROVIDER_REFRESH_EVENT));
};

export const useFinancialProviders = (enabled = true) => {
  const context = useContext(FinancialProviderContext);
  const { ensureLoaded } = context;
  useEffect(() => { if (enabled) ensureLoaded(); }, [enabled, ensureLoaded]);
  return context;
};
