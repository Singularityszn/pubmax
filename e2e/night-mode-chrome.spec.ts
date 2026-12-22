import { expect, test, type Page } from "./helpers/routeTeardown";

import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { getLateFoodForArea } from "../lib/lateFood";
import lateFoodEvidence from "../public/data/late_food_evidence.json";

const CONSENT_KEY = "pubmaxx:analytics-consent:v1";

test.use({ storageState: { cookies: [], origins: [] } });

for (const width of [390, 1440]) {
  for (const ending of ["keep_going", "food", "get_home"] as const) {
  test(`Night ${ending} ending requires explicit confirmation at ${width}px`, async ({ page }, testInfo) => {
    const id = "11111111-1111-4111-8111-111111111111";
    // The evidence is valid only from when it was observed, so read it at that moment.
    const observedAt = Date.parse(lateFoodEvidence.areas.clapham.options[0]!.source.observedAt);
    // The night card says a food place is closed outside its hours, so the night
    // starts at 19:00 UTC on the day the hours were read, while the place is open.
    const nightAt = new Date(observedAt);
    nightAt.setUTCHours(19, 0, 0, 0);
    await page.clock.setFixedTime(nightAt);
    const startTime = nightAt.toISOString();
    const plan = { plan: { id, title: "Tonight", startTime, createdAt: startTime, routeRevision: 1, status: "active" }, stops: [{ venueId: "venue-1jbkio1", venueName: "The Landor", position: 1 }], context: { nightArea: "clapham" }, crew: [], actions: [] };
    const food = getLateFoodForArea("clapham", [], { now: observedAt })[0]!;
    await prepare(page, { width, height: 900 });
    // Vibes needs a claimed account. The consent card stays up, as prepare set it.
    await installAuthDoubles(page, { analyticsConsent: "pending" });
    await seedSignedIn(page, "A");
    await page.addInitScript(({ id, startTime, ownerId }) => {
      localStorage.setItem("pubmax_active_plan", JSON.stringify({ version: 1, id, ownerId, startTime, stopIndex: 0, role: "host" }));
      sessionStorage.setItem(`pubmaxx:night-mode-ending-ready:${id}`, "1");
    }, { id, startTime, ownerId: ACCOUNTS.A.id });
    const completions: unknown[] = [];
    await page.route(`**/api/plans/${id}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/complete") && route.request().method() === "POST") {
        completions.push(route.request().postDataJSON());
        await route.fulfill({ json: { ...plan, plan: { ...plan.plan, status: "completed" }, ending } });
      } else {
        await route.fulfill({ json: path.endsWith("/session") ? { active: true, role: "host", collaborationAuthorized: true } : { stops: [] } });
      }
    });
    await page.route(`**/api/plans/${id}`, (route) => route.fulfill({ json: plan }));
    await page.route("**/api/late-food**", (route) => route.fulfill({ json: { terminals: [food] } }));
    await page.route("**/data/venues_slim.json**", async (route) => {
      const response = await route.fetch();
      const payload = await response.json();
      const rows = (Array.isArray(payload) ? payload : payload.rows).filter((venue: { id: string }) =>
        ["venue-1jbkio1", "venue-12x0p9j"].includes(venue.id),
      );
      expect(rows).toHaveLength(2);
      await route.fulfill({ response, json: Array.isArray(payload) ? rows : { ...payload, rows } });
    });
    await page.goto("/tonight");
    const review = page.locator(`.nightCard .routeEndingCard__choice[data-ending="${ending}"]`);
    await expect(review).toBeVisible();
    expect(completions).toEqual([]);
    await review.click();
    const label = ending === "keep_going" ? "Confirm Keep going to The Stonhouse"
      : ending === "food" ? `Confirm food ending with ${food.name}` : "Confirm Get home ending";
    const confirm = page.getByRole("button", { name: label, exact: true });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(label);
    expect(completions).toEqual([]);
    await confirm.click();
    await expect(page.getByText("Night complete", { exact: false }).first()).toBeVisible();
    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({ ending, terminalVenueId: "venue-1jbkio1", expectedRouteRevision: 1, endingSelection: { kind: ending, ...(ending === "keep_going" ? { venueId: "venue-12x0p9j" } : ending === "food" ? { optionId: food.id } : {}) } });
    if (ending === "keep_going") await expect(page.getByRole("link", { name: "Open The Stonhouse on the map", exact: true })).toHaveAttribute("href", /sel=venue-12x0p9j/);
    await page.screenshot({ path: testInfo.outputPath(`night-ending-${ending}-${width}.png`) });
  });
  }
}

async function prepare(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((key) => {
    window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    // A first-run reader: the consent card is up.
    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
  }, CONSENT_KEY);
}
