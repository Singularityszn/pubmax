import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  admin: null as {
    auth: {
      getUser: ReturnType<typeof vi.fn>;
    };
  } | null,
}));

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => authState.admin,
}));

import { forgetCallerAuth, verifyCallerAuth } from "@/lib/authServer";
import { CALLER_AUTH_BURST_MS, CALLER_AUTH_BURST_TOKENS } from "@/lib/callerAuthBurst.server";

function request(token?: string, method = "GET"): Request {
  return new Request("http://localhost/api/contribution", {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => {
  forgetCallerAuth(null);
  authState.admin = {
    auth: {
      getUser: vi.fn(),
    },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// A signed-in page sends its reads together, and each asked Supabase Auth about
// the same token. One answer now serves a burst of reads on one instance. These
// tests hold what that must never cost: another person's identity, a remembered
// refusal, a token served past its expiry, or a sign-out that does not land.
describe("verifyCallerAuth — one answer for a burst of reads", () => {
  /** A token shaped like GoTrue's, with its own expiry. The server never checks this signature itself. */
  function jwt(accountId: string, expiresInMs = 3_600_000): string {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const exp = Math.floor((Date.now() + expiresInMs) / 1000);
    return `${part({ alg: "ES256", typ: "JWT" })}.${part({ sub: accountId, exp })}.signature-of-${accountId}`;
  }

  function accountOf(token: string): string {
    return token.slice(token.lastIndexOf("signature-of-") + "signature-of-".length);
  }

  const live = (id: string) => ({
    data: { user: { id, email: `${id}@example.com`, created_at: "2026-01-01T00:00:00Z" } },
    error: null,
  });
  const refused = { data: { user: null }, error: { status: 403, code: "session_not_found" } };
  const verified = (id: string) => ({
    status: "verified",
    identity: { id, email: `${id}@example.com`, createdAt: "2026-01-01T00:00:00Z" },
  });

  /** GoTrue answers each token when the test says so, so two tokens can cross in flight. */
  function gotrueOnDemand() {
    const waiting = new Map<string, Array<(answer: unknown) => void>>();
    const getUser = vi.fn((token: string) => new Promise((resolve) => {
      waiting.set(token, [...(waiting.get(token) ?? []), resolve]);
    }));
    authState.admin = { auth: { getUser } };
    return {
      getUser,
      answer(token: string, answer: unknown) {
        for (const resolve of waiting.get(token) ?? []) resolve(answer);
        waiting.delete(token);
      },
    };
  }

  function gotrueAnswers() {
    const getUser = vi.fn(async (token: string) => live(accountOf(token)));
    authState.admin = { auth: { getUser } };
    return getUser;
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00Z") });
  });

  it("asks once for reads that arrive together and for the reads that follow, then asks again", async () => {
    const gotrue = gotrueOnDemand();
    const token = jwt("user-1");

    const together = [request(token), request(token), request(token, "HEAD")].map((read) => verifyCallerAuth(read));
    gotrue.answer(token, live("user-1"));
    await expect(Promise.all(together)).resolves.toEqual([verified("user-1"), verified("user-1"), verified("user-1")]);

    vi.advanceTimersByTime(CALLER_AUTH_BURST_MS - 1);
    await expect(verifyCallerAuth(request(token))).resolves.toEqual(verified("user-1"));
    expect(gotrue.getUser).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    const later = verifyCallerAuth(request(token));
    gotrue.answer(token, live("user-1"));
    await expect(later).resolves.toEqual(verified("user-1"));
    expect(gotrue.getUser).toHaveBeenCalledTimes(2);
  });

  it("never gives one token the identity of another, in flight or from memory", async () => {
    const gotrue = gotrueOnDemand();
    const alice = jwt("alice");
    const bob = jwt("bob");

    const crossed = [alice, bob, alice, bob].map((token) => verifyCallerAuth(request(token)));
    gotrue.answer(bob, refused);
    gotrue.answer(alice, live("alice"));
    await expect(Promise.all(crossed)).resolves.toEqual([
      verified("alice"),
      { status: "invalid" },
      verified("alice"),
      { status: "invalid" },
    ]);
    expect(gotrue.getUser).toHaveBeenCalledTimes(2);

    // Alice is served from memory. Bob's refusal was not kept, so Bob is asked again.
    const next = [verifyCallerAuth(request(alice)), verifyCallerAuth(request(bob))];
    expect(gotrue.getUser).toHaveBeenCalledTimes(3);
    expect(gotrue.getUser).toHaveBeenLastCalledWith(bob);
    gotrue.answer(bob, live("bob"));
    await expect(Promise.all(next)).resolves.toEqual([verified("alice"), verified("bob")]);

    await expect(Promise.all([bob, alice].map((token) => verifyCallerAuth(request(token)))))
      .resolves.toEqual([verified("bob"), verified("alice")]);
    expect(gotrue.getUser).toHaveBeenCalledTimes(3);
  });

  it("gives a failure to every read that shared the question, and remembers none of it", async () => {
    const token = jwt("user-1");
    const getUser = vi.fn().mockRejectedValueOnce(new Error("auth network unavailable"));
    authState.admin = { auth: { getUser } };

    await expect(Promise.all([request(token), request(token)].map((read) => verifyCallerAuth(read))))
      .resolves.toEqual([{ status: "unavailable" }, { status: "unavailable" }]);
    expect(getUser).toHaveBeenCalledTimes(1);

    getUser.mockResolvedValueOnce(live("user-1"));
    await expect(verifyCallerAuth(request(token))).resolves.toEqual(verified("user-1"));
    expect(getUser).toHaveBeenCalledTimes(2);

    // A refusal that a write receives also ends what the reads were served from.
    getUser.mockResolvedValueOnce(refused);
    await expect(verifyCallerAuth(request(token, "POST"))).resolves.toEqual({ status: "invalid" });
    getUser.mockResolvedValueOnce(refused);
    await expect(verifyCallerAuth(request(token))).resolves.toEqual({ status: "invalid" });
    expect(getUser).toHaveBeenCalledTimes(4);
  });

  it("asks again once the token's own expiry has passed, and never holds a token without one", async () => {
    const getUser = gotrueAnswers();
    const shortLived = jwt("user-1", 1_000);

    await verifyCallerAuth(request(shortLived));
    vi.advanceTimersByTime(999);
    await verifyCallerAuth(request(shortLived));
    expect(getUser).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(CALLER_AUTH_BURST_MS).toBeGreaterThan(1_000);
    await verifyCallerAuth(request(shortLived));
    expect(getUser).toHaveBeenCalledTimes(2);

    await Promise.all([request("opaque-token"), request("opaque-token")].map((read) => verifyCallerAuth(read)));
    await verifyCallerAuth(request("opaque-token"));
    expect(getUser).toHaveBeenCalledTimes(5);
  });

  it("asks for every write, and for a read that asks for a fresh answer", async () => {
    const gotrue = gotrueOnDemand();
    const token = jwt("user-1");
    const held = verifyCallerAuth(request(token));
    gotrue.answer(token, live("user-1"));
    await held;

    const read = request(token);
    await expect(verifyCallerAuth(read)).resolves.toEqual(verified("user-1"));
    expect(gotrue.getUser).toHaveBeenCalledTimes(1);

    // Each of these asks for itself, and none waits on a question another one sent.
    const asking = [
      verifyCallerAuth(request(token, "POST")),
      verifyCallerAuth(request(token, "DELETE")),
      verifyCallerAuth(request(token), { fresh: true }),
      verifyCallerAuth(read, { fresh: true }),
    ];
    expect(gotrue.getUser).toHaveBeenCalledTimes(5);
    gotrue.answer(token, refused);
    await expect(Promise.all(asking)).resolves.toEqual(Array(4).fill({ status: "invalid" }));

    // The same Request keeps the answer it asked for.
    await expect(verifyCallerAuth(read)).resolves.toEqual({ status: "invalid" });
    expect(gotrue.getUser).toHaveBeenCalledTimes(5);
  });

  it("stops serving an account at once when this instance handles its sign-out or deletion", async () => {
    const gotrue = gotrueOnDemand();
    const [phone, laptop, other] = [jwt("user-1"), `${jwt("user-1")}-laptop`, jwt("user-2")];
    const first = [phone, laptop, other].map((token) => verifyCallerAuth(request(token)));
    for (const token of [phone, laptop, other]) gotrue.answer(token, live(token === other ? "user-2" : "user-1"));
    await Promise.all(first);
    const inFlight = verifyCallerAuth(request(phone, "POST"));
    expect(gotrue.getUser).toHaveBeenCalledTimes(4);

    forgetCallerAuth("user-1");

    // The question sent before the sign-out answers its own caller and is not kept.
    gotrue.answer(phone, live("user-1"));
    await expect(inFlight).resolves.toEqual(verified("user-1"));
    await expect(verifyCallerAuth(request(other))).resolves.toEqual(verified("user-2"));
    expect(gotrue.getUser).toHaveBeenCalledTimes(4);

    const after = [phone, laptop].map((token) => verifyCallerAuth(request(token)));
    expect(gotrue.getUser).toHaveBeenCalledTimes(6);
    for (const token of [phone, laptop]) gotrue.answer(token, refused);
    await expect(Promise.all(after)).resolves.toEqual([{ status: "invalid" }, { status: "invalid" }]);

    // A sign-out that names nobody empties the memory.
    forgetCallerAuth(null);
    void verifyCallerAuth(request(other));
    expect(gotrue.getUser).toHaveBeenCalledTimes(7);
  });

  it("holds a bounded number of tokens, and the oldest answer leaves first", async () => {
    const getUser = gotrueAnswers();
    const tokens = Array.from({ length: CALLER_AUTH_BURST_TOKENS + 1 }, (_, index) => jwt(`user-${index}`));
    for (const token of tokens) await verifyCallerAuth(request(token));
    expect(getUser).toHaveBeenCalledTimes(tokens.length);

    await expect(verifyCallerAuth(request(tokens.at(-1)!))).resolves.toEqual(verified(`user-${tokens.length - 1}`));
    await expect(verifyCallerAuth(request(tokens[1]!))).resolves.toEqual(verified("user-1"));
    expect(getUser).toHaveBeenCalledTimes(tokens.length);

    await verifyCallerAuth(request(tokens[0]!));
    expect(getUser).toHaveBeenCalledTimes(tokens.length + 1);
  });
});

describe("verifyCallerAuth — the deleted-account lane", () => {
  // `DELETE /api/account` must still answer after the account it names is gone,
  // so its bearer may outlive the auth row. It must NOT outlive a sign-out, a
  // password change or a ban (audit finding
  // lib/authServer:localOnly-jwt-lane-skips-revocation-ban-and-audience): the
  // lane asks GoTrue first and binds the signed claims to this app's audience
  // and role. Only `user_not_found` permits naming a deleted account.
  function adminWith(
    getUser: ReturnType<typeof vi.fn>,
    getClaims: ReturnType<typeof vi.fn> = vi.fn(),
  ) {
    return { auth: { getUser, getClaims } };
  }

  const liveClaims = {
    sub: "user-1",
    email: "k@example.com",
    aud: "authenticated",
    role: "authenticated",
  };

  function claimsLane(claims: Record<string, unknown>) {
    return vi.fn().mockResolvedValue({ data: { claims }, error: null });
  }

  function gotrueError(error: Record<string, unknown>) {
    return vi.fn().mockResolvedValue({ data: { user: null }, error });
  }

  it("asks GoTrue first and answers a live account from it", async () => {
    const getClaims = claimsLane(liveClaims);
    const admin = adminWith(
      vi.fn().mockResolvedValue({
        data: { user: { id: "user-1", email: "k@example.com", created_at: "2026-01-01T00:00:00Z" } },
        error: null,
      }),
      getClaims,
    );
    authState.admin = admin as never;

    await expect(
      verifyCallerAuth(request("live-token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({
      status: "verified",
      identity: { id: "user-1", email: "k@example.com", createdAt: "2026-01-01T00:00:00Z" },
    });
    expect(admin.auth.getUser).toHaveBeenCalledWith("live-token");
    expect(getClaims).toHaveBeenCalledWith("live-token");
  });

  it.each([
    ["a revoked session", { status: 403, code: "session_not_found" }],
    ["a missing session", { name: "AuthSessionMissingError", status: 400 }],
    ["a foreign audience", { status: 401, code: "unexpected_audience" }],
    ["a forged or expired token", { status: 401, code: "bad_jwt" }],
  ])("refuses %s even though its signature still verifies", async (_label, error) => {
    const getClaims = claimsLane(liveClaims);
    authState.admin = adminWith(gotrueError(error), getClaims) as never;

    await expect(
      verifyCallerAuth(request("captured-token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "invalid" });
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("refuses a banned account, whether GoTrue says so in the error or the user", async () => {
    const getClaims = claimsLane(liveClaims);
    authState.admin = adminWith(
      gotrueError({ status: 403, code: "user_banned" }),
      getClaims,
    ) as never;
    await expect(
      verifyCallerAuth(request("banned-token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "banned" });

    authState.admin = adminWith(
      vi.fn().mockResolvedValue({
        data: { user: { id: "user-1", email: null, banned_until: "2999-01-01T00:00:00.000Z" } },
        error: null,
      }),
      getClaims,
    ) as never;
    await expect(
      verifyCallerAuth(request("banned-token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "banned" });
    expect(getClaims).not.toHaveBeenCalled();
  });

  it("names a deleted account from its own verified claims", async () => {
    const getClaims = claimsLane({ ...liveClaims, sub: "deleted-account" });
    authState.admin = adminWith(
      gotrueError({ status: 403, code: "user_not_found" }),
      getClaims,
    ) as never;

    await expect(
      verifyCallerAuth(request("token-of-a-deleted-account"), { allowDeletedAccount: true }),
    ).resolves.toEqual({
      status: "verified",
      identity: { id: "deleted-account", email: "k@example.com", createdAt: null },
    });
    expect(getClaims).toHaveBeenCalledWith("token-of-a-deleted-account");
  });

  it("accepts the audience as a list that names this app", async () => {
    authState.admin = adminWith(
      gotrueError({ status: 403, code: "user_not_found" }),
      claimsLane({ ...liveClaims, aud: ["authenticated"] }),
    ) as never;

    await expect(
      verifyCallerAuth(request("token"), { allowDeletedAccount: true }),
    ).resolves.toMatchObject({ status: "verified" });
  });

  it.each([
    ["a foreign audience", { aud: "another-app" }],
    ["no audience", { aud: undefined }],
    ["the anon role", { role: "anon" }],
    ["the service role", { role: "service_role" }],
    ["no subject", { sub: undefined }],
  ])("refuses a deleted account's token with %s", async (_label, overrides) => {
    authState.admin = adminWith(
      gotrueError({ status: 403, code: "user_not_found" }),
      claimsLane({ ...liveClaims, ...overrides }),
    ) as never;

    await expect(
      verifyCallerAuth(request("token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "invalid" });
  });

  it("reads an expired or forged deleted-account token as invalid", async () => {
    authState.admin = adminWith(
      gotrueError({ status: 403, code: "user_not_found" }),
      vi.fn().mockResolvedValue({ data: null, error: { name: "AuthInvalidJwtError", status: 401 } }),
    ) as never;

    await expect(
      verifyCallerAuth(request("bad"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "invalid" });
  });

  it("answers unavailable when GoTrue cannot answer, and never reads the claims", async () => {
    const getClaims = claimsLane(liveClaims);
    authState.admin = adminWith(
      gotrueError({ status: 503, code: "unexpected_failure" }),
      getClaims,
    ) as never;

    await expect(
      verifyCallerAuth(request("token"), { allowDeletedAccount: true }),
    ).resolves.toEqual({ status: "unavailable" });
    expect(getClaims).not.toHaveBeenCalled();
  });
});

// THE REGRESSION (review finding F-3). #1501 made the local lane the DEFAULT to
// spare a messaging poll a round trip, and `getClaims` checks a signature and an
// expiry and nothing else — so a token whose account had just been deleted still
// verified, and the contribution gate on every price write, the Social 18+ gate,
// the two plan-seat claims and the session refresh all kept saying yes for the
// rest of that token's hour. The default asks GoTrue, which is the only party
// that knows the account is gone.
describe("verifyCallerAuth — revocation by default", () => {
  it("asks the auth server when no option is passed, even where a local lane exists", async () => {
    const getClaims = vi.fn().mockResolvedValue({
      data: { claims: { sub: "deleted-account", email: "gone@example.com" } },
      error: null,
    });
    const admin = { auth: { getUser: vi.fn(), getClaims } };
    admin.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 401, code: "user_not_found" },
    });
    authState.admin = admin as never;

    await expect(verifyCallerAuth(request("token-of-a-deleted-account"))).resolves.toEqual({
      status: "invalid",
    });
    expect(getClaims).not.toHaveBeenCalled();
  });
});

describe("verifyCallerAuth", () => {
  it("distinguishes an absent token", async () => {
    await expect(verifyCallerAuth(request())).resolves.toEqual({
      status: "absent",
    });
    expect(authState.admin?.auth.getUser).not.toHaveBeenCalled();
  });

  // No environment may stand in for the admin verifier. A keyless process has
  // nothing that can check a signature or an expiry, so the only honest answer
  // is "we could not verify" - never "verified". This test exists because a
  // fixture map keyed on the bearer string itself was proposed to make a
  // browser test pass, and a bearer string that IS the password is a backdoor
  // however narrowly its flag is gated.
  it("answers unavailable with no admin client whatever the environment says", async () => {
    authState.admin = null;
    vi.stubEnv("PUBMAX_E2E_KEYLESS", "1");
    vi.stubEnv("VERCEL_ENV", "development");
    vi.stubEnv(
      "PUBMAX_E2E_AUTH_USERS",
      JSON.stringify({
        "pubmaxx-e2e-access-token-A": {
          id: "00000000-0000-4000-8000-0000000000a1",
        },
      }),
    );

    await expect(
      verifyCallerAuth(request("pubmaxx-e2e-access-token-A")),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("does not treat an expired ban as a ban", async () => {
    authState.admin?.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          email: "a@example.com",
          banned_until: "2000-01-01T00:00:00.000Z",
        },
      },
      error: null,
    });

    await expect(verifyCallerAuth(request("token"))).resolves.toEqual({
      status: "verified",
      identity: { id: "user-1", email: "a@example.com", createdAt: null },
    });
  });

  it("does not treat a network failure as invalid", async () => {
    authState.admin?.auth.getUser.mockRejectedValue(
      new Error("auth network unavailable"),
    );

    await expect(verifyCallerAuth(request("valid-token"))).resolves.toEqual({
      status: "unavailable",
    });
  });
});
