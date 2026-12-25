import type { Request } from "@playwright/test";
import { test, expect } from "./helpers/ownClientIp";

import { ACCOUNTS, signInForPlanner } from "./helpers/authDoubles";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";
import { pinLondonEvening } from "./helpers/planFirstPint";

// Captain decision, 3 Nov 2026: Plan keeps the Pub Pal's drafted pubs. "Open
// in Plan" used to carry only the ask, so Plan answered it with pubs of its
// own and the crawl the Pal drafted vanished between two screens.
//
// The Pal's answer is stubbed to the draft the keyless Pal gives for this ask
// (three walkable Clapham pubs, lib/palPlanDraft.ts). Everything after the tap
// is the real product: the session draft, the anchored generator on the
// production build, and the route the reader is shown.

const ASK = "Plan a crawl in Clapham for 4, not pricey";
const DRAFT = [
  { venueId: "venue-ywzy0i", name: "The Phoenix" },
  { venueId: "venue-l5qye7", name: "The Bread & Roses" },
  { venueId: "venue-e7wfn7", name: "The Coach & Horses" },
];

// Plan opens for an account with a handle.
test.beforeEach(async ({ page }, info) => {
  if (!info.tags.includes("@disposable-plan-auth")) await signInForPlanner(page);
});

type DraftStop = { venueId: string; name: string };

async function stubPalDraft(page: import("@playwright/test").Page, draft: readonly DraftStop[]) {
  await page.route("**/api/pub-pal/chat", async (route) => {
    const body = {
      answer: `Proposed draft: ${draft.map((stop) => stop.name).join(" → ")}. Open in Plan to keep these pubs. Plan checks every stop, and nothing is saved until you do.`,
      cards: draft.map((stop, index) => ({
        key: stop.venueId,
        venueId: stop.venueId,
        title: stop.name,
        place: "Clapham",
        note: `Stop ${index + 1}: Listed pick`,
        provenance: { label: "On record", kind: "directory" },
      })),
      proposals: [{
        id: `plan:${draft.map((stop) => stop.venueId).join("-")}`,
        kind: "draft_plan",
        label: "Open in Plan",
        query: ASK,
        stopIds: draft.map((stop) => stop.venueId),
        stopNames: draft.map((stop) => stop.name),
      }],
      sources: [],
      status: "ready",
      toolsUsed: ["propose_plan"],
      conversationId: "conv_e2ekeepdraft1",
    };
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson; charset=utf-8",
      body: `${JSON.stringify({ type: "final", body })}\n`,
    });
  });
}

async function openDraftInPlan(page: import("@playwright/test").Page): Promise<Request[]> {
  const generations: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/plans/generate") generations.push(request);
  });
  await page.goto("/pal/chat");
  await page.getByRole("textbox", { name: /Where, how many, what budget/i }).fill(ASK);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const open = page.getByRole("link", { name: "Open in Plan" });
  await expect(open).toBeVisible();
  await open.click();
  await expect(page).toHaveURL(/\/plan\?/);
  return generations;
}

async function expectPalDraft(page: import("@playwright/test").Page, handle: string) {
  await stubPalDraft(page, DRAFT);
  const generations = await openDraftInPlan(page);

  const stops = page.locator(".planStop__surface");
  await expect(stops).toHaveCount(3, { timeout: 30_000 });
  for (const [index, stop] of DRAFT.entries()) {
    await expect(stops.nth(index)).toContainText(stop.name);
  }
  await expect(page.locator("#plan-route-status")).toContainText(
    "Kept your Pub Pal's pubs: The Phoenix, The Bread & Roses and The Coach & Horses.",
  );

  // The first generation asked to keep the whole draft, and it was enough.
  expect(generations.length).toBeGreaterThanOrEqual(1);
  const first = generations[0]!.postDataJSON() as { anchor?: { venueIds?: string[]; source?: string }; context?: { stopCount?: number } };
  expect(first.anchor?.source).toBe("pal");
  expect(first.anchor?.venueIds).toEqual(DRAFT.map((stop) => stop.venueId));
  expect(first.context?.stopCount).toBe(3);

  await expect(page.getByText(`Shown on the invite as @${handle}`, { exact: true })).toBeVisible();
}

