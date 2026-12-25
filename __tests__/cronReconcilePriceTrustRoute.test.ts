
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type DrainResult = {
  processed: number;
  synced: number;
  pending: number;
  degraded: boolean;
};

const drainState = vi.hoisted(() => ({
  calls: 0,
  queued: null as number | null,
  result: {
    processed: 0,
    synced: 0,
    pending: 0,
    degraded: false,
  } as DrainResult,
}));
const alerts = vi.hoisted(() => ({ result: { failed: 0, retryable: 0, uncertain: 0, incomplete: false, oldestPending: null as string | null } }));
vi.mock("@/lib/priceAlertListingsScan.server", () => ({ scanListedPriceAlerts: async () => alerts.result }));

vi.mock("@/lib/priceTrustImpact.server", () => ({
  drainPendingPriceTrustReconciliations: async (
    limit?: number,
  ): Promise<DrainResult> => {
    drainState.calls += 1;
    if (drainState.queued === null) return drainState.result;
    const bounded = typeof limit === "number" ? limit : drainState.queued;
    const processed = Math.min(bounded, drainState.queued);
    return {
      processed,
      synced: processed,
      pending: 0,
      degraded: false,
    };
  },
}));

import { GET } from "@/app/api/cron/reconcile-price-trust/route";

function req(auth?: string): Request {
  return new Request("https://pubmaxxing.com/api/cron/reconcile-price-trust", {
    headers: auth ? { authorization: auth } : {},
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
  drainState.calls = 0;
  drainState.queued = null;
  alerts.result = { failed: 0, retryable: 0, uncertain: 0, incomplete: false, oldestPending: null };
  drainState.result = {
    processed: 0,
    synced: 0,
    pending: 0,
    degraded: false,
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("GET /api/cron/reconcile-price-trust", () => {
  it("reports terminal provider failures without promising a retry", async () => {
    alerts.result.failed = 1;
    const response = await GET(req("Bearer test-secret"));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, alerts: { failed: 1, retryable: 0, uncertain: 0, oldestPending: null }, retryable: false });
  });
  it("refuses an invalid cron credential before queue work starts", async () => {
    const response = await GET(req("Bearer wrong"));

    expect(response.status).toBe(401);
    expect(drainState.calls).toBe(0);
  });
});
