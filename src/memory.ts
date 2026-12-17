import { HindsightClient } from "@vectorize-io/hindsight-client";
import { EVIDENCE, PAYERS, REASONS } from "./domain.ts";
import type { ResolvedClaim } from "./domain.ts";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
}

const baseUrl = env("HINDSIGHT_BASE_URL");
const apiKey = env("HINDSIGHT_API_KEY");

export const TRAINED_BANK = env("HINDSIGHT_BANK_ID");
/** Same model and prompt, but never given a memory: the control group. */
export const EMPTY_BANK = `${TRAINED_BANK}-empty`;

/** Banks that stopped learning after the first `count` outcomes, for the learning curve. */
export const CHECKPOINTS = [0, 10, 20, 40];
export function checkpointBank(count: number): string {
  if (count === 0) return EMPTY_BANK;
  return count === CHECKPOINTS.at(-1) ? TRAINED_BANK : `${TRAINED_BANK}-first-${count}`;
}

export const hindsight = new HindsightClient({ baseUrl, apiKey });

export const payerTag = (claim: { payer: string }) => `payer:${claim.payer}`;
const reasonTag = (claim: { reason: string }) => `reason:${claim.reason}`;

export async function createBank(bankId: string): Promise<void> {
  await hindsight.createBank(bankId, {
    reflectMission:
      "You help hospital billing desks win appeals against insurance claim denials by learning what each payer really accepts.",
    retainMission:
      "Record each appeal: its date, payer, denial reason, exactly which documents were attached, and whether it was approved or rejected.",
    observationsMission:
      "Work out which attached documents each payer really requires for each denial reason. Compare approved with rejected appeals. " +
      "Note dates: if documents that used to win start losing, the payer has changed its practice and recent outcomes matter most.",
    enableObservations: true,
  });
}

export async function resetBank(bankId: string): Promise<void> {
  try {
    await hindsight.deleteBank(bankId);
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404) throw error;
  }
  await createBank(bankId);
}

export function describeOutcome(claim: ResolvedClaim): string {
  const documents = claim.submittedEvidence.map((e) => `${EVIDENCE[e]} (${e})`).join(", ");
  return (
    `On ${claim.appealDate} the billing desk appealed claim ${claim.id} to ${PAYERS[claim.payer]}. ` +
    `Procedure: ${claim.procedure}. Amount: INR ${claim.amountInr}. ` +
    `Denial reason: ${REASONS[claim.reason]}. Documents attached: ${documents}. ` +
    `Outcome: ${claim.decision.approved ? "APPROVED" : "REJECTED"}. Payer remark: "${claim.decision.remark}"`
  );
}

export async function rememberOutcomes(bankId: string, claims: ResolvedClaim[]): Promise<void> {
  if (claims.length === 0) return;
  await hindsight.retainBatch(
    bankId,
    claims.map((claim) => ({
      content: describeOutcome(claim),
      context: "insurance appeal outcome",
      timestamp: `${claim.appealDate}T12:00:00Z`,
      document_id: claim.id,
      tags: [payerTag(claim), reasonTag(claim)],
      // Form beliefs per payer and denial reason, not across all payers.
      observation_scopes: [[payerTag(claim), reasonTag(claim)]],
    })),
    { async: true },
  );
}

interface BankStats {
  pending_operations: number;
  failed_operations: number;
  operations_by_status?: Record<string, number>;
  pending_consolidation?: number;
  nodes_by_fact_type: Record<string, number>;
}

export async function bankStats(bankId: string): Promise<BankStats> {
  const response = await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}/stats`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Bank stats failed: HTTP ${response.status}`);
  return (await response.json()) as BankStats;
}

/** Waits until facts are extracted and consolidated into observations. */
export async function waitUntilLearned(bankId: string, timeoutMs = 600_000): Promise<BankStats> {
  const deadline = Date.now() + timeoutMs;
  let idleChecks = 0;
  while (Date.now() < deadline) {
    const stats = await bankStats(bankId);
    // pending_operations leaves out jobs that are already running, and stats can lag behind a retain.
    const running = stats.pending_operations + (stats.operations_by_status?.processing ?? 0);
    const learned = (stats.nodes_by_fact_type.observation ?? 0) > 0;
    const idle = learned && running === 0 && (stats.pending_consolidation ?? 0) === 0;
    // Consolidation is queued just after extraction, so require two idle reads.
    idleChecks = idle ? idleChecks + 1 : 0;
    if (idleChecks >= 2) return stats;
    await new Promise((resolve) => setTimeout(resolve, 4_000));
  }
  throw new Error(`Bank ${bankId} was still processing after ${timeoutMs / 1000}s`);
}
