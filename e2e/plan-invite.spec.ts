import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { pinLondonEvening, setFirstPintIn } from "./helpers/planFirstPint";

// Task: plan-invite-page. Proves the whole public invite feature end to end on
// the production build: a real Plan's member-only invite token (exposed via
// GET /api/plans/[id]'s member branch), the public /invite/[token] render, and
// a genuine handle-free RSVP write driven through the rendered UI - not a bare
// API call - so the client island and the server route are both proven live.

const PLAN_TITLE = "Karan invite spec crawl";
const HOST_NAME = "Karan";

test("public invite page accepts a handle-free RSVP and exports the Plan to calendar", async ({ request, page }) => {
  const venues = ((await (await request.get("/data/venues_slim.json")).json() as { rows: Array<{
    id: string;
    name: string;
    cheapestPrice: number | null;
  }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
  expect(venues.length).toBe(3);

  const startTime = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const created = await request.post("/api/plans", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title: PLAN_TITLE,
      startTime,
      creatorName: HOST_NAME,
      stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
    },
  });
  expect(created.ok()).toBe(true);
  const id: string = (await created.json()).plan.plan.id;

  // The creating request context keeps the HttpOnly plan-member-session
  // cookie, so this read comes back on the "member" branch of
  // resolvePlanProjection and carries the real inviteToken.
  const state = await (await request.get(`/api/plans/${id}`)).json() as { inviteToken?: string | null };
  expect(state.inviteToken).toBeTruthy();
  const token = state.inviteToken as string;

  // The public page itself: a genuinely anonymous browser context, no member
  // cookie, exactly like an uninvited link recipient.
  await page.goto(`/invite/${token}`);
  await expect(page.locator(".invite__title")).toHaveText(PLAN_TITLE);
  await expect(page.locator(".invite__eyebrow")).toContainText(HOST_NAME);
  await expect(page.locator(".invite__stop")).toHaveCount(3);
  // The route preview is a labelled diagram, not a bare grey box: each pin
  // carries its stop number and a caption says it is straight lines.
  await expect(page.locator(".invite__thumb text")).toHaveText(["1", "2", "3"]);
  await expect(page.locator(".invite__thumbNote")).toHaveText(
    "Straight lines between stops, not a walking route.",
  );
  for (const venue of venues) {
    await expect(page.locator(".invite__stop", { hasText: venue.name })).toBeVisible();
  }
  // Honesty check: formatPrice(null) returns the literal string "No price",
  // which must never render as if it were a real figure.
  await expect(page.locator(".invite")).not.toContainText("No price");

  await expect(page.locator(".inviteRsvp__empty")).toBeVisible();
  await expect(page.locator(".inviteRsvp__guests")).toHaveCount(0);
  await expect(page.locator(".inviteRsvp__count").first()).toHaveText("0");

  // Drive the actual RSVP write through the rendered client island.
  const guestName = "Priya";
  await page.locator(".inviteRsvp__nameInput").fill(guestName);
  await page.getByRole("button", { name: "Going", exact: true }).click();
  await page.getByRole("button", { name: "RSVP", exact: true }).click();

  const guestRow = page.locator(".inviteRsvp__guest", { hasText: guestName });
  await expect(guestRow).toBeVisible();
  await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
  await expect(page.locator(".inviteRsvp__count").first()).toHaveText("1");
  await expect(page.locator(".inviteRsvp__empty")).toHaveCount(0);

  // Reload proves the write actually persisted server-side, not just local state.
  await page.reload();
  await expect(page.locator(".inviteRsvp__guest", { hasText: guestName })).toBeVisible();
  await expect(page.locator(".inviteRsvp__count").first()).toHaveText("1");

  const [calendar] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Add to calendar" }).click(),
  ]);
  const calendarText = await readFile(await calendar.path(), "utf8");
  expect(calendar.suggestedFilename()).toMatch(/\.ics$/);
  expect(calendarText).toContain(`SUMMARY:${PLAN_TITLE}\r\n`);
  expect(calendarText).toContain(`DTSTART:${startTime.slice(0, 19).replace(/[-:]/g, "")}Z\r\n`);
  expect(calendarText).toContain("TRIGGER:-PT60M\r\n");

  // Emoji reaction round-trip too.
  await page.getByRole("button", { name: "Cheers" }).click();
  await expect(page.getByRole("button", { name: "Cheers" })).toHaveAttribute("aria-pressed", "true");
});

