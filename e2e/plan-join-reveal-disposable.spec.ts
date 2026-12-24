import { randomUUID } from "node:crypto";

import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/ownClientIp";
import {
  completeRealPlanHostOnboarding,
  planReadHeaders,
  seedRealPlanHost,
  trackRealPlanSessionPersistence,
} from "./helpers/realPlanAuth";

// M01 and M02 retain the delayed-capability reveal checks with genuine local
// accounts. Only the owned disposable Plan runner selects this file.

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

test("M02: a guest who taps I'm in sees the route without reloading", async ({
  page: hostPage,
  browser,
  ownClientIp,
}, testInfo) => {
  const host = await seedRealPlanHost(hostPage);
  const guest = await browser.newContext({
    ...testInfo.project.use,
    extraHTTPHeaders: {
      ...testInfo.project.use.extraHTTPHeaders,
      "x-real-ip": ownClientIp,
    },
  });
  let guestAccount: Awaited<ReturnType<typeof seedRealPlanHost>> | undefined;
  let settleGuestSession: (() => Promise<void>) | undefined;
  try {
    await completeRealPlanHostOnboarding(hostPage);
    const { planId, inviteToken, venueNames } = await seedPlan(
      hostPage,
      host.accessToken,
      ownClientIp,
    );
    const page = await guest.newPage();
    await page.addInitScript(SETTLED_VISITOR);
    settleGuestSession = trackRealPlanSessionPersistence(page);
    guestAccount = await seedRealPlanHost(page);
    const handle = await completeRealPlanHostOnboarding(page);
    await settleGuestSession();
    const navigations = documentNavigations(page);
    await page.goto(`/plan/${planId}#invite=${inviteToken}`);

    await expect(
      page.getByRole("link", { name: "Join the crew to see the route" }),
    ).toBeVisible();
    for (const name of venueNames)
      await expect(page.locator("body")).not.toContainText(name);
    const joinButton = page.getByRole("button", {
      name: "I’m in",
      exact: true,
    });
    await expect(
      page.getByText(`Joining as @${handle}`, { exact: true }),
    ).toBeVisible();
    await expect(joinButton).toBeEnabled();
    const crewRow = page
      .getByRole("region", { name: "Who’s in", exact: true })
      .getByRole("listitem")
      .filter({ hasText: `@${handle}` });
    const [joined] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === `/api/plans/${planId}/join`,
      ),
      joinButton.click(),
    ]);
    expect(joined.status()).toBe(200);
    await expect(crewRow).toBeVisible({ timeout: REVEAL_BUDGET_MS });
    for (const name of venueNames) {
      await expect(page.locator("body")).toContainText(name, {
        timeout: REVEAL_BUDGET_MS,
      });
    }
    await expect(
      page.getByRole("link", { name: "Join the crew to see the route" }),
    ).toHaveCount(0);
    expect(
      navigations(),
      "joining reveals the route without a document navigation",
    ).toBe(1);
    const seat = await page.request.get(`/api/plans/${planId}/session`, { headers: planReadHeaders(guestAccount.accessToken) });
    expect(await seat.json()).toMatchObject({ active: true, role: "guest" });
  } finally {
    try {
      await settleGuestSession?.();
    } finally {
      try {
        await guest.close();
      } finally {
        try {
          await guestAccount?.cleanup();
        } finally {
          await host.cleanup();
        }
      }
    }
  }
});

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
    await expect(
      page.getByRole("link", { name: "Join the crew to see the route" }),
    ).toBeVisible();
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
    await expect(
      page.getByRole("link", { name: "Join the crew to see the route" }),
    ).toHaveCount(0);
    expect(
      navigations(),
      "late capability reveals the route on the mounted page",
    ).toBe(1);
  } finally {
    await host.cleanup();
  }
});
