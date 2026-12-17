import { EVIDENCE, EVIDENCE_IDS, MAX_ATTACHMENTS, PAYERS, REASONS } from "./domain.ts";
import type { Claim, EvidenceId, Strategy } from "./domain.ts";
import { hindsight, payerTag } from "./memory.ts";

const MAX_ATTEMPTS = 3;

export interface Revision {
  previous: EvidenceId[];
  objection: string;
}

export interface Review {
  approve: boolean;
  comment: string;
}

function buildPrompt(claim: Claim, revision?: Revision): string {
  const documents = claim.availableEvidence.map((e) => `- ${e}: ${EVIDENCE[e]}`).join("\n");
  return `Plan the appeal for this denied insurance claim.

Appeal date: ${claim.appealDate}
Payer: ${PAYERS[claim.payer]}
Denial reason: ${REASONS[claim.reason]}
Procedure: ${claim.procedure} (${claim.department})
Amount: INR ${claim.amountInr}

Documents on file:
${documents}

The payer portal accepts at most ${MAX_ATTACHMENTS} attachments. Choose the ${MAX_ATTACHMENTS} document ids most likely to get this appeal approved.
If you remember past appeals to this payer for this denial reason, work out which documents separate approved from rejected appeals. If results changed over time, trust the most recent ones.
If you have no relevant memories, use general knowledge of insurance appeals and say so. Never invent past cases.
Write the letter from the hospital's billing desk to the payer, about "the patient". Never write as the patient. Only cite documents you attach.${
    revision
      ? `

You first chose: ${revision.previous.join(", ")}. A reviewer objected: "${revision.objection}"
Check the objection against your memories. Change the plan only where the past outcomes support the change.`
      : ""
  }`;
}

const responseSchema = (claim: Claim) => ({
  type: "object",
  properties: {
    evidence: {
      type: "array",
      items: { type: "string", enum: claim.availableEvidence },
      description: `Exactly ${MAX_ATTACHMENTS} document ids to attach`,
    },
    rationale: {
      type: "string",
      description: "Two or three plain sentences on why these documents, citing past claim ids if remembered",
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    appealLetter: { type: "string", description: "A formal appeal letter of 90 to 140 words" },
  },
  required: ["evidence", "rationale", "confidence", "appealLetter"],
});

/** Model output that failed a check. The message is sent back with the retry. */
export class InvalidOutput extends Error {}

/** How a letter refers to each document, to catch letters citing ones not attached. */
const MENTIONS: Record<EvidenceId, RegExp> = {
  discharge_summary: /discharge summary/i,
  preop_imaging: /pre-?operative imaging/i,
  lab_reports: /\blab(oratory)? reports?/i,
  doctor_justification: /justification letter/i,
  itemised_bill: /itemi[sz]ed bill/i,
  implant_sticker: /implant (sticker|invoice)/i,
  ot_notes: /(operation|operating) theat(re|er) notes|\bOT notes/i,
  prior_consultation: /(prior|outpatient) consultation|outpatient records/i,
  nursing_chart: /nursing (and vitals )?chart/i,
  policy_clause_letter: /letter citing the policy/i,
};

/** Checks model output rather than trusting it. */
export function parseStrategy(output: unknown, claim: Claim): Omit<Strategy, "basedOn"> {
  const { evidence, rationale, confidence, appealLetter } = (output ?? {}) as Record<string, unknown>;
  if (!Array.isArray(evidence) || typeof rationale !== "string" || typeof appealLetter !== "string") {
    throw new InvalidOutput("Evidence, rationale and appeal letter are all required.");
  }
  const chosen = [...new Set(evidence)] as EvidenceId[];
  const unavailable = chosen.filter((e) => !claim.availableEvidence.includes(e));
  if (unavailable.length > 0) {
    throw new InvalidOutput(`These documents are not on file for this claim: ${unavailable.join(", ")}.`);
  }
  if (chosen.length === 0 || chosen.length > MAX_ATTACHMENTS) {
    throw new InvalidOutput(`Choose between 1 and ${MAX_ATTACHMENTS} documents.`);
  }
  const miscited = EVIDENCE_IDS.filter((e) => !chosen.includes(e) && MENTIONS[e].test(appealLetter));
  if (miscited.length > 0) {
    throw new InvalidOutput(`The letter cites documents that are not attached: ${miscited.join(", ")}.`);
  }
  return {
    evidence: chosen,
    rationale,
    appealLetter,
    confidence: confidence === "high" || confidence === "medium" ? confidence : "low",
  };
}
/** Runs a structured reflect, retrying outages and unusable output. */
async function reflectAs<T>(
  bankId: string,
  claim: Claim,
  prompt: string,
  schema: Record<string, unknown>,
  parse: (output: unknown) => T,
): Promise<{ value: T; basedOn: Strategy["basedOn"] }> {
  let problem = "";
  let correction = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await hindsight.reflect(bankId, prompt + correction, {
        budget: "mid",
        tags: [payerTag(claim)],
        tagsMatch: "all_strict",
        responseSchema: schema,
        includeFacts: true,
      });
      const value = parse(response.structured_output);
      const basedOn = (response.based_on?.memories ?? []).map((m) => ({
        id: m.id ?? "",
        text: m.text,
        type: m.type ?? "memory",
      }));
      return { value, basedOn };
    } catch (error) {
      if (error instanceof InvalidOutput) {
        correction = `\n\nYour last answer was rejected: ${error.message} Fix this.`;
      }
      const status = (error as { statusCode?: number }).statusCode;
      // Bad key, no credit, bad request: retrying cannot help.
      if (status && status >= 400 && status < 500 && status !== 429) throw error;
      problem = (error as Error).message;
    }
    if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, attempt * 2_000));
  }
  throw new Error(`No usable answer for ${claim.id} after ${MAX_ATTEMPTS} attempts: ${problem}`);
}