test("Open in Plan keeps the pubs the Pal drafted, and says so", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pinLondonEvening(page);
  await expectPalDraft(page, ACCOUNTS.A.handle);
});

test("a signed-in host locks in the Pal's pubs", { tag: "@disposable-plan-auth" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const host = await seedRealPlanHost(page);
  try {
    const handle = await completeRealPlanHostOnboarding(page);
    await expectPalDraft(page, handle);
    await page.getByRole("button", { name: "Lock it in" }).first().click();
    await expect(page).toHaveURL(/\/plan\/[^/?#]+/);
    await expect(page.getByText(`First up: ${DRAFT[0]!.name}`)).toBeVisible();
  } finally {
    await host.cleanup();
  }
});

test("a draft Plan cannot walk says so, and never claims to have kept it", async ({ page }) => {
  // The Pal's old Clapham draft: The Phoenix is 2.8 km from the other two, so
  // Plan's walking rule refuses the whole crawl.
  await page.setViewportSize({ width: 390, height: 844 });
  await pinLondonEvening(page);
  await stubPalDraft(page, [
    { venueId: "venue-1fz0jhj", name: "The London and South Western" },
    { venueId: "venue-1ros0mx", name: "Junction (Clapham)" },
    { venueId: "venue-ywzy0i", name: "The Phoenix" },
  ]);
  const generations = await openDraftInPlan(page);
  const status = page.locator("#plan-route-status");
  await expect(status).toContainText(/Your Pub Pal's pubs could not (all make one|make a) route Plan can vouch for/, { timeout: 30_000 });
  await expect(status).not.toContainText("Kept your Pub Pal's pubs");
  const first = generations[0]!.postDataJSON() as { anchor?: { venueIds?: string[] } };
  expect(first.anchor?.venueIds).toEqual(["venue-1fz0jhj", "venue-1ros0mx", "venue-ywzy0i"]);
  expect(generations.length).toBeGreaterThanOrEqual(2);
});

const isGeneration = (request: Request) =>
  request.method() === "POST" && new URL(request.url()).pathname === "/api/plans/generate";
const draftIds = DRAFT.map((stop) => stop.venueId);
const temporaryFailure = {
  contentType: "application/json",
  body: JSON.stringify({ error: "Planning is temporarily unavailable." }),
};

for (const failure of [503, 429, "network"] as const) {
  test(`retrying a temporary generation failure keeps the Pal's drafted pubs after ${failure}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await pinLondonEvening(page);
    await stubPalDraft(page, DRAFT);
    let failed = false;
    await page.route("**/api/plans/generate", async (route) => {
      if (failed) return route.fallback();
      failed = true;
      if (failure === "network") return route.abort("failed");
      await route.fulfill({ status: failure, ...temporaryFailure });
    });
    const generations = await openDraftInPlan(page);
    await expect(page.locator("#plan-composer-error")).toBeVisible();
    await expect(page.locator("#plan-concierge-query")).toHaveValue(ASK);
    const first = generations[0]!.postDataJSON() as { anchor?: { venueIds?: string[] } };
    expect(first.anchor?.venueIds).toEqual(draftIds);

    const retried = page.waitForRequest(isGeneration);
    await page.getByRole("button", { name: "Make a plan", exact: true }).click();
    const retry = (await retried).postDataJSON() as { anchor?: { venueIds?: string[] } };
    expect(retry.anchor?.venueIds).toEqual(draftIds);
    for (const stop of DRAFT) {
      await expect(page.locator(".planStop__surface").filter({ hasText: stop.name })).toBeVisible();
    }
  });
}
