import { expect } from "vitest";

type Doors = {
  request(path: string, options: { bearer?: string; body?: Record<string, unknown>; method?: string }): Request;
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean; err: string };
};
/** `sessionBearer` also carries a session id, which account-bound alert doors require. */
type Actor = { id: string; bearer: string; sessionBearer: string };

export async function assertPriceAlertPreferencesPrivate({ request, truth, attemptAsRole }: Doors, owner: Actor, other: Actor): Promise<void> {
  const route = await import("@/app/api/price-alert/route");
  const { encodeWebPushSubscription } = await import("@/lib/webPushSubscription");
  const token = encodeWebPushSubscription({ endpoint: "https://updates.push.services.mozilla.com/wpush/v2/matrix", expirationTime: null, keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } });
  expect(token).not.toBeNull();
  const created = await route.POST(request("/api/price-alert", { bearer: owner.bearer, body: { area: "camden", thresholdPence: 500, token } }));
  expect(created.status).toBe(200);
  const others = await route.GET(request("/api/price-alert", { bearer: other.bearer }));
  expect(await others.json()).toEqual({ enabled: false });
  const mine = await route.GET(request("/api/price-alert", { bearer: owner.bearer }));
  expect(await mine.json()).toEqual({ enabled: true, area: "camden", thresholdPence: 500, status: "pending" });
  for (const [role, sub] of [["anon", null], ["authenticated", owner.id], ["authenticated", other.id]] as const) {
    for (const table of ["price_alert_preferences", "price_alert_claims"]) {
      const read = attemptAsRole(role, sub, `select count(*) from public.${table}`);
      expect(read.ok).toBe(false);
      expect(read.err).toMatch(/permission denied/i);
    }
  }
  expect((await route.POST(request("/api/price-alert", { bearer: other.bearer, body: { enabled: false, userId: owner.id } }))).status).toBe(200);
  expect(truth(`select count(*) from public.price_alert_preferences where user_id = '${owner.id}'`)).toBe("1");
  await route.POST(request("/api/price-alert", { bearer: owner.bearer, body: { enabled: false } }));
}

export async function assertPlanAlertSettingsPrivate({ request, truth }: Doors, owner: Actor, other: Actor): Promise<void> {
  const route = await import("@/app/api/push-tokens/route");
  const read = (bearer?: string) => route.GET(request("/api/push-tokens", { bearer }));
  const write = (body: Record<string, unknown>, bearer?: string) => route.PATCH(request("/api/push-tokens", { bearer, body, method: "PATCH" }));
  const stored = () => truth(`select count(*) from public.message_notification_preferences where user_id = '${owner.id}' and plan_alerts_off`);
  expect((await read()).status).toBe(401);
  expect((await read(owner.bearer)).status).toBe(401);
  expect((await write({ optOut: true })).status).toBe(401);
  expect((await write({ optOut: true }, owner.bearer)).status).toBe(401);
  expect(stored()).toBe("0");
  expect((await write({ optOut: true }, owner.sessionBearer)).status).toBe(200);
  expect(await (await read(owner.sessionBearer)).json()).toEqual({ off: true });
  expect(await (await read(other.sessionBearer)).json()).toEqual({ off: false });
  expect((await write({ optOut: false, userId: owner.id }, other.sessionBearer)).status).toBe(200);
  expect(stored()).toBe("1");
  expect((await write({ optOut: false }, owner.sessionBearer)).status).toBe(200);
  expect(stored()).toBe("0");
}
