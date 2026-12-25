import { randomUUID } from "node:crypto";
import { expect, test as base } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, planReadHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";

const test = base.extend<{ realHost: Awaited<ReturnType<typeof seedRealPlanHost>> }>({
  realHost: async ({ page }, provide) => {
    const host = await seedRealPlanHost(page);
    try {
      await completeRealPlanHostOnboarding(page);
      await provide(host);
    } finally {
      await host.cleanup();
    }
  },
});

const stops = [
  { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
  { venueId: "venue-1f5ygjb", venueName: "The Bohemia" },
  { venueId: "venue-3h52h", venueName: "The Elephant Inn" },
];

for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
  test.describe(`V1 night extras at ${viewport.width}px`, () => {
    test.use({ viewport });
    test("host settings, guest reveals, table finding and stranger refusal", { tag: "@disposable-plan-auth" }, async ({ page, browser, realHost, ownClientIp }, testInfo) => {
      const created = await page.request.post("/api/plans", {
        headers: { authorization: `Bearer ${realHost.accessToken}`, "idempotency-key": randomUUID(), "x-real-ip": ownClientIp },
        data: { title: "A night with surprises", creatorName: "Host", startTime: new Date(Date.now() + 3_600_000).toISOString(), stops },
      });
      expect(created.status()).toBe(201);
      const host = await created.json();
      const id: string = host.plan.plan.id;
      const arrival = await page.request.post(`/api/plans/${id}/actions`, {
        headers: { "idempotency-key": randomUUID(), authorization: `Bearer ${host.memberToken}`, "x-real-ip": ownClientIp },
        data: {
          type: "arrived",
          stopPosition: 0,
          expectedRouteRevision: host.plan.plan.routeRevision,
          venueId: host.plan.stops.find((stop: { position: number }) => stop.position === 0).venueId,
        },
      });
      expect(arrival.ok()).toBe(true);
      await page.addInitScript(() => {
        localStorage.setItem("pubmax-tour-v1-done", "1");
        localStorage.setItem("pubmax_onboarding_dismissed", "1");
        sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      });
      await page.goto(`/plan/${id}`);
      if (viewport.width < 768) {
        await page.getByRole("button", { name: "View full plan", exact: true }).click();
      }
      await page.getByRole("button", { name: "Turn on mystery envelopes" }).click();
      await expect(page.getByRole("button", { name: "Open stop 2", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Open stop 2", exact: true }).click();
      await expect(page.getByRole("button", { name: "Open stop 2", exact: true })).toHaveCount(0);
      const beacon = page.getByRole("region", { name: "Find our table", exact: true });
      await beacon.getByLabel("Where to find you").fill("Upstairs, beside the window");
      await beacon.getByRole("button", { name: "Set table sign", exact: true }).click();
      await beacon.getByRole("button", { name: "Show table sign full screen" }).click();
      await expect(page.getByRole("dialog", { name: "Star at Arnos Arms" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Star at Arnos Arms" })).toHaveCount(0);
      await expect(beacon.getByRole("button", { name: "Show table sign full screen" })).toBeFocused();
      await testInfo.attach("host-plan", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

      const canonical = await (await page.request.get(`/api/plans/${id}`, { headers: planReadHeaders(realHost.accessToken) })).json();
      const base = new URL(page.url()).origin;
      const guestContext = await browser.newContext({ viewport, baseURL: base, extraHTTPHeaders: { "x-real-ip": ownClientIp } });
      try {
        const guestPage = await guestContext.newPage();
        const guest = await seedRealPlanHost(guestPage);
        try {
          await completeRealPlanHostOnboarding(guestPage);
          const joined = await guestContext.request.post(`${base}/api/plans/${id}/join`, {
            headers: { authorization: `Bearer ${guest.accessToken}`, "idempotency-key": randomUUID() }, data: { name: "Guest", inviteToken: canonical.inviteToken },
          });
          expect(joined.status()).toBe(200);
          const guestSession = await guestContext.request.get(`${base}/api/plans/${id}/session`, { headers: planReadHeaders(guest.accessToken) });
          expect(await guestSession.json()).toMatchObject({ active: true, role: "guest" });
          await guestPage.goto(`${base}/plan/${id}`);
          if (viewport.width < 768) {
            await guestPage.getByRole("button", { name: "View full plan", exact: true }).click();
          }
          await expect(guestPage.getByRole("button", { name: "Open stop 2", exact: true })).toBeVisible();
          await expect(guestPage.getByRole("button", { name: "Turn off mystery envelopes" })).toHaveCount(0);
          await expect(guestPage.getByRole("region", { name: "Find our table", exact: true }).getByText("Upstairs, beside the window", { exact: true })).toBeVisible();
          await guestPage.getByRole("button", { name: "Show full route" }).click();
          await expect(guestPage.getByRole("button", { name: /^Open stop/ })).toHaveCount(0);
        } finally {
          await guest.cleanup();
        }
      } finally { await guestContext.close(); }

      const stranger = await browser.newContext();
      try {
        const base = new URL(page.url()).origin;
        expect((await stranger.request.get(`${base}/api/plans/${id}/beacon`)).status()).toBe(404);
        expect((await stranger.request.get(`${base}/api/plans/${id}/presentation`)).status()).toBe(403);
      } finally { await stranger.close(); }
      const after = await (await page.request.get(`/api/plans/${id}`, { headers: planReadHeaders(realHost.accessToken) })).json();
      expect(after.plan.routeRevision).toBe(canonical.plan.routeRevision);
      expect(after.actions).toEqual(canonical.actions);
    });
  });
}
