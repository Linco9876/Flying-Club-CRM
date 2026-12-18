export function flightTrackingInstructor(flight: any): string | null {
  const booking = Array.isArray(flight.booking) ? flight.booking[0] : flight.booking;
  const solo = Number(flight.solo_time) > 0 && Number(flight.solo_time) >= Number(flight.flight_duration);
  return (solo ? booking?.supervising_instructor_id || flight.instructor_id || booking?.instructor_id
    : flight.instructor_id || booking?.instructor_id || booking?.supervising_instructor_id) || null;
}

export function resolveAreaTracking(mapping: any, categories: any[], tenantId: string) {
  if (!mapping || mapping.tenant_id !== tenantId) throw new Error('Xero Area mapping is missing. Complete Instructor setup before invoicing.');
  const category = categories.find(c => c.trackingCategoryId === mapping.category_id && c.status === 'ACTIVE');
  const option = category?.options.find((o: any) => o.trackingOptionId === mapping.option_id && o.status === 'ACTIVE');
  if (!option) throw new Error('Xero Area mapping is no longer active. Review Instructor setup before invoicing.');
  return {TrackingCategoryID: mapping.category_id, TrackingOptionID: mapping.option_id};
}

export async function loadInvoiceAreaTracking(client: any, input: {
  tenantId: string; instructorId: string | null; categories: () => Promise<any[]>;
}) {
  const { data: mapping, error } = await client.from('instructor_area_mappings').select('*')
    .eq('mapping_key', input.instructorId || 'flying-school').maybeSingle();
  if (error) throw error;
  return resolveAreaTracking(mapping, await input.categories(), input.tenantId);
}

export async function invoiceAreaSnapshot(client: any, input: {
  entityType: 'flight' | 'ground'; entityId: string; tenantId: string;
  instructorId: string | null; aircraftTracking?: any[]; categories: () => Promise<any[]>;
}) {
  const query = () => client.from('invoice_tracking_snapshots').select('tracking')
    .eq('entity_type',input.entityType).eq('entity_id',input.entityId).eq('tenant_id',input.tenantId).maybeSingle();
  const saved = await query(); if (saved.error) throw saved.error;
  if (saved.data) return saved.data.tracking;
  const area = await loadInvoiceAreaTracking(client, input);
  const tracking = [...(input.aircraftTracking || []),area];
  const inserted = await client.from('invoice_tracking_snapshots').upsert({
    entity_type:input.entityType,entity_id:input.entityId,tenant_id:input.tenantId,
    instructor_id:input.instructorId,tracking,
  },{onConflict:'entity_type,entity_id,tenant_id',ignoreDuplicates:true});
  if (inserted.error) throw inserted.error;
  const result = await query(); if(result.error || !result.data) throw result.error || new Error('Tracking snapshot was not saved');
  return result.data.tracking;
}
