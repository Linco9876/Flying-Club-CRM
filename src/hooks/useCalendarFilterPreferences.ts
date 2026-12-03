import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { notifyUserPreferencesUpdated } from './useSettings';
import { readCalendarFilters, type CalendarFilters } from '../utils/calendarFilterPreferences';

// Serialise writes across calendar mounts so rapid changes cannot arrive out of order.
const writes = new Map<string, Promise<unknown>>();
const pendingFilters = new Map<string, CalendarFilters>();
const ACCOUNT_FILTER_KEY = 'calendar_filters_v1';
const KIOSK_FILTER_STORAGE_KEY = 'bfc_kiosk_calendar_filters_v1';

export function useCalendarFilterPreferences({ userId, kiosk, preferences, loading, highlightDefault }: {
  userId: string; kiosk: boolean;
  preferences: { user_id: string; preferences?: unknown } | null;
  loading: boolean; highlightDefault: boolean;
}) {
  const identity = kiosk ? KIOSK_FILTER_STORAGE_KEY : `${userId}:${ACCOUNT_FILTER_KEY}`;
  const [state, setState] = useState<{ identity: string; filters: CalendarFilters }>({
    identity: '', filters: readCalendarFilters(null, highlightDefault),
  });
  const lastSaved = useRef('');
  const ready = (kiosk || Boolean(userId)) && state.identity === identity;

  useEffect(() => {
    if (ready || loading || (!kiosk && (!userId || preferences?.user_id !== userId))) return;
    const initialize = (saved: unknown, writeToKiosk = false) => {
      const filters = pendingFilters.get(identity) || readCalendarFilters(saved, highlightDefault);
      lastSaved.current = writeToKiosk ? '' : JSON.stringify(filters);
      setState({ identity, filters });
    };
    if (!kiosk) {
      initialize((preferences?.preferences as Record<string, unknown> | undefined)?.[ACCOUNT_FILTER_KEY]);
      return;
    }

    let saved: unknown;
    try {
      saved = JSON.parse(localStorage.getItem(KIOSK_FILTER_STORAGE_KEY) || 'null');
    } catch {
      saved = null;
    }
    if (saved !== null || !userId) {
      initialize(saved, saved === null);
      return;
    }

    // Carry over choices saved by the previous kiosk filter implementation.
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2000);
    let cancelled = false;
    const importLegacyFilters = async () => {
      let legacy: unknown;
      try {
        const { data } = await supabase.from('user_preferences')
          .select('kiosk_filters:preferences->calendar_kiosk_filters_v1')
          .eq('user_id', userId)
          .abortSignal(controller.signal)
          .maybeSingle();
        legacy = data?.kiosk_filters;
      } catch {
        // An unavailable legacy value falls back to club defaults.
      } finally {
        window.clearTimeout(timeout);
      }
      if (!cancelled) initialize(legacy, true);
    };
    void importLegacyFilters();
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [identity, ready, loading, userId, preferences, kiosk, highlightDefault]);

  useEffect(() => {
    if (!ready) return;
    const serialized = JSON.stringify(state.filters);
    if (serialized === lastSaved.current) return;
    lastSaved.current = serialized;
    if (kiosk) {
      try {
        localStorage.setItem(KIOSK_FILTER_STORAGE_KEY, serialized);
      } catch (error) {
        console.error('Failed to save kiosk calendar filters:', error);
        toast.error('Calendar filters could not be saved on this kiosk.');
      }
      return;
    }
    pendingFilters.set(identity, state.filters);
    const previous = writes.get(identity) || Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      // The RPC uses auth.uid(); never let a queued write target a different login.
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id !== userId) return;
      const { error } = await supabase.rpc('merge_my_preferences', { p_preferences: { [ACCOUNT_FILTER_KEY]: state.filters } });
      if (error) throw error;
      notifyUserPreferencesUpdated(userId);
    }).catch(error => {
      console.error('Failed to save calendar filters:', error);
      toast.error('Calendar filters could not be saved. Please try changing the filter again.');
    });
    writes.set(identity, write);
    void write.finally(() => { if (writes.get(identity) === write) { writes.delete(identity); pendingFilters.delete(identity); } });
  }, [identity, ready, state.filters, userId, kiosk]);

  const setFilter = useCallback(<K extends keyof CalendarFilters>(key: K, value: SetStateAction<CalendarFilters[K]>) => {
    setState(current => {
      if (current.identity !== identity) return current;
      const next = typeof value === 'function'
        ? (value as (previous: CalendarFilters[K]) => CalendarFilters[K])(current.filters[key]) : value;
      if (next === current.filters[key]) return current;
      return { ...current, filters: { ...current.filters, [key]: next } };
    });
  }, [identity]);

  return { filters: ready ? state.filters : readCalendarFilters(null, highlightDefault), setFilter, ready };
}
