import { beforeEach, describe, expect, it, vi } from "vitest";

// Handler-level coverage for app/api/push-tokens/route.ts. The route selects
// the process-memory pushTokenStore, pinned deterministically at the
// @/lib/supabase seam (isSupabaseConfigured() === false) — the house pattern
// (see commentsRoute.test.ts). The per-IP limiter is mocked at the
// @/lib/pintDrops seam exactly like helpers/planGenerateRoute.ts so the 429 path
// and key derivation are asserted without a live budget.
const { isLimitedMock } = vi.hoisted(() => ({
  isLimitedMock: vi.fn(async (...args: [
    localKey: string,
    durableKey: string,
    limit?: number,
    windowMs?: number,
  ]) => {
    void args;
    return false;
  }),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
const identity = vi.hoisted(() => ({ resolve: undefined as undefined | ((value: string) => void) }));
vi.mock("@/lib/authServer", async (original) => {
  const actual = await original<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: (request: Request) => request.headers.get("x-slow") ? new Promise<string>(resolve => { identity.resolve = resolve; }) : Promise.resolve(request.headers.get("x-user") ?? "11111111-1111-4111-8111-111111111111") };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: isLimitedMock };
});

import { DELETE, GET, PATCH, POST } from "@/app/api/push-tokens/route";
import { memoryMessageNotificationStore } from "@/lib/messageNotificationStore";
import { __listMemoryPushTokens, __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

const URL_BASE = "http://localhost/api/push-tokens";

function post(body: unknown, headers?: Record<string, string>): Promise<Response> {
  return POST(
    new Request(URL_BASE, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
    }),
  );
}

function uncheckedWebToken(endpoint: string): string {
  return `webpush:${Buffer.from(JSON.stringify({
    endpoint,
    expirationTime: null,
    keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
  })).toString("base64url")}`;
}

beforeEach(() => {
  __resetMemoryPushTokens();
  isLimitedMock.mockClear();
  isLimitedMock.mockResolvedValue(false);
});

describe("POST /api/push-tokens", () => {
  it.each(["POST", "DELETE"] as const)("limits %s before reading the body", async (method) => {
    isLimitedMock.mockResolvedValueOnce(true);
    const request = new Request(URL_BASE, { method, body: "{" });
    expect((await (method === "POST" ? POST : DELETE)(request)).status).toBe(429);
    expect(request.bodyUsed).toBe(false);
  });

  it.each(["POST", "DELETE"] as const)("rejects an oversized %s body", async (method) => {
    const request = new Request(URL_BASE, { method, body: JSON.stringify({ token: "x".repeat(65536) }) });
    expect((await (method === "POST" ? POST : DELETE)(request)).status).toBe(413);
  });

  it("registers a valid { token, platform } payload", async () => {
    const res = await post({ token: "apns-token-1", platform: "ios" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
    expect(__listMemoryPushTokens().map((t) => t.token)).toEqual(["apns-token-1"]);
  });

  it("is idempotent for a repeated token", async () => {
    await post({ token: "apns-token-1", platform: "ios" });
    const res = await post({ token: "apns-token-1", platform: "ios" });
    expect(res.status).toBe(200);
    expect(__listMemoryPushTokens()).toHaveLength(1);
  });

  it("400s on a malformed body in the flat public envelope", async () => {
    const res = await post("{not json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Malformed request body.",
      code: "MALFORMED_REQUEST",
      retryable: false,
    });
  });

  it("400s on a missing token", async () => {
    const res = await post({ platform: "ios" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Device token is missing.",
      code: "INVALID_REQUEST",
      retryable: false,
    });
    expect(__listMemoryPushTokens()).toHaveLength(0);
  });

  it("registers a valid identity-free web subscription", async () => {
    const token = encodeWebPushSubscription({
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/route",
      expirationTime: null,
      keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
    })!;
    const res = await post({ token, platform: "web" });
    expect(res.status).toBe(200);
    expect(__listMemoryPushTokens()).toEqual([
      expect.objectContaining({ token, platform: "web" }),
    ]);
  });

  it("400s SSRF endpoints before the registration budget or store", async () => {
    for (const endpoint of [
      "https://127.0.0.1/wpush/token",
      "https://10.0.0.8/wpush/token",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/wpush/token",
      "https://localhost/wpush/token",
      "https://push.example.test/wpush/token",
      "https://fcm.googleapis.com:444/fcm/send/token",
    ]) {
      const res = await post({ token: uncheckedWebToken(endpoint), platform: "web" });
      expect(res.status, endpoint).toBe(400);
    }
    expect(isLimitedMock.mock.calls.every(([key]) => key.startsWith("push-tokens-admission:"))).toBe(true);
    expect(__listMemoryPushTokens()).toHaveLength(0);
  });

  it("400s on an unknown platform", async () => {
    const res = await post({ token: "tok", platform: "desktop" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Platform must be ios, android or web.",
      code: "INVALID_REQUEST",
      retryable: false,
    });
  });

  it("rate-limits per hashed IP and preserves the flat 429 contract", async () => {
    await post({ token: "tok-a", platform: "ios" }, { "x-real-ip": "203.0.113.7" });
    const [localKey, durableKey, limit, windowMs] = isLimitedMock.mock.calls[1] ?? [];
    expect(localKey).toMatch(/^push-tokens:/);
    expect(localKey).toBe(durableKey);
    // The raw IP never becomes a limiter key — only its hash.
    expect(String(localKey)).not.toContain("203.0.113.7");
    expect(limit).toBe(10);
    expect(windowMs).toBe(60 * 60 * 1000);
    // Second boundary: the route-wide global backstop rides every request.
    const [globalKey, , globalLimit] = isLimitedMock.mock.calls[2] ?? [];
    expect(globalKey).toBe("push-tokens:global");
    expect(globalLimit).toBe(300);

    isLimitedMock.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const limited = await post({ token: "tok-b", platform: "ios" });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      error: "Too many registrations, slow down.",
      code: "RATE_LIMITED",
      retryable: true,
    });
    // A limited request never reaches the store.
    expect(__listMemoryPushTokens().map((t) => t.token)).toEqual(["tok-a"]);
  });

  // Faithful counting limiter: honours the per-key budget the route asks for,
  // exactly like the real one.
  function countingLimiter(): void {
    const counts = new Map<string, number>();
    isLimitedMock.mockImplementation(async (localKey, _durable, limit = 10) => {
      const next = (counts.get(localKey) ?? 0) + 1;
      counts.set(localKey, next);
      return next > limit;
    });
  }

  async function floodUntilLimited(
    headersFor: (index: number) => Record<string, string>,
    attempts: number,
  ): Promise<number | null> {
    for (let i = 0; i < attempts; i += 1) {
      const res = await post({ token: `tok-${i}`, platform: "ios" }, headersFor(i));
      if (res.status === 429) {
        expect(await res.json()).toEqual({
          error: "Too many registrations, slow down.",
          code: "RATE_LIMITED",
          retryable: true,
        });
        return i;
      }
    }
    return null;
  }

  it("gives a prepended x-forwarded-for entry no bucket of its own", async () => {
    countingLimiter();
    // The caller rotates the LEFT-MOST entry, which is the one value they can
    // always write. `lib/clientIpTrust.ts` reads the right-most entry, so all
    // 301 requests share ONE per-address bucket and the route's own 10/hour
    // budget stops the flood long before the global backstop is needed.
    const firstLimited = await floodUntilLimited(
      (i) => ({ "x-forwarded-for": `198.51.100.${i % 250}, 10.0.0.1` }),
      301,
    );
    expect(firstLimited).toBe(10);
    expect(__listMemoryPushTokens()).toHaveLength(10);
  });

  it("429s on real address rotation once the global backstop trips", async () => {
    countingLimiter();
    // The self-hosted shape: one entry per request, each a different address a
    // trusted hop really appended, so every request earns its own per-address
    // key and only the shared push-tokens:global bucket can stop the flood.
    const firstLimited = await floodUntilLimited(
      (i) => ({ "x-forwarded-for": `198.51.100.${i % 250}` }),
      301,
    );
    // Every per-IP key stayed under its own 10/hour budget (250 rotating IPs),
    // yet the flood is stopped at the 300-request global ceiling.
    expect(firstLimited).toBe(300);
    expect(__listMemoryPushTokens()).toHaveLength(300);
  });

  it("does not spend the registration budget for invalid payloads", async () => {
    await post({ token: "", platform: "ios" });
    expect(isLimitedMock.mock.calls.map(([key]) => key)).toEqual([expect.stringMatching(/^push-tokens-admission:/)]);
  });
});


