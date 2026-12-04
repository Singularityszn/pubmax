import { expect, it, vi } from "vitest";

const missing = { code: "42703", message: "column plan_alerts_off does not exist" };
vi.mock("@/lib/storeBackend", () => ({
  selectStore: (_memory: unknown, durable: unknown) => durable,
  admin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: missing }) }) }),
      upsert: async () => ({ error: missing }),
    }),
    rpc: async () => ({ data: [{ token: "ios:device" }], error: null }),
  }),
}));
import { messageNotificationStore } from "@/lib/messageNotificationStore";

it("preserves settings while blocking message delivery before migration", async () => {
  const store = messageNotificationStore();
  expect(await store.planAlertsOff("user")).toBe(false);
  await expect(store.setPlanAlertsOff("user", true)).resolves.toBeUndefined();
  expect(await store.planAlertTargets("user")).toEqual([]);
});
