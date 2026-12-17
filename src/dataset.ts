import { readFileSync } from "node:fs";
import type { Claim, ResolvedClaim } from "./domain.ts";

export const { history, heldOut, validation } = JSON.parse(
  readFileSync(new URL("../data/claims.json", import.meta.url), "utf8"),
) as { history: ResolvedClaim[]; heldOut: Claim[]; validation: Claim[] };
