import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

export type ScholarshipSettings = { enabled: boolean; state: 'draft' | 'open' | 'closed' | 'archived'; default_ground: string | null; default_flight: string | null; default_aircraft: string | null; booking_from: string | null; booking_until: string | null; contact_email: string; introduction: string; arrival_information: string };
export type ScholarshipSlot = { id: string; start_time: string; ground_instructor_id: string; flight_instructor_id: string; aircraft_id: string; enabled: boolean; updated_at: string; problem?: string | null };
export type ScholarshipRegistration = { id: string; slot_id: string; ground_booking_id: string; flight_booking_id: string; name: string; email: string; phone: string; status: string };
export type ScholarshipData = {
  year: number; rounds: { year: number; state: ScholarshipSettings['state'] }[]; patterns: { round_year: number; day: string; times: string }[];
  settings: ScholarshipSettings; slots: ScholarshipSlot[]; registrations: ScholarshipRegistration[];
  instructors: { id: string; name: string }[]; aircraft: { id: string; name: string }[];
  emails: { id: string; registration_id: string; status: string; sent_at: string | null; last_error: string | null }[];
};
export async function scholarshipApi<T>(action: string, payload: unknown = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('scholarship-booking', { body: { action, payload } });
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Unable to load scholarship bookings.'));
  if (data?.error) throw new Error(data.error);
  return data as T;
}
export const scholarshipDate = (value: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
export const scholarshipTime = (value: string, minutes = 0) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' }).format(new Date(new Date(value).getTime() + minutes * 60_000));
export const scholarshipLocalInput = (value: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
