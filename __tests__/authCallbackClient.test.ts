import { describe, expect, it, vi } from "vitest";

import {
  fetchAuthCallbackUser,
  prepareAuthCallbackSession,
} from "@/lib/authCallbackClient";

import { accessTokenWithMethod } from "./helpers/authTokens";

const MINTED_ACCESS = accessTokenWithMethod("synthetic-access");
const FRESH_ACCESS = accessTokenWithMethod("fresh-access");

const mintMatchingSession = async (refreshToken: string) => ({
  status: "minted" as const,
  session: { access_token: MINTED_ACCESS, refresh_token: refreshToken },
});

describe("explicit implicit-flow callback completion", () => {
  it("holds an unowned callback until its verified account is confirmed", async () => {
    const setSession = vi.fn().mockResolvedValue({
      data: { session: { user: { id: "account-a" } } },
      error: null,
    });
    const getUser = vi.fn().mockResolvedValue({
      data: { user: { id: "account-a", email: "person@example.com", emailConfirmedAt: "2026-01-01T00:00:00.000Z" } },
      error: null,
    });
    const auth = { setSession };
    const tokens = { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" };

    const pending = await prepareAuthCallbackSession(auth, tokens, false, mintMatchingSession, getUser);
    expect(getUser).toHaveBeenCalledWith("synthetic-access");
    expect(pending).toMatchObject({
      status: "confirmation-required",
      identity: { userId: "account-a", label: "person@example.com" },
    });
    expect(setSession).not.toHaveBeenCalled();
    if (pending.status !== "confirmation-required") throw new Error("Expected confirmation");
    await pending.confirm();
    expect(setSession).toHaveBeenCalledOnce();
  });

  it("does not label an unowned confirmation with an unverified email", async () => {
    const getUser = vi.fn().mockResolvedValue({
      data: { user: { id: "account-a", email: "victim@example.com", emailConfirmedAt: null } },
      error: null,
    });
    const pending = await prepareAuthCallbackSession(
      { setSession: vi.fn() },
      { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" },
      false,
      async (refreshToken: string) => ({
        status: "minted" as const,
        session: { access_token: accessTokenWithMethod("a", "magiclink"), refresh_token: refreshToken },
      }),
      getUser,
    );
    expect(pending).toMatchObject({
      status: "confirmation-required",
      identity: { userId: "account-a", label: null },
    });
  });

  it("rejects an unowned callback whose refresh token mints another account", async () => {
    const setSession = vi.fn();
    const getUser = vi.fn(async (accessToken: string) => ({
      data: {
        user: accessToken === "access-a"
          ? { id: "account-a", email: "a@example.com" }
          : { id: "account-b", email: "b@example.com" },
      },
      error: null,
    }));
    const mintSession = vi.fn().mockResolvedValue({
      status: "minted",
      session: { access_token: "access-b", refresh_token: "rotated-refresh-b" },
    });

    const prepared = await prepareAuthCallbackSession(
      { setSession },
      { accessToken: "access-a", refreshToken: "refresh-b" },
      false,
      mintSession,
      getUser,
    );

    expect(prepared.status).toBe("verification-failed");
    expect(setSession).not.toHaveBeenCalled();
  });

  it("reports a banned account behind an unowned callback instead of a generic failure", async () => {
    const setSession = vi.fn();
    const tokens = { accessToken: "access-a", refreshToken: "refresh-a" };
    const verified = vi.fn().mockResolvedValue({
      data: { user: { id: "account-a", email: "a@example.com" } },
      error: null,
    });
    const bannedUser = vi.fn().mockResolvedValue({
      data: { user: null },
      error: { status: 403, code: "user_banned", message: "User is banned" },
    });
    const bannedMint = vi.fn().mockResolvedValue({ status: "refused", banned: true });
    const refusedMint = vi.fn().mockResolvedValue({ status: "refused" });

    expect(await prepareAuthCallbackSession({ setSession }, tokens, false, mintMatchingSession, bannedUser))
      .toEqual({ status: "banned" });
    expect(await prepareAuthCallbackSession({ setSession }, tokens, false, bannedMint, verified))
      .toEqual({ status: "banned" });
    const refreshedBanned = vi.fn(async (accessToken: string) => accessToken === "access-a"
      ? { data: { user: { id: "account-a", email: "a@example.com" } }, error: null }
      : { data: { user: null }, error: { status: 403, code: "user_banned", message: "User is banned" } });
    expect(await prepareAuthCallbackSession({ setSession }, tokens, false, mintMatchingSession, refreshedBanned))
      .toEqual({ status: "banned" });
    expect(await prepareAuthCallbackSession({ setSession }, tokens, false, refusedMint, verified))
      .toEqual({ status: "verification-failed" });
    expect(setSession).not.toHaveBeenCalled();
  });

  it("never installs an unverified callback or one the reader cancels", async () => {
    const setSession = vi.fn();
    const tokens = { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" };
    const getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: new Error("invalid") });
    const rejected = await prepareAuthCallbackSession(
      { setSession }, tokens, false, mintMatchingSession, getUser,
    );
    expect(rejected.status).toBe("verification-failed");
    expect(setSession).not.toHaveBeenCalled();

    getUser.mockResolvedValue({
      data: { user: { id: "account-a", email: "person@example.com", emailConfirmedAt: "2026-01-01T00:00:00.000Z" } },
      error: null,
    });
    const pending = await prepareAuthCallbackSession(
      { setSession }, tokens, false, mintMatchingSession, getUser,
    );
    expect(pending.status).toBe("confirmation-required");
    expect(setSession).not.toHaveBeenCalled();
  });

  it("keeps a locally owned callback immediate", async () => {
    const session = { user: { id: "account-a" } };
    const setSession = vi.fn().mockResolvedValue({ data: { session }, error: null });
    const getUser = vi.fn();
    const result = await prepareAuthCallbackSession(
      { setSession },
      { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" },
      true,
      mintMatchingSession,
      getUser,
    );
    expect(result).toEqual({
      status: "established",
      result: { session, failed: false, banned: false },
    });
    expect(getUser).not.toHaveBeenCalled();
  });
});

describe("unowned callback sign-in method", () => {
  // Week security review L4: an unowned callback exists for an emailed link
  // opened in another browser. OAuth and a password always return to the
  // browser that started them, so a link carrying one is a handed-over session.
  const verifiedUser = vi.fn().mockResolvedValue({
    data: { user: { id: "account-a", email: "person@example.com", emailConfirmedAt: "2026-01-01T00:00:00.000Z" } },
    error: null,
  });
  const tokens = { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" };
  const mintWith = (accessToken: string) => async (refreshToken: string) => ({
    status: "minted" as const,
    session: { access_token: accessToken, refresh_token: refreshToken },
  });

  it.each(["otp", "magiclink", "email/signup"])("offers confirmation for an emailed %s link", async (method) => {
    const setSession = vi.fn();
    const pending = await prepareAuthCallbackSession(
      { setSession }, tokens, false, mintWith(accessTokenWithMethod("a", method)), verifiedUser,
    );
    expect(pending.status).toBe("confirmation-required");
    expect(setSession).not.toHaveBeenCalled();
  });

  it.each([
    ["an OAuth session", accessTokenWithMethod("a", "oauth")],
    ["a password session", accessTokenWithMethod("a", "password")],
    ["a token with no amr", "header.e30.signature"],
    ["an opaque token", "opaque-access"],
  ])("refuses %s handed over in a link", async (_name, mintedAccess) => {
    const setSession = vi.fn();
    const pending = await prepareAuthCallbackSession(
      { setSession }, tokens, false, mintWith(mintedAccess), verifiedUser,
    );
    expect(pending).toEqual({ status: "verification-failed" });
    expect(setSession).not.toHaveBeenCalled();
  });

  // GoTrue records amr `otp` for an emailed link and an SMS code alike. This
  // app has no phone sign-in, so only the account's confirmed phone tells them apart.
  const providerUser = (user: object) => (accessToken: string) => fetchAuthCallbackUser(accessToken, {
    authConfig: { url: "https://provider.example", key: "public-key" },
    fetchImpl: vi.fn<typeof fetch>(async () => new Response(JSON.stringify(user))),
  });

  it("refuses an SMS code session handed over in a link", async () => {
    const setSession = vi.fn();
    const pending = await prepareAuthCallbackSession(
      { setSession }, tokens, false, mintWith(accessTokenWithMethod("a", "otp")),
      providerUser({
        id: "account-a",
        email: "person@example.com",
        email_confirmed_at: "2026-01-01T00:00:00.000Z",
        phone: "447700900123",
        phone_confirmed_at: "2026-01-01T00:00:00.000Z",
      }),
    );
    expect(pending).toEqual({ status: "verification-failed" });
    expect(setSession).not.toHaveBeenCalled();
  });
});

describe("callback identity verification failures", () => {
  const expiryMessage = "invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired";
  const expiredAccess = `header.${btoa(JSON.stringify({ sub: "account-a", exp: 1 }))}.signature`;

  it.each([
    { status: 503, code: "bad_jwt", message: expiryMessage },
    { status: 403, code: "bad_jwt", message: "invalid signature" },
    { status: 403, code: "bad_jwt", message: `${expiryMessage}, token is not valid yet` },
    { status: 403, code: "unknown", message: expiryMessage },
    new Error("offline"),
  ])("rejects failures that do not establish expiry: %j", async (error) => {
    const setSession = vi.fn();
    const mintSession = vi.fn(mintMatchingSession);
    const result = await prepareAuthCallbackSession(
      { setSession }, { accessToken: expiredAccess, refreshToken: "refresh" }, false,
      mintSession, async () => ({ data: { user: null }, error }),
    );
    expect(result.status).toBe("verification-failed");
    expect(mintSession).not.toHaveBeenCalled();
    expect(setSession).not.toHaveBeenCalled();
  });

  it.each([
    { status: 403, code: "bad_jwt", refreshedId: "account-a", expected: "confirmation-required" },
    { status: 403, code: "bad_jwt", refreshedId: "account-b", expected: "verification-failed" },
    { status: 503, code: "bad_jwt", refreshedId: "account-a", expected: "verification-failed" },
    { status: 403, code: "session_not_found", refreshedId: "account-a", expected: "verification-failed" },
    { status: 403, code: "unknown", refreshedId: "account-a", expected: "verification-failed" },
  ])("uses negotiated HTTP errors for $status/$code and $refreshedId", async ({ status, code, refreshedId, expected }) => {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") === `Bearer ${expiredAccess}`) {
        const versioned = headers.get("x-supabase-api-version") === "2024-01-01";
        return new Response(JSON.stringify(versioned
          ? { code, message: expiryMessage }
          : { code: status, error_code: code, msg: expiryMessage }), { status });
      }
      return new Response(JSON.stringify({
        id: refreshedId,
        email: `${refreshedId}@example.com`,
        email_confirmed_at: "2026-01-01T00:00:00.000Z",
      }));
    });
    const setSession = vi.fn().mockResolvedValue({ data: { session: null }, error: null });
    const prepared = await prepareAuthCallbackSession(
      { setSession }, { accessToken: expiredAccess, refreshToken: "refresh-a" }, false,
      async () => ({ status: "minted", session: { access_token: FRESH_ACCESS, refresh_token: "rotated-refresh-a" } }),
      (token) => fetchAuthCallbackUser(token, {
        authConfig: { url: "https://provider.example", key: "public-key" }, fetchImpl,
      }),
    );
    expect(prepared.status).toBe(expected);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(new Headers(init?.headers).get("x-supabase-api-version")).toBe("2024-01-01");
    }
    expect(setSession).not.toHaveBeenCalled();
    if (prepared.status === "confirmation-required") {
      expect(prepared.identity).toEqual({ userId: "account-a", label: "account-a@example.com" });
      await prepared.confirm();
      expect(setSession).toHaveBeenCalledWith({ access_token: FRESH_ACCESS, refresh_token: "rotated-refresh-a" });
    }
  });
});
