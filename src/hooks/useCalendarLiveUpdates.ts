import { useEffect, useLayoutEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';

const domains = ['bookings', 'availability', 'downtime', 'fleet', 'settings'] as const;
type CalendarDomain = typeof domains[number];
type CalendarRefreshers = Record<CalendarDomain, () => Promise<unknown> | void>;

const COALESCE_MS = 250;
const RESUME_INTERVAL_MS = 2_000;
const DISCONNECTED_INTERVAL_MS = 60_000;

export function useCalendarLiveUpdates(userId: string | undefined, refreshers: CalendarRefreshers) {
  const refreshersRef = useRef(refreshers);
  useLayoutEffect(() => { refreshersRef.current = refreshers; }, [refreshers]);

  useEffect(() => {
    if (!userId) return;

    let disposed = false;
    let connected = false;
    let refreshing = false;
    let lastSync = -Infinity;
    let timer: number | undefined;
    const pending = new Set<CalendarDomain>();
    const canRefresh = () => !document.hidden && navigator.onLine;

    const schedule = () => {
      if (disposed || refreshing || timer !== undefined || !canRefresh() || pending.size === 0) return;
      timer = window.setTimeout(async () => {
        timer = undefined;
        if (!canRefresh()) return;
        const batch = [...pending];
        pending.clear();
        refreshing = true;
        try {
          await Promise.allSettled(batch.map(domain => Promise.resolve().then(() => refreshersRef.current[domain]())));
        } finally {
          refreshing = false;
          lastSync = Date.now();
          schedule();
        }
      }, COALESCE_MS);
    };

    const reconcile = () => {
      domains.forEach(domain => pending.add(domain));
      schedule();
    };
    const onResume = () => {
      if (!canRefresh()) return;
      if (!refreshing && Date.now() - lastSync >= RESUME_INTERVAL_MS) reconcile();
      else schedule();
    };

    const channel = supabase.channel('portal-calendar', { config: { private: true } })
      .on('broadcast', { event: 'invalidate' }, ({ payload }) => {
        const domain = domains.find(candidate => candidate === payload?.domain);
        if (!domain) return;
        pending.add(domain);
        schedule();
      })
      .subscribe(status => {
        connected = status === 'SUBSCRIBED';
        if (connected) reconcile();
      });

    const onOffline = () => { connected = false; };
    const fallback = window.setInterval(() => {
      if (!connected && canRefresh()) reconcile();
    }, DISCONNECTED_INTERVAL_MS);
    window.addEventListener('online', reconcile);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onResume);
    window.addEventListener('pageshow', onResume);
    document.addEventListener('visibilitychange', onResume);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearInterval(fallback);
      window.removeEventListener('online', reconcile);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('pageshow', onResume);
      document.removeEventListener('visibilitychange', onResume);
      void supabase.removeChannel(channel);
    };
  }, [userId]);
}
