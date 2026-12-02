import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { AircraftDowntime } from '../lib/aircraftDowntime';
import { loadPagedQuery } from '../utils/trainingRecordQueries';

export function useAircraftDowntime(userId: string | undefined, rangeStart: string, rangeEnd: string) {
  const [blocks, setBlocks] = useState<AircraftDowntime[]>([]);
  const [error, setError] = useState<string>();
  const request = useRef({ version: 0 });
  const refresh = useCallback(async () => {
    if (!userId) return;
    const version = ++request.current.version;
    const result = await loadPagedQuery((from, to) => supabase.from('aircraft_downtime')
      .select('id,aircraft_id,starts_at,ends_at,label,updated_at')
      .is('cancelled_at', null)
      .lt('starts_at', rangeEnd)
      .gt('ends_at', rangeStart)
      .order('starts_at').order('id')
      .range(from, to));
    if (version !== request.current.version) return;
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setBlocks(result.data ?? []);
    setError(undefined);
  }, [userId, rangeStart, rangeEnd]);

  useEffect(() => {
    if (!userId) return;
    const observedRequest = request.current;
    void refresh();
    const channel = supabase.channel('aircraft-downtime-calendar:' + userId + ':' + rangeStart + ':' + rangeEnd)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aircraft_downtime' }, () => void refresh())
      .subscribe();
    const refreshVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      observedRequest.version++;
      document.removeEventListener('visibilitychange', refreshVisible);
      void supabase.removeChannel(channel);
    };
  }, [userId, rangeStart, rangeEnd, refresh]);

  return { blocks, error, refresh };
}