test("an unknown invite token renders the honest not-found state", async ({ page }) => {
  await page.goto("/invite/000000000000000000000000000000ff");
  await expect(page.locator(".invite__emptyTitle")).toHaveText("This invite link isn’t valid");
});

// Task: plan-invite-host-ui. PlanHostInviteLink only ever renders once the
// browser has resolved a live capability AND fetched a real inviteToken
// (components/plan/PlanHostInviteLink.tsx returns null until then) — there is
// no Vitest render harness for UI components in this codebase
// (vitest.config.mts), so this is the proof that the control's gating actually
// holds in a real browser. The host capability only lives in the creating
// tab's in-memory session (lib/planSessionCapability.ts, set client-side at
// plan creation), so the host must be driven through the actual composer UI —
// a Plan created via a bare API call, as the other test in this file does,
// never populates that memory.

async function openHydratedPlanComposer(page: Page): Promise<void> {
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4);
}

test("Copy invite link shows for the host's own session and never for an anonymous visitor", async ({
  page,
  browser,
}) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The identity nudge (lib/identityNudge.ts) fires after the first
    // qualifying plan action — a real signed-out UX, but noise for this test,
    // which only cares about the invite-link control. Pre-dismissing it keeps
    // the cooldown gate shut, the same way it would for a returning visitor.
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await pinLondonEvening(page);
  await openHydratedPlanComposer(page);
  await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
  await describeFirstSubmit(page).click();
  // The route names the area it understood (the area picker itself is behind Tune details).
  await expect(page.getByRole("heading", { name: /^(Tonight|Today|Tomorrow night) in Clapham$/ })).toBeVisible();
  await expect(page.getByText("Route ready. Review the preview")).toBeVisible();
  await page.getByLabel("Your name").fill("Karan");
  // Evening defaults can land in the past after ~19:00 London; a past First
  // pint keeps Lock disabled. Setting a future time marks the route stale, so
  // regenerate before locking.
  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed. Review the preview")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock it in" })).toBeEnabled();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(?:#share)?$/);

  // Inevitable next step: WhatsApp is the primary CTA after lock-in.
  await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toBeVisible();

  // The host's own tab: the control appears once capability + inviteToken resolve.
  const copyButton = page.getByRole("button", { name: "Copy invite link" });
  await expect(copyButton).toBeVisible();
  await copyButton.click();
  await expect(page.locator(".planHostInviteLink__status")).toHaveText("Invite link copied.");

  // AND NO FLOATING CONTROL STANDS ON IT AT 390. PlanAstra could not click
  // this control in 30 seconds: Playwright resolved it and reported it
  // obscured, the create action sitting over the card's right edge. That
  // control left with the five-tab dock (captain, 1 Nov 2026).
  //
  // The owner check admits the night-mode surface by name. A plan whose first
  // pint is a few hours out engages Night Mode, which is deliberately the
  // whole screen while it is engaged and carries its own way out (the consent
  // card stands down under it for the same reason). That is a surface, not a
  // control floating over one, and it is not what this row is about.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".createFabRoot")).toHaveCount(0);
  await expect(copyButton).toBeVisible();
  await copyButton.scrollIntoViewIfNeeded();
  const copyOwner = await copyButton.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    if (!hit) return "nothing";
    if (hit === button || button.contains(hit)) return "copy";
    if (hit.closest(".createFabRoot")) return "create action";
    if (hit.closest(".nightCrawl")) return "night mode";
    return hit.tagName.toLowerCase();
  });
  expect(["copy", "night mode"]).toContain(copyOwner);

  // A genuinely anonymous visitor to the exact same URL never sees it — no
  // capability in this fresh browser context's memory, and the server page
  // itself only ever carries the privacy-safe preview.
  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  await anonymousPage.goto(page.url().replace(/#.*$/, ""));
  await expect(anonymousPage.getByRole("heading", { name: /Who.s in/ })).toBeVisible();
  await expect(anonymousPage.getByRole("button", { name: "Copy invite link" })).toHaveCount(0);
  await anonymous.close();
});

