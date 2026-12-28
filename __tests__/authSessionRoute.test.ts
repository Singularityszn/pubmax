// /api/auth/session — the durable sign-in resume cookie.
//
// The regression at the heart of this file: a signed-in user whose browser
// storage was evicted (iOS Safari) must be restorable from the HttpOnly
// cookie ALONE, on a fresh request a day later. See lib/authSessionResume.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AUTH_READ_COOKIE,
  authReadCredentialFromHeader,
  verifyAuthReadCredential,
} from "@/lib/authReadCredential.server";
import {
  AUTH_RESUME_COOKIE,
  encodeAuthResumeCookie,
} from "@/lib/authSessionResume";

// Pin in-memory rate limiting regardless of CI Supabase env (same rationale as
// adminSessionRoute.test.ts).
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    checkRateLimitDurableDetailed: async () =>
      ({ verdict: null, reason: "no-client" }) as const,
  };
});

vi.mock("@/lib/serverEnv", () => ({
  assertServerEnv: () => {},
  assertProductionSecrets: () => {},
}));

const verifyCallerAuth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authServer", () => ({ verifyCallerAuth }));

const SUPABASE_URL = "https://mock-project.supabase.co";

function cookieHeaderFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0] ?? "";
}

// The account a minted read credential speaks for, or null when the response
// cleared it.
function readCredentialFrom(setCookie: string): string | null {
  const match = setCookie.match(new RegExp(`${AUTH_READ_COOKIE}=([^;,]*)`));
  const raw = match?.[1];
  if (!raw) return null;
  return verifyAuthReadCredential(decodeURIComponent(raw));
}

