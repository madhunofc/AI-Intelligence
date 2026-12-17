import assert from "node:assert/strict";
import { test } from "node:test";
import { createReviewer, createStrategist, reportFailures } from "../src/band-room.ts";
import type { Handler } from "../src/band-room.ts";
import { heldOut } from "../src/dataset.ts";
import type { EvidenceId, Strategy } from "../src/domain.ts";
import type { Review, Revision } from "../src/strategist.ts";

const claim = heldOut[0]!;
const first = claim.availableEvidence.slice(0, 3);
const second = claim.availableEvidence.slice(1, 4);
const strategyOf = (evidence: EvidenceId[]): Strategy => ({
  evidence, rationale: "why", confidence: "high", appealLetter: "letter", basedOn: [],
});

/** Routes mentions between the two agents the way a Band room does. */
async function runRoom(reviews: Review[], options: { reviewerPresent?: boolean; text?: string } = {}) {
  const filed: EvidenceId[][] = [];
  const revisions: (Revision | undefined)[] = [];
  const transcript: { from: string; to: string; content: string }[] = [];
  const agents: Record<string, Handler> = {
    strategist: createStrategist({
      reviewerId: "reviewer",
      claims: heldOut,
      plan: async (_claim, revision) => (revisions.push(revision), strategyOf(revision ? second : first)),
      file: async (_claim, evidence) => (filed.push(evidence), { approved: true, remark: "ok" }),
    }),
    reviewer: createReviewer({ strategistId: "strategist", claims: heldOut, review: async () => reviews.shift()! }),
  };
  const queue = [{ from: "person", to: "strategist", content: options.text ?? `Please appeal ${claim.id}` }];
  for (let next = queue.shift(); next; next = queue.shift()) {
    transcript.push(next);
    assert.ok(transcript.length < 20, "the agents are looping");
    const { to } = next;
    await agents[to]?.({ roomId: "room", senderId: next.from, content: next.content }, {
      sendMessage: async (content, mentions) => queue.push({ from: to, to: mentions[0]!.id, content }),
      getParticipants: async () => (options.reviewerPresent === false ? [] : [{ id: "reviewer" }]),
    });
  }
  return { filed, revisions, transcript };
}

test("an agreed plan is filed once and reported to the person", async () => {
  const { filed, transcript } = await runRoom([{ approve: true, comment: "fine" }]);
  assert.deepEqual(filed, [first]);
  assert.equal(transcript.at(-1)!.to, "person");
  assert.match(transcript.at(-1)!.content, /Reviewer agreed/);
});

test("an objection causes one revision that carries the reason", async () => {
  const { filed, revisions } = await runRoom([
    { approve: false, comment: "add the chart" },
    { approve: true, comment: "fine" },
  ]);
  assert.deepEqual(filed, [second]);
  assert.deepEqual(revisions, [undefined, { previous: first, objection: "add the chart" }]);
});

test("a reviewer who always objects cannot loop forever", async () => {
  const { filed, transcript } = await runRoom([
    { approve: false, comment: "no" },
    { approve: false, comment: "still no" },
  ]);
  assert.equal(filed.length, 1);
  assert.match(transcript.at(-1)!.content, /open objection/);
});

test("asks for help when the claim or the reviewer is missing", async () => {
  const unknown = await runRoom([], { text: "hello" });
  assert.match(unknown.transcript.at(-1)!.content, /which denied claim/);
  const alone = await runRoom([], { reviewerPresent: false });
  assert.match(alone.transcript.at(-1)!.content, /add the Reviewer/);
  assert.equal(alone.filed.length, 0);
});

test("a failure is reported to the room", async (t) => {
  t.mock.method(console, "error", () => {});
  const sent: string[] = [];
  await reportFailures(async () => { throw new Error("down"); })(
    { roomId: "r", senderId: "p", content: "" },
    { sendMessage: async (c) => sent.push(c), getParticipants: async () => [] },
  );
  assert.match(sent[0]!, /could not finish/);
});
