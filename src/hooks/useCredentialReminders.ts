import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { reminderIsHidden, type CredentialReminderPreference } from '../utils/credentialReminders';

const changedEvent = 'credential-reminders-changed';
export function useCredentialReminders(userId?: string) {
  const [preferences, setPreferences] = useState<CredentialReminderPreference[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setPreferences([]);
    const load = async () => {
      if (!userId) { setLoading(false); return; }
      setLoading(true);
      const { data, error: failure } = await supabase.from('credential_reminder_preferences').select('notice_key,label,dismissed,remind_after').eq('user_id', userId);
      if (!active) return;
      setError(failure?.message || null);
      if (!failure) setPreferences(data || []);
      setLoading(false);
    };
    void load();
    const changed = (event: Event) => { if ((event as CustomEvent).detail === userId) void load(); };
    window.addEventListener(changedEvent, changed);
    return () => { active = false; window.removeEventListener(changedEvent, changed); };
  }, [userId]);
  const save = async (key: string, label: string, choice: 'dismiss' | 'later' | 'enable') => {
    if (!userId) throw new Error('Sign in to update reminders');
    const row = { user_id: userId, notice_key: key, label,
      dismissed: choice === 'dismiss', remind_after: choice === 'later' ? new Date(Date.now() + 7 * 86400000).toISOString() : null,
      updated_at: new Date().toISOString() };
    const { error: failure } = await supabase.from('credential_reminder_preferences').upsert(row, { onConflict: 'user_id,notice_key' });
    if (failure) throw failure;
    setPreferences(current => [...current.filter(item => item.notice_key !== key), row]);
    window.dispatchEvent(new CustomEvent(changedEvent, { detail: userId }));
  };
  const isHidden = useCallback((key?: string | null) => reminderIsHidden(preferences, key), [preferences]);
  return { preferences, loading, error, save, isHidden };
}