describe("Plan push ordering", () => {
  it("returns the authorised generation when another tab of the same session opts in", async () => {
    const user = "11111111-1111-4111-8111-111111111111";
    const session = "22222222-2222-4222-8222-222222222222";
    const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
    const headers = { "content-type": "application/json", authorization: `Bearer fake.${payload}.fake` };
    const device = { token: "fake-device", platform: "ios" };
    expect((await post({ ...device, planUpdates: true, sequence: 1, generation: 0 }, headers)).status).toBe(200);
    expect((await PATCH(new Request(URL_BASE, { method: "PATCH", headers, body: JSON.stringify({ ...device, expectedUserId: user, expectedSessionId: session, sequence: 2 }) }))).status).toBe(200);
    const renewed = await post({ ...device, planUpdates: true, sequence: 3, generation: 0 }, headers);
    expect(renewed.status).toBe(200);
    expect(await renewed.json()).toEqual({ ok: true, generation: 1 });
    expect(await memoryPushTokenStore.accountTargets([user])).toEqual([device]);
    expect(__listMemoryPushTokens()).toEqual([]);
  });

  it("does not restore an account whose POST authenticates after its PATCH", async () => {
    const user = "11111111-1111-4111-8111-111111111111";
    const session = "22222222-2222-4222-8222-222222222222";
    const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
    const headers = { "content-type": "application/json", authorization: `Bearer fake.${payload}.fake` };
    const device = { token: "fake-device", platform: "ios" };
    const delayed = POST(new Request(URL_BASE, { method: "POST", headers: { ...headers, "x-slow": "1" }, body: JSON.stringify({ ...device, planUpdates: true, sequence: 4, generation: 0 }) }));
    await vi.waitFor(() => expect(identity.resolve).toBeTypeOf("function"));
    const detach = await PATCH(new Request(URL_BASE, { method: "PATCH", headers, body: JSON.stringify({ ...device, expectedUserId: user, expectedSessionId: session, sequence: 2 }) }));
    expect(detach.status).toBe(200);
    const other = "33333333-3333-4333-8333-333333333333";
    const otherSession = "44444444-4444-4444-8444-444444444444";
    const otherPayload = Buffer.from(JSON.stringify({ sub: other, session_id: otherSession })).toString("base64url");
    const next = await POST(new Request(URL_BASE, { method: "POST", headers: { ...headers, "x-user": other, authorization: `Bearer fake.${otherPayload}.fake` }, body: JSON.stringify({ ...device, planUpdates: true, sequence: 3, generation: 1 }) }));
    expect(next.status).toBe(200);
    identity.resolve!(user);
    expect((await delayed).status).toBe(409);
    const staleReload = await POST(new Request(URL_BASE, { method: "POST", headers, body: JSON.stringify({ ...device, planUpdates: true, sequence: 5, generation: 1 }) }));
    expect(staleReload.status).toBe(409);
    expect(await memoryPushTokenStore.accountTargets([user])).toEqual([]);
    expect(await memoryPushTokenStore.accountTargets([other])).toEqual([device]);
    expect(__listMemoryPushTokens()).toEqual([]);
  });

  it("records a Plan alert opt-out only when the person turns alerts off, and clears it on opt-in", async () => {
    const user = "55555555-5555-4555-8555-555555555555";
    const session = "66666666-6666-4666-8666-666666666666";
    const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
    const headers = { "content-type": "application/json", "x-user": user, authorization: `Bearer fake.${payload}.fake` };
    const device = { token: "fake-opt-out-device", platform: "ios" };
    const detach = (sequence: number, optOut?: true) => PATCH(new Request(URL_BASE, {
      method: "PATCH", headers, body: JSON.stringify({ ...device, expectedUserId: user, expectedSessionId: session, sequence, ...(optOut ? { optOut } : {}) }),
    }));

    expect((await post({ ...device, planUpdates: true, sequence: 1, generation: 0 }, headers)).status).toBe(200);
    expect((await detach(2)).status).toBe(200);
    expect(await memoryMessageNotificationStore.planAlertsOff(user)).toBe(false);
    expect((await post({ ...device, planUpdates: true, sequence: 3, generation: 1 }, headers)).status).toBe(200);
    expect((await detach(4, true)).status).toBe(200);
    expect(await memoryMessageNotificationStore.planAlertsOff(user)).toBe(true);
    expect((await post({ ...device, planUpdates: true, sequence: 5, generation: 2 }, headers)).status).toBe(200);
    expect(await memoryMessageNotificationStore.planAlertsOff(user)).toBe(true);
    expect((await post({ ...device, planUpdates: true, sequence: 6, generation: 2, optIn: true }, headers)).status).toBe(200);
    expect(await memoryMessageNotificationStore.planAlertsOff(user)).toBe(false);
  });
});

