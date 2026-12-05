import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HANDLE_PASSWORD_GENERIC_ERROR } from "@/lib/passwordPolicy";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

// The route reads ONE thing from the rate limiter, so the mock supplies one
// thing. It used to spread `importOriginal()`, which pulled the real
// `lib/pintDrops` (and `@supabase/supabase-js` behind it) into the module
// graph, and the `beforeEach` below then awaited that same import to call
// `__resetPintDrops`. Under a full-file run that hook blew its 10s budget and
// the file failed for its own SETUP, never for the route. Nothing here needs
// the durable store: `isLimited` is replaced outright, so the reset it was
// resetting could not affect a single assertion.
const limitState = vi.hoisted(() => ({ limited: false, limitedKey: null as string | null }));
vi.mock("@/lib/pintDrops", () => ({
  isLimited: async (key: string) => limitState.limited || key === limitState.limitedKey,
}));

const resolveEmail = vi.hoisted(() => vi.fn());
const passwordGrant = vi.hoisted(() => vi.fn());
vi.mock("@/lib/handlePasswordSignIn", () => ({
  resolveAuthEmailForHandle: resolveEmail,
  signInWithEmailPassword: passwordGrant,
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => true,
  };
});

// Imported ONCE, at collection, rather than in every test body. The route's
// own module graph costs seconds to transform, and paying that inside the
// first `it` put it within milliseconds of the 5s test timeout. `vi.mock` is
// hoisted above this import, so the route still sees every mock above; nothing
// in it reads the environment until a request arrives.
import { POST } from "@/app/api/auth/handle-password/route";
import { defined } from "@/__tests__/helpers/defined";

const SUPABASE_URL = "https://mock-project.supabase.co";

