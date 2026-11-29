export interface SupervisionDutyBlock {
  reasons: string[];
  canOverrideDuty: boolean;
}

export const getSupervisionDutyBlock = (error: unknown): SupervisionDutyBlock | null => {
  if (!error || typeof error !== 'object' || !('details' in error) || typeof error.details !== 'string') return null;
  try {
    const details = JSON.parse(error.details);
    if (details.code !== 'SUPERVISION_BLOCKED' || !Array.isArray(details.reasons)) return null;
    return {
      reasons: details.reasons.filter((reason: unknown): reason is string => typeof reason === 'string'),
      canOverrideDuty: details.canOverrideDuty === true,
    };
  } catch {
    return null;
  }
};