function postRequest(
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Request {
  return new Request("http://localhost/api/auth/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("PLAN_IDEMPOTENCY_SECRET", "test-signing-secret-test-signing-secret");
  verifyCallerAuth.mockReset();
  const { __resetPintDrops } = await import("@/lib/pintDrops");
  __resetPintDrops();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([{ body: null }, { body: [] }, { body: false }])("rejects a session request without a JSON object ($body)", async ({ body }) => {
  const { POST } = await import("@/app/api/auth/session/route");
  const response = await POST(postRequest(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "MALFORMED_REQUEST", retryable: false });
  expect(response.headers.get("set-cookie")).toBeNull();
});

describe("POST persist", () => {
  it("only marks an hourly refusal when the limiter confirmed the quota", async () => {
    vi.stubEnv("RATE_LIMIT_STRICT", "1");
    const limiter = await import("@/lib/supabase");
    vi.spyOn(limiter, "isSupabaseConfigured").mockReturnValue(true);
    const check = vi.spyOn(limiter, "checkRateLimitDurableDetailed");
    const { POST } = await import("@/app/api/auth/session/route");
    const persist = () => POST(postRequest({ action: "persist", refreshToken: "rt_first_token" }));
    check.mockResolvedValueOnce({ verdict: false }).mockResolvedValueOnce({ verdict: null, reason: "error" });
    const outage = await persist();
    expect(outage.status).toBe(429);
    expect(await outage.json()).not.toHaveProperty("details.window");
    check.mockResolvedValueOnce({ verdict: false }).mockResolvedValueOnce({ verdict: true });
    const quota = await persist();
    expect(quota.status).toBe(429);
    expect(await quota.json()).toMatchObject({ details: { window: "hour" } });
  });

  it("does not mark the hour when an outage refuses a save at the reduced limit", async () => {
    vi.stubEnv("RATE_LIMIT_STRICT", undefined);
    vi.stubEnv("PUBMAX_ALERT_WEBHOOK_URL", "");
    verifyCallerAuth.mockResolvedValue({ status: "unavailable" });
    const limiter = await import("@/lib/supabase");
    vi.spyOn(limiter, "isSupabaseConfigured").mockReturnValue(true);
    vi.spyOn(limiter, "checkRateLimitDurableDetailed").mockImplementation(async (key) =>
      key.includes(":persist:") ? { verdict: null, reason: "error" } : { verdict: false });
    const { POST } = await import("@/app/api/auth/session/route");
    const persist = () => POST(postRequest({ action: "persist", refreshToken: "rt_first_token" }, { authorization: "Bearer jwt" }));
    for (let save = 0; save < 3; save += 1) expect((await persist()).status).toBe(200);
    const refused = await persist();
    expect(refused.status).toBe(429);
    expect(await refused.json()).not.toHaveProperty("details.window");
  });

  it("stores the refresh token and verified email in a durable HttpOnly Lax cookie", async () => {
    vi.stubEnv("NODE_ENV", "production");
    verifyCallerAuth.mockResolvedValue({
      status: "verified",
      identity: { id: "user-1", email: "karan@example.com", createdAt: null },
    });
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_first_token" },
        { authorization: "Bearer jwt" },
      ),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${AUTH_RESUME_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain(`Max-Age=${399 * 24 * 60 * 60}`);
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Secure");
    expect(setCookie).not.toMatch(/\bDomain=/i);
    // The signed read credential rides beside it: ambient GETs authenticate
    // by this proof and never spend the refresh token (#3114).
    expect(readCredentialFrom(setCookie)).toBe("user-1");
  });

  it("clears the read credential when a persist cannot prove the account", async () => {
    verifyCallerAuth.mockResolvedValue({ status: "unavailable" });
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_first_token" },
        { authorization: "Bearer jwt" },
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie") ?? "").toContain(`${AUTH_READ_COOKIE}=;`);
  });

  it("keeps the stored email for the SAME account when a persist cannot learn one", async () => {
    verifyCallerAuth.mockResolvedValue({
      status: "verified",
      identity: { id: "user-1", email: null, createdAt: null },
    });
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_old_token1",
        email: "karan@example.com",
        userId: "user-1",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_new_token1" },
        { authorization: "Bearer jwt", cookie },
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie") ?? "").toContain(
      encodeURIComponent(
        encodeAuthResumeCookie({
          refreshToken: "rt_new_token1",
          email: "karan@example.com",
          userId: "user-1",
        }),
      ),
    );
  });

  it("re-persisting the very same token keeps its email even unverified", async () => {
    verifyCallerAuth.mockResolvedValue({ status: "unavailable" });
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_old_token1",
        email: "karan@example.com",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_old_token1" },
        { authorization: "Bearer jwt", cookie },
      ),
    );
    expect(res.headers.get("set-cookie") ?? "").toContain(
      encodeURIComponent(
        encodeAuthResumeCookie({
          refreshToken: "rt_old_token1",
          email: "karan@example.com",
        }),
      ),
    );
  });

  it("never hands a SECOND account the first one's welcome-back address", async () => {
    // The founder's browser: account A's cookie is still on the device when
    // account B signs in. B's cookie must name B, and must not offer a one-tap
    // return to an inbox B does not own.
    verifyCallerAuth.mockResolvedValue({
      status: "verified",
      identity: { id: "user-b", email: null, createdAt: null },
    });
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_account_a1",
        email: "karan@example.com",
        userId: "user-a",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_account_b1" },
        { authorization: "Bearer jwt", cookie },
      ),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(
      encodeURIComponent(
        encodeAuthResumeCookie({
          refreshToken: "rt_account_b1",
          email: null,
          userId: "user-b",
        }),
      ),
    );
    expect(setCookie).not.toContain("karan%40example.com");
  });

  it("refuses an unstamped cookie's email to a token it cannot tie to it", async () => {
    // A cookie written before account ids were stored proves nothing about who
    // it belongs to, so a persist carrying a different token starts clean.
    verifyCallerAuth.mockResolvedValue({ status: "unavailable" });
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_legacy_tok1",
        email: "karan@example.com",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_someone_else" },
        { authorization: "Bearer jwt", cookie },
      ),
    );
    expect(res.headers.get("set-cookie") ?? "").not.toContain("karan%40example.com");
  });

  it("refuses a banned bearer with the community-guidelines status", async () => {
    verifyCallerAuth.mockResolvedValue({ status: "banned" });
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_first_token" },
        { authorization: "Bearer jwt" },
      ),
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "ACCOUNT_BANNED" });
  });

  it("refuses a caller whose bearer token fails verification", async () => {
    verifyCallerAuth.mockResolvedValue({ status: "invalid" });
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest({ action: "persist", refreshToken: "rt_first_token" }),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("UNAUTHENTICATED");
  });

  it("refuses a persist without a refresh token", async () => {
    verifyCallerAuth.mockResolvedValue({ status: "verified", identity: { id: "u", email: null, createdAt: null } });
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(postRequest({ action: "persist" }));
    expect(res.status).toBe(400);
  });

  it("refuses a plainly cross-site request", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_first_token" },
        { "sec-fetch-site": "cross-site" },
      ),
    );
    expect(res.status).toBe(403);
  });
});

