import { supabase } from './supabase';
import { normaliseRecurrenceLimit } from '../utils/recurrenceLimits';
export async function loadRecurrenceLimit() {
  const { data, error } = await supabase.from('booking_rules_settings').select('max_recurrence_occurrences').order('updated_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error('Could not check the recurring booking limit. Refresh and try again.');
  return normaliseRecurrenceLimit(data?.max_recurrence_occurrences);
}
