import { useEffect, useRef } from 'react';

/** Re-read portal snapshots while the tab is visible. Never call Xero from this timer. */
export function useSavedBalanceUpdates(enabled: boolean, read: () => Promise<void>) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; }, [read]);
  useEffect(() => {
    if (!enabled) return;
    let lastCheck = Date.now();
    const check = () => {
      if (document.hidden || Date.now() - lastCheck < 4 * 60_000) return;
      lastCheck = Date.now();
      void latest.current();
    };
    const interval = window.setInterval(check, 4 * 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', check);
    };
  }, [enabled]);
}