describe("POST redeem — the browser-restart regression", () => {
  it("restores a session from the durable cookie alone, 24h later, and rotates it", async () => {
    // Step 1: sign-in day. The client persists its refresh token.
    verifyCallerAuth.mockResolvedValue({
      status: "verified",
      identity: { id: "user-1", email: "karan@example.com", createdAt: null },
    });
    const { POST } = await import("@/app/api/auth/session/route");
    const persisted = await POST(
      postRequest(
        { action: "persist", refreshToken: "rt_first_token" },
        { authorization: "Bearer jwt" },
      ),
    );
    const cookie = cookieHeaderFrom(persisted);
    expect(cookie).not.toBe("");

    // Step 2: full browser restart plus a day of clock: the new request
    // carries ONLY the durable cookie — no Authorization header, no storage.
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        access_token: "at_new",
        refresh_token: "rt_rotated_token",
        expires_in: 3600,
        token_type: "bearer",
        user: { id: "user-1", email: "karan@example.com" },
      }),
    );
    const res = await POST(
      postRequest({ action: "redeem" }, { cookie }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      session: { access_token: string; refresh_token: string };
    };
    expect(body.status).toBe("restored");
    expect(body.session.access_token).toBe("at_new");
    expect(body.session.refresh_token).toBe("rt_rotated_token");

    // The exchange went to Supabase Auth with the stored token…
    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe(
      `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`,
    );
    expect(init.body).toContain("rt_first_token");

    // …and the cookie now carries the ROTATED token for the next restart.
    const rotated = res.headers.get("set-cookie") ?? "";
    expect(rotated).toContain(
      encodeURIComponent(
        encodeAuthResumeCookie({
          refreshToken: "rt_rotated_token",
          email: "karan@example.com",
          userId: "user-1",
        }),
      ),
    );
    expect(rotated.toLowerCase()).toContain("httponly");
    expect(readCredentialFrom(rotated)).toBe("user-1");
  });

  it("answers none when no cookie is present", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(postRequest({ action: "redeem" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "none" });
  });

  it("keeps the email hint and drops the token when Supabase declares it dead", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" },
        { status: 400 },
      ),
    );
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_dead_token",
        email: "karan@example.com",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(postRequest({ action: "redeem" }, { cookie }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "expired",
      maskedEmail: "k…@example.com",
    });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(
      encodeURIComponent(
        encodeAuthResumeCookie({ refreshToken: null, email: "karan@example.com" }),
      ),
    );
  });

  it.each([
    ["a limit", () => Response.json({ code: "over_request_rate_limit", message: "Request rate limit reached" }, { status: 429 })],
    ["a timeout", () => Response.json({ code: "request_timeout", message: "Request timed out" }, { status: 408 })],
    ["a conflict of two renewals", () => Response.json({ code: "conflict", message: "Too many concurrent token refresh requests on the same session or refresh token" }, { status: 409 })],
    ["the page of a gateway", () => new Response("<html>Forbidden</html>", { status: 403 })],
  ])("keeps the cookie after %s", async (_name, answer) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer());
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(encodeAuthResumeCookie({ refreshToken: "rt_live_token", email: "karan@example.com" }))}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(postRequest({ action: "redeem" }, { cookie }));
    expect(await res.json()).toEqual({ status: "unavailable" });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("keeps the cookie intact when Supabase is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_live_token",
        email: "karan@example.com",
      }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(postRequest({ action: "redeem" }, { cookie }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "unavailable" });
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("GET hint and DELETE clear", () => {
  it("returns only the masked email, never the token", async () => {
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({
        refreshToken: "rt_secret_token",
        email: "karan@example.com",
      }),
    )}`;
    const { GET } = await import("@/app/api/auth/session/route");
    const res = await GET(
      new Request("http://localhost/api/auth/session", { headers: { cookie } }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ hint: { maskedEmail: "k…@example.com" } });
    expect(text).not.toContain("rt_secret_token");
    expect(text).not.toContain("karan@example.com");
  });

  it("reports a hint for a token-only cookie (email not yet known)", async () => {
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({ refreshToken: "rt_secret_token", email: null }),
    )}`;
    const { GET } = await import("@/app/api/auth/session/route");
    const res = await GET(
      new Request("http://localhost/api/auth/session", { headers: { cookie } }),
    );
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ hint: { maskedEmail: null } });
    expect(text).not.toContain("rt_secret_token");
  });

  it("returns a null hint without a cookie", async () => {
    const { GET } = await import("@/app/api/auth/session/route");
    const res = await GET(new Request("http://localhost/api/auth/session"));
    expect(await res.json()).toEqual({ hint: null });
  });

  it("clears the cookie on DELETE", async () => {
    const { DELETE } = await import("@/app/api/auth/session/route");
    const res = await DELETE(
      new Request("http://localhost/api/auth/session", {
        method: "DELETE",
        headers: { "sec-fetch-site": "same-origin" },
      }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${AUTH_RESUME_COOKIE}=;`);
    expect(setCookie).toContain(`${AUTH_READ_COOKIE}=;`);
    expect(setCookie).toContain("Max-Age=0");
  });
});

describe("a sign-out that the server has not confirmed", () => {
  const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
    encodeAuthResumeCookie({ refreshToken: "rt_live_token", email: "karan@example.com" }),
  )}; pubmax_signed_out=1`;
  const lifted = (response: Response) =>
    response.headers.getSetCookie().includes("pubmax_signed_out=; Path=/; SameSite=Lax; Max-Age=0");

  it("restores nobody, and never spends the refresh token", async () => {
    const provider = vi.spyOn(globalThis, "fetch");
    const { GET, POST } = await import("@/app/api/auth/session/route");
    const hint = await GET(new Request("http://localhost/api/auth/session", { headers: { cookie } }));
    expect(await hint.json()).toEqual({ hint: null });
    const redeem = await POST(postRequest({ action: "redeem" }, { cookie }));
    expect(await redeem.json()).toEqual({ status: "none" });
    expect(provider).not.toHaveBeenCalled();
    const read = `${AUTH_READ_COOKIE}=signed`;
    expect(authReadCredentialFromHeader(read)).toBe("signed");
    expect(authReadCredentialFromHeader(`${read}; pubmax_signed_out=1`)).toBeNull();
  });

  it("ends with the DELETE. A save leaves that to the page, which knows of a later sign-out", async () => {
    verifyCallerAuth.mockResolvedValue({
      status: "verified",
      identity: { id: "user-1", email: "karan@example.com", createdAt: null },
    });
    const { DELETE, POST } = await import("@/app/api/auth/session/route");
    const saved = await POST(postRequest(
      { action: "persist", refreshToken: "rt_new_token" }, { authorization: "Bearer jwt", cookie },
    ));
    expect(saved.status).toBe(200);
    expect(lifted(saved)).toBe(false);
    expect(lifted(await DELETE(new Request("http://localhost/api/auth/session", {
      method: "DELETE", headers: { "sec-fetch-site": "same-origin", cookie },
    })))).toBe(true);
  });
});

describe("POST resume", () => {
  it("sends a native resume PKCE challenge without exposing the saved email", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(encodeAuthResumeCookie({ refreshToken: null, email: "karan@example.com" }))}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const callbackUrl = "http://localhost/auth/callback?native=ios-email-pkce&_authAttempt=" + "a".repeat(32);
    const response = await POST(postRequest({ action: "resume", callbackUrl, codeChallenge: "a".repeat(43) }, { cookie }));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("karan@example.com");
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(new URL(String(url)).searchParams.get("redirect_to")).toBe(callbackUrl);
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "karan@example.com", create_user: true, code_challenge: "a".repeat(43), code_challenge_method: "s256",
    });
  });

  it.each([
    ["native=ios-email-pkce&_authAttempt=" + "a".repeat(32), "short"],
    ["native=ios-email-pkce&_authAttempt=invalid", "a".repeat(43)],
    ["native=ios-email-pkce&native=ios-email-pkce&_authAttempt=" + "a".repeat(32), "a".repeat(43)],
    ["_authAttempt=" + "a".repeat(32), "a".repeat(43)],
    ["native=ios-pkce&_authAttempt=" + "a".repeat(32), "a".repeat(43)],
  ])("refuses a challenge outside the strict native email relay: %s", async (query, challenge) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(encodeAuthResumeCookie({ refreshToken: null, email: "karan@example.com" }))}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(postRequest({ action: "resume", callbackUrl: "http://localhost/auth/callback?" + query, codeChallenge: challenge }, { cookie }));
    expect(response.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("emails a sign-in link to the saved address for a valid same-origin callback", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}));
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({ refreshToken: null, email: "karan@example.com" }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        {
          action: "resume",
          callbackUrl:
            "http://localhost/auth/callback?next=%2F&_authAttempt=abc123",
        },
        { cookie },
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; message: string };
    expect(body.status).toBe("sent");
    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toContain(`${SUPABASE_URL}/auth/v1/otp`);
    expect(String(url)).toContain("redirect_to=");
    expect(init.body).toContain("karan%40example.com".replace("%40", "@"));
  });

  it("refuses a callback URL on another origin", async () => {
    const cookie = `${AUTH_RESUME_COOKIE}=${encodeURIComponent(
      encodeAuthResumeCookie({ refreshToken: null, email: "karan@example.com" }),
    )}`;
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest(
        { action: "resume", callbackUrl: "https://evil.example/auth/callback" },
        { cookie },
      ),
    );
    expect(res.status).toBe(400);
  });

  it("404s without a saved email", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const res = await POST(
      postRequest({
        action: "resume",
        callbackUrl: "http://localhost/auth/callback",
      }),
    );
    expect(res.status).toBe(404);
  });
});
