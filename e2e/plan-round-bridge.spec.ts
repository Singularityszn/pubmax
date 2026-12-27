import { randomUUID } from "node:crypto";

import { expect, test } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, planWriteHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";
import { expectHydrated } from "./helpers/streamedPage";

type PlanCreateResponse = {
  memberToken: string;
  plan: {
    plan: { id: string; startTime: string };
  };
};

test("an active Plan starts a Round with its ordered stops", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp }) => {
  const host = await seedRealPlanHost(page);
  try {
    const handle = await completeRealPlanHostOnboarding(page);
    const stops = [
      { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
      { venueId: "venue-1f5ygjb", venueName: "The Bohemia" },
      { venueId: "venue-3h52h", venueName: "The Elephant Inn" },
    ];
    const discardedStops = stops.slice().reverse();
    const startTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const api = page.context().request;
    const created = await api.post("/api/plans", {
      headers: { authorization: `Bearer ${host.accessToken}`, "idempotency-key": randomUUID(), "x-real-ip": ownClientIp },
      data: {
        title: "Active Plan bridge",
        startTime,
        creatorName: "Bridge host",
        stops,
      },
    });
    expect(created.status()).toBe(201);
    const body = (await created.json()) as PlanCreateResponse;
    const planId = body.plan.plan.id;

    const ready = await api.patch(`/api/plans/${planId}`, {
      headers: planWriteHeaders(host.accessToken, body.memberToken, ownClientIp),
      data: {
        status: "ready",
        context: {
          nightArea: "clapham",
          daypart: "evening",
          partyType: "friends",
          groupSize: 3,
          budget: "value",
        },
      },
    });
    expect(ready.ok()).toBeTruthy();
    const active = await api.patch(`/api/plans/${planId}`, {
      headers: planWriteHeaders(host.accessToken, body.memberToken, ownClientIp),
      data: { status: "active" },
    });
    expect(active.ok()).toBeTruthy();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/plans/generate", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stops: discardedStops, alternatives: [] }),
      });
    });
    await page.addInitScript(
      ({ id, startsAt }) => {
        window.localStorage.setItem("pubmax-tour-v1-done", "1");
        window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
        window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
        window.localStorage.setItem(
          "pubmax_active_plan",
          JSON.stringify({ version: 1, id, startTime: startsAt, stopIndex: 0 }),
        );
      },
      { id: planId, startsAt: startTime },
    );

    await page.goto(`/plan/${planId}`);
    const nightMode = page.getByRole("dialog", { name: "Night mode" });
    await expect(nightMode).toBeVisible();
    await nightMode.getByRole("button", { name: "View full plan" }).click();

    const route = page.getByRole("region", { name: "The route" });
    await expect(route).toBeVisible();
    await expect(page.locator(".planRoute__stopsTrack .planSummary__stops > li")).toHaveCount(stops.length);
    await expect(page.locator(".planCollab")).toBeVisible();
    for (const stop of stops) {
      await expect(route.getByText(stop.venueName, { exact: true })).toBeVisible();
    }

    // The editor opens on the STORED stops in their stored order; the
    // generator's answer only supplies the backups (D02, 5 Sep 2026).
    await page.getByRole("button", { name: "Edit route" }).click();
    await expect(page.locator(".planSummary__editor .planStop__name")).toHaveText(
      stops.map((stop) => stop.venueName),
    );
    await page.getByRole("button", { name: "Close editor" }).click();

    const startRound = page.getByRole("button", { name: "Start the round", exact: true });
    await expect(startRound).toBeEnabled();
    await page.getByLabel("Your handle").fill(handle);
    await expectHydrated(startRound);
    const [round] = await Promise.all([
      page.waitForResponse((response) => response.request().method() === "POST"
        && new URL(response.url()).pathname === "/api/rounds"),
      startRound.click(),
    ]);
    expect(round.status()).toBe(201);
    const { code } = (await round.json()).round;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    await page.waitForURL(`/rounds/${code}`);

    await expect(
      page.getByRole("heading", { name: "Active Plan bridge", exact: true }),
    ).toBeVisible();
    const roundRoute = page.getByRole("region", { name: "The Round's route" });
    await expect(roundRoute).toBeVisible();
    await expect(roundRoute.locator(".roundStopBody > strong")).toHaveText(
      stops.map((stop, index) => stop.venueName + (index === stops.length - 1 ? "Now" : "")),
    );
    await expect(roundRoute.locator(".roundStopNowTag")).toHaveText("Now");
    await expect(roundRoute.locator(".roundStop").last()).toHaveClass(/roundStopNow/);
  } finally {
    await host.cleanup();
  }
});
