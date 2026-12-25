import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
  requiresStore: false,
}));

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => state.client,
  requiresSupabaseStore: () => state.requiresStore,
}));

import { GET } from "@/app/api/health/route";
import {
  resetDatabaseHealthCache,
} from "@/lib/healthProbe.server";

function clientAnswering(result: { error: unknown } | Error) {
  const abortSignal = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const limit = vi.fn(() => ({ abortSignal }));
  const select = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ select }));
  return { client: { from }, from, abortSignal };
}

beforeEach(() => {
  resetDatabaseHealthCache();
  state.client = null;
  state.requiresStore = false;
  process.env.NEXT_DEPLOYMENT_ID = "dpl_health";
});

afterEach(() => {
  delete process.env.NEXT_DEPLOYMENT_ID;
});

describe("GET /api/health", () => {
  it("answers 503 in the flat error envelope when the query fails, and leaks no error text", async () => {
    state.client = clientAnswering({ error: { message: "password authentication failed for user postgres" } }).client;
    const response = await GET();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({
      ok: false,
      code: "DATABASE_UNAVAILABLE",
      retryable: true,
      deploymentId: "dpl_health",
      database: "down",
    });
    expect(JSON.stringify(body)).not.toMatch(/password|postgres/);
  });
});
