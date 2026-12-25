import { afterEach, describe, expect, it, vi } from "vitest";

import {
  claimSignupReferral,
  withReferralSignupProof,
} from "@/lib/referralClaimClient";

const AUTH_ATTEMPT = {
  ok: true,
  id: "a".repeat(32),
  callbackUrl:
    "https://pubmaxxing.com/auth/callback?_authAttempt=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
} as const;

describe("same-journey referral claim", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses bounded backoff for retryable responses without Retry-After", async () => {
    vi.useFakeTimers();
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const claim = claimSignupReferral(
      "opaque_code_123456789",
      "a".repeat(32),
      "signed-proof",
      request,
    );

    await vi.advanceTimersByTimeAsync(249);
    expect(request).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await expect(claim).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves auth when optional proof issuance fails", async () => {
    const request = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ retryable: true }), { status: 503 }),
    );

    await expect(
      withReferralSignupProof(
        AUTH_ATTEMPT,
        "https://pubmaxxing.com/#referral=opaque_code_123456789",
        request,
      ),
    ).resolves.toEqual(AUTH_ATTEMPT);
  });
});
