// The reserved resource links private instruction bookings, logs and rates.
export const PRIVATE_AIRCRAFT_ID = '00000000-0000-4000-8000-000000000001';
export const isPrivateAircraft = (id?: string | null) => id === PRIVATE_AIRCRAFT_ID;
