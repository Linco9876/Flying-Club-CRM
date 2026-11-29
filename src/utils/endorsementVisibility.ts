import { endorsementDisplayName } from './pilotStatus.ts';

export type EndorsementAuthority = 'RAAus' | 'CASA';
export interface EndorsementLicence {
  type: string;
  issuingAuthority?: string;
  isActive?: boolean;
  verificationStatus?: string;
}

export function endorsementAuthority(type: string): EndorsementAuthority | null {
  const name = endorsementDisplayName(type);
  if (/\bRAAus\b/i.test(name)) return 'RAAus';
  if (/\bCASA\b/i.test(name)) return 'CASA';
  return null;
}

export function relevantEndorsements(options: string[], licences: EndorsementLicence[]): string[] {
  const authorities = new Set<EndorsementAuthority>();
  for (const licence of licences) {
    if (licence.isActive === false || licence.verificationStatus === 'rejected') continue;
    const name = `${licence.type} ${licence.issuingAuthority || ''}`;
    if (/\bRAAus\b/i.test(name)) authorities.add('RAAus');
    if (/\bCASA\b/i.test(name)) authorities.add('CASA');
  }
  return options.filter(option => {
    const authority = endorsementAuthority(option);
    return authority !== null && authorities.has(authority);
  });
}
