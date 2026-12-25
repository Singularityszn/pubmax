import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import {
  PLAN_GROUNDING_PROOF_TTL_MS,
  mintPlanGroundingProof,
  mintPlanGroundingProofV2,
  readPlanGroundingClaimsV2,
  verifyAnchoredPlanGroundingProofV2,
  verifyPlanGroundingProof,
  type MintPlanGroundingProofV2Input,
} from "@/lib/planGrounding.server";
import { defined } from "@/__tests__/helpers/defined";

const ISSUED_AT = Date.parse("2026-07-24T12:00:00.000Z");
const OPERATION = "create-operation-a";

function routeInput(overrides: Partial<MintPlanGroundingProofV2Input> = {}): MintPlanGroundingProofV2Input {
  return {
    routeVenueIds: ["venue-a", "venue-b", "venue-c"],
    allowedVenueIds: ["venue-a", "venue-b", "venue-c", "venue-d"],
    anchorVenueId: "venue-a",
    anchorSource: "near",
    outcome: "route",
    operationKey: OPERATION,
    ...overrides,
  };
}

function reEncode(proof: string, mutate: (payload: Record<string, unknown>) => void): string {
  const [encoded, signature] = proof.split(".");
  const payload = JSON.parse(Buffer.from(defined(encoded), "base64url").toString("utf8")) as Record<string, unknown>;
  mutate(payload);
  const nextEncoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${nextEncoded}.${signature}`;
}

describe("grounding proof V2 — rejections", () => {
  const proof = mintPlanGroundingProofV2(routeInput(), ISSUED_AT);

  it("returns tampered when the signature or payload is altered", () => {
    const [encoded, signature] = proof.split(".");
    expect(verifyAnchoredPlanGroundingProofV2(`${encoded}.${signature}x`, ["venue-a", "venue-b", "venue-c"], OPERATION, ISSUED_AT))
      .toEqual({ ok: false, reason: "tampered" });
    const swappedPayload = reEncode(proof, (payload) => { payload.routeVenueIds = ["venue-x", "venue-b", "venue-c"]; });
    expect(verifyAnchoredPlanGroundingProofV2(swappedPayload, ["venue-x", "venue-b", "venue-c"], OPERATION, ISSUED_AT))
      .toEqual({ ok: false, reason: "tampered" });
  });

  it("returns operation-mismatch for a different or empty operation key", () => {
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b", "venue-c"], "other-operation", ISSUED_AT))
      .toEqual({ ok: false, reason: "operation-mismatch" });
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b", "venue-c"], "   ", ISSUED_AT))
      .toEqual({ ok: false, reason: "operation-mismatch" });
  });

  it("returns route-mismatch for reordered, substituted, or short Stop lists", () => {
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-b", "venue-a", "venue-c"], OPERATION, ISSUED_AT))
      .toEqual({ ok: false, reason: "route-mismatch" });
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b", "venue-d"], OPERATION, ISSUED_AT))
      .toEqual({ ok: false, reason: "route-mismatch" });
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b"], OPERATION, ISSUED_AT))
      .toEqual({ ok: false, reason: "route-mismatch" });
  });

  it("returns expired only after the TTL, and stays valid up to it", () => {
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b", "venue-c"], OPERATION, ISSUED_AT + PLAN_GROUNDING_PROOF_TTL_MS))
      .toMatchObject({ ok: true });
    expect(verifyAnchoredPlanGroundingProofV2(proof, ["venue-a", "venue-b", "venue-c"], OPERATION, ISSUED_AT + PLAN_GROUNDING_PROOF_TTL_MS + 1))
      .toEqual({ ok: false, reason: "expired" });
  });
});

describe("grounding proof V2 — mint invariants", () => {
  it("refuses inconsistent anchor, source, outcome, and Stop counts", () => {
    // A one-Stop ROUTE is an ordinary deliberate size and mints, while an
    // anchor-only outcome is still exactly one Stop and no more.
    expect(() => mintPlanGroundingProofV2(routeInput({ routeVenueIds: ["venue-a"], outcome: "route" }), ISSUED_AT)).not.toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ routeVenueIds: [], outcome: "route" }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ routeVenueIds: ["venue-a", "venue-b", "venue-c"], outcome: "anchor-only" }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ anchorVenueId: "venue-b" }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ anchorVenueId: "venue-a", anchorSource: null }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ allowedVenueIds: ["venue-b", "venue-c", "venue-d"] }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ routeVenueIds: ["venue-a", "venue-a", "venue-c"] }), ISSUED_AT)).toThrow();
    expect(() => mintPlanGroundingProofV2(routeInput({ operationKey: "  " }), ISSUED_AT)).toThrow();
  });
});

describe("grounding proof V1 and V2 stay isolated", () => {
  it("does not cross-verify between proof versions", () => {
    const v2 = mintPlanGroundingProofV2(routeInput(), ISSUED_AT);
    const v1 = mintPlanGroundingProof(["venue-a", "venue-b", "venue-c", "venue-d"], OPERATION, ISSUED_AT);

    // A V2 proof is not a valid legacy unanchored three-Stop proof.
    expect(verifyPlanGroundingProof(v2, ["venue-a", "venue-b", "venue-c"], OPERATION, ISSUED_AT)).toBe(false);
    // A V1 proof does not satisfy the V2 anchored verifier.
    expect(verifyAnchoredPlanGroundingProofV2(v1, ["venue-a", "venue-b", "venue-c"], OPERATION, ISSUED_AT).ok).toBe(false);
    expect(readPlanGroundingClaimsV2(v1)).toBeNull();
  });
});
