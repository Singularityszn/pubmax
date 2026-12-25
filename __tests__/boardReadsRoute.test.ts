// POST /api/board-reads, the board reader's proposal read (review item A4).
// Driven through the real entry point and the real model client, with the
// identity gate, the venue target, the image journey and the paid ceiling
// replaced at their seams and the provider answered by a stubbed fetch.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claudeJsonResponse } from "@/__tests__/helpers/claudeWire";

const seams = vi.hoisted(() => ({
  identity: vi.fn(),
  venue: vi.fn(),
  prepare: vi.fn(),
  budget: vi.fn(),
}));

vi.mock("@/lib/contributionIdentity.server", () => ({
  resolveContributionIdentity: seams.identity,
}));
vi.mock("@/lib/venueWriteTarget.server", () => ({
  resolveWritableVenueId: seams.venue,
}));
vi.mock("@/lib/uploadedImage.server", () => ({
  prepareUploadedImage: seams.prepare,
}));
vi.mock("@/lib/paidSpendBudget.server", () => ({
  paidSpendBudgetRefusal: seams.budget,
}));

const SIGNED_IN = { ok: true, accountId: "account-1", actor: "actor-1", handle: "regular" } as const;

function boardRequest(): Request {
  const form = new FormData();
  form.set("venueId", "venue-eltcmh");
  form.set("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])], "board.jpg", { type: "image/jpeg" }));
  return new Request("http://localhost/api/board-reads", {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9", authorization: "Bearer token" },
    body: form,
  });
}

function modelAnswer(rows: unknown[]): Response {
  return claudeJsonResponse({ rows });
}

let providerFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  seams.identity.mockResolvedValue(SIGNED_IN);
  seams.venue.mockResolvedValue({ ok: true, venueId: "venue-eltcmh" });
  seams.prepare.mockResolvedValue({
    bytes: Buffer.from([0xff, 0xd8, 0xff]),
    contentType: "image/jpeg",
    width: 1600,
    height: 1200,
    byteSize: 3,
    sha256: "a".repeat(64),
  });
  seams.budget.mockResolvedValue(null);
  providerFetch = vi.fn(async () => modelAnswer([]));
  vi.stubGlobal("fetch", providerFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/board-reads", () => {
  it("refuses a caller with no identity, before the photo or the model", async () => {
    seams.identity.mockResolvedValue({
      ok: false,
      body: { status: "sign_in_required", error: "Sign in to contribute." },
      httpStatus: 401,
    });
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    const { POST } = await import("@/app/api/board-reads/route");

    const response = await POST(boardRequest());

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ status: "sign_in_required" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(seams.prepare).not.toHaveBeenCalled();
    expect(seams.budget).not.toHaveBeenCalled();
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("spends the paid ceiling last and answers its refusal", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    seams.budget.mockResolvedValue(
      new Response(JSON.stringify({ error: "We have answered as much as we can today.", code: "DAILY_BUDGET_SPENT" }), { status: 429 }),
    );
    const { POST } = await import("@/app/api/board-reads/route");

    const response = await POST(boardRequest());

    expect(response.status).toBe(429);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("answers a retry line when the model fails, never a guessed row", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    providerFetch.mockResolvedValue(new Response("upstream", { status: 502 }));
    const { POST } = await import("@/app/api/board-reads/route");

    const response = await POST(boardRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "BOARD_READ_FAILED", retryable: true });
  });
});
