export interface SafetyMemberVisibilityRecord {
  isActive?: boolean | null;
}

export const isActiveSafetyMember = (member: SafetyMemberVisibilityRecord) =>
  member.isActive !== false;

export const filterActiveSafetyMembers = <T extends SafetyMemberVisibilityRecord>(members: readonly T[]) =>
  members.filter(isActiveSafetyMember);

export type SafetyMembershipFilter = 'all' | 'current' | 'not_current';
export interface SafetyMembershipFilterProps {
  membershipFilter?: SafetyMembershipFilter;
  currentMemberIds?: ReadonlySet<string>;
}
export const matchesSafetyMembership = (id: string, filter: SafetyMembershipFilter = 'all', currentIds: ReadonlySet<string> = new Set()) =>
  filter === 'all' || (filter === 'current' ? currentIds.has(id) : !currentIds.has(id));
