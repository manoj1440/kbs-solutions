import { z } from 'zod';

/** F-406 lead draft steps (server-side drafts; each PATCH idempotent). */
export const LEAD_STEPS = ['MOBILE', 'DETAILS', 'PAN', 'PINCODE', 'EMPLOYMENT', 'INCOME', 'DECLARATIONS', 'REVIEW'] as const;
export type LeadStep = (typeof LEAD_STEPS)[number];

export const CreateLeadDraftBody = z.object({ cardId: z.string().uuid() }).strict();
export type CreateLeadDraftBody = z.infer<typeof CreateLeadDraftBody>;

export const LeadMobileBody = z.object({ mobile: z.string().min(10).max(16), duplicateOverrideReason: z.string().trim().min(3).max(300).optional() }).strict();
export const LeadDetailsBody = z.object({ fullName: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200).optional(), dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const LeadPanBody = z.object({ pan: z.string().trim().min(10).max(10) }).strict();
export const LeadPincodeBody = z.object({ pincode: z.string().regex(/^\d{6}$/), city: z.string().trim().max(80).optional(), state: z.string().trim().max(80).optional(), locationConfirmed: z.boolean() }).strict();
export const EmploymentTypeValue = z.enum(['SALARIED', 'SELF_EMPLOYED', 'SELF_EMPLOYED_PROFESSIONAL']);
export const LeadEmploymentBody = z.object({ employmentType: EmploymentTypeValue }).strict();
export const LeadIncomeBody = z.object({ annualIncomeItr: z.coerce.number().min(0).max(1_000_000_000) }).strict();
export const LeadDeclarationsBody = z.object({ acceptedDeclarationIds: z.array(z.string().min(1)).min(1), bureauAcknowledged: z.literal(true) }).strict();
export type LeadMobileBody = z.infer<typeof LeadMobileBody>;
export type LeadDetailsBody = z.infer<typeof LeadDetailsBody>;
export type LeadPanBody = z.infer<typeof LeadPanBody>;
export type LeadPincodeBody = z.infer<typeof LeadPincodeBody>;
export type LeadEmploymentBody = z.infer<typeof LeadEmploymentBody>;
export type LeadIncomeBody = z.infer<typeof LeadIncomeBody>;
export type LeadDeclarationsBody = z.infer<typeof LeadDeclarationsBody>;

export interface DeclarationText {
  id: string;
  version: string;
  text: string;
}

export interface LeadDraftView {
  id: string;
  step: LeadStep;
  /** `bank.code` lets clients hide the internal bank (code KBS): cards are bank-independent. */
  card: { id: string; name: string; bank: { id: string; code: string; displayName: string } };
  data: {
    mobileMasked?: string;
    fullName?: string;
    email?: string;
    dob?: string;
    panMasked?: string;
    panVerification?: { status: string; providerRef: string | null };
    pincode?: string;
    city?: string;
    state?: string;
    locationConfirmed?: boolean;
    employmentType?: string;
    annualIncomeItr?: number;
    acceptedDeclarationIds?: string[];
    bureauAckAt?: string;
    duplicateWarning?: { leadPublicRef: string; createdAt: string } | null;
  };
  declarations: DeclarationText[];
  expiresAt: string;
  updatedAt: string;
}

// ── F-407 ──
export const BankReferenceBody = z.object({ referenceKind: z.enum(['APPLICATION_NO', 'APPLICATION_REFERENCE_NUMBER', 'OTHER']), referenceValue: z.string().min(1).max(120) }).strict();
export type BankReferenceBody = z.infer<typeof BankReferenceBody>;

// ── F-408 ──
export const MIS_FRESHNESS = ['never', 'recent', 'older7d', 'older30d'] as const;
export const LEAD_SORTS = ['createdAt_desc', 'createdAt_asc', 'lastMatchedAt_desc', 'lastMatchedAt_asc', 'customer_asc'] as const;
/** Sentinel filter value meaning "never matched to any MIS row" (display 'Awaiting bank update'). */
export const FILTER_AWAITING = '__awaiting__';
/** Sentinel filter value meaning "matched but the bank reported no value" (display 'Not reported'). */
export const FILTER_NOT_REPORTED = '__not_reported__';
const boolQuery = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v), z.boolean().optional());
export const LeadListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  /** Customer name, mobile (any format) or KBS / bank reference. */
  q: z.string().trim().max(80).optional(),
  advisorId: z.string().uuid().optional(),
  /** Only the caller's own leads (a Manager's selling workspace; an Advisor's list is always their own). */
  own: z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean()).default(false),
  bankId: z.string().uuid().optional(),
  cardId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  stage: z.string().trim().max(120).optional(),
  decision: z.string().trim().max(120).optional(),
  activation: z.string().trim().max(120).optional(),
  misFreshness: z.enum(MIS_FRESHNESS).optional(),
  /** Leads the actor can still act on: no MIS match yet and no verified bank reference. */
  actionable: boolQuery,
  sort: z.enum(LEAD_SORTS).default('createdAt_desc'),
});
export interface LeadFilterOptions {
  banks: { id: string; displayName: string }[];
  cards: { id: string; name: string; bankId: string }[];
  stages: string[];
  decisions: string[];
  activations: string[];
  /** Advisors with leads in the viewer's scope (Manager: own team; Admin: all; Advisor: empty). */
  advisors: { id: string; fullName: string }[];
}
export interface OperationalEvent {
  id: string;
  at: string;
  kind: 'LEAD_CREATED' | 'LINK_SHARED' | 'LINK_OPENED' | 'BANK_REFERENCE_ENTERED' | 'BANK_REFERENCE_CORRECTED' | 'SHARE_SENT' | 'FOLLOW_UP_TASK' | 'OPERATIONAL_REMARK';
  label: string;
  detail: string | null;
  provenance: 'KBS_OPERATIONAL';
}
/** F-826: `publicRef` and `uploaderRole` are empty, and `batchId` is only a list key, for everyone but the Admin. */
export interface MisHistoryGroup {
  batchId: string;
  publicRef: string;
  importedAt: string;
  uploaderRole: string;
  changes: { field: string; oldValue: string | null; newValue: string | null; changeKind: string; reportedEventDate: string | null }[];
}
export type LeadListQuery = z.infer<typeof LeadListQuery>;
