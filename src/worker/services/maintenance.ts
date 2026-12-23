/** Scheduled maintenance: purge expired soft-deleted families and old sync op ids. */
import { and, isNotNull, lte } from 'drizzle-orm';
import type { DrizzleD1 } from '../db/client';
import { families, syncProcessedOps } from '../db/schema';
import { FAMILY_RESTORE_GRACE_MS } from '../lib/family-deletion';

export const SYNC_PROCESSED_OP_RETENTION_DAYS = 30;

export async function purgeExpiredFamilies(
  db: DrizzleD1,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - FAMILY_RESTORE_GRACE_MS).toISOString();
  const result = await db
    .delete(families)
    .where(and(isNotNull(families.deletedAt), lte(families.deletedAt, cutoff)))
    .run();
  return result.meta?.changes ?? 0;
}

export async function purgeProcessedSyncOps(
  db: DrizzleD1,
  now: Date = new Date(),
  retentionDays: number = SYNC_PROCESSED_OP_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const result = await db
    .delete(syncProcessedOps)
    .where(lte(syncProcessedOps.processedAt, cutoff))
    .run();
  return result.meta?.changes ?? 0;
}
