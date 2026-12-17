import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { heldOut, history } from "./dataset.ts";
import { EVIDENCE, MAX_ATTACHMENTS, PAYERS, REASONS } from "./domain.ts";
import type { Claim, EvidenceId } from "./domain.ts";
import { bankStats, EMPTY_BANK, rememberOutcomes, TRAINED_BANK } from "./memory.ts";
import { adjudicate } from "./payer-simulator.ts";
import { planAppeal } from "./strategist.ts";

class BadRequest extends Error {}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10_000) throw new BadRequest("Request too large");
  }
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {}
  throw new BadRequest("Expected a JSON object");
}

function findClaim(id: unknown): Claim {
  const claim = heldOut.find((c) => c.id === id);
  if (!claim) throw new BadRequest("Unknown claim");
  return claim;
}

function checkEvidence(value: unknown, claim: Claim): EvidenceId[] {
  const ids = Array.isArray(value) ? ([...new Set(value)] as EvidenceId[]) : [];
  if (!ids.length || ids.length > MAX_ATTACHMENTS || !ids.every((e) => claim.availableEvidence.includes(e))) {
    throw new BadRequest("Invalid evidence");
  }
  return ids;
}

const routes: Record<string, (request: IncomingMessage) => Promise<unknown>> = {
  "GET /api/state": async () => ({
    claims: heldOut,
    labels: { evidence: EVIDENCE, payers: PAYERS, reasons: REASONS },
    historyCount: history.length,
    stats: (await bankStats(TRAINED_BANK)).nodes_by_fact_type,
    evaluation: await readFile(new URL("../data/eval.json", import.meta.url), "utf8").then(JSON.parse, () => null),
  }),
  // Plans an appeal and files it with the simulated payer.
  "POST /api/appeal": async (request) => {
    const { claimId, memory } = await readJson(request);
    const claim = findClaim(claimId);
    const strategy = await planAppeal(memory === true ? TRAINED_BANK : EMPTY_BANK, claim);
    return { strategy, decision: adjudicate(claim, strategy.evidence) };
  },
  "POST /api/remember": async (request) => {
    const { claimId, evidence } = await readJson(request);
    const claim = findClaim(claimId);
    const submittedEvidence = checkEvidence(evidence, claim);
    const decision = adjudicate(claim, submittedEvidence);
    await rememberOutcomes(TRAINED_BANK, [{ ...claim, submittedEvidence, decision }]);
    return { remembered: claim.id };
  },
};

const server = createServer(async (request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  try {
    if (request.method === "GET" && request.url === "/") {
      const page = await readFile(new URL("../public/index.html", import.meta.url));
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(page);
      return;
    }
    const route = routes[`${request.method} ${request.url}`];
    if (!route) return send(404, { error: "Not found" });
    send(200, await route(request));
  } catch (error) {
    if (error instanceof BadRequest) return send(400, { error: error.message });
    console.error(error);
    send(502, { error: "The memory service could not complete this request. Try again." });
  }
});

const port = Number(process.env.PORT ?? 3000);
// Local only: these endpoints spend Hindsight credit and have no login.
server.listen(port, "127.0.0.1", () => console.log(`ClaimBack is running at http://localhost:${port}`));
