import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { publicSupabaseKey, publicSupabaseUrl } from '../lib/supabase';
import { fetchFinancialProviderStatus } from '../lib/financialProviderStatus';
import {
  disabledFinancialProviderCapabilities,
  type FinancialProviderCapabilities,
} from '../types/financialProviders';
import {
  FINANCIAL_PROVIDER_REFRESH_EVENT,
  FinancialProviderContext,
} from './financialProviderState';

export const FinancialProviderProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [capabilities, setCapabilities] = useState<FinancialProviderCapabilities>(
    disabledFinancialProviderCapabilities,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const requested = useRef(false);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    setLoading(true);
    const pending = (async () => {
    try {
      const data = await fetchFinancialProviderStatus(publicSupabaseUrl, publicSupabaseKey);
      setCapabilities(data);
      setError(null);
    } catch (nextError) {
      console.warn('Unable to load financial provider status:', nextError);
      setCapabilities(disabledFinancialProviderCapabilities);
      setError('Financial provider availability could not be confirmed.');
    } finally {
      setLoading(false);
    }
    })();
    inFlight.current = pending;
    void pending.finally(() => { inFlight.current = null; });
    return pending;
  }, []);

  const ensureLoaded = useCallback(() => {
    if (requested.current) return;
    requested.current = true;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handleRefresh = () => void refresh();
    window.addEventListener(FINANCIAL_PROVIDER_REFRESH_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(FINANCIAL_PROVIDER_REFRESH_EVENT, handleRefresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!error) return;
    // Recover an open form after a temporary outage without discarding its data.
    const retry = () => { void refresh(); };
    const timer = window.setTimeout(retry, 30_000);
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
    };
  }, [error, loading, refresh]);

  const value = useMemo(
    () => ({ capabilities, loading, error, refresh, ensureLoaded }),
    [capabilities, error, loading, refresh, ensureLoaded],
  );

  return (
    <FinancialProviderContext.Provider value={value}>
      {children}
    </FinancialProviderContext.Provider>
  );
};
