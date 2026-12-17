/**
 * The conversation two agents hold in a Band room:
 *   person -> Strategist -> Reviewer -> Strategist -> person
 * The Reviewer may ask for one revision. After that the appeal is filed.
 */
import { EVIDENCE, EVIDENCE_IDS, PAYERS, REASONS } from "./domain.ts";
import type { Claim, Decision, EvidenceId, Strategy } from "./domain.ts";
import type { Review, Revision } from "./strategist.ts";

export interface RoomMessage {
  roomId: string;
  senderId: string;
  content: string;
}

export interface RoomTools {
  sendMessage(content: string, mentions: { id: string }[]): Promise<unknown>;
  getParticipants(): Promise<{ id: string }[]>;
}

export type Handler = (message: RoomMessage, tools: RoomTools) => Promise<void>;

interface Pending {
  claim: Claim;
  strategy: Strategy;
  requesterId: string;
  revised: boolean;
}

const APPROVE = "VERDICT: APPROVE";
const REVISE = "VERDICT: REVISE";

const findClaim = (text: string, claims: Claim[]) => {
  const id = text.match(/\bCB-\d{4}\b/i)?.[0].toUpperCase();
  return claims.find((c) => c.id === id);
};

const names = (evidence: EvidenceId[]) => evidence.map((e) => EVIDENCE[e]).join(", ");

function draftMessage({ claim, strategy }: Pending): string {
  return [
    `Please review my appeal plan for ${claim.id}.`,
    `${PAYERS[claim.payer]}. Denial reason: ${REASONS[claim.reason]}.`,
    `ATTACHMENTS: ${strategy.evidence.join(", ")}`,
    `Why: ${strategy.rationale}`,
  ].join("\n");
}

export function parseAttachments(text: string): EvidenceId[] {
  const line = text.match(/^ATTACHMENTS:(.*)$/m)?.[1] ?? "";
  const ids = line.split(",").map((s) => s.trim());
  return EVIDENCE_IDS.filter((e) => ids.includes(e));
}

export function createStrategist(deps: {
  reviewerId: string;
  claims: Claim[];
  plan: (claim: Claim, revision?: Revision) => Promise<Strategy>;
  file: (claim: Claim, evidence: EvidenceId[]) => Promise<Decision>;
}): Handler {
  const pending = new Map<string, Pending>();

  async function handleReview(message: RoomMessage, tools: RoomTools): Promise<void> {
    const job = pending.get(message.roomId);
    // Ignore verdicts for anything other than the appeal in hand.
    if (!job || findClaim(message.content, [job.claim]) === undefined) return;

    if (message.content.includes(REVISE) && !job.revised) {
      const objection = message.content.slice(message.content.indexOf(REVISE) + REVISE.length).trim();
      job.strategy = await deps.plan(job.claim, { previous: job.strategy.evidence, objection });
      job.revised = true;
      await tools.sendMessage(draftMessage(job), [{ id: deps.reviewerId }]);
      return;
    }
    const approved = message.content.includes(APPROVE);
    if (!approved && !message.content.includes(REVISE)) return;

    pending.delete(message.roomId);
    const decision = await deps.file(job.claim, job.strategy.evidence);
    await tools.sendMessage(
      [
        `${job.claim.id}: ${decision.approved ? "APPROVED" : "REJECTED"} by ${PAYERS[job.claim.payer]}.`,
        `Amount: ₹${job.claim.amountInr.toLocaleString("en-IN")}. Attached: ${names(job.strategy.evidence)}.`,
        approved ? "The Reviewer agreed with the plan." : "Filed with an open objection from the Reviewer.",
        "I have saved this outcome to memory for the next appeal.",
        `\n${job.strategy.appealLetter}`,
      ].join("\n"),
      [{ id: job.requesterId }],
    );
  }

  return async (message, tools) => {
    if (message.senderId === deps.reviewerId) return handleReview(message, tools);

    const reply = (text: string) => tools.sendMessage(text, [{ id: message.senderId }]);
    const claim = findClaim(message.content, deps.claims);
    if (!claim) {
      await reply(`Tell me which denied claim to appeal: ${deps.claims.map((c) => c.id).join(", ")}.`);
      return;
    }
    if (!(await tools.getParticipants()).some((p) => p.id === deps.reviewerId)) {
      await reply("Please add the Reviewer agent to this room, then ask me again.");
      return;
    }
    const job: Pending = { claim, strategy: await deps.plan(claim), requesterId: message.senderId, revised: false };
    pending.set(message.roomId, job);
    await tools.sendMessage(draftMessage(job), [{ id: deps.reviewerId }]);
  };
}

export function createReviewer(deps: {
  strategistId: string;
  claims: Claim[];
  review: (claim: Claim, evidence: EvidenceId[]) => Promise<Review>;
}): Handler {
  return async (message, tools) => {
    if (message.senderId !== deps.strategistId) {
      await tools.sendMessage("I review plans from the Strategist. Ask the Strategist to appeal a claim.", [
        { id: message.senderId },
      ]);
      return;
    }
    const claim = findClaim(message.content, deps.claims);
    const evidence = parseAttachments(message.content);
    if (!claim || evidence.length === 0) return;
    const { approve, comment } = await deps.review(claim, evidence);
    await tools.sendMessage(`${claim.id} ${approve ? APPROVE : REVISE}\n${comment}`, [{ id: deps.strategistId }]);
  };
}

/** Tells the room when a step fails, so nobody waits for a reply that never comes. */
export function reportFailures(handler: Handler): Handler {
  return async (message, tools) => {
    try {
      await handler(message, tools);
    } catch (error) {
      console.error(error);
      await tools.sendMessage("I could not finish this step. Please ask the Strategist to start the appeal again.", [
        { id: message.senderId },
      ]);
    }
  };
}
