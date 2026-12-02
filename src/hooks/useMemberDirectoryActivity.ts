import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { loadPagedQuery } from '../utils/trainingRecordQueries';

export interface MemberDirectoryActivity {
  lastFlight?: Date;
  lessonCount: number;
}

interface DirectoryActivityRow {
  user_id: string;
  last_flight: string | null;
  training_record_count: number;
}

export const useMemberDirectoryActivity = () => {
  const [activity, setActivity] = useState<Map<string, MemberDirectoryActivity> | null>(null);
  const [error, setError] = useState(false);
  const latestRequest = useRef(0);

  const refetch = useCallback(async () => {
    const request = ++latestRequest.current;
    setError(false);
    const { data, error: queryError } = await loadPagedQuery<DirectoryActivityRow>((from, to) =>
      supabase.rpc('get_member_directory_activity').order('user_id').range(from, to),
    );
    if (request !== latestRequest.current) return;

    if (queryError) {
      console.error('Could not load member directory activity:', queryError);
      setError(true);
      return;
    }

    setActivity(new Map((data || []).map(row => [row.user_id, {
      lastFlight: row.last_flight ? new Date(row.last_flight) : undefined,
      lessonCount: Number(row.training_record_count),
    }])));
  }, []);

  useEffect(() => {
    void refetch();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const queueRefresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refetch(), 250);
    };
    const channel = supabase.channel('member-directory-activity')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'flight_logs' }, queueRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'training_records' }, queueRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'flight_review_records' }, queueRefresh)
      .subscribe();

    return () => {
      latestRequest.current++;
      clearTimeout(refreshTimer);
      void supabase.removeChannel(channel);
    };
  }, [refetch]);

  return { activity, error, refetch };
};
