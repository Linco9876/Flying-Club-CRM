export const DEFAULT_AIRCRAFT_DOWNTIME_TYPES = ['Maintenance', 'Unavailable'];

export interface AircraftDowntime {
  id: string;
  aircraft_id: string;
  starts_at: string;
  ends_at: string;
  label: string;
  updated_at: string;
}

export interface AircraftDowntimeConflict {
  id: string;
  starts_at: string;
  ends_at: string;
}

export function parseAircraftDowntimeTypes(text: string) {
  const types = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!types.length || types.length > 20) throw new Error('Enter between 1 and 20 aircraft downtime types.');
  if (types.some(label => label.length > 60)) throw new Error('Aircraft downtime types must be 60 characters or fewer.');
  if (new Set(types.map(label => label.toLowerCase())).size !== types.length) {
    throw new Error('Each aircraft downtime type must have a different name.');
  }
  return types;
}
