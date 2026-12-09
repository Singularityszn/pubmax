import { beforeEach, describe, expect, it, vi } from "vitest";

import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";

const actor = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
const store = {
  setDesired: vi.fn(),
  summary: vi.fn(),
  listSaved: vi.fn(),
  listCheers: vi.fn(),
  createComment: vi.fn(),
  removeComment: vi.fn(),
  listComments: vi.fn(),
  setCommentPolicy: vi.fn(),
  createQuote: vi.fn(),
  listDerivatives: vi.fn(),
  setBlock: vi.fn(),
  setMute: vi.fn(),
  relationship: vi.fn(),
  notifications: vi.fn(),
  markNotificationRead: vi.fn(),
  updateFeatureRequest: vi.fn(),
  featureHistory: vi.fn(),
  report: vi.fn(),
  reportQueue: vi.fn(),
  resolveReport: vi.fn(),
  moderate: vi.fn(),
  featureQueue: vi.fn(),
};

vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: vi.fn(async () => ({ ok: true, actor })),
}));
vi.mock("@/lib/socialInteractionStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/socialInteractionStore")>()),
  socialInteractionStore: () => store,
}));
vi.mock("@/lib/profileStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/profileStore")>()),
  profileStore: () => ({
    getByHandle: vi.fn(async (handle: string) =>
      handle === "bob" ? { id: "22222222-2222-4222-8222-222222222222", handle: "bob" }
        : handle === "alice" ? { id: "profile-a", handle: "alice" }
          : null),
  }),
}));
vi.mock("@/lib/opsFreeze", () => ({ socialFreezeResponse: vi.fn(() => null) }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: vi.fn(async () => false) }));

const URL = "http://localhost/api/social/interactions";

