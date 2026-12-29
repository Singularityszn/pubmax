import { describe, expect, it, vi } from "vitest";

import { dispatchPriceAlert, priceAlertDeliveryOutcome } from "@/lib/priceAlertDispatch.server";

describe("price alert delivery", () => {
  it.each(["claim", "settle"])("continues independent recipients after a %s failure", async (failure) => {
    const event = { id: "drop-1", venueId: "v", venueName: "Arms", pricePence: 450, lat: 51.539, lng: -0.143, observedAt: "2026-11-19T12:00:00Z", sourceLabel: "Pint Drop", visibility: "public", status: "visible", measure: "pint" };
    const sent: string[] = [];
    const settled: string[] = [];
    await expect(dispatchPriceAlert(event, {
      list: async () => ["one", "two", "three"].map((userId) => ({ userId, area: "camden", thresholdPence: 500, enabled: true, token: userId })),
      claim: async (userId) => { if (failure === "claim" && userId === "one") throw new Error("claim unavailable"); return true; },
      send: async (_token, _payload, userId) => { sent.push(userId); return "delivered"; },
      settle: async (userId) => { if (failure === "settle" && userId === "one") throw new Error("settle unavailable"); settled.push(userId); },
    }, event.observedAt)).rejects.toThrow(`${failure} unavailable`);
    expect(sent).toEqual(failure === "claim" ? ["two", "three"] : ["one", "two", "three"]);
    expect(settled).toEqual(["two", "three"]);
  });
  it("keeps uncertain network outcomes fenced while retrying provider rejections", () => {
    const summary = { targeted: 1, sent: 0, skipped: 0, pruned: 0, errors: 1 };
    for (const reason of ["TooManyRequests", "apns_503", "fcm_unavailable", "fcm_quota_exceeded"]) {
      expect(priceAlertDeliveryOutcome({ ...summary, results: [{ token: "one", status: "error", reason }] })).toBe("retryable");
    }
    for (const reason of ["apns_request_failed", "fcm_request_failed"]) {
      expect(priceAlertDeliveryOutcome({ ...summary, results: [{ token: "one", status: "error", reason }] })).toBe("unknown");
    }
    expect(priceAlertDeliveryOutcome({ ...summary, results: [{ token: "one", status: "error", reason: "web_push_503" }] })).toBe("retryable");
    expect(priceAlertDeliveryOutcome({ ...summary, results: [{ token: "one", status: "error", reason: "web_push_failed" }] })).toBe("unknown");
  });
  it("sends the price once to matching opted-in recipients without attribution", async () => {
    const send = vi.fn().mockResolvedValue("delivered");
    const claims = new Set<string>();
    const deps = {
      list: async () => [
        { userId: "one", area: "camden", thresholdPence: 500, enabled: true, token: "one" },
        { userId: "two", area: "brixton", thresholdPence: 500, enabled: true, token: "two" },
        { userId: "three", area: "camden", thresholdPence: 500, enabled: false, token: "three" },
      ],
      claim: async (userId: string, eventId: string) => {
        const key = `${userId}:${eventId}`;
        if (claims.has(key)) return false;
        claims.add(key);
        return true;
      },
      settle: vi.fn(),
      send,
    };
    const event = { id: "drop-1", venueId: "venue-1", venueName: "Example Arms", pricePence: 450, lat: 51.539, lng: -0.143, observedAt: "2026-11-19T12:00:00Z", sourceLabel: "Pint Drop", visibility: "public", status: "visible", measure: "pint" };
    await dispatchPriceAlert(event, deps, event.observedAt);
    await dispatchPriceAlert(event, deps, event.observedAt);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("one", expect.objectContaining({ body: expect.stringContaining("£4.50") }), "one");
    expect(send.mock.calls[0]?.[1]).toEqual({ title: "Pint price in your area", body: "£4.50 at Example Arms.", url: "/map?sel=venue-1" });
  });

  it("does not disclose private, hidden or non-pint reports", async () => {
    const send = vi.fn();
    const deps = {
      list: async () => [{ userId: "one", area: "camden", thresholdPence: 500, enabled: true, token: "one" }],
      claim: async () => true,
      settle: vi.fn(),
      send,
    };
    const event = { id: "drop-1", venueId: "venue-1", venueName: "Example Arms", pricePence: 450, lat: 51.539, lng: -0.143, observedAt: "2026-11-19T12:00:00Z", sourceLabel: "Pint Drop", visibility: "public", status: "visible", measure: "pint" };
    await dispatchPriceAlert({ ...event, visibility: "friends" }, deps, event.observedAt);
    await dispatchPriceAlert({ ...event, status: "hidden" }, deps, event.observedAt);
    await dispatchPriceAlert({ ...event, measure: "half" }, deps, event.observedAt);
    expect(send).not.toHaveBeenCalled();
  });
});
