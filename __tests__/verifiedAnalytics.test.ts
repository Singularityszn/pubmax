import { beforeEach, describe, expect, it } from "vitest";

import { __resetMemoryAnalyticsReceipts, memoryAnalyticsReceiptStore } from "@/lib/analyticsReceiptStore";
import {
  analyticsDeliveryTokenDigest,
  mintVerifiedAnalyticsToken,
  verifyAnalyticsDeliveryToken,
} from "@/lib/verifiedAnalytics.server";

describe("verified analytics delivery", () => {
  const occurredAt = "2026-07-20T12:00:00.000Z";
  const event = {
    name: "plan_accepted" as const,
    props: { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" },
  };

  beforeEach(() => __resetMemoryAnalyticsReceipts());

  it("mints a stable token bound to the exact sanitized event", () => {
    const first = mintVerifiedAnalyticsToken(event, "plan:one", occurredAt);
    const replay = mintVerifiedAnalyticsToken(event, "plan:one", occurredAt);

    expect(replay).toBe(first);
    expect(verifyAnalyticsDeliveryToken(first, event, Date.parse(occurredAt) + 1_000)).toMatchObject({
      name: "plan_accepted",
      props: { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" },
    });
    expect(verifyAnalyticsDeliveryToken(first, { ...event, props: { stops: 2, grounded: true } }, Date.parse(occurredAt) + 1_000)).toBeNull();
  });

  it("rejects expired tokens and occurrence times beyond the clock-skew bound", () => {
    const issuedAt = Date.parse(occurredAt);
    const token = mintVerifiedAnalyticsToken(event, "plan:bounded", occurredAt);
    const futureToken = mintVerifiedAnalyticsToken(event, "plan:future", new Date(issuedAt + 31_000).toISOString());

    expect(verifyAnalyticsDeliveryToken(token, event, issuedAt + 31 * 24 * 60 * 60 * 1_000)).toBeNull();
    expect(verifyAnalyticsDeliveryToken(futureToken, event, issuedAt)).toBeNull();
  });

  it("durably claims one event id and reports delivered on replay", async () => {
    const token = mintVerifiedAnalyticsToken(event, "plan:one", occurredAt);
    const claims = verifyAnalyticsDeliveryToken(token, event, Date.parse(occurredAt) + 1_000)!;
    const input = {
      eventId: claims.eventId,
      tokenDigest: analyticsDeliveryTokenDigest(token),
      eventName: event.name,
      now: new Date("2026-07-20T12:00:01.000Z"),
    };

    expect(await memoryAnalyticsReceiptStore.claim(input)).toBe("claimed");
    expect(await memoryAnalyticsReceiptStore.complete(claims.eventId)).toBe(true);
    expect(await memoryAnalyticsReceiptStore.claim(input)).toBe("delivered");
  });
});
