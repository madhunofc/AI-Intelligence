/** Measures the learning curve on held-out claims. Never writes to memory. */
import { writeFileSync } from "node:fs";
import { heldOut } from "../src/dataset.ts";
import { checkpointBank, CHECKPOINTS } from "../src/memory.ts";
import { adjudicate } from "../src/payer-simulator.ts";
import { planAppeal } from "../src/strategist.ts";

async function evaluate(count: number) {
  let won = 0;
  let recoveredInr = 0;
  let errors = 0;
  const cases = [];
  for (const claim of heldOut) {
    try {
      const { evidence, confidence, rationale } = await planAppeal(checkpointBank(count), claim);
      const { approved } = adjudicate(claim, evidence);
      if (approved) {
        won++;
        recoveredInr += claim.amountInr;
      }
      cases.push({ id: claim.id, approved, evidence, confidence, rationale });
      console.log(`after ${count} | ${claim.id} ${claim.payer}/${claim.reason} | ${approved ? "WON" : "LOST"} | ${evidence.join(", ")}`);
    } catch (error) {
      errors++; // Counted as a loss, and reported.
      cases.push({ id: claim.id, approved: false, error: (error as Error).message });
      console.log(`after ${count} | ${claim.id} | ERROR | ${(error as Error).message}`);
    }
  }
  return { label: `after ${count} appeals`, outcomesLearned: count, total: heldOut.length, won, errors, recoveredInr, cases };
}

const results = await Promise.all(CHECKPOINTS.map(evaluate));
writeFileSync("data/eval.json", JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2) + "\n");
for (const r of results) {
  console.log(`${r.label}: ${r.won}/${r.total} won, INR ${r.recoveredInr.toLocaleString("en-IN")} recovered, ${r.errors} errors`);
}
