/** Does the Reviewer help? Plan, review and at most one revision. Never writes to memory. */
import { writeFileSync } from "node:fs";
import { heldOut, validation } from "../src/dataset.ts";
import type { Claim } from "../src/domain.ts";
import { TRAINED_BANK } from "../src/memory.ts";
import { adjudicate } from "../src/payer-simulator.ts";
import { planAppeal, reviewPlan } from "../src/strategist.ts";

async function evaluate(claim: Claim) {
  const before = (await planAppeal(TRAINED_BANK, claim)).evidence;
  const review = await reviewPlan(TRAINED_BANK, claim, before);
  const after = review.approve
    ? before
    : (await planAppeal(TRAINED_BANK, claim, { previous: before, objection: review.comment })).evidence;
  return {
    id: claim.id,
    objected: !review.approve,
    comment: review.comment,
    before,
    after,
    wonBefore: adjudicate(claim, before).approved,
    wonAfter: adjudicate(claim, after).approved,
  };
}

const results = [];
for (const [label, claims] of [["held-out", heldOut], ["validation", validation]] as const) {
  const cases: Awaited<ReturnType<typeof evaluate>>[] = [];
  const errors: string[] = [];
  // Six at a time, to stay clear of rate limits.
  for (let i = 0; i < claims.length; i += 6) {
    for (const r of await Promise.allSettled(claims.slice(i, i + 6).map(evaluate))) {
      if (r.status === "fulfilled") cases.push(r.value);
      else errors.push(String(r.reason));
    }
  }
  for (const c of cases) {
    console.log(`${label} | ${c.id} | ${c.wonBefore ? "WON" : "LOST"} -> ${c.wonAfter ? "WON" : "LOST"} | ${c.objected ? "OBJECTED" : "agreed"} | ${c.comment}`);
  }
  const count = (key: "wonBefore" | "wonAfter" | "objected") => cases.filter((c) => c[key]).length;
  const summary = { label, total: claims.length, errors, wonBefore: count("wonBefore"), wonAfter: count("wonAfter"), objections: count("objected") };
  console.log(summary);
  results.push({ ...summary, cases });
}
writeFileSync("data/eval-review.json", JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2) + "\n");
