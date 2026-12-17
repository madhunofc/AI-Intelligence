export const EVIDENCE = {
  discharge_summary: "Discharge summary",
  preop_imaging: "Pre-operative imaging report",
  lab_reports: "Dated lab reports",
  doctor_justification: "Treating doctor's justification letter",
  itemised_bill: "Itemised bill with tariff codes",
  implant_sticker: "Implant sticker and invoice",
  ot_notes: "Operation theatre notes",
  prior_consultation: "Prior outpatient consultation records",
  nursing_chart: "Nursing and vitals chart",
  policy_clause_letter: "Letter citing the policy clause",
} as const;

export const REASONS = {
  not_medically_necessary: "Hospitalisation not medically necessary",
  pre_existing_disease: "Undisclosed pre-existing disease",
  excess_charges: "Charges exceed the reasonable and customary tariff",
} as const;

export const PAYERS = {
  meridian: "Meridian Health Assurance",
  kaveri: "Kaveri General Insurance",
  deccan: "Deccan Suraksha Health",
} as const;

export type EvidenceId = keyof typeof EVIDENCE;
export type ReasonId = keyof typeof REASONS;
export type PayerId = keyof typeof PAYERS;

export const EVIDENCE_IDS = Object.keys(EVIDENCE) as EvidenceId[];
export const REASON_IDS = Object.keys(REASONS) as ReasonId[];
export const PAYER_IDS = Object.keys(PAYERS) as PayerId[];

/** Payer portals cap attachments, so choosing the right evidence matters. */
export const MAX_ATTACHMENTS = 3;

export interface Claim {
  id: string;
  /** ISO date on which the appeal is filed. */
  appealDate: string;
  payer: PayerId;
  reason: ReasonId;
  procedure: string;
  department: string;
  amountInr: number;
  /** Documents the hospital actually holds for this claim. */
  availableEvidence: EvidenceId[];
}

export interface Decision {
  approved: boolean;
  /** What the payer tells the hospital. Deliberately vague, as in real life. */
  remark: string;
}

export interface ResolvedClaim extends Claim {
  submittedEvidence: EvidenceId[];
  decision: Decision;
}

export interface Strategy {
  evidence: EvidenceId[];
  rationale: string;
  confidence: "low" | "medium" | "high";
  appealLetter: string;
  /** Memories the agent relied on. Empty when it has none. */
  basedOn: { id: string; text: string; type: string }[];
}
