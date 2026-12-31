import { randomUUID } from "node:crypto";

import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/ownClientIp";
import {
  completeRealPlanHostOnboarding,
  planReadHeaders,
  seedRealPlanHost,
} from "./helpers/realPlanAuth";

// The delayed-capability reveal, with a genuine local account. Only the owned
// disposable Plan runner selects this file.

const REVEAL_BUDGET_MS = 30_000;

/**
 * A returning visitor: no consent bar, no tour, no onboarding, no identity
 * nudge over the page. These contexts are made with browser.newContext(), which
 * inherits none of the project's storageState, so a fresh browser would answer
 * the consent bar over the join control instead of the journey.
 */
const SETTLED_VISITOR = () => {
  window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  window.localStorage.setItem("pubmax-tour-v1-done", "1");
  window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
  window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  window.localStorage.setItem(
    "pubmax:identityNudge:dismissedAt:v1",
    String(Date.now()),
  );
};

type SeededPlan = { planId: string; inviteToken: string; venueNames: string[] };

/** Create a real Plan through the API. The request context keeps the host's
 *  HttpOnly member cookie, exactly as the creating tab does. */
async function seedPlan(
  page: Page,
  accessToken: string,
  ownClientIp: string,
): Promise<SeededPlan> {
  const request = page.context().request;
  const venues = (
    (await (await request.get("/data/venues_slim.json")).json()) as {
      rows: Array<{ id: string; name: string }>;
    }
  ).rows
    .filter((venue) => !isNonPublicVenueName(venue.name))
    .slice(0, 3);
  expect(venues.length).toBe(3);

  const created = await request.post("/api/plans", {
    headers: {
      "idempotency-key": randomUUID(),
      authorization: `Bearer ${accessToken}`,
      "x-real-ip": ownClientIp,
    },
    data: {
      title: "Join reveal spec crawl",
      startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      creatorName: "Karan",
      stops: venues.map((venue) => ({
        venueId: venue.id,
        venueName: venue.name,
      })),
    },
  });
  expect(created.status()).toBe(201);
  const planId: string = (await created.json()).plan.plan.id;

  const state = (await (await request.get(`/api/plans/${planId}`, { headers: planReadHeaders(accessToken) })).json()) as {
    inviteToken?: string | null;
  };
  expect(state.inviteToken).toBeTruthy();

  return {
    planId,
    inviteToken: state.inviteToken as string,
    venueNames: venues.map((venue) => venue.name),
  };
}

function documentNavigations(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (
      request.isNavigationRequest() &&
      request.resourceType() === "document" &&
      request.frame() === page.mainFrame()
    )
      count += 1;
  });
  return () => count;
}

test("M01: a capability that lands after the first read still reveals the route", async ({
  page,
  ownClientIp,
}) => {
  const host = await seedRealPlanHost(page);
  try {
    await completeRealPlanHostOnboarding(page);
    const { planId, venueNames } = await seedPlan(
      page,
      host.accessToken,
      ownClientIp,
    );
    const cookie = (await page.context().cookies()).find(
      (row) => row.name === `pubmax_plan_member_${planId}`,
    );
    expect(cookie, "creation sets the genuine host member cookie").toBeTruthy();
    expect(
      (await page.context().cookies()).some(
        (row) => row.name === "pubmax_session_read",
      ),
      "the host owns a genuine account read credential",
    ).toBe(true);
    await page.context().clearCookies({ name: `pubmax_plan_member_${planId}` });
    await page.addInitScript(SETTLED_VISITOR);
    let sessionReadsRefused = true;
    await page.route(`**/api/plans/${planId}/session`, async (route) => {
      if (route.request().method() === "GET" && sessionReadsRefused) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Plan data is temporarily unavailable.",
          }),
        });
        return;
      }
      await route.fallback();
    });
    const navigations = documentNavigations(page);
    // Read in the route: the page can cancel this read once its account settles,
    // and the browser then drops the body.
    const firstRead = Promise.withResolvers<{ status: number; body: unknown }>();
    await page.route(
      (url) => url.pathname === `/api/plans/${planId}`,
      async (route) => {
        const response = await route.fetch();
        firstRead.resolve({ status: response.status(), body: await response.json() });
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.goto(`/plan/${planId}`);
    expect(await firstRead.promise, "the first read is the privacy-safe preview").toMatchObject({
      status: 200, body: { visibility: "preview", stopCount: venueNames.length },
    });
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible({ timeout: REVEAL_BUDGET_MS });
    const preview = page.getByRole("region", { name: /is planning a night out$/ });
    await expect(preview).toBeVisible();
    await expect(page.getByRole("button", { name: "Join", exact: true })).toHaveCount(0);
    await expect(page.getByText("Only friends on the plan can see the route.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask for a new link" })).toHaveCount(0);
    for (const name of venueNames)
      await expect(page.locator("body")).not.toContainText(name);

    // Deliver the real cookie after the mounted surface consumed its preview.
    await page.context().addCookies([cookie!]);
    sessionReadsRefused = false;
    const restored = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === `/api/plans/${planId}/session`,
    );
    await retry.click();
    expect(await (await restored).json()).toMatchObject({
      active: true,
      role: "host",
    });
    for (const name of venueNames) {
      await expect(page.locator("body")).toContainText(name, {
        timeout: REVEAL_BUDGET_MS,
      });
    }
    await expect(preview).toHaveCount(0);
    expect(
      navigations(),
      "late capability reveals the route on the mounted page",
    ).toBe(1);
  } finally {
    await host.cleanup();
  }
});
