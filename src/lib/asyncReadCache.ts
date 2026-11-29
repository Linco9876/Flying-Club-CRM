export function createAsyncReadCache(now: () => number = Date.now) {
  const entries = new Map<string, { promise: Promise<any>; pending: boolean; expires: number }>();
  return {
    clear: () => entries.clear(),
    read<T>(key: string, loader: () => Promise<T>, ttl: number, force = false): Promise<T> {
      const existing = entries.get(key);
      if (existing && (existing.pending || (!force && existing.expires > now()))) return existing.promise;
      const entry = { promise: null as unknown as Promise<T>, pending: true, expires: 0 };
      entry.promise = Promise.resolve().then(loader).then(value => {
        entry.pending = false; entry.expires = now() + ttl; return value;
      }, error => {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      });
      entries.set(key, entry);
      return entry.promise;
    },
  };
}