function post(body: unknown): Request {
  return new Request("http://localhost/api/auth/handle-password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  });
}

// Synchronous by design: a hook that awaits an import is a hook that can time
// out for reasons that have nothing to do with what the tests assert.
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  limitState.limited = false;
  limitState.limitedKey = null;
  resolveEmail.mockReset();
  passwordGrant.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/auth/handle-password", () => {
  it.each([{ body: null }, { body: [] }, { body: "text" }, { body: 1 }, { body: true }])("rejects non-object JSON: $body", async ({ body }) => {
    expect((await POST(post(body))).status).toBe(400);
  });
  it("rejects oversized sign-in bodies", async () => {
    expect((await POST(post({ handle: "x".repeat(65536), password: "fake-password" }))).status).toBe(413);
  });
  it("returns the same generic error for unknown handle and wrong password", async () => {
    resolveEmail.mockResolvedValueOnce(null);
    const unknown = await POST(post({ handle: "ghost", password: "secretpass" }));
    expect(unknown.status).toBe(401);
    expect((await unknown.json()).error).toBe(HANDLE_PASSWORD_GENERIC_ERROR);

    resolveEmail.mockResolvedValueOnce("owner@example.com");
    passwordGrant.mockResolvedValueOnce("invalid");
    const wrong = await POST(post({ handle: "karan", password: "secretpass" }));
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toBe(HANDLE_PASSWORD_GENERIC_ERROR);

    resolveEmail.mockResolvedValueOnce("owner@example.com");
    passwordGrant.mockResolvedValueOnce(null);
    const failed = await POST(post({ handle: "karan", password: "secretpass" }));
    expect(failed.status).toBe(401);
    expect((await failed.json()).error).toBe(HANDLE_PASSWORD_GENERIC_ERROR);
  });

  it("answers a banned account with the same invalid-credentials body as an unknown handle", async () => {
    resolveEmail.mockResolvedValueOnce(null);
    const unknown = await POST(post({ handle: "ghost", password: "Pubmaxx1!" }));

    resolveEmail.mockResolvedValueOnce("karansdad@example.com");
    passwordGrant.mockResolvedValueOnce("banned");
    const banned = await POST(post({ handle: "karansdad", password: "Pubmaxx1!" }));

    const bodies = await Promise.all(
      [unknown, banned].map(async (res) => ({ status: res.status, body: await res.json() })),
    );
    expect(bodies[0]).toEqual(bodies[1]);
    expect(defined(bodies[0]).status).toBe(401);
    expect(defined(bodies[0]).body).toMatchObject({
      code: "INVALID_CREDENTIALS",
      error: HANDLE_PASSWORD_GENERIC_ERROR,
    });
  });

  it("answers the same 401 shape whatever went wrong", async () => {
    // Unknown handle, wrong password, and a password too short to be tried:
    // one status, one code, one sentence. Nothing here says which.
    resolveEmail.mockResolvedValueOnce(null);
    const unknown = await POST(post({ handle: "ghost", password: "Pubmaxx1!" }));

    resolveEmail.mockResolvedValueOnce("owner@example.com");
    passwordGrant.mockResolvedValueOnce(null);
    const wrong = await POST(post({ handle: "karan", password: "Pubmaxx1!" }));

    const short = await POST(post({ handle: "karan", password: "Ab1!" }));

    const bodies = await Promise.all(
      [unknown, wrong, short].map(async (res) => ({
        status: res.status,
        body: await res.json(),
      })),
    );
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
    expect(defined(bodies[0]).status).toBe(401);
    expect(defined(bodies[0]).body.error).toBe(HANDLE_PASSWORD_GENERIC_ERROR);
  });

  it("hands the typed handle on for normalizing, whatever its case", async () => {
    resolveEmail.mockResolvedValue("owner@example.com");
    passwordGrant.mockResolvedValue({
      access_token: "access-1",
      refresh_token: "refresh-1",
    });

    for (const typed of ["karan", "Karan", "KARAN", "@Karan"]) {
      const res = await POST(post({ handle: typed, password: "Pubmaxx1!" }));
      expect(res.status).toBe(200);
    }
    // `resolveAuthEmailForHandle` normalizes; the route must not lower-case or
    // strip on the way in, or a rule would live in two places.
    expect(resolveEmail.mock.calls.map((call) => call[0])).toEqual([
      "karan",
      "Karan",
      "KARAN",
      "@Karan",
    ]);
  });

  it("returns a session and resume cookie on success", async () => {
    vi.stubEnv("NODE_ENV", "production");
    resolveEmail.mockResolvedValue("owner@example.com");
    passwordGrant.mockResolvedValue({
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 3600,
    });

    const res = await POST(post({ handle: "karan", password: "secretpass" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("signed_in");
    expect(body.session).toMatchObject({
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
    expect(body.session.email).toBeUndefined();
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/pubmax_session_resume=/i);
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toMatch(/\bDomain=/i);
  });

  it("rate limits repeated attempts", async () => {
    limitState.limited = true;
    const res = await POST(post({ handle: "karan", password: "secretpass" }));
    expect(res.status).toBe(429);
    expect(resolveEmail).not.toHaveBeenCalled();
  });

  it("caps attempts at one handle across IPs without saying whether it exists", async () => {
    limitState.limitedKey = "auth-handle-password:handle:karan";
    // Any case the handle is typed in is the same budget.
    const sprayed = await POST(post({ handle: "Karan", password: "secretpass" }));
    expect(sprayed.status).toBe(429);
    expect(await sprayed.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(resolveEmail).not.toHaveBeenCalled();
    expect(passwordGrant).not.toHaveBeenCalled();

    // Another handle keeps its own budget.
    resolveEmail.mockResolvedValueOnce(null);
    const other = await POST(post({ handle: "ghost", password: "secretpass" }));
    expect(other.status).toBe(401);
  });

  it("rejects cross-site posts", async () => {
    const res = await POST(
      new Request("http://localhost/api/auth/handle-password", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify({ handle: "karan", password: "secretpass" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