export async function planAppeal(bankId: string, claim: Claim, revision?: Revision): Promise<Strategy> {
  const { value, basedOn } = await reflectAs(bankId, claim, buildPrompt(claim, revision), responseSchema(claim), (o) =>
    parseStrategy(o, claim),
  );
  return { ...value, basedOn };
}

export interface PastAppeal {
  claimId: string;
  date: string;
  approved: boolean;
  documents: EvidenceId[];
}

export function parsePastAppeals(output: unknown): PastAppeal[] {
  const appeals = (output as { appeals?: unknown } | null)?.appeals;
  if (!Array.isArray(appeals)) throw new InvalidOutput("A list of appeals is required.");
  const byId = new Map<string, PastAppeal>();
  for (const a of appeals as Record<string, unknown>[]) {
    if (
      typeof a?.claimId !== "string" ||
      typeof a.approved !== "boolean" ||
      typeof a.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}/.test(a.date) ||
      !Array.isArray(a.documents)
    ) {
      throw new InvalidOutput("Each appeal needs a claim id, a YYYY-MM-DD date, an outcome and its documents.");
    }
    const documents = EVIDENCE_IDS.filter((e) => (a.documents as unknown[]).includes(e));
    byId.set(a.claimId, { claimId: a.claimId, date: a.date.slice(0, 10), approved: a.approved, documents });
  }
  return [...byId.values()];
}

/**
 * Objects only when the plan lacks a document that both of the latest approvals
 * shared. One past win proves little, and older wins may predate a rule change.
 */
export function judgePlan(claim: Claim, evidence: EvidenceId[], past: PastAppeal[]): Review {
  const wins = past
    .filter((a) => a.approved)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 2);
  if (wins.length < 2) {
    return { approve: true, comment: "I remember fewer than two approvals like this one, so I have no grounds to object." };
  }
  const shared = wins[0]!.documents.filter((e) => wins[1]!.documents.includes(e));
  const missing = shared.filter((e) => !evidence.includes(e) && claim.availableEvidence.includes(e));
  const cases = wins.map((w) => `${w.claimId} (${w.date})`).join(" and ");
  return missing.length === 0
    ? { approve: true, comment: `The plan has the documents shared by the latest approvals, ${cases}.` }
    : {
        approve: false,
        comment: `The latest approvals, ${cases}, both included ${shared.join(" and ")}. This plan lacks ${missing.join(" and ")}.`,
      };
}

/** A second opinion: the model recalls past cases, then judgePlan compares them. */
export async function reviewPlan(bankId: string, claim: Claim, evidence: EvidenceId[]): Promise<Review> {
  const prompt = `List every past appeal you remember to ${PAYERS[claim.payer]} where the denial reason was "${REASONS[claim.reason]}".
Give each one's claim id, appeal date, outcome and the exact documents attached. Include both approved and rejected appeals. Leave out appeals with a different denial reason. Never invent or guess a case.`;
  const schema = {
    type: "object",
    properties: {
      appeals: {
        type: "array",
        items: {
          type: "object",
          properties: {
            claimId: { type: "string" },
            date: { type: "string", description: "Appeal date as YYYY-MM-DD" },
            approved: { type: "boolean" },
            documents: { type: "array", items: { type: "string", enum: EVIDENCE_IDS } },
          },
          required: ["claimId", "date", "approved", "documents"],
        },
      },
    },
    required: ["appeals"],
  };
  const { value } = await reflectAs(bankId, claim, prompt, schema, parsePastAppeals);
  return judgePlan(claim, evidence, value);
}