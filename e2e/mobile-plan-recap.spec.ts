import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import { randomUUID } from "node:crypto";

import { expect, test } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, planWriteHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";
import { storeThemeChoice } from "./helpers/themeClock";

// The recap reads the full completed Plan with the host's real account and
// member cookie. It runs on the disposable production Plan auth lane.

test("completed Plan recap stays inside 320px viewport and explicit discard survives remount", async ({ page, ownClientIp }) => {
  await storeThemeChoice(page, "light");
  const host = await seedRealPlanHost(page);
  try {
    await completeRealPlanHostOnboarding(page);
    const request = page.request;
    const startTime = new Date().toISOString();
    const venueResponse = await request.get("/data/venues_slim.json");
    const venues = ((await venueResponse.json() as { rows: Array<{ id: string; name: string }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
    expect(venues).toHaveLength(3);
    const createdResponse = await request.post("/api/plans", {
      headers: { "idempotency-key": randomUUID(), authorization: `Bearer ${host.accessToken}`, "x-real-ip": ownClientIp },
      data: {
        title: "Thursday orbit",
        creatorName: "Mobile host",
        startTime,
        stops: venues.map((venue) => ({ venueId: venue.id, venueName: venue.name })),
      },
    });
    expect(createdResponse.status()).toBe(201);
    const created = await createdResponse.json() as { plan: { plan: { id: string } }; memberToken: string };
    const planId = created.plan.plan.id;
    // A Plan is completable only once somebody arrived somewhere: planStore's
    // completion path answers PLAN_ARRIVAL_REQUIRED with no qualifying `arrived`
    // action on a real route stop. This test drove straight to /complete and had
    // answered 400 ever since that rule landed.
    const arrivalResponse = await request.post(`/api/plans/${planId}/actions`, {
      headers: { ...planWriteHeaders(host.accessToken, created.memberToken, ownClientIp), "idempotency-key": randomUUID() },
      data: { type: "arrived", stopPosition: 2 },
    });
    expect(arrivalResponse.ok()).toBe(true);
    const completionResponse = await request.post(`/api/plans/${planId}/complete`, {
      headers: planWriteHeaders(host.accessToken, created.memberToken, ownClientIp),
      data: {
        expectedRouteRevision: 1,
        ending: "get_home",
        endingSelection: {
          kind: "get_home",
          optionId: "transport:nearest-station",
          evidenceSnapshot: { label: "Nearest station", confidence: "unknown" },
        },
      },
    });
    expect(completionResponse.ok()).toBe(true);

    await page.setViewportSize({ width: 320, height: 568 });
    await page.addInitScript(({ id, start, ownerId }) => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      // The Night Mode card rides the deferred shell, which holds its whole tree
      // for 30 s unless this documented E2E key releases it - longer than the
      // spec's own budget, so the pill this test taps was never drawn in time.
      window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
      window.localStorage.setItem("pubmax_active_plan", JSON.stringify({ id, startTime: start, stopIndex: 2, ownerId }));
    }, { id: planId, start: startTime, ownerId: host.userId });

    await page.goto("/tonight");
    await page.getByRole("dialog", { name: "Add a password?", exact: true }).getByRole("button", { name: "No thanks", exact: true }).click();
    await page.getByRole("button", { name: "Show tonight's plan" }).click();
    const sheet = page.getByRole("dialog", { name: "Tonight's plan" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Review recap" }).click();
    await expect(sheet.getByText("Your recap")).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(568);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    await sheet.getByRole("link", { name: "See the full recap" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Back to the plan" })).toBeVisible();
    await page.goBack();
    await page.getByRole("button", { name: "Show tonight's plan" }).click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show tonight's plan" })).toBeFocused();

    await page.getByRole("button", { name: "Show tonight's plan" }).click();
    await page.getByRole("dialog", { name: "Tonight's plan" }).getByRole("button", { name: "Discard recap" }).click();
    await page.goto("/tonight");
    await page.getByRole("button", { name: "Show tonight's plan" }).click();
    await expect(page.getByRole("button", { name: "Review recap" })).toHaveCount(0);
  } finally {
    await host.cleanup();
  }
});
