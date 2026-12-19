/**
 * F-701 / REQ-19 §19.2, REQ-14 §14.6 — wording for bank status notifications. Cites the field that changed and the raw
 * value; never says "approved" or "activated" on its own — the bank's words are quoted verbatim.
 */
export const MIS_NOTIFY_FIELD_LABEL: Record<string, string> = {
  currentStage: 'Current stage',
  finalDecision: 'Final decision',
  cardActivationStatus: 'Card activation',
  ipaStatus: 'IPA status',
  kycStatus: 'KYC status',
  vkycStatus: 'VKYC status',
  bkycStatus: 'BKYC status',
  kycSuccessNr: 'KYC success/NR',
  dropoffReason: 'Drop-off reason',
  declineCode: 'Decline code',
  declineDescription: 'Decline description',
  declineType: 'Decline type',
  reason: 'Reason',
  curableFlag: 'Curable flag',
};

export function misChangeLine(field: string, raw: string | null | undefined): string {
  const value = raw === null || raw === undefined || raw.trim() === '' ? 'not reported' : `"${raw.trim()}"`;
  if (field === 'cardActivationStatus') return `Card activation reported as ${value}`;
  return `${MIS_NOTIFY_FIELD_LABEL[field] ?? field} = ${value}`;
}

/** Bank status field → label; an unlisted field is split into words (`applicationNo` → "Application no"). */
export function bankFieldLabel(field: string): string {
  return MIS_NOTIFY_FIELD_LABEL[field] ?? field.replace(/([A-Z])/g, (c) => ` ${c.toLowerCase()}`).replace(/^\w/, (c) => c.toUpperCase());
}

/** "Bank status updated for KBS-L-…: Final decision = "Approve"; Card activation reported as "INACTIVE"" (F-826: never says how it arrived). */
export function misChangeBody(input: { kbsRef: string; changes: { field: string; value: string | null }[] }): string {
  const head = `Bank status updated for ${input.kbsRef}`;
  return input.changes.length ? `${head}: ${input.changes.map((c) => misChangeLine(c.field, c.value)).join('; ')}` : head;
}
