import { beforeEach, expect, it, vi } from "vitest";

const missing = { code: "42703", message: "column plan_alerts_off does not exist" };
const db = vi.hoisted(() => ({ rows: null as null | Array<{ user_id: string; plan_alerts_off: boolean }>, filters: [] as unknown[] }));
vi.mock("@/lib/storeBackend", () => ({
  selectStore: (_memory: unknown, durable: unknown) => durable,
  admin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: missing }) }),
        in: async (column: string, values: unknown[]) => {
          db.filters.push([column, values]);
          return db.rows ? { data: db.rows, error: null } : { data: null, error: missing };
        },
      }),
      upsert: async () => ({ error: missing }),
    }),
    rpc: async () => ({ data: [{ token: "ios:device" }], error: null }),
  }),
}));
import { messageNotificationStore } from "@/lib/messageNotificationStore";

beforeEach(() => { db.rows = null; db.filters = []; });

it("reads alerts as on but blocks message delivery before migration", async () => {
  const store = messageNotificationStore();
  expect(await store.planAlertsOff("user")).toBe(false);
  expect(await store.planAlertOptOuts(["user"])).toBeNull();
});

it("reads every member's opt-out in one query", async () => {
  db.rows = [{ user_id: "off", plan_alerts_off: true }, { user_id: "on", plan_alerts_off: false }];
  expect(await messageNotificationStore().planAlertOptOuts(["off", "on", "unset"])).toEqual(new Set(["off"]));
  expect(db.filters).toEqual([["user_id", ["off", "on", "unset"]]]);
});

it("refuses to acknowledge an opt-out it could not store before migration", async () => {
  const store = messageNotificationStore();
  await expect(store.setPlanAlertsOff("user", true)).rejects.toMatchObject({ code: "42703" });
  await expect(store.setPlanAlertsOff("user", false)).resolves.toBeUndefined();
});
