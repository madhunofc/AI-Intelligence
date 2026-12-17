/**
 * Stands in for the insurers. These rules are HIDDEN from the agent: nothing in
 * strategist.ts or memory.ts may import them. The agent only ever sees outcomes.
 */
import type { Claim, Decision, EvidenceId, PayerId, ReasonId } from "./domain.ts";

interface Rule {
  from: string;
  requires: EvidenceId[];
}

/** The date Kaveri silently changes what it accepts for medical necessity. */
export const POLICY_SHIFT_DATE = "2026-10-01";

const ALWAYS = "2000-01-01";

const RULES: Record<PayerId, Record<ReasonId, Rule[]>> = {
  meridian: {
    not_medically_necessary: [{ from: ALWAYS, requires: ["nursing_chart", "preop_imaging"] }],
    pre_existing_disease: [{ from: ALWAYS, requires: ["prior_consultation"] }],
    excess_charges: [{ from: ALWAYS, requires: ["ot_notes", "itemised_bill"] }],
  },
  kaveri: {
    not_medically_necessary: [
      { from: ALWAYS, requires: ["prior_consultation", "lab_reports"] },
      { from: POLICY_SHIFT_DATE, requires: ["doctor_justification", "nursing_chart"] },
    ],
    pre_existing_disease: [{ from: ALWAYS, requires: ["lab_reports", "policy_clause_letter"] }],
    excess_charges: [{ from: ALWAYS, requires: ["implant_sticker"] }],
  },
  deccan: {
    not_medically_necessary: [{ from: ALWAYS, requires: ["doctor_justification", "ot_notes"] }],
    pre_existing_disease: [{ from: ALWAYS, requires: ["nursing_chart", "prior_consultation"] }],
    excess_charges: [{ from: ALWAYS, requires: ["policy_clause_letter", "itemised_bill"] }],
  },
};

export function requiredEvidence(payer: PayerId, reason: ReasonId, date: string): EvidenceId[] {
  const rule = RULES[payer][reason].findLast((r) => r.from <= date);
  if (!rule) throw new Error(`No rule for ${payer}/${reason} on ${date}`);
  return rule.requires;
}

export function adjudicate(claim: Claim, submitted: EvidenceId[]): Decision {
  const approved = requiredEvidence(claim.payer, claim.reason, claim.appealDate).every((e) =>
    submitted.includes(e),
  );
  return {
    approved,
    remark: approved
      ? "Appeal accepted. Claim approved for settlement."
      : "Appeal rejected. Documents submitted do not sufficiently support the claim.",
  };
}
