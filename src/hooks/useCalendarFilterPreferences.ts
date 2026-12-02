import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { notifyUserPreferencesUpdated } from './useSettings';
import { readCalendarFilters, type CalendarFilters } from '../utils/calendarFilterPreferences';

// Serialise writes across calendar mounts so rapid changes cannot arrive out of order.
const writes = new Map<string, Promise<unknown>>();
const pendingFilters = new Map<string, CalendarFilters>();

export function useCalendarFilterPreferences({ userId, kiosk, preferences, loading, highlightDefault }: {
  userId: string; kiosk: boolean;
  preferences: { user_id: string; preferences?: unknown } | null;
  loading: boolean; highlightDefault: boolean;
}) {
  const key = kiosk ? 'calendar_kiosk_filters_v1' : 'calendar_filters_v1';
  const identity = `${userId}:${key}`;
  const [state, setState] = useState<{ identity: string; filters: CalendarFilters }>({
    identity: '', filters: readCalendarFilters(null, highlightDefault),
  });
  const lastSaved = useRef('');
  const ready = Boolean(userId && state.identity === identity);

  useEffect(() => {
    if (ready || loading || !userId || preferences?.user_id !== userId) return;
    const saved = (preferences.preferences as Record<string, unknown> | undefined)?.[key];
    const filters = pendingFilters.get(identity) || readCalendarFilters(saved, highlightDefault);
    lastSaved.current = JSON.stringify(filters);
    setState({ identity, filters });
  }, [identity, ready, loading, userId, preferences, key, highlightDefault]);

  useEffect(() => {
    if (!ready) return;
    const serialized = JSON.stringify(state.filters);
    if (serialized === lastSaved.current) return;
    lastSaved.current = serialized;
    pendingFilters.set(identity, state.filters);
    const previous = writes.get(identity) || Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      // The RPC uses auth.uid(); never let a queued write target a different login.
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id !== userId) return;
      const { error } = await supabase.rpc('merge_my_preferences', { p_preferences: { [key]: state.filters } });
      if (error) throw error;
      notifyUserPreferencesUpdated(userId);
    }).catch(error => {
      console.error('Failed to save calendar filters:', error);
      toast.error('Calendar filters could not be saved. Please try changing the filter again.');
    });
    writes.set(identity, write);
    void write.finally(() => { if (writes.get(identity) === write) { writes.delete(identity); pendingFilters.delete(identity); } });
  }, [identity, ready, state.filters, userId, key]);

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
