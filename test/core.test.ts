import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { heldOut, history, validation } from "../src/dataset.ts";
import { MAX_ATTACHMENTS, PAYER_IDS, REASON_IDS } from "../src/domain.ts";
import { adjudicate, POLICY_SHIFT_DATE, requiredEvidence } from "../src/payer-simulator.ts";

process.env.HINDSIGHT_BASE_URL ??= "http://localhost";
process.env.HINDSIGHT_API_KEY ??= "test";
process.env.HINDSIGHT_BANK_ID ??= "test";
const { judgePlan, parsePastAppeals, parseStrategy } = await import("../src/strategist.ts");

test("recorded outcomes match the simulator", () => {
  for (const c of history) {
    assert.deepEqual(adjudicate(c, c.submittedEvidence), c.decision);
    assert.ok(c.submittedEvidence.length <= MAX_ATTACHMENTS);
    assert.ok(c.submittedEvidence.every((e) => c.availableEvidence.includes(e)));
  }
});

test("every payer and reason has wins and losses to learn from", () => {
  for (const payer of PAYER_IDS) {
    for (const reason of REASON_IDS) {
      const outcomes = history.filter((c) => c.payer === payer && c.reason === reason).map((c) => c.decision.approved);
      assert.ok(outcomes.includes(true) && outcomes.includes(false), `${payer}/${reason}`);
    }
  }
});

test("held-out claims are unseen, later than history, and winnable", () => {
  const seen = new Set(history.map((c) => c.id));
  const lastSeen = history.at(-1)!.appealDate;
  for (const c of [...heldOut, ...validation]) {
    assert.ok(!seen.has(c.id) && c.appealDate > lastSeen);
    assert.ok(requiredEvidence(c.payer, c.reason, c.appealDate).every((e) => c.availableEvidence.includes(e)));
  }
});

test("Kaveri's old winning documents lose after the policy shift", () => {
  const after = heldOut.find((c) => c.payer === "kaveri" && c.reason === "not_medically_necessary")!;
  const old = requiredEvidence("kaveri", "not_medically_necessary", "2026-07-01");
  assert.ok(after.appealDate >= POLICY_SHIFT_DATE);
  assert.equal(adjudicate(after, old).approved, false);
});

test("the agent's code cannot see the hidden rules", () => {
  for (const file of ["strategist.ts", "memory.ts"]) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /payer-simulator/);
  }
});

test("invalid model output is rejected", () => {
  const claim = heldOut[0]!;
  const ok = { evidence: claim.availableEvidence.slice(0, 3), rationale: "r", confidence: "high", appealLetter: "l" };
  assert.ok(parseStrategy(ok, claim));
  assert.throws(() => parseStrategy(null, claim), /required/);
  assert.throws(() => parseStrategy({ ...ok, evidence: ["made_up"] }, claim), /not on file/);
  assert.throws(() => parseStrategy({ ...ok, evidence: claim.availableEvidence.slice(0, 4) }, claim), /between 1 and 3/);
  assert.throws(() => parseStrategy({ ...ok, evidence: [] }, claim), /between 1 and 3/);
  const cites = { ...ok, evidence: ["ot_notes"], appealLetter: "See the itemized bill and operation theatre notes." };
  assert.throws(() => parseStrategy(cites, { ...claim, availableEvidence: ["ot_notes", "itemised_bill"] }), /not attached: itemised_bill/);
});

test("the reviewer objects only to what both latest approvals shared", () => {
  const claim = heldOut.find((c) => c.payer === "kaveri" && c.reason === "not_medically_necessary")!;
  const past = history
    .filter((c) => c.payer === claim.payer && c.reason === claim.reason)
    .map((c) => ({ claimId: c.id, date: c.appealDate, approved: c.decision.approved, documents: c.submittedEvidence }));
  assert.equal(judgePlan(claim, ["prior_consultation", "lab_reports"], past).approve, false);
  const wins = past.filter((a) => a.approved).slice(-2);
  const shared = wins[0]!.documents.filter((e) => wins[1]!.documents.includes(e));
  assert.equal(judgePlan(claim, shared, past).approve, true);
  assert.equal(judgePlan(claim, ["discharge_summary"], past.filter((a) => !a.approved)).approve, true);
});

test("malformed recollections are rejected", () => {
  const ok = { claimId: "CB-1", date: "2026-10-03", approved: true, documents: ["ot_notes", "made_up"] };
  assert.deepEqual(parsePastAppeals({ appeals: [ok] })[0]!.documents, ["ot_notes"]);
  assert.throws(() => parsePastAppeals({ appeals: [{ ...ok, date: "October" }] }));
  assert.throws(() => parsePastAppeals({}));
});