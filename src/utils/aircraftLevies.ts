export interface AircraftLevy {
  id: string; aircraft_id: string; name: string; reason: string;
  amount: number; basis: 'hour' | 'flight'; starts_on: string; ends_on: string;
  flight_type_ids: string[]; enabled: boolean;
}
const clubDateFormatter = new Intl.DateTimeFormat('en-CA', {timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit'});
export const clubDate = (value: Date | string = new Date()) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return clubDateFormatter.format(date);
};
export function levyStatus(levy: AircraftLevy, date = clubDate()) {
  return !levy.enabled ? 'Ended' : date < levy.starts_on ? 'Scheduled' : date > levy.ends_on ? 'Expired' : 'Active';
}
export function levyCharge(levies: AircraftLevy[], date: Date | string | null | undefined, hours: number) {
  const day = date ? clubDate(date) : '';
  if (!day || !Number.isFinite(hours) || hours <= 0) return 0;
  return Math.round(levies.filter(l => levyStatus(l, day) === 'Active').reduce((sum,l) => sum + Number(l.amount) * (l.basis === 'hour' ? hours : 1), 0)*100)/100;
}
export function validateLevy(levy: Omit<AircraftLevy,'id'|'aircraft_id'>) {
  if (!levy.name.trim() || !levy.reason.trim()) return 'Enter a levy name and a reason members can understand.';
  if (!Number.isFinite(levy.amount) || levy.amount <= 0) return 'Enter an amount greater than zero.';
  if (!Number.isFinite(Date.parse(levy.starts_on)) || !Number.isFinite(Date.parse(levy.ends_on)) || !/^\d{4}-\d{2}-\d{2}$/.test(levy.starts_on) || !/^\d{4}-\d{2}-\d{2}$/.test(levy.ends_on) || levy.ends_on < levy.starts_on) return 'Choose a valid start and end date.';
  if (!levy.flight_type_ids.length) return 'Choose at least one payment type.';
  return '';
}

export const isLevyExemptType = (name: string) => /\b(tif|trial|voucher)\b/i.test(name);
