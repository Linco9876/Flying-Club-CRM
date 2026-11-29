/** Retry reads only: never repeat a booking, payment, upload or other mutation. */
export const isTransientReadStatus = (status: number) => [408, 429, 500, 502, 503, 504].includes(status);
export const isModuleLoadError = (error: unknown) => /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|chunkloaderror|loading (?:css )?chunk .+ failed|unable to preload css/i.test(error instanceof Error ? `${error.name} ${error.message}` : String(error));

export async function retryModuleImport<T>(load: () => Promise<T>, pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await load(); }
    catch (error) {
      if (attempt >= 2 || !isModuleLoadError(error)) throw error;
      await pause(attempt === 0 ? 500 : 1500);
    }
  }
}

export const RECOVERY_STORAGE_KEY = 'bfc-module-recovery-v1';
/** Fail closed if session storage is unavailable: we cannot guarantee no loop. */
export function claimAutomaticReload(storage: Pick<Storage, 'getItem' | 'setItem'>, target: string, now = Date.now()): boolean {
  try {
    const previous = storage.getItem(RECOVERY_STORAGE_KEY);
    if (previous) {
      const record = JSON.parse(previous);
      if (record.target === target || !Number.isFinite(record.at) || now - record.at < 10 * 60_000) return false;
    }
    const record = JSON.stringify({ target, at: now });
    storage.setItem(RECOVERY_STORAGE_KEY, record);
    return storage.getItem(RECOVERY_STORAGE_KEY) === record;
  } catch { return false; }
}

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new DOMException('Aborted', 'AbortError')); return; }
    const abort = () => { clearTimeout(timer); reject(signal?.reason || new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export function createRetryingReadFetch(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = new URL(input instanceof Request ? input.url : String(input));
    const eligible = method === 'GET' && ((url.pathname.startsWith('/rest/v1/') && !url.pathname.startsWith('/rest/v1/rpc/')) || url.pathname.startsWith('/storage/v1/object/'));
    if (!eligible) return baseFetch(input, init);
    const signal = init?.signal || (input instanceof Request ? input.signal : undefined);
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await baseFetch(input, init);
        if (attempt >= 2 || !isTransientReadStatus(response.status)) return response;
        const retryAfter = response.headers.get('retry-after');
        const retryAfterMs = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
        // Respect longer server cooldowns rather than making calls too early.
        if (retryAfter && (!Number.isFinite(retryAfterMs) || retryAfterMs > 2000)) return response;
        await response.body?.cancel();
        await delay(Math.max(retryAfterMs, attempt === 0 ? 400 : 1000), signal);
      } catch (error) {
        if (signal?.aborted || attempt >= 2 || !(error instanceof TypeError)) throw error;
        await delay(attempt === 0 ? 400 : 1000, signal);
      }
    }
  };
}