describe("Social interactions route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(socialFreezeResponse).mockReset().mockReturnValue(null);
    vi.mocked(isLimited).mockReset().mockResolvedValue(false);
    vi.mocked(requireVerifiedSocialActor).mockReset().mockResolvedValue({ ok: true, actor, authUserId: "user-a" });
    store.summary.mockResolvedValue({ cheered: false, saved: false, reposted: false, cheerCount: 0, repostCount: 0 });
    store.listComments.mockResolvedValue({ items: [], nextCursor: null });
    store.listSaved.mockResolvedValue({ items: [], nextCursor: null });
    store.notifications.mockResolvedValue({ items: [], nextCursor: null });
  });

  it("uses desired-state PUT and DELETE without accepting an actor from the client", async () => {
    const { PUT, DELETE } = await import("@/app/api/social/interactions/route");
    const put = await PUT(new Request(URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "desired", postId: "11111111-1111-4111-8111-111111111111", kind: "cheer" }),
    }));
    expect(put.status).toBe(200);
    expect(store.setDesired).toHaveBeenCalledWith(actor, "11111111-1111-4111-8111-111111111111", "cheer", true);

    const deleted = await DELETE(new Request(URL, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "desired", postId: "11111111-1111-4111-8111-111111111111", kind: "cheer" }),
    }));
    expect(deleted.status).toBe(200);
    expect(store.setDesired).toHaveBeenLastCalledWith(actor, "11111111-1111-4111-8111-111111111111", "cheer", false);
  });

  it("mutes and blocks by handle or profile id, and reads back only the viewer's own choices", async () => {
    const { GET, PUT, DELETE } = await import("@/app/api/social/interactions/route");
    const BOB = "22222222-2222-4222-8222-222222222222";
    const send = (method: "PUT" | "DELETE", body: unknown) => (method === "PUT" ? PUT : DELETE)(new Request(URL, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    expect((await send("PUT", { action: "mute", targetHandle: "@Bob" })).status).toBe(200);
    expect(store.setMute).toHaveBeenLastCalledWith(actor, BOB, true);
    expect((await send("DELETE", { action: "mute", targetProfileId: BOB })).status).toBe(200);
    expect(store.setMute).toHaveBeenLastCalledWith(actor, BOB, false);
    expect((await send("PUT", { action: "block", targetHandle: "bob" })).status).toBe(200);
    expect(store.setBlock).toHaveBeenLastCalledWith(actor, BOB, true);
    expect((await send("DELETE", { action: "block", targetProfileId: BOB })).status).toBe(200);
    expect(store.setBlock).toHaveBeenLastCalledWith(actor, BOB, false);

    expect((await send("PUT", { action: "mute", targetHandle: "nobody" })).status).toBe(404);
    expect((await send("PUT", { action: "mute", targetProfileId: "not-a-uuid" })).status).toBe(400);
    expect((await send("PUT", { action: "mute", targetHandle: "bob", targetProfileId: BOB })).status).toBe(400);
    expect((await send("PUT", { action: "mute", targetHandle: "bob", actor: "profile-z" })).status).toBe(400);
    expect(store.setMute).toHaveBeenCalledTimes(2);

    store.relationship.mockResolvedValue({ blocked: false, muted: true });
    const read = await GET(new Request(`${URL}?view=relationship&handle=bob`));
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("private, no-store");
    expect(await read.json()).toEqual({ relationship: { blocked: false, muted: true } });
    expect(store.relationship).toHaveBeenCalledWith(actor, BOB);
    expect((await GET(new Request(`${URL}?view=relationship&handle=alice`))).status).toBe(400);
    expect((await GET(new Request(`${URL}?view=relationship&handle=nobody`))).status).toBe(404);
    expect((await GET(new Request(`${URL}?view=relationship`))).status).toBe(400);
  });

  it("requires stable idempotency headers for comments and ignores body keys", async () => {
    const { POST } = await import("@/app/api/social/interactions/route");
    const missing = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "comment", postId: "11111111-1111-4111-8111-111111111111", body: "Hello" }),
    }));
    expect(missing.status).toBe(400);
    expect(store.createComment).not.toHaveBeenCalled();

    store.createComment.mockResolvedValue({ id: "comment-1", moderationState: "pending" });
    const response = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "comment-request-1" },
      body: JSON.stringify({ action: "comment", postId: "11111111-1111-4111-8111-111111111111", body: "Hello", actorId: "forged" }),
    }));
    expect(response.status).toBe(400);
    expect(store.createComment).not.toHaveBeenCalled();

    const ok = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "comment-request-1" },
      body: JSON.stringify({ action: "comment", postId: "11111111-1111-4111-8111-111111111111", body: "Hello" }),
    }));
    expect(ok.status).toBe(202);
    expect(store.createComment).toHaveBeenCalledWith(actor, "11111111-1111-4111-8111-111111111111", {
      body: "Hello",
      idempotencyKey: "comment-request-1",
    });
  });

  it("bounds read pages and does not cache protected interaction state", async () => {
    const { GET } = await import("@/app/api/social/interactions/route");
    const invalid = await GET(new Request(`${URL}?view=comments&postId=11111111-1111-4111-8111-111111111111&limit=51`));
    expect(invalid.status).toBe(400);

    const response = await GET(new Request(`${URL}?view=comments&postId=11111111-1111-4111-8111-111111111111&limit=20`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(store.listComments).toHaveBeenCalledWith(actor, "11111111-1111-4111-8111-111111111111", {
      cursor: null,
      limit: 20,
    });
  });

  it("checks freeze and stable-actor rate limits before writes", async () => {
    const { socialFreezeResponse } = await import("@/lib/opsFreeze");
    const { isLimited } = await import("@/lib/pintDrops");
    vi.mocked(socialFreezeResponse).mockReturnValueOnce(new Response(null, { status: 503 }));
    const { PUT } = await import("@/app/api/social/interactions/route");
    expect((await PUT(new Request(URL, { method: "PUT", body: "{}" }))).status).toBe(503);
    expect(store.setDesired).not.toHaveBeenCalled();

    vi.mocked(isLimited).mockResolvedValueOnce(true);
    const limited = await PUT(new Request(URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "desired", postId: "11111111-1111-4111-8111-111111111111", kind: "save" }),
    }));
    expect(limited.status).toBe(429);
    expect(vi.mocked(isLimited).mock.calls[0]?.[0]).toMatch(/^social-interaction:[a-f0-9]{64}$/);
  });

  it.each((["PUT", "DELETE"] as const).flatMap((method) =>
    [false, true].map((declaredLength) => ({ method, declaredLength })),
  ))("bounds frozen $method bodies before private-control classification, declared length: $declaredLength", async ({ method, declaredLength }) => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const route = await import("@/app/api/social/interactions/route");
    const payload = JSON.stringify({ action: "block", targetHandle: "bob" }) + " ".repeat(64 * 1024);
    const request = new Request(URL, {
      method,
      headers: declaredLength ? { "content-length": String(payload.length) } : {},
      body: payload,
    });
    const response = await route[method](request);
    expect(response.status).toBe(503);
    expect(requireVerifiedSocialActor).not.toHaveBeenCalled();
    expect(isLimited).not.toHaveBeenCalled();
    expect(store.setBlock).not.toHaveBeenCalled();
    if (declaredLength) expect(request.bodyUsed).toBe(false);
  });

  it("bounds ordinary POST bodies before acting on the parsed action", async () => {
    const { POST } = await import("@/app/api/social/interactions/route");
    const payload = JSON.stringify({ action: "comment", postId: "11111111-1111-4111-8111-111111111111", body: "Hello" }) + " ".repeat(64 * 1024);
    const response = await POST(new Request(URL, {
      method: "POST", headers: { "idempotency-key": "comment-body-cap-request" }, body: payload,
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("MALFORMED_REQUEST");
    expect(store.createComment).not.toHaveBeenCalled();
  });

  it.each((["PUT", "DELETE"] as const).flatMap((method) =>
    (["block", "mute"] as const).flatMap((action) => [
      { method, action, target: { targetHandle: "bob" } },
      { method, action, target: { targetProfileId: "22222222-2222-4222-8222-222222222222" } },
    ]),
  ))("keeps $method $action changes to $target available during a Social freeze", async ({ method, action, target }) => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const route = await import("@/app/api/social/interactions/route");
    const response = await route[method](new Request(URL, {
      method,
      body: JSON.stringify({ action, ...target }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(action === "block" ? store.setBlock : store.setMute).toHaveBeenCalledWith(actor, "22222222-2222-4222-8222-222222222222", method === "PUT");
  });

  it.each(["PUT", "DELETE"] as const)("honours the real freeze environment for %s", async (method) => {
    const actual = await vi.importActual<typeof import("@/lib/opsFreeze")>("@/lib/opsFreeze");
    vi.mocked(socialFreezeResponse).mockImplementation(actual.socialFreezeResponse);
    vi.stubEnv("PUBMAX_SOCIAL_FREEZE", "social");
    try {
      const route = await import("@/app/api/social/interactions/route");
      const ordinary = await route[method](new Request(URL, {
        method,
        body: JSON.stringify({ action: "desired", postId: "11111111-1111-4111-8111-111111111111", kind: "save" }),
      }));
      expect(ordinary.status).toBe(503);
      expect((await ordinary.json()).code).toBe("SOCIAL_FROZEN");
      for (const action of ["block", "mute"] as const) {
        const response = await route[method](new Request(URL, {
          method,
          body: JSON.stringify({ action, targetProfileId: "22222222-2222-4222-8222-222222222222" }),
        }));
        expect(response.status).toBe(200);
      }
      expect(store.setDesired).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each((["PUT", "DELETE"] as const).flatMap((method) =>
    (["block", "mute"] as const).map((action) => ({ method, action })),
  ))("still authenticates and rate limits frozen $method $action changes", async ({ method, action }) => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const route = await import("@/app/api/social/interactions/route");
    const request = () => new Request(URL, { method, body: JSON.stringify({ action, targetHandle: "bob" }) });
    vi.mocked(requireVerifiedSocialActor).mockResolvedValueOnce({ ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in first." });
    expect((await route[method](request())).status).toBe(401);
    vi.mocked(isLimited).mockResolvedValueOnce(true);
    expect((await route[method](request())).status).toBe(429);
    expect(store.setBlock).not.toHaveBeenCalled();
    expect(store.setMute).not.toHaveBeenCalled();
  });

  it.each((["PUT", "DELETE"] as const).flatMap((method) => [
    { action: "desired", postId: "11111111-1111-4111-8111-111111111111", kind: "save" },
    { action: "block", targetHandle: "bob", postId: "11111111-1111-4111-8111-111111111111" },
  ].map((input) => ({ method, input }))))("keeps other $method writes frozen for $input", async ({ method, input }) => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const route = await import("@/app/api/social/interactions/route");
    const response = await route[method](new Request(URL, { method, body: JSON.stringify(input) }));
    expect(response.status).toBe(503);
    expect(store.setBlock).not.toHaveBeenCalled();
    expect(store.setMute).not.toHaveBeenCalled();
  });

  it.each(["comment", "quote", "feature_update", "notification_read"])("keeps ordinary POST %s actions frozen", async (action) => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const { POST } = await import("@/app/api/social/interactions/route");
    const response = await POST(new Request(URL, { method: "POST", body: JSON.stringify({ action }) }));
    expect(response.status).toBe(503);
  });

  it("allows comment removal during a freeze while preserving access, limits and ownership", async () => {
    const actual = await vi.importActual<typeof import("@/lib/opsFreeze")>("@/lib/opsFreeze");
    const { SocialInteractionStoreError } = await import("@/lib/socialInteractionStore");
    vi.mocked(socialFreezeResponse).mockImplementation(actual.socialFreezeResponse);
    vi.stubEnv("PUBMAX_SOCIAL_FREEZE", "social");
    const { POST } = await import("@/app/api/social/interactions/route");
    const remove = () => POST(new Request(URL, {
      method: "POST",
      body: JSON.stringify({ action: "remove_comment", id: "11111111-1111-4111-8111-111111111111" }),
    }));
    try {
      vi.mocked(requireVerifiedSocialActor).mockResolvedValueOnce({ ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in first." });
      expect((await remove()).status).toBe(401);
      expect(store.removeComment).not.toHaveBeenCalled();
      vi.mocked(isLimited).mockResolvedValueOnce(true);
      expect((await remove()).status).toBe(429);
      expect(store.removeComment).not.toHaveBeenCalled();
      store.removeComment.mockRejectedValueOnce(new SocialInteractionStoreError("NOT_FOUND", "Comment not found."));
      expect((await remove()).status).toBe(404);
      const response = await remove();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still validates the target of a frozen block change", async () => {
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    const { PUT } = await import("@/app/api/social/interactions/route");
    const response = await PUT(new Request(URL, { method: "PUT", body: JSON.stringify({ action: "block", targetProfileId: "invalid" }) }));
    expect(response.status).toBe(400);
    expect(store.setBlock).not.toHaveBeenCalled();
  });

  it("returns the exact edit conflict when comment-policy CAS loses", async () => {
    const { SocialInteractionStoreError } = await import("@/lib/socialInteractionStore");
    store.setCommentPolicy.mockRejectedValueOnce(new SocialInteractionStoreError("EDIT_CONFLICT", "Post changed before comment policy was saved."));
    const { PUT } = await import("@/app/api/social/interactions/route");
    const response = await PUT(new Request(URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "comment_policy", postId: "11111111-1111-4111-8111-111111111111", policy: "locked" }),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ code: "EDIT_CONFLICT", error: "Post changed before comment policy was saved.", retryable: false });
  });

  it("keeps reporting and moderation safety floors open during a Social freeze", async () => {
    const { socialFreezeResponse } = await import("@/lib/opsFreeze");
    vi.mocked(socialFreezeResponse).mockReturnValue(new Response(null, { status: 503 }));
    store.report.mockResolvedValue({ id: "22222222-2222-4222-8222-222222222222", createdAt: "2026-08-05T18:00:00.000Z" });
    const { POST } = await import("@/app/api/social/interactions/route");
    const report = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "report",
        kind: "post",
        id: "11111111-1111-4111-8111-111111111111",
        reason: "harassment",
      }),
    }));
    expect(report.status).toBe(202);

    const moderation = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "moderate",
        kind: "comment",
        id: "22222222-2222-4222-8222-222222222222",
        decision: "hide",
      }),
    }));
    expect(moderation.status).toBe(200);
  });

  it.each(["threat", "child_abuse_imagery", "terrorism"])("does not let the ordinary write budget stop an immediate %s report", async (reason) => {
    const { isLimited } = await import("@/lib/pintDrops");
    vi.mocked(isLimited).mockResolvedValueOnce(true);
    store.report.mockResolvedValue({ id: "22222222-2222-4222-8222-222222222222", createdAt: "2026-08-05T18:00:00.000Z" });
    const { POST } = await import("@/app/api/social/interactions/route");
    const response = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "report",
        kind: "post",
        id: "11111111-1111-4111-8111-111111111111",
        reason,
      }),
    }));
    expect(response.status).toBe(202);
    expect(store.report).toHaveBeenCalledWith(actor, {
      kind: "post",
      id: "11111111-1111-4111-8111-111111111111",
      reason,
    });
  });

  it("reports a person by handle, resolving the handle on the server", async () => {
    store.report.mockResolvedValue({ id: "33333333-3333-4333-8333-333333333333", createdAt: "2026-11-07T18:00:00.000Z" });
    const { POST } = await import("@/app/api/social/interactions/route");
    const send = (body: Record<string, unknown>) => POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));

    const response = await send({ action: "report", kind: "profile", targetHandle: "@Bob", reason: "harassment" });
    expect(response.status).toBe(202);
    expect(store.report).toHaveBeenCalledWith(actor, {
      kind: "profile",
      id: "22222222-2222-4222-8222-222222222222",
      reason: "harassment",
    });

    store.report.mockClear();
    expect((await send({ action: "report", kind: "profile", targetHandle: "nobody", reason: "spam" })).status).toBe(404);
    expect((await send({ action: "report", kind: "profile", targetHandle: "bob", reason: "rude" })).status).toBe(400);
    expect((await send({ action: "report", kind: "profile", id: "22222222-2222-4222-8222-222222222222", reason: "spam" })).status).toBe(400);
    expect(store.report).not.toHaveBeenCalled();
  });

  it("exposes report review and resolution only through the verified actor", async () => {
    store.reportQueue.mockResolvedValue({ items: [], nextCursor: null });
    const { GET, POST } = await import("@/app/api/social/interactions/route");
    expect((await GET(new Request(`${URL}?view=report_queue&limit=20`))).status).toBe(200);
    expect(store.reportQueue).toHaveBeenCalledWith(actor, { cursor: null, limit: 20 });

    const response = await POST(new Request(URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "report_resolution",
        id: "22222222-2222-4222-8222-222222222222",
      }),
    }));
    expect(response.status).toBe(200);
    expect(store.resolveReport).toHaveBeenCalledWith(actor, "22222222-2222-4222-8222-222222222222");
  });
});
