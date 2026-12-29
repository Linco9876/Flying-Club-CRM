const pad = (value: number) => String(value).padStart(2, "0");
const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const normaliseEndorsementType = (value: unknown) => String(value || "").trim().toLowerCase();

export const aircraftMatchesTrialVoucherProduct = (aircraft: any, product: any) => {
  const attachedIds = new Set<string>(product.aircraft_ids || []);
  return attachedIds.size > 0 && attachedIds.has(aircraft.id);
};

export const instructorHasTrialVoucherAircraftEndorsement = (
  instructorId: string,
  aircraft: any,
  endorsementsByInstructor: Map<string, any[]>,
  flightDate = dateKey(new Date()),
) => {
  const requiredType = normaliseEndorsementType(aircraft.required_endorsement_type);
  if (!requiredType) return true;

  return (endorsementsByInstructor.get(instructorId) || []).some((endorsement: any) =>
    endorsement.is_active !== false &&
    normaliseEndorsementType(endorsement.type) === requiredType &&
    (!endorsement.expiry_date || String(endorsement.expiry_date) >= flightDate)
  );
};

export const trialVoucherProductBookingSetup = (
  product: any,
  aircraftRows: any[] = [],
  endorsementRows: any[] = [],
) => {
  const matchingAircraft = aircraftRows.filter((aircraft: any) =>
    aircraftMatchesTrialVoucherProduct(aircraft, product) && aircraft.is_archived !== true
  );
  const serviceableAircraft = matchingAircraft.filter((aircraft: any) => aircraft.status === "serviceable");
  const instructorIds = product.instructor_ids || [];
  const endorsementsByInstructor = new Map<string, any[]>();
  endorsementRows.forEach((endorsement: any) => {
    const instructorEndorsements = endorsementsByInstructor.get(endorsement.student_id) || [];
    instructorEndorsements.push(endorsement);
    endorsementsByInstructor.set(endorsement.student_id, instructorEndorsements);
  });
  const qualifiedInstructorIds = instructorIds.filter((instructorId: string) =>
    serviceableAircraft.some((aircraft: any) =>
      instructorHasTrialVoucherAircraftEndorsement(instructorId, aircraft, endorsementsByInstructor)
    )
  );
  const issues = [
    ...(matchingAircraft.length === 0 ? ["No eligible aircraft are configured for this voucher"] : []),
    ...(matchingAircraft.length > 0 && serviceableAircraft.length === 0 ? ["No eligible aircraft are currently serviceable"] : []),
    ...(instructorIds.length === 0 ? ["No eligible instructors are selected for this voucher"] : []),
    ...(serviceableAircraft.length > 0 && instructorIds.length > 0 && qualifiedInstructorIds.length === 0
      ? ["No selected instructor currently holds the required aircraft endorsement for the serviceable aircraft"]
      : []),
  ];

  return {
    bookingAvailable: issues.length === 0,
    aircraftCount: matchingAircraft.length,
    serviceableAircraftCount: serviceableAircraft.length,
    instructorCount: instructorIds.length,
    qualifiedInstructorCount: qualifiedInstructorIds.length,
    issue: issues.join(". "),
  };
};
