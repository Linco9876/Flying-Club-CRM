export function bookingCredentialContext(registration: string, requiredAny: string[] = [], requiredAll: string[] = []) {
  const casaRegistration = /^VH[\s-]/i.test(registration.trim());
  const required = [...requiredAny, ...requiredAll];
  const explicitlyCasa = required.length > 0 && required.every(type => /\bCASA\b/i.test(type));
  const requiresRaaus = requiredAll.some(type => /\bRAAus\b/i.test(type));
  const casa = casaRegistration || explicitlyCasa;
  return { reviewAuthority: casa ? 'casa' as const : 'raaus' as const,
    requireRaausMembership: !casa || requiresRaaus };
}
