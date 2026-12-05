import { randomUUID } from "node:crypto";

import { installAuthDoubles } from "./helpers/authDoubles";
import { expect, test } from "./helpers/ownClientIp";
import { slimListedPrice } from "./helpers/slimListedPrice";

const SHAKESPEARES_HEAD = slimListedPrice("venue-e1srzr");
const GOLDEN_LION = slimListedPrice("venue-15i2wst");
const [LOWEST, HIGHEST] = [SHAKESPEARES_HEAD, GOLDEN_LION].sort((left, right) => left.priceGbp - right.priceGbp);
const SPEND_LABEL = LOWEST.priceGbp === HIGHEST.priceGbp
  ? `${LOWEST.priceLabel} per pint`
  : `${LOWEST.priceLabel}–${HIGHEST.priceLabel} per pint`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

for (const width of [390, 1440]) {
  test(`invite pint prices keep their unit without source text at ${width}px`, async ({ page, request }) => {
    const created = await request.post("/api/plans", { headers: { "idempotency-key": randomUUID() }, data: {
      title: "Local invite price proof", creatorName: "Local host",
      startTime: new Date(Date.now() + 3 * 3600_000).toISOString(),
      stops: [{ venueId: "venue-e1srzr", venueName: "Shakespeares Head (Soho)" }, { venueId: "venue-15i2wst", venueName: "Golden Lion (Soho)" }],
    } });
    expect(created.status()).toBe(201);
    const id = (await created.json()).plan.plan.id;
    const state = await (await request.get(`/api/plans/${id}`)).json();
    expect(state.inviteToken).toBeTruthy();
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/invite/${state.inviteToken}`);
    await expect(page.locator(".invite__spend")).toHaveText(SPEND_LABEL);
    const stop = page.locator(".invite__stop").filter({ hasText: "Shakespeares Head" });
    await expect(stop).not.toContainText(`Listed by ${SHAKESPEARES_HEAD.source}`);
    await expect(stop.getByRole("link", { name: "Pint Prices", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

// A guest who joined by name on the plan, then signs in, holds a member cookie
// that is not the account's reply. The server refuses that pairing with 403
// PLAN_INVITE_RSVP_FORBIDDEN (__tests__/planInviteRsvpModerationRoute.test.ts).
// The keyless server cannot verify the account, so the refusal is answered in
// the page, and this proves the way back to the plan.
test("a guest who joined on the plan can return there from an RSVP ownership refusal", async ({ page, request }) => {
  test.setTimeout(60_000);
  const created = await request.post("/api/plans", { headers: { "idempotency-key": randomUUID() }, data: {
    title: "Local existing crew proof", creatorName: "Local host",
    startTime: new Date(Date.now() + 3 * 3600_000).toISOString(),
    stops: [{ venueId: "venue-e1srzr", venueName: "Shakespeares Head (Soho)" }],
  } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).plan.plan.id;
  const { inviteToken } = await (await request.get(`/api/plans/${id}`)).json();
  await page.setViewportSize({ width: 390, height: 900 });
  const auth = await installAuthDoubles(page);
  await page.route(`**/api/plans/${id}/invite-rsvp`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 403,
      json: { error: "Change your crew status on the plan.", code: "PLAN_INVITE_RSVP_FORBIDDEN" },
    });
  });
  await page.goto(`/plan/${id}#invite=${inviteToken}`);
  await page.getByRole("textbox", { name: "Your name is enough.", exact: true }).fill("Local guest");
  await page.getByRole("button", { name: "I’m in", exact: true }).click();
  await expect(page.locator(".planCrew")).toContainText("Local guest");
  await auth.signedInAs("A");
  await page.goto(`/invite/${inviteToken}`);
  await expect(page.getByText("Replying as @karan", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await expect(page.getByRole("button", { name: "Maybe", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "RSVP", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Change your crew status on the plan." })).toBeVisible();
  const recovery = page.getByRole("link", { name: "Open the plan", exact: true });
  await expect(recovery).toHaveAttribute("href", `/plan/${id}`);
  await recovery.click();
  await expect(page.getByRole("group", { name: "Update your status", exact: true })).toBeVisible();
});
