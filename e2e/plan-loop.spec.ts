import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";
import { expect, test } from "./helpers/realPlanHost";
import { sortDescribeFirst } from "./helpers/planDescribeFirst";
import { pinLondonEvening, setFirstPintIn } from "./helpers/planFirstPint";


test("concierge picks become a public Plan that a mate answers as their account", { tag: "@disposable-plan-auth" }, async ({
  browser,
  page,
  planHost,
}, testInfo) => {
  let createIdempotencyKey: string | null = null;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/plans") {
      createIdempotencyKey = request.headers()["idempotency-key"] ?? null;
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The identity nudge (lib/identityNudge.ts) fires after the first
    // qualifying plan action and lays a backdrop over the night surface this
    // test taps. It is real signed-out UX and has its own coverage; pre-
    // dismissing it here is what a returning visitor already carries.
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await pinLondonEvening(page);
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Plan a night" })).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    )
    .toBeLessThanOrEqual(1);

  await sortDescribeFirst(page, "Quiet in Clapham for 4, not pricey");
  await expect(page.getByText("3 stops planned.")).toBeVisible();
  // The route names the area it understood (the area picker itself is behind Tune details).
  await expect(page.getByRole("heading", { name: /^(Tonight|Today|Tomorrow night) in Clapham$/ })).toBeVisible();
  await page.getByRole("button", { name: "Tune details" }).click();
  await expect(page.getByRole("spinbutton", { name: /People/i })).toHaveValue("4");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    )
    .toBeLessThanOrEqual(1);

  expect(await page.evaluate(() => window.localStorage.getItem("pubmax:plan-intake:v1"))).not.toBeNull();
  await page.evaluate(() => {
    const nativeRemoveItem = Storage.prototype.removeItem;
    Object.defineProperty(window.sessionStorage, "removeItem", {
      configurable: true,
      value(key: string) {
        if (key === "pubmax:plan-draft:v1") throw new Error("session cleanup blocked");
        return nativeRemoveItem.call(this, key);
      },
    });
  });
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect.poll(() => createIdempotencyKey).toMatch(/^create-[0-9a-f-]{36}$/);
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(?:#share)?$/);
  await expect(page.getByRole("heading", { name: /Who.s in/ })).toBeVisible();
  await expect(page.locator("#crew").getByText(`@${planHost.handle}`, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.getItem("pubmax:plan-intake:v1"))).toBeNull();
  expect(await page.evaluate(() => window.localStorage.getItem("pubmaxx:plan-route-draft:v1"))).toBeNull();
  const publicUrl = page.url();

  const mate = await browser.newContext();
  await mate.addInitScript(() => {
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The identity nudge (lib/identityNudge.ts) fires after the first
    // qualifying plan action and lays a backdrop over the night surface this
    // test taps. It is real signed-out UX and has its own coverage; pre-
    // dismissing it here is what a returning visitor already carries.
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  const matePage = await mate.newPage();
  await matePage.setViewportSize({ width: 390, height: 844 });
  // A reply is the mate's own account, so the mate is a second genuine one.
  const mateAccount = await seedRealPlanHost(matePage);
  try {
    const mateHandle = await completeRealPlanHostOnboarding(matePage);
    // Open the public invite path from the host's actual share message.
    // Keep it on the isolated server rather than the canonical production host.
    const shareHref = await page.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href");
    const sharedPath = decodeURIComponent(new URL(shareHref ?? "").searchParams.get("text") ?? "")
      .match(/\/invite\/[0-9a-f]{32}/)?.[0];
    expect(sharedPath).toBeTruthy();
    // Night mode (components/plan/NightCrawlMode.tsx) auto-opens on mobile
    // only for a viewer who holds plan capability. The invite's own membership
    // check (PlanInviteRsvp, "invite-open") ends with the account recovery
    // PATCH. Its answer is the decision, so a pre-join mate is checked after it.
    const membershipCheck = matePage.waitForResponse((response) =>
      /\/api\/plans\/[^/]+\/session$/.test(new URL(response.url()).pathname)
      && response.request().method() === "PATCH");
    await matePage.goto(new URL(sharedPath as string, publicUrl).toString());
    const nightMode = matePage.getByRole("dialog", { name: "Night mode" });
    await expect(matePage.getByText(`Replying as @${mateHandle}`, { exact: true })).toBeVisible();
    await expect(matePage.getByRole("link", { name: "Open the plan", exact: true })).toHaveCount(0);
    expect((await membershipCheck).status()).toBe(404);
    await expect(nightMode).toBeHidden();
    await expect
      .poll(async () =>
        matePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await expect(nightMode).toBeHidden();
    await matePage.getByRole("button", { name: "Going", exact: true }).click();
    await matePage.getByRole("button", { name: "Send reply", exact: true }).click();
    const guestRow = matePage.locator(".inviteRsvp__guest", { hasText: `@${mateHandle}` });
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
    await expect(matePage.getByRole("link", { name: "Open the plan", exact: true })).toBeVisible();
    await matePage.screenshot({ path: testInfo.outputPath("shared-invite-replied-390.png"), fullPage: true });
  } finally {
    await mateAccount.cleanup();
  }
  await mate.close();
});

test("host sends the invite first after Lock and meets Night mode on the next visit", { tag: "@disposable-plan-auth" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The identity nudge (lib/identityNudge.ts) fires after the first
    // qualifying plan action and lays a backdrop over the night surface this
    // test taps. It is real signed-out UX and has its own coverage; pre-
    // dismissing it here is what a returning visitor already carries.
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await page.goto("/plan");
  await sortDescribeFirst(page, "Quiet in Clapham for 4, not pricey");
  await expect(page.getByText("3 stops planned.")).toBeVisible();
  // The night has to actually BE on, and an inferred start is not: the
  // generator answers an evening daypart with an 18:00 London start whatever
  // the wall clock says, while lib/activePlan.ts opens the active window only
  // ACTIVE_PLAN_PRE_MS (3h) before it. Left inferred, this test passed after
  // 15:00 London and failed every hour before it. Naming a start half an hour
  // out puts the plan inside the window whenever the suite runs. Editing the
  // start marks the route stale, so refresh it before locking in.
  await setFirstPintIn(page, 30);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("3 stops planned.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock it in" })).toBeEnabled();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}#share$/);
  await expect(page.getByRole("heading", { name: /Who.s in/ })).toBeVisible();

  // Nobody is invited a second after Lock, so the share step leads and the
  // night waits behind its entry.
  const nightMode = page.getByRole("dialog", { name: "Night mode" });
  await expect(page.getByRole("region", { name: "Night mode" })).toBeVisible();
  await expect(nightMode).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toBeVisible();

  // The host holds capability from the moment the plan is created
  // (PlanComposer's writePlanCapability call, role "host"), and the plan is on
  // now, so their next visit to the plan opens on Night mode.
  await page.goto(page.url().replace(/#share$/, ""));
  await expect(nightMode).toBeVisible();

  const arrive = nightMode.getByRole("button", { name: /We are here/ });
  await arrive.click();
  await expect(nightMode.getByText("Stop 2 of 3", { exact: true })).toBeVisible();
  await nightMode.getByRole("button", { name: /Skip it/ }).click();
  await expect(nightMode.getByText("Stop 3 of 3", { exact: true })).toBeVisible();
  await arrive.click();
  await expect(nightMode).toBeHidden();
  await expect(page.getByRole("group", { name: "Choose how to finish" })).toBeVisible();
});
