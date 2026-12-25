
import { afterEach, describe, expect, it, vi } from "vitest";

// Route modules run assertServerEnv() at import scope (the house pattern). On
// Vercel vitest reads as production without test-scoped Supabase vars, so the
// import would throw — mock it to a no-op, exactly like every sibling route
// test. The supabase seam is pinned so the pint-drops `report` path (the
// reporting-stays-open case) selects the memory store instead of 503-ing.
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

import {
  SOCIAL_FREEZE_ENV,
  SOCIAL_FROZEN_CODE,
} from "@/lib/opsFreeze";

import { POST as pintDropPost } from "@/app/api/pint-drops/route";
import { POST as messageThreadPost } from "@/app/api/messages/[id]/route";

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function freezeOn(): void {
  vi.stubEnv(SOCIAL_FREEZE_ENV, "social");
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. One frozen POST per guarded family
// ─────────────────────────────────────────────────────────────────────────────
async function expectFrozen(res: Response): Promise<void> {
  expect(res.status).toBe(503);
  const body = await json(res);
  expect(body.code).toBe(SOCIAL_FROZEN_CODE);
  expect(body.retryable).toBe(true);
}

describe("frozen social writes return 503 (one per guarded family)", () => {
  it("pint-drops create", async () => {
    freezeOn();
    await expectFrozen(await pintDropPost(post("http://localhost/api/pint-drops", { handle: "karan", venueId: "v" })));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Safety and legal floors stay OPEN under a freeze
// ─────────────────────────────────────────────────────────────────────────────
describe("freeze never intercepts the safety floors", () => {
  it("reporting a pint drop is not frozen", async () => {
    freezeOn();
    const res = await pintDropPost(post("http://localhost/api/pint-drops", { action: "report", id: "unknown-drop", actor: "a" }));
    const body = await json(res);
    // It may 404 (unknown id) or otherwise, but it must NOT be the freeze wall.
    expect(body.code).not.toBe(SOCIAL_FROZEN_CODE);
    expect(res.status).not.toBe(503);
  });

  it("reporting a message is not frozen (send branch only carries the guard)", async () => {
    freezeOn();
    const res = await messageThreadPost(
      post("http://localhost/api/messages/c1", { action: "report", handle: "karan", messageId: "m1" }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    const body = await json(res);
    expect(body.code).not.toBe(SOCIAL_FROZEN_CODE);
  });
});
