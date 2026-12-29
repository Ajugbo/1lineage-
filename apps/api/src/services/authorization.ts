export function canAccessFamily(
  memberships: readonly { familyId: string; userId: string }[],
  familyId: string,
  userId: string,
) {
  return memberships.some(
    (membership) => membership.familyId === familyId && membership.userId === userId,
  );
}
