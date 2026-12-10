import { randomUUID } from "node:crypto";

import { type APIRequestContext, type Page } from "@playwright/test";
import { expect, test as base } from "./helpers/ownClientIp";

import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";

const test = base.extend<{ planHost: Awaited<ReturnType<typeof seedRealPlanHost>> }>({
  planHost: async ({ page }, provide) => {
    const host = await seedRealPlanHost(page);
    try {
      await completeRealPlanHostOnboarding(page);
      await provide(host);
    } finally {
      await host.cleanup();
    }
  },
});

type Stop = { venueId: string; venueName: string };

// Listed venues, so the server's route canonicaliser accepts every write.
const ARNOS: Stop = { venueId: "venue-xjf3n0", venueName: "Arnos Arms" };
const BOHEMIA: Stop = { venueId: "venue-1f5ygjb", venueName: "The Bohemia" };
const ELEPHANT: Stop = { venueId: "venue-3h52h", venueName: "The Elephant Inn" };
const FINCHLEY: Stop = { venueId: "venue-lrz4u2", venueName: "Finchley United Services Club Ltd" };
const GEORGE: Stop = { venueId: "venue-1eycmcw", venueName: "George" };
const HAZINE: Stop = { venueId: "venue-a9nk2t", venueName: "Hazine" };

const STORED = [ARNOS, BOHEMIA, ELEPHANT];

// What the deterministic generator answers for this plan's context: the same
// three pubs, stops 2 and 3 the other way round, each with one backup. Before
// the fix this answer BECAME the draft, so the editor re-sequenced the stored
// route and the next save wrote over a pub the host had already saved.
const GENERATED = {
  stops: [
    { ...ARNOS, alternatives: [FINCHLEY] },
    { ...ELEPHANT, alternatives: [HAZINE] },
    { ...BOHEMIA, alternatives: [GEORGE] },
  ],
  alternatives: [],
};

const PENDING_KEY_PREFIX = "pubmaxx:plan-pending-route:v1:";

// The context request skips the page route that adds the test's own client
// address, so the limited calls send it here.
async function createPlan(api: APIRequestContext, ownClientIp: string, accessToken: string): Promise<{ planId: string; memberToken: string }> {
  const created = await api.post("/api/plans", {
    headers: { authorization: `Bearer ${accessToken}`, "idempotency-key": randomUUID(), "x-real-ip": ownClientIp },
    data: {
      title: "Route editor integrity",
      startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      creatorName: "Host",
      stops: STORED,
    },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { memberToken: string; plan: { plan: { id: string } } };
  const planId = body.plan.plan.id;
  const ready = await api.patch(`/api/plans/${planId}`, {
    headers: { "x-real-ip": ownClientIp },
    data: {
      memberToken: body.memberToken,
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
  const session = await api.get(`/api/plans/${planId}/session`);
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ active: true, role: "host" });
  return { planId, memberToken: body.memberToken };
}

async function storedStops(api: APIRequestContext, planId: string): Promise<{ names: string[]; revision: number }> {
  const response = await api.get(`/api/plans/${planId}`);
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { stops: Array<{ venueName: string; position: number }>; plan: { routeRevision: number } };
  return {
    names: body.stops.slice().sort((a, b) => a.position - b.position).map((stop) => stop.venueName),
    revision: body.plan.routeRevision,
  };
}

async function preparePage(page: Page): Promise<void> {
  await page.route("**/api/plans/generate", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GENERATED) });
  });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

const editorStops = (page: Page) => page.locator(".planSummary__editStops strong");
const routeRegion = (page: Page) => page.getByRole("region", { name: "The route" });
// The editor's own line, apart from the Round starter's and the crew
// panel's live regions and Next's route announcer.
const editorLines = (page: Page) => routeRegion(page).locator(".planSummary__status");
const statusLine = (page: Page) => editorLines(page).and(page.locator("[role='status']"));
const alertLine = (page: Page) => editorLines(page).and(page.locator("[role='alert']"));

