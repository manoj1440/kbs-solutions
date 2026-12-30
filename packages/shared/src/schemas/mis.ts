import { z } from 'zod';

/** Internal snapshot fields a profile may map (mirror of BankStatusSnapshot text columns + date columns). */
export const MIS_TEXT_FIELDS = ['applicationNo', 'applicationReferenceNumber', 'currentStage', 'finalDecision', 'cardActivationStatus', 'ipaStatus', 'kycStatus', 'vkycStatus', 'bkycStatus', 'kycSuccessNr', 'dropoffReason', 'declineCode', 'declineDescription', 'declineDescription2', 'declineType', 'reason', 'curableFlag', 'dapFinalFlag', 'idcomStatus', 'productCode', 'productDescription', 'cardType', 'securedUnsecured', 'customerType', 'channel', 'promoCode', 'lc2Code', 'decisionMonth', 'customerName', 'companyName', 'captureLink'] as const;
export const MIS_DATE_FIELDS = ['creationDateTime', 'creationDate', 'finalDecisionDate', 'vkycConsentDate', 'vkycExpiryDate'] as const;
export type MisTextField = (typeof MIS_TEXT_FIELDS)[number];
export type MisDateField = (typeof MIS_DATE_FIELDS)[number];
/** Fields that never leave the server unmasked in previews (REQ-13 §13.4 step 3). */
export const MIS_PII_FIELDS: readonly string[] = ['customerName', 'companyName', 'captureLink'];
/** Fields that are shown to Advisors as the three status badges (INV-02). */
export const MIS_STATUS_FIELDS = ['currentStage', 'finalDecision', 'cardActivationStatus'] as const;

/**
 * F-816: every bank sends the MIS in this one layout (the 36-column HDFC sample, REQ-13 §13.2), so there is no
 * per-bank column mapping to set up. Uploads for a bank without an approved profile get one built from this.
 */
export const STANDARD_MIS_FORMAT = {
  name: 'Standard MIS format',
  fieldMap: {
    applicationNo: 'Application No',
    lc2Code: 'LC2_CODE',
    currentStage: 'CURRENT_STAGE',
    applicationReferenceNumber: 'APPLICATION_REFERENCE_NUMBER',
    creationDateTime: 'CREATION_DATE_TIME',
    customerType: 'CUSTOMER_TYPE',
    customerName: 'CUSTOMER_NAME',
    channel: 'CHANNEL',
    ipaStatus: 'IPA_STATUS',
    dapFinalFlag: 'DAP_FINAL_FLAG',
    dropoffReason: 'DROPOFF_REASON',
    idcomStatus: 'IDCOM_STATUS',
    vkycStatus: 'VKYC_STATUS',
    vkycConsentDate: 'VKYC_CONSENT_DATE',
    vkycExpiryDate: 'VKYC_EXPIRY_DATE',
    captureLink: 'CAPTURE_LINK',
    promoCode: 'PROMO_CODE',
    productCode: 'PRODUCT_CODE',
    finalDecision: 'FINAL_DECISION',
    finalDecisionDate: 'FINAL_DECISION_DATE',
    declineCode: 'DECLINE_CODE',
    declineDescription: 'DECLINE_DESCRIPTION',
    curableFlag: 'CURABLE_FLAG',
    companyName: 'COMPANY_NAME',
    bkycStatus: 'BKYC Status',
    reason: 'Reason',
    kycStatus: 'KYC Status',
    decisionMonth: 'Decision Month',
    declineDescription2: 'Decline Descreption', // original misspelling preserved (REQ-13 §13.2 #29)
    declineType: 'Decline Type',
    productDescription: 'Product Des',
    securedUnsecured: 'Secured/Unsecured',
    kycSuccessNr: 'KYC Success/NR',
    cardType: 'Card Type',
    creationDate: 'Creation Date',
    cardActivationStatus: 'Card Activation Staus', // original misspelling preserved (REQ-13 §13.2 #36)
  } as Record<string, string>,
  referenceFields: [
    { kind: 'APPLICATION_NO', header: 'Application No' },
    { kind: 'APPLICATION_REFERENCE_NUMBER', header: 'APPLICATION_REFERENCE_NUMBER' },
  ] as { kind: 'APPLICATION_NO' | 'APPLICATION_REFERENCE_NUMBER'; header: string }[],
  snapshotMode: 'DELTA' as const,
  timezone: 'Asia/Kolkata',
  dateFormats: ['dd-MM-yyyy HH:mm:ss', 'dd-MM-yyyy', 'dd/MM/yyyy HH:mm:ss', 'dd/MM/yyyy', 'yyyy-MM-dd HH:mm:ss', 'yyyy-MM-dd'],
  knownValues: {
    currentStage: [
      'Decisioned Cases',
      'Decisioned Cases and Card setup completed',
      'Document Curing',
      'In-Complete Application',
      'Pending for Biokyc',
      'System Queue',
    ],
    finalDecision: ['Approve', 'Decline', 'Inprocess'],
    cardActivationStatus: ['INACTIVE', 'V + ACTIVE', 'TXN ACTIVE - Rs 100', '#N/A'],
    kycStatus: ['Expired', 'NR', 'Not Eligible', 'Success'],
    vkycStatus: ['VKYC InComplete', 'vKYC Success'],
    bkycStatus: ['Closed', 'Completed', '#N/A'],
  } as Record<string, string[]>,
};