test("invite loop: guest RSVP, host Remove via cookie path, guest map handoff", async ({
  page,
  browser,
}) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await pinLondonEvening(page);
  await openHydratedPlanComposer(page);
  await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
  await describeFirstSubmit(page).click();
  // The route names the area it understood (the area picker itself is behind Tune details).
  await expect(page.getByRole("heading", { name: /^(Tonight|Today|Tomorrow night) in Clapham$/ })).toBeVisible();
  await expect(page.getByText("Route ready. Review the preview")).toBeVisible();
  await page.getByLabel("Your name").fill("Karan");
  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed. Review the preview")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock it in" })).toBeEnabled();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}/);

  const copyButton = page.getByRole("button", { name: "Copy invite link" });
  await expect(copyButton).toBeVisible();
  await copyButton.click();
  await expect(page.locator(".planHostInviteLink__status")).toHaveText("Invite link copied.");

  // Read the invite URL from the host's capability projection (same cookie path
  // the Remove button will later use).
  const planUrl = page.url().replace(/#.*$/, "");
  const planId = planUrl.split("/plan/")[1]!;
  const state = await page.evaluate(async (id) => {
    const res = await fetch(`/api/plans/${id}`);
    return res.json() as Promise<{ inviteToken?: string | null }>;
  }, planId);
  expect(state.inviteToken).toBeTruthy();
  const token = state.inviteToken as string;

  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await guestPage.goto(`/invite/${token}`);
  // The page-level link moved into the RSVP island. It is still unconditional
  // there, so arriving without an RSVP still reaches the stops, and there is
  // exactly one of it.
  await expect(guestPage.locator(".invite__mapLink")).toHaveCount(1);
  await expect(
    guestPage.getByRole("link", { name: "Open these stops on the map" }),
  ).toBeVisible();

  await guestPage.locator(".inviteRsvp__nameInput").fill("Priya");
  await guestPage.getByRole("button", { name: "Going", exact: true }).click();
  await guestPage.getByRole("button", { name: "RSVP", exact: true }).click();
  await expect(guestPage.locator(".inviteRsvp__guest", { hasText: "Priya" })).toBeVisible();
  const joinedSession = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean; role?: string }>;
  }, planId);
  expect(joinedSession).toMatchObject({ active: true, role: "guest" });

  await guestPage.getByRole("button", { name: "Maybe", exact: true }).click();
  await Promise.all([
    guestPage.waitForResponse((response) =>
      response.request().method() === "POST"
      && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(response.url()).pathname),
    ),
    guestPage.getByRole("button", { name: "RSVP", exact: true }).click(),
  ]);
  const maybeSession = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean }>;
  }, planId);
  expect(maybeSession.active).toBe(false);

  await guestPage.getByRole("button", { name: "Going", exact: true }).click();
  await Promise.all([
    guestPage.waitForResponse((response) =>
      response.request().method() === "POST"
      && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(response.url()).pathname),
    ),
    guestPage.getByRole("button", { name: "RSVP", exact: true }).click(),
  ]);
  const rejoinedSession = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean; role?: string }>;
  }, planId);
  expect(rejoinedSession).toMatchObject({ active: true, role: "guest" });

  // Guest map handoff.
  const mapLink = guestPage.getByRole("link", { name: "Open these stops on the map" });
  await expect(mapLink).toBeVisible();
  const mapHref = await mapLink.getAttribute("href");
  // Multi-stop invites open the ordered crawl; a single stop uses ?sel=.
  expect(mapHref).toMatch(/^\/map\?(?:mode=build&.*pubs=|sel=)/);
  await mapLink.click();
  await expect(guestPage).toHaveURL(/\/map\?(?:mode=build&.*pubs=|sel=)/);

  // Host revisits the invite page in the same context that created the plan
  // (HttpOnly member cookie Path=/api/plans/$id + in-memory capability).
  await page.goto(`/invite/${token}`);
  const removeButton = page.getByRole("button", { name: "Remove Priya" });
  await expect(removeButton).toBeVisible();
  await removeButton.click();
  await expect(page.locator(".inviteRsvp__guest", { hasText: "Priya" })).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".inviteRsvp__guest", { hasText: "Priya" })).toHaveCount(0);

  const removedSession = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean }>;
  }, planId);
  expect(removedSession.active).toBe(false);

  await guestPage.goBack();
  await expect(guestPage).toHaveURL(new RegExp(`/invite/${token}$`));
  await guestPage.getByRole("button", { name: "Going", exact: true }).click();
  await guestPage.getByRole("button", { name: "RSVP", exact: true }).click();
  await expect(guestPage.locator(".inviteRsvp__guest", { hasText: "Priya" })).toBeVisible();
  const rejoinedAfterRemoval = await guestPage.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean; role?: string }>;
  }, planId);
  expect(rejoinedAfterRemoval).toMatchObject({ active: true, role: "guest" });
  await guest.close();
});