async function openEditor(page: Page, suggest = true): Promise<void> {
  // The member view remounts when the account resolves, so open the editor after it.
  // A phone shows the You face and hides the account button, so wait for You.
  await expect(page.getByRole("link", { name: "You" }).first().or(
    page.getByRole("button", { name: /Account options for/ }),
  )).toBeVisible();
  const fullPlan = page.getByRole("dialog", { name: "Night mode" })
    .getByRole("button", { name: "View full plan", exact: true });
  const edit = page.getByRole("button", { name: "Edit route" });
  const preview = page.getByRole("heading", { name: "Route preview" });
  // A tap that lands before React attaches is dropped, so retry the tap
  // itself until the editor answers. A slow answer to a tap that landed
  // leaves no Edit route button, so a retry stops once the editor is open.
  await expect(async () => {
    if (await preview.isVisible()) return;
    if (await fullPlan.isVisible()) await fullPlan.click({ timeout: 1_000 });
    await edit.click({ timeout: 1_000 });
    await expect(preview).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Edit route" })).toHaveCount(0);
  if (suggest) await page.getByRole("button", { name: "Suggest swaps", exact: true }).click();
}

async function pendingDraft(page: Page, planId: string): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), `${PENDING_KEY_PREFIX}${planId}`);
}

test("My crawls opens a saved crawl from the profile", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { planId } = await createPlan(page.context().request, ownClientIp, planHost.accessToken);
  await preparePage(page);
  await page.route((url) => url.pathname === "/api/plans", (route) => route.fulfill({
    json: {
      plans: [{ id: planId, title: "Route editor integrity", startTime: "2026-12-10T19:00:00Z" }],
      total: 1,
    },
  }));

  await page.goto("/u/you");
  await expect(page.getByRole("heading", { name: "My crawls", exact: true })).toBeVisible();
  const crawl = page.getByRole("list", { name: "My crawls" }).getByRole("link", { name: "Route editor integrity" });
  await expect(crawl).toBeVisible();
  await crawl.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("after-profile.png") });
  await expect(async () => {
    if (!page.url().endsWith(`/plan/${planId}`)) await crawl.click({ timeout: 1_000 });
    await expect(page).toHaveURL(new RegExp(`/plan/${planId}$`), { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(routeRegion(page)).toBeVisible();
});

test("a host can save hand-picked stops in a saved crawl", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = page.context().request;
  const { planId } = await createPlan(api, ownClientIp, planHost.accessToken);
  await preparePage(page);
  await page.goto(`/plan/${planId}`);
  await openEditor(page, false);
  await page.getByRole("button", { name: "Remove The Bohemia", exact: true }).click();
  await page.getByRole("button", { name: "Swap The Elephant Inn", exact: true }).click();
  await page.getByRole("searchbox", { name: "Find a replacement pub" }).fill("The Oxford Arms");
  await page.getByRole("button", { name: "Swap to The Oxford Arms", exact: true }).click();
  await page.getByRole("searchbox", { name: "Find a pub" }).fill("The Black Heart");
  await page.getByRole("button", { name: "Add The Black Heart", exact: true }).click();
  await page.getByRole("link", { name: "The Black Heart", exact: true }).press("Alt+ArrowUp");
  await page.screenshot({ path: testInfo.outputPath("after-saved-editor.png"), fullPage: true });
  await page.getByRole("button", { name: "Save route changes", exact: true }).click();
  await expect(statusLine(page)).toContainText("Route saved.");
  expect((await storedStops(api, planId)).names).toEqual(["Arnos Arms", "The Black Heart", "The Oxford Arms"]);
});

test("the editor opens on the stored route, a save clears the draft, and a second save never loses a stop", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }) => {
  const api = page.context().request;
  const { planId } = await createPlan(api, ownClientIp, planHost.accessToken);
  await preparePage(page);
  await page.goto(`/plan/${planId}`);
  await expect(routeRegion(page)).toBeVisible();

  // D02: the editor opens on the STORED stops in their stored order, not on
  // the generator's re-sequenced answer.
  await openEditor(page);
  await expect(editorStops(page)).toHaveText(STORED.map((stop) => stop.venueName));

  await page.getByRole("button", { name: `Swap stop 3, currently ${ELEPHANT.venueName}` }).click();
  await expect(editorStops(page)).toHaveText([ARNOS.venueName, BOHEMIA.venueName, GEORGE.venueName]);
  expect(await pendingDraft(page, planId)).not.toBeNull();

  await page.getByRole("button", { name: "Save route changes" }).click();
  await expect(statusLine(page)).toHaveText("Route saved. The new order is the plan's route now.");
  await expect(alertLine(page)).toHaveCount(0);
  expect(await pendingDraft(page, planId)).toBeNull();
  expect((await storedStops(api, planId)).names).toEqual([ARNOS.venueName, BOHEMIA.venueName, GEORGE.venueName]);

  // Reload: the saved stops, no editor, no recovered draft.
  await page.reload();
  await expect(routeRegion(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Route preview" })).toHaveCount(0);
  for (const name of [ARNOS.venueName, BOHEMIA.venueName, GEORGE.venueName]) {
    await expect(routeRegion(page).getByText(name, { exact: true })).toBeVisible();
  }

  // Edit again: the editor shows the SAVED stops, and a second save keeps them.
  await openEditor(page);
  await expect(editorStops(page)).toHaveText([ARNOS.venueName, BOHEMIA.venueName, GEORGE.venueName]);
  // Stop 2's first backup is the generator's own pick for that position,
  // which is no longer in the route once George holds stop 3.
  await page.getByRole("button", { name: `Swap stop 2, currently ${BOHEMIA.venueName}` }).click();
  await expect(editorStops(page)).toHaveText([ARNOS.venueName, ELEPHANT.venueName, GEORGE.venueName]);
  await page.getByRole("button", { name: "Save route changes" }).click();
  await expect(statusLine(page)).toHaveText("Route saved. The new order is the plan's route now.");

  // George, saved a moment ago, survives the second save.
  const final = await storedStops(api, planId);
  expect(final.names).toEqual([ARNOS.venueName, ELEPHANT.venueName, GEORGE.venueName]);
  expect(final.revision).toBe(3);
});

test("a draft older than the stored route never opens the editor and is cleared", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }) => {
  const api = page.context().request;
  const { planId, memberToken } = await createPlan(api, ownClientIp, planHost.accessToken);
  // Another tab moves the route to revision 2.
  const moved = await api.patch(`/api/plans/${planId}`, {
    headers: { "x-real-ip": ownClientIp },
    data: { memberToken, stops: [ARNOS, BOHEMIA, GEORGE], expectedRouteRevision: 1 },
  });
  expect(moved.ok()).toBeTruthy();

  await preparePage(page);
  await page.addInitScript(
    ({ key, draft }) => {
      window.localStorage.setItem(key, draft);
    },
    {
      key: `${PENDING_KEY_PREFIX}${planId}`,
      draft: JSON.stringify({
        version: 1,
        savedAt: new Date().toISOString(),
        expectedRouteRevision: 1,
        stops: [ARNOS, HAZINE, ELEPHANT].map((stop, position) => ({ ...stop, position, alternatives: [] })),
        groundingProof: null,
        operationKey: null,
      }),
    },
  );
  await page.goto(`/plan/${planId}`);
  await expect(routeRegion(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit route" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Route preview" })).toHaveCount(0);
  await expect(routeRegion(page).getByText(GEORGE.venueName, { exact: true })).toBeVisible();
  await expect(routeRegion(page).getByText(HAZINE.venueName, { exact: true })).toHaveCount(0);
  await expect.poll(() => pendingDraft(page, planId)).toBeNull();
});

