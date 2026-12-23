/** Shared family soft-deletion lifecycle constants and date helpers. */

export const FAMILY_RESTORE_GRACE_DAYS = 30;
export const FAMILY_RESTORE_GRACE_MS = FAMILY_RESTORE_GRACE_DAYS * 24 * 60 * 60 * 1000;

export function getFamilyRecoverableUntil(deletedAt: string | null): string | null {
  if (!deletedAt) return null;
  const ms = Date.parse(deletedAt);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + FAMILY_RESTORE_GRACE_MS).toISOString();
}

export function isWithinFamilyRestoreGrace(
  deletedAt: string | null,
  now: Date,
): boolean {
  const until = getFamilyRecoverableUntil(deletedAt);
  return until !== null && Date.parse(until) > now.getTime();
}
