import { supabase } from './supabase';

// Keep the attempt ID after an uncertain response. Retrying must not create another checkout.
const attempts = new Map<string, string>();
export const createStripeTopupCheckout = async (options: { body: Record<string, unknown> }) => {
  const key = `bfc:stripe-topup-attempt:${JSON.stringify(options.body)}`;
  let requestId = attempts.get(key);
  try { requestId ||= sessionStorage.getItem(key) || undefined; } catch { /* Memory fallback for restricted browsers. */ }
  requestId ||= crypto.randomUUID();
  attempts.set(key, requestId);
  try { sessionStorage.setItem(key, requestId); } catch { /* Memory fallback. */ }
  const result = await supabase.functions.invoke('create-member-topup-checkout', { body: { ...options.body, requestId } });
  if (!result.error) {
    attempts.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* Memory fallback. */ }
  }
  return result;
};
