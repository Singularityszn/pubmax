import { describe, expect, it } from "vitest";

import {
  mintReferralSignupProof,
  verifyReferralSignupProof,
} from "@/lib/referralSignupProof.server";

const START = Date.parse("2026-07-28T10:00:00.000Z");
const ATTEMPT = "a".repeat(32);

describe("referral signup proof", () => {
  it("rejects another attempt, tampering, and expiry", () => {
    const proof = mintReferralSignupProof(ATTEMPT, START);

    expect(
      verifyReferralSignupProof(proof, "b".repeat(32), START + 1_000),
    ).toBeNull();
    expect(
      verifyReferralSignupProof(`${proof}x`, ATTEMPT, START + 1_000),
    ).toBeNull();
    expect(
      verifyReferralSignupProof(proof, ATTEMPT, START + 60 * 60 * 1_000),
    ).toBeNull();
  });
});
