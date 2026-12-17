/** Writes data/claims.json: synthetic resolved history plus unseen held-out claims. */
import { writeFileSync } from "node:fs";
import { EVIDENCE_IDS, MAX_ATTACHMENTS, PAYER_IDS, REASON_IDS } from "../src/domain.ts";
import type { Claim, EvidenceId, PayerId, ReasonId, ResolvedClaim } from "../src/domain.ts";
import { adjudicate, POLICY_SHIFT_DATE, requiredEvidence } from "../src/payer-simulator.ts";

// Small seeded generator (mulberry32) so the dataset is reproducible.
let state = 20261217;
function random(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
function shuffle<T>(items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = int(0, i);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const PROCEDURES = [
  ["Total knee replacement", "Orthopaedics", 285000, 420000],
  ["Lumbar disc surgery", "Neurosurgery", 190000, 340000],
  ["Coronary angioplasty with stent", "Cardiology", 210000, 390000],
  ["Laparoscopic hernia repair with mesh", "General Surgery", 85000, 160000],
  ["Femur fracture fixation", "Orthopaedics", 140000, 260000],
  ["Cataract surgery with intraocular lens", "Ophthalmology", 38000, 92000],
] as const;

const day = (iso: string, offset: number) =>
  new Date(Date.parse(iso) + offset * 86_400_000).toISOString().slice(0, 10);

function makeClaim(payer: PayerId, reason: ReasonId, date: string): Claim {
  const [procedure, department, low, high] = pick(PROCEDURES);
  const required = requiredEvidence(payer, reason, date);
  // Hospitals rarely hold every document. The winning set is always on file, so
  // every claim is winnable; two of the other documents are missing.
  const missing = shuffle(EVIDENCE_IDS.filter((e) => !required.includes(e))).slice(0, 2);
  return {
    id: "",
    appealDate: date,
    payer,
    reason,
    procedure,
    department,
    amountInr: Math.round(int(low, high) / 50) * 50,
    availableEvidence: EVIDENCE_IDS.filter((e) => !missing.includes(e)),
  };
}

function resolve(claim: Claim, wantWin: boolean, preferred: EvidenceId[] = []): ResolvedClaim {
  const required = requiredEvidence(claim.payer, claim.reason, claim.appealDate);
  for (;;) {
    const start = wantWin ? required : preferred.filter((e) => claim.availableEvidence.includes(e));
    const rest = shuffle(claim.availableEvidence.filter((e) => !start.includes(e)));
    const submittedEvidence = shuffle([...start, ...rest].slice(0, MAX_ATTACHMENTS));
    const decision = adjudicate(claim, submittedEvidence);
    if (decision.approved === wantWin) return { ...claim, submittedEvidence, decision };
  }
}

const history: ResolvedClaim[] = [];
const heldOut: Claim[] = [];
const HISTORY_START = "2026-06-01";

for (const payer of PAYER_IDS) {
  for (const reason of REASON_IDS) {
    const shifts = payer === "kaveri" && reason === "not_medically_necessary";
    // Keep this pair's first cases before the shift so old wins really go stale.
    const lastDay = shifts ? 115 : 175;
    for (const win of shuffle([true, true, false, false])) {
      history.push(resolve(makeClaim(payer, reason, day(HISTORY_START, int(0, lastDay))), win));
    }
    if (shifts) {
      const stale = requiredEvidence(payer, reason, HISTORY_START);
      for (const win of [false, true, false, true]) {
        const date = day(POLICY_SHIFT_DATE, int(2, 50));
        history.push(resolve(makeClaim(payer, reason, date), win, stale));
      }
    }
    for (let i = 0; i < (shifts ? 4 : 1); i++) {
      heldOut.push(makeClaim(payer, reason, day("2026-12-01", int(0, 13))));
    }
  }
}

// Drawn last so that adding it left the history and held-out claims unchanged.
const validation: Claim[] = [];
for (const payer of PAYER_IDS) {
  for (const reason of REASON_IDS) {
    for (let i = 0; i < 2; i++) validation.push(makeClaim(payer, reason, day("2026-12-01", int(0, 13))));
  }
}

history.sort((a, b) => a.appealDate.localeCompare(b.appealDate));
history.forEach((c, i) => (c.id = `CB-${1001 + i}`));
heldOut.forEach((c, i) => (c.id = `CB-${2001 + i}`));

validation.forEach((c, i) => (c.id = `CB-${3001 + i}`));

writeFileSync("data/claims.json", JSON.stringify({ history, heldOut, validation }, null, 2) + "\n");
console.log(`Wrote ${history.length} resolved and ${heldOut.length} held-out and ${validation.length} validation claims.`);