export const MisReferenceKind = z.enum(['APPLICATION_NO', 'APPLICATION_REFERENCE_NUMBER', 'OTHER']);
export const MisReferenceField = z.object({ kind: MisReferenceKind, header: z.string().min(1) });

export const UpdateMisProfileBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    sheetSelector: z.string().trim().max(100).nullable().optional(),
    headerAliases: z.record(z.string(), z.array(z.string().min(1))).optional(),
    fieldMap: z.record(z.string(), z.string().min(1)).optional(),
    referenceFields: z.array(MisReferenceField).min(1).optional(),
    snapshotMode: z.enum(['DELTA', 'FULL_SNAPSHOT']).optional(),
    blankOverwrites: z.boolean().optional(),
    timezone: z.string().min(1).max(60).optional(),
    timezoneAssumed: z.boolean().optional(),
    dateFormats: z.array(z.string().min(1)).optional(),
    knownValues: z.record(z.string(), z.array(z.string())).optional(),
  })
  .strict();
export type UpdateMisProfileBody = z.infer<typeof UpdateMisProfileBody>;

/** F-809: profileId optional — all banks share one MIS layout, so the server resolves the bank's latest APPROVED profile. */
/**
 * REQ-23 §23.4: `reportDate` (YYYY-MM-DD) is the day the bank's sheet is for; omitted = the upload day. A batch whose report
 * day is older than the one already on file for a lead never overwrites that lead's bank values.
 */
export const MisReportDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'Not a calendar date.');
export const CreateMisBatchBody = z.object({ bankId: z.string().uuid().optional(), profileId: z.string().uuid().optional(), fileId: z.string().uuid(), sheetName: z.string().max(100).optional(), reportDate: MisReportDate.optional() }).strict();
export type CreateMisBatchBody = z.infer<typeof CreateMisBatchBody>;

export const MisBatchListQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50), bankId: z.string().uuid().optional(), stage: z.string().optional() });
export type MisBatchListQuery = z.infer<typeof MisBatchListQuery>;

/** F-809: the applications list — BankStatusSnapshot rows, newest import first. `q` matches app no / ref no / product code / lead ref / customer name. */
export const MisApplicationsQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50), bankId: z.string().uuid().optional(), q: z.string().trim().max(120).optional(), stage: z.string().trim().max(120).optional(), decision: z.string().trim().max(120).optional(), activation: z.string().trim().max(120).optional() });
export type MisApplicationsQuery = z.infer<typeof MisApplicationsQuery>;

export const MisRowsQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50), matchState: z.enum(['PENDING', 'MATCHED', 'UNMATCHED', 'CONFLICT', 'INVALID', 'DUPLICATE_IN_BATCH', 'IGNORED']).optional(), reveal: z.coerce.boolean().optional() });
export type MisRowsQuery = z.infer<typeof MisRowsQuery>;

export const MisResolveBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('LINK_TO_LEAD'), leadId: z.string().uuid(), referenceKind: MisReferenceKind, reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal('IGNORE'), reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal('PREFER_ROW'), rowId: z.string().uuid(), reason: z.string().trim().min(3).max(500) }),
]);
export type MisResolveBody = z.infer<typeof MisResolveBody>;

/** F-831: take a wrongly matched bank application off a lead; `toLead` (KBS Lead ID) gives it to the right one. */
const KbsLeadRef = z.string().trim().toUpperCase().min(1).max(40);
export const BankMatchCorrectionQuery = z.object({ toLead: KbsLeadRef.optional() });
export const BankMatchCorrectionBody = z.object({ reason: z.string().trim().min(5).max(500), toLead: KbsLeadRef.optional(), /** which one is wrong; needed when the lead carries more than one bank application */ reference: z.string().trim().min(1).max(120).optional() }).strict();
export type BankMatchCorrectionBody = z.infer<typeof BankMatchCorrectionBody>;
export type BankMatchCorrectionPreview = {
  /** why it cannot be corrected now, or null */
  blocked: string | null;
  /** the bank applications matched to this lead, each with its reference numbers */
  applications: { kind: string; value: string }[][];
  payouts: { id: string; kind: string; state: string; person: string | null }[];
  /** the lead named in `toLead`, when it can take the match */
  target: { id: string; publicRef: string; customer: string; advisor: string | null } | null;
  targetProblem: string | null;
};
export type BankMatchCorrectionResult = { movedTo: string | null; payoutsVoided: number; waitingForNextUpload: boolean };

/** F-814: per-bank Bank MIS freshness for the web shell (REQ-20 §20.3 upload freshness; REQ-16 §16.3 never one global status). */
export type MisFreshness = {
  banks: { bankCode: string; bankName: string; lastAppliedAt: string | null }[];
  asOf: string;
};
