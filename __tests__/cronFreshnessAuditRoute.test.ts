import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const alerts = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/alertSink", () => ({ sendAlert: alerts.send }));

// Hermetic: reads the real committed freshness registry from disk (like
// /api/freshness); no Supabase env → the overlay is empty and every artifact-
// backed feed keeps its disk-derived stamp. The store-only whats_on feed has
// no artifact at all, so with no Supabase credentials they honestly read "unknown" — unmeasurable
// without credentials, never silently fresh. Never 500s.

import { GET } from "@/app/api/cron/freshness-audit/route";

function req(auth?: string): Request {
  return new Request("https://pubmaxxing.com/api/cron/freshness-audit", {
    headers: auth ? { authorization: auth } : {},
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET /api/cron/freshness-audit", () => {
  it("audits the registry and returns its findings without throwing", async () => {
    const res = await GET(req("Bearer test-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.stale)).toBe(true);
    expect(Array.isArray(body.unresolved)).toBe(true);
    expect(typeof body.counts).toBe("object");
  });
});
