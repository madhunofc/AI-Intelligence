/** Rebuilds every demo bank. Each one learns from the first N outcomes, in date order. */
import { history } from "../src/dataset.ts";
import { checkpointBank, CHECKPOINTS, rememberOutcomes, resetBank, waitUntilLearned } from "../src/memory.ts";

if (CHECKPOINTS.at(-1) !== history.length) throw new Error("The last checkpoint must cover all history.");

await Promise.all(
  CHECKPOINTS.map(async (count) => {
    const bank = checkpointBank(count);
    await resetBank(bank);
    if (count === 0) return;
    await rememberOutcomes(bank, history.slice(0, count));
    const stats = await waitUntilLearned(bank);
    console.log(`${bank}: ${count} outcomes learned, ${stats.failed_operations} failed operations`, stats.nodes_by_fact_type);
  }),
);
