type ContactRow = { emergency_contact_updated_at?: string | null; emergency_contact_name?: string | null; emergency_contact_phone?: string | null; emergency_contact_relationship?: string | null };
/** Keep the contact together: never combine two different people's details. */
export function readEmergencyContact(primary?: ContactRow | null, legacy?: ContactRow | null) {
  const hasContact = (row?: ContactRow | null) => !!row && [row.emergency_contact_name, row.emergency_contact_phone, row.emergency_contact_relationship].some(value => value?.trim());
  const row = primary?.emergency_contact_updated_at || hasContact(primary) ? primary : hasContact(legacy) ? legacy : null;
  return row && hasContact(row) ? { name: row.emergency_contact_name || '', phone: row.emergency_contact_phone || '', relationship: row.emergency_contact_relationship || '' } : undefined;
}

export function readMemberBirthdate(primary?: { date_of_birth?: string | null; birthdate_updated_at?: string | null } | null, legacy?: { date_of_birth?: string | null } | null) {
  return primary?.birthdate_updated_at ? primary.date_of_birth || null : primary?.date_of_birth || legacy?.date_of_birth || null;
}
