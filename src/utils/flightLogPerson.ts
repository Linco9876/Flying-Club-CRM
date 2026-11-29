type Person = { id?: string | null; name?: string | null };
type Booking = { is_guest_booking?: boolean; guest_name?: string | null; casual_contact?: Person | Person[] | null };
export interface FlightLogPersonInput {
  student?: Person | null;
  student_id?: string | null;
  booking?: Booking | Booking[] | null;
}
const one = <T>(value:T | T[] | null | undefined):T | undefined => Array.isArray(value)?value[0]:value || undefined;
const realName = (value:unknown) => {
  const name=String(value || '').trim();
  return /^(guest\s*\/\s*casual booking|guest booking|casual booking|unknown|not recorded)$/i.test(name)?'':name;
};
/** Guests never link to the shared placeholder profile; upgraded members retain their own profile. */
export function flightLogPerson(log:FlightLogPersonInput, fallback?:Person | null) {
  const booking=one(log.booking), student=log.student || fallback;
  const memberName=realName(student?.name);
  const guest=booking?.is_guest_booking || !memberName;
  if(!guest)return {id:student?.id || log.student_id || null,name:memberName,isGuest:false};
  const name=realName(booking?.guest_name) || realName(one(booking?.casual_contact)?.name) || memberName;
  return {id:null,name:name || (booking?.is_guest_booking?'Guest name not recorded':memberName || 'Name not recorded'),isGuest:!!booking?.is_guest_booking || !!name};
}

/** Preserve names, punctuation and line breaks without allowing text to become a spreadsheet formula. */
export function logbookCsvCell(value:unknown) {
  let text=String(value ?? '');
  if(typeof value==='string' && /^[\s]*[=+@-]/.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