test("a stale save re-seeds the editor from the stored route and prints one line", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }) => {
  const api = page.context().request;
  const { planId, memberToken } = await createPlan(api, ownClientIp, planHost.accessToken);
  await preparePage(page);
  await page.goto(`/plan/${planId}`);
  await expect(routeRegion(page)).toBeVisible();
  await openEditor(page);
  // By index, not by name: this case is about the stale save, so it must
  // reach Save whatever the editor opened on.
  await page.locator(".planSummary__swap").nth(2).click();

  // Another tab saves first.
  const moved = await api.patch(`/api/plans/${planId}`, {
    headers: { "x-real-ip": ownClientIp },
    data: { memberToken, stops: [ARNOS, BOHEMIA, HAZINE], expectedRouteRevision: 1 },
  });
  expect(moved.ok()).toBeTruthy();

  await page.getByRole("button", { name: "Save route changes" }).click();
  await expect(alertLine(page)).toHaveText(
    "This route changed in another tab. Nothing was saved. The latest route is shown below.",
  );
  await expect(statusLine(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Route preview" })).toHaveCount(0);
  await expect(routeRegion(page).getByText(HAZINE.venueName, { exact: true })).toBeVisible();
  await expect(routeRegion(page).getByText(GEORGE.venueName, { exact: true })).toHaveCount(0);
  expect(await pendingDraft(page, planId)).toBeNull();
  expect((await storedStops(api, planId)).names).toEqual([ARNOS.venueName, BOHEMIA.venueName, HAZINE.venueName]);

  // The editor now opens on the route the other tab saved.
  await openEditor(page);
  await expect(editorStops(page)).toHaveText([ARNOS.venueName, BOHEMIA.venueName, HAZINE.venueName]);
});

test("a triple-clicked Save sends one PATCH and leaves one line on screen", { tag: "@disposable-plan-auth" }, async ({ page, ownClientIp, planHost }) => {
  const api = page.context().request;
  const { planId } = await createPlan(api, ownClientIp, planHost.accessToken);
  await preparePage(page);
  const patches: string[] = [];
  let releasePatch!: () => void;
  const patchGate = new Promise<void>((resolve) => { releasePatch = resolve; });
  let markPatchHeld!: () => void;
  const patchHeld = new Promise<void>((resolve) => { markPatchHeld = resolve; });
  await page.route(`**/api/plans/${planId}`, async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.fallback();
      return;
    }
    patches.push(route.request().postData() ?? "");
    markPatchHeld();
    await patchGate;
    await route.fallback();
  });
  await page.goto(`/plan/${planId}`);
  await expect(routeRegion(page)).toBeVisible();
  await openEditor(page);
  await page.locator(".planSummary__swap").nth(2).click();

  const save = page.getByRole("button", { name: "Save route changes" });
  // Three taps inside ONE task: React commits the `saving` flag in a
  // microtask after the event, so a burst of taps that lands before it (a
  // busy phone main thread, or a script) all ran the handler with the flag
  // still false. Playwright's own clickCount dispatches three separate
  // events with a microtask checkpoint between them, which the rendered
  // disabled attribute already survives, so it is not the reproduction.
  try {
    await save.evaluate((button) => {
      const control = button as HTMLButtonElement;
      control.click();
      control.click();
      control.click();
    });
    await patchHeld;
    await expect(routeRegion(page).getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
    expect(patches).toHaveLength(1);
  } finally {
    releasePatch();
  }
  await expect(statusLine(page)).toHaveText("Route saved. The new order is the plan's route now.");
  await expect(alertLine(page)).toHaveCount(0);
  await expect(editorLines(page)).toHaveCount(1);
  expect(patches).toHaveLength(1);
  expect((await storedStops(api, planId)).revision).toBe(2);
});
