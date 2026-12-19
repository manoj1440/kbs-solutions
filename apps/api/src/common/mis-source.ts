import type { Actor } from './actor';

/**
 * F-826 (owner decision): MIS belongs to the Admin panel. Only the Admin is told where a lead's status comes from (file,
 * batch, uploader, raw columns); every other role gets the status itself. Use this wherever a response carries either.
 */
export const seesMisSource = (actor: Pick<Actor, 'role'>): boolean => actor.role === 'ADMIN';

/** What made a payout due. Others keep the shape (installed apps read both fields), with the date the payout became due. */
export function payoutEvidence(actor: Pick<Actor, 'role'>, e: { eligibleAt: Date; evidenceBatch: { publicRef: string; uploadedAt: Date } }): { batchRef: string | null; uploadedAt: string } {
  return seesMisSource(actor) ? { batchRef: e.evidenceBatch.publicRef, uploadedAt: e.evidenceBatch.uploadedAt.toISOString() } : { batchRef: null, uploadedAt: e.eligibleAt.toISOString() };
}

/** The frozen copy of a payout request names the batch on every item; the stored copy keeps it for the Admin and the audit. */
export function withoutBatchRefs(snapshot: unknown): unknown {
  const s = snapshot as { items?: Record<string, unknown>[] } | null;
  return Array.isArray(s?.items) ? { ...s, items: s.items.map((i) => ({ ...i, evidenceBatchRef: null })) } : s;
}
