import type { FinancialProviderCapabilities } from '../types/financialProviders';

// This endpoint exposes public availability flags only; it does not need a user
// session. In particular, an expired login must not strand this shared check.
export const fetchFinancialProviderStatus = async (
  url: string,
  publicKey: string,
  request: typeof fetch = fetch,
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<FinancialProviderCapabilities> => {
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await request(`${url}/functions/v1/financial-provider-status`, {
        method: 'POST',
        headers: { apikey: publicKey, 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Financial status request failed (${response.status}).`);
      const data = await response.json();
      if (!data || typeof data.financeEnabled !== 'boolean'
        || typeof data.stripe?.connected !== 'boolean'
        || typeof data.xero?.connected !== 'boolean'
        || typeof data.stripe?.paymentsAvailable !== 'boolean'
        || typeof data.xero?.accountingAvailable !== 'boolean'
        || !data.combined) {
        throw new Error('Financial provider status was incomplete.');
      }
      return data;
    } catch (error) {
      if (attempt >= 2) throw error;
    } finally {
      clearTimeout(timeout);
    }
    await wait(attempt === 0 ? 500 : 1500);
  }
};