// The private one-use invite a host makes in the collaboration panel is 64
// lowercase hex characters, and the join route redeems it. The crew panel
// used to accept only the 32-hex classic link, so a fresh guest got "This
// invite link isn't valid" and no form. This drives the host's own control and
// a guest in a fresh browser through the real join.
test("a fresh guest opens the host's private one-use invite and joins the crew", async ({ page, browser }) => {
  const quietFirstRun = () => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  };
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(quietFirstRun);

  const venues = ((await (await page.request.get("/data/venues_slim.json")).json() as { rows: Array<{
    id: string;
    name: string;
  }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
  expect(venues.length).toBe(3);
  // The browser context's own request keeps the host's member session cookie.
  const created = await page.request.post("/api/plans", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title: "Private invite spec crawl",
      startTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      creatorName: HOST_NAME,
      stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
    },
  });
  expect(created.ok()).toBe(true);
  const planId: string = (await created.json()).plan.plan.id;
  await page.goto(`/plan/${planId}`);

  const createInvite = page.getByRole("button", { name: "Create private invite" });
  const inviteLink = page.locator('output[aria-label="Private invite link"]');
  await expect(createInvite).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await createInvite.click();
    await expect(inviteLink).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const inviteUrl = ((await inviteLink.textContent()) ?? "").trim();
  const inviteToken = decodeURIComponent(new URL(inviteUrl).hash.replace(/^#invite=/, ""));
  expect(inviteToken).toMatch(/^[0-9a-f]{64}$/);

  const guest = await browser.newContext();
  await guest.addInitScript(quietFirstRun);
  const guestPage = await guest.newPage();
  await guestPage.goto(inviteUrl);
  const nameField = guestPage.getByLabel("Your name is enough.");
  await expect(nameField).toBeVisible({ timeout: 30_000 });
  await expect(guestPage.getByText("This invite link isn't valid. Ask the host for a fresh one.")).toHaveCount(0);

  await nameField.fill("Priya");
  const [joined] = await Promise.all([
    guestPage.waitForResponse((response) =>
      response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/plans/${planId}/join`,
    ),
    guestPage.getByRole("button", { name: "I’m in" }).click(),
  ]);
  // The same unchanged token, accepted by the unchanged join route.
  expect(JSON.parse(joined.request().postData() ?? "{}")).toMatchObject({ inviteToken });
  expect(joined.status()).toBe(200);
  await expect(guestPage.getByRole("group", { name: "Update your status" })).toBeVisible();
  expect(new URL(guestPage.url()).hash).toBe("");
  await guest.close();
});
