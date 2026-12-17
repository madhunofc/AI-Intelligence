/** Connects the Strategist and Reviewer to Band. Both run in this process. */
import { Agent, GenericAdapter } from "@band-ai/sdk";
import { loadAgentConfigFromEnv } from "@band-ai/sdk/config";
import { createReviewer, createStrategist, reportFailures } from "../src/band-room.ts";
import type { Handler } from "../src/band-room.ts";
import { heldOut } from "../src/dataset.ts";
import { rememberOutcomes, TRAINED_BANK } from "../src/memory.ts";
import { adjudicate } from "../src/payer-simulator.ts";
import { planAppeal, reviewPlan } from "../src/strategist.ts";

const strategist = loadAgentConfigFromEnv({ prefix: "BAND_STRATEGIST_" });
const reviewer = loadAgentConfigFromEnv({ prefix: "BAND_REVIEWER_" });

const connect = (config: typeof strategist, handler: Handler) =>
  Agent.create({
    config,
    adapter: new GenericAdapter(({ message, tools }) => reportFailures(handler)(message, tools)),
  }).run();

console.log("Connecting the Strategist and Reviewer to Band. Press Ctrl+C to stop.");
await Promise.all([
  connect(
    strategist,
    createStrategist({
      reviewerId: reviewer.agentId,
      claims: heldOut,
      plan: (claim, revision) => planAppeal(TRAINED_BANK, claim, revision),
      file: async (claim, submittedEvidence) => {
        const decision = adjudicate(claim, submittedEvidence);
        await rememberOutcomes(TRAINED_BANK, [{ ...claim, submittedEvidence, decision }]);
        return decision;
      },
    }),
  ),
  connect(
    reviewer,
    createReviewer({
      strategistId: strategist.agentId,
      claims: heldOut,
      review: (claim, evidence) => reviewPlan(TRAINED_BANK, claim, evidence),
    }),
  ),
]);
