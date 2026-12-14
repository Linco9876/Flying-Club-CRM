type Snapshot = Record<string, unknown>;
export interface BookingHistoryEntry {
  id: string; at: string; source: string; action: string; actor?: string; recordId?: string;
  before: Snapshot | null; after: Snapshot | null; fields?: string[]; metadata?: Snapshot;
}
const labels: Record<string, string> = {
  student_id: 'Pilot / student', instructor_id: 'Instructor', supervising_instructor_id: 'Supervising instructor',
  aircraft_id: 'Aircraft', start_time: 'Start time', end_time: 'End time', status: 'Status',
  notes: 'Notes', observations: 'Observations', location: 'Location', booking_kind: 'Booking type',
  booking_purpose: 'Purpose', guest_name: 'Visitor name', guest_email: 'Visitor email', guest_phone: 'Visitor phone',
  is_guest_booking: 'Visitor booking', guest_review_consent: 'Feedback email consent',
  flight_logged: 'Flight logged', ground_session_logged: 'Ground session logged',
  supervision_status: 'Supervision status', supervision_required: 'Supervision required',
  waitlist_reason: 'Waitlist reason', has_conflict: 'Booking conflict',
  cancellation_reason_name: 'Cancellation reason', cancellation_notes: 'Cancellation notes',
  cancellation_fee_calculation: 'Cancellation fee calculation',
  cancellation_fee_type: 'Cancellation fee type', cancellation_fee_amount: 'Cancellation fee',
  deleted_at: 'Removed at',
  cancelled_at: 'Cancelled at', cancelled_by: 'Cancelled by', approved_at: 'Approved at', approved_by: 'Approved by',
  membership_override_reason: 'Membership override reason', duty_override_reason: 'Duty override reason',
  private_aircraft_registration: 'Private aircraft registration', private_aircraft_type: 'Private aircraft type',
  payment_type: 'Payment method', flight_type_name: 'Flight type',
  start_tach: 'Starting tachometer', end_tach: 'Ending tachometer', start_hobbs: 'Starting Airswitch', end_hobbs: 'Ending Airswitch',
  external_instructor_name: 'External instructor',
  flight_duration: 'Flight duration', dual_time: 'Dual hours', solo_time: 'Solo hours',
  landings: 'Landings', training_record_status: 'Lesson record status',
  fuel_added: 'Fuel added', oil_added: 'Oil added', route: 'Route',
  roster_availability_overridden: 'Instructor availability overridden',
  availability_override_reason: 'Supervision availability override reason',
  retrospective_allocation: 'Actual supervisor recorded after the booking',
  duty_override_approved_by: 'Duty override approved by',
};
const canonical = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
export const historyFieldLabel = (key: string) => labels[canonical(key)] || key;
const normalise = (data: Snapshot | null) => Object.fromEntries(Object.entries(data || {}).map(([k,v]) => [canonical(k), v]));
export function usefulBookingHistory(entries: BookingHistoryEntry[]): BookingHistoryEntry[] {
  const seen = new Set<string>();
  const actualCreations = new Set(entries.filter(e => /^(insert|created)$/i.test(e.action)).map(e => e.source + ':' + e.recordId));
  return entries.flatMap(entry => {
    if (entry.action.startsWith('Created (') && actualCreations.has(entry.source + ':' + entry.recordId)) return [];
    const before = normalise(entry.before), after = normalise(entry.after);
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key =>
      labels[key] && JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null));
    const metadata = Object.fromEntries(Object.entries(normalise(entry.metadata || null)).filter(([key, value]) =>
      ['duty_override_reason', 'duty_override_approved_by', 'roster_availability_overridden', 'availability_override_reason', 'retrospective_allocation'].includes(key) && value != null && value !== false && value !== ''));
    const action = entry.action.toLowerCase();
    const lifecycle = ['insert', 'created', 'delete'].includes(action) || action.startsWith('created (');
    if (!fields.length && !Object.keys(metadata).length && !lifecycle) return [];
    // Both audit streams capture the same database write. Show it once, without merging separate writes.
    const fingerprint = JSON.stringify([entry.source, entry.recordId, Date.parse(entry.at), entry.actor || null,
      action, fields.sort().map(key => [key, before[key] ?? null, after[key] ?? null]), metadata]);
    if (seen.has(fingerprint)) return [];
    seen.add(fingerprint);
    return [{ ...entry, before, after, fields, metadata }];
  }).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
}
export function historyActionLabel(entry: BookingHistoryEntry): string {
  const action = entry.action.toLowerCase();
  if (action === 'insert' || action === 'created' || action.startsWith('created (')) return 'Created';
  if (action === 'delete') return 'Deleted';
  if (action === 'cfi_supervisor_allocated') return 'Supervisor assigned by CFI';
  if (action === 'cfi_supervisor_reassigned') return 'Supervisor changed by CFI';
  if (action === 'update') {
    const before = normalise(entry.before), after = normalise(entry.after);
    const changed = (key: string) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null);
    if (entry.source === 'Booking') {
      if (after.status === 'no-show' && changed('status')) return 'Marked as no-show';
      if ((after.status === 'cancelled' && changed('status')) || (!before.deleted_at && after.deleted_at)) return 'Cancelled';
      if ((before.deleted_at && !after.deleted_at) || (['cancelled', 'no-show'].includes(String(before.status)) && changed('status'))) return 'Reinstated';
      if (after.flight_logged && changed('flight_logged')) return 'Flight logged';
      if (after.ground_session_logged && changed('ground_session_logged')) return 'Ground session logged';
      if (after.status === 'pending_approval' && changed('status')) return 'Changed — awaiting instructor approval';
      if (before.status === 'pending_approval' && after.status === 'confirmed') return 'Approved';
      if (changed('start_time') || changed('end_time')) return 'Rescheduled';
    }
    const fields = entry.fields || [];
    return fields.length > 2 || !fields.length ? 'Updated' : fields.map(historyFieldLabel).join(' and ') + ' changed';
  }
  return entry.action.replace(/_/g, ' ');
}

/** Human-readable cancellation outcome; a recorded fee is not evidence of payment. */
export function historyActionDetails(entry: BookingHistoryEntry): string[] {
  if (entry.source !== 'Booking') return [];
  const after = normalise(entry.after);
  const fields = entry.fields || [];
  if (!['Cancelled', 'Marked as no-show'].includes(historyActionLabel(entry)) &&
      !fields.some(field => field.startsWith('cancellation_'))) return [];
  const details: string[] = [];
  if (typeof after.cancellation_reason_name === 'string' && after.cancellation_reason_name.trim()) details.push('Reason: ' + after.cancellation_reason_name.trim());
  else details.push('Reason not recorded');
  if (typeof after.cancellation_notes === 'string' && after.cancellation_notes.trim()) details.push(after.cancellation_notes.trim());
  const amount = after.cancellation_fee_amount;
  if (amount != null && amount !== '' && Number.isFinite(Number(amount))) {
    details.push(Number(amount) > 0 ? 'Fee recorded for review: ' + new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(Number(amount)) : 'No cancellation fee');
  } else if (after.cancellation_fee_type === 'none') details.push('No cancellation fee');
  else details.push('Fee not recorded');
  return details;
}
