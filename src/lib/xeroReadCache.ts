import { supabase } from './supabase';
import { getSupabaseFunctionErrorMessage } from './supabaseFunctionErrors';
import { createAsyncReadCache } from './asyncReadCache';

const cache = createAsyncReadCache();
export const clearXeroReadCache = () => cache.clear();
let currentActor: string | undefined;
supabase.auth.onAuthStateChange((event, session) => {
  const nextActor = session?.user.id;
  if (nextActor !== currentActor || !['SIGNED_IN','INITIAL_SESSION'].includes(event)) cache.clear();
  currentActor = nextActor;
});
if (typeof window !== 'undefined') window.addEventListener('bfc-financial-provider-refresh', clearXeroReadCache);

export async function cachedXeroRead<T>(key: string, loader: () => Promise<T>, force = false, ttl = 60_000) {
  const { data } = await supabase.auth.getSession();
  const actor = data.session?.user.id;
  if (!actor) throw new Error('Sign in to view Xero information.');
  return cache.read(`${actor}:${key}`, loader, ttl, force);
}

export async function readXeroReference<T>(action: 'list-accounts' | 'list-tracking-categories', force = false): Promise<T> {
  return cachedXeroRead(`reference:${action}`, async () => {
    const { data, error } = await supabase.functions.invoke<T>('xero-sync', { body: { action } });
    if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Unable to load Xero choices'));
    return data as T;
  }, force, 300_000);
}