it("lets a message-only account turn Plan alerts off", async () => {
  const user = "77777777-7777-4777-8777-777777777777";
  const session = "88888888-8888-4888-8888-888888888888";
  const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
  const headers = { "content-type": "application/json", "x-user": user, authorization: `Bearer fake.${payload}.fake` };
  await memoryMessageNotificationStore.savePreferences(user, { enabled: true, preview: false });
  await memoryMessageNotificationStore.saveToken(user, "ios:abcd", session, 1);
  expect(await (await GET(new Request(URL_BASE, { headers }))).json()).toEqual({ off: false, messageEnabled: true });
  expect((await PATCH(new Request(URL_BASE, { method: "PATCH", headers, body: JSON.stringify({ optOut: true }) }))).status).toBe(200);
  expect(await memoryMessageNotificationStore.planAlertTargets(user)).toEqual([]);
});

it("returns an error when an explicit opt-in cannot save consent", async () => {
  const user = "99999999-9999-4999-8999-999999999999";
  const session = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
  const headers = { "x-user": user, authorization: `Bearer fake.${payload}.fake` };
  await memoryMessageNotificationStore.setPlanAlertsOff(user, true);
  const failure = vi.spyOn(memoryMessageNotificationStore, "setPlanAlertsOff").mockRejectedValueOnce(new Error("unavailable"));
  try {
    const response = await post({ token: "failure-device", platform: "ios", planUpdates: true, sequence: 1, generation: 0, optIn: true }, headers);
    expect(response.status).toBe(503);
    expect(await memoryMessageNotificationStore.planAlertsOff(user)).toBe(true);
    expect(await memoryPushTokenStore.accountTargets([user])).toEqual([]);
  } finally { failure.mockRestore(); }
});

it("detaches an existing binding when the legacy preference write is a no-op", async () => {
  const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const session = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const payload = Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString("base64url");
  const headers = { "x-user": user, authorization: `Bearer fake.${payload}.fake` };
  const device = { token: "legacy-device", platform: "ios" };
  expect((await post({ ...device, planUpdates: true, sequence: 1, generation: 0 }, headers)).status).toBe(200);
  const legacy = vi.spyOn(memoryMessageNotificationStore, "setPlanAlertsOff").mockResolvedValueOnce(undefined);
  try {
    const response = await PATCH(new Request(URL_BASE, { method: "PATCH", headers, body: JSON.stringify({ ...device, expectedUserId: user, expectedSessionId: session, sequence: 2, optOut: true }) }));
    expect(response.status).toBe(200);
    expect(await memoryPushTokenStore.accountTargets([user])).toEqual([]);
  } finally { legacy.mockRestore(); }
});
