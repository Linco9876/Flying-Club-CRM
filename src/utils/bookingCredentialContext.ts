export function isGroundBookingSelection({ bookingKind, aircraftId, trialFlightVoucherId }: {
  bookingKind?: 'flight' | 'ground';
  aircraftId?: string;
  trialFlightVoucherId?: string;
}) {
  return bookingKind === 'ground' || (!aircraftId && !trialFlightVoucherId);
}

export function bookingCredentialContext({
  registration, make = '', requiredLicenceTypes = [], requiredAllLicenceTypes = [],
}: {
  registration: string;
  make?: string;
  requiredLicenceTypes?: string[];
  requiredAllLicenceTypes?: string[];
}) {
  const casaRegistration = /^VH[\s-]/i.test(registration.trim());
  const required = [...requiredLicenceTypes, ...requiredAllLicenceTypes];
  const explicitlyCasa = required.length > 0 && required.every(type => /\bCASA\b/i.test(type));
  const requiresRaaus = requiredAllLicenceTypes.some(type => /\bRAAus\b/i.test(type));
  const casa = casaRegistration || explicitlyCasa;
  return { reviewAuthority: casa ? 'casa' as const : 'raaus' as const,
    requireRaausMembership: /\bTecnam\b/i.test(make) && (!casa || requiresRaaus) };
}
