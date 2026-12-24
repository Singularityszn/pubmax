import { signInForPlanner } from "./helpers/authDoubles";
import { expect, test } from "./helpers/ownClientIp";
import { pinLondonEvening, setFirstPintIn } from "./helpers/planFirstPint";
import { pickOwnPubs } from "./helpers/planDescribeFirst";
import { completeRealPlanHostOnboarding, seedRealPlanHost, signInRealAccount } from "./helpers/realPlanAuth";

// A production build lets the browser reach only hosted account servers, never the local one that /login needs here.
// The map only opens the pub here, and software WebGL blocks the page for seconds while it paints.
test.use({ bypassCSP: true, launchOptions: { args: ["--disable-webgl", "--disable-webgl2"] } });

// Locking the Plan needs an account the server verifies, so the journey signs
// in a genuine disposable account at the Sign in step.
const accounts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
test.afterEach(async () => {
  for (const account of accounts.splice(0)) await account.cleanup();
});

test("a phone guest checks a price, plans with the pub, signs in, corrects an incomplete plan, locks it, and invites a mate", { tag: "@disposable-plan-auth" }, async ({ page, browser, ownClientIp }, testInfo) => {
  testInfo.setTimeout(120_000);
  const anotherDevice = {
    ...testInfo.project.use,
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { ...testInfo.project.use.extraHTTPHeaders, "x-real-ip": ownClientIp },
  };
  // The guest already has an account and its handle, from another device.
  const firstDevice = await browser.newContext(anotherDevice);
  const firstPage = await firstDevice.newPage();
  const account = await seedRealPlanHost(firstPage);
  accounts.push(account);
  const handle = await completeRealPlanHostOnboarding(firstPage);
  for (const step of ["What should we call you?", "When's your birthday?", "You're in."]) {
    await firstPage.getByRole("dialog", { name: step, exact: true }).getByRole("button", { name: "Skip", exact: true }).click();
  }
  await firstDevice.close();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pinLondonEvening(page);
  await page.goto("/near?patch=clapham");
  const venueName = "The Coach & Horses";
  const answer = page.getByRole("button", { name: /The Coach & Horses.*View pub/ });
  await expect(answer).toBeVisible();
  const price = (await answer.innerText()).match(/£\d+\.\d{2}/)?.[0];
  expect(price).toBeTruthy();
  await answer.click();
  const pub = page.getByRole("dialog", { name: venueName, exact: true });
  await expect(pub).toContainText(price!);
  await expect(pub.getByRole("tabpanel", { name: "Overview" }).getByRole("status")).toContainText(`${price} here.`);
  await pub.getByRole("button", { name: `Add to plan: ${venueName}` }).click();
  await expect(page).toHaveURL(/\/plan\?build=1$/);

  // The planner opens for a guest with the pub kept. The Plan stays on this device until its Save.
  await expect(page.getByRole("heading", { level: 1, name: "Plan a night" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Start at ${venueName}`, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("guest-plans-without-an-account.png") });
  await pickOwnPubs(page);
  await expect(page.getByText("Sign in to save and share.")).toBeVisible();
  // The header Sign in keeps this tab's guest Plan through the sign-in.
  await page.locator(".authUserNav .authCompactTrigger:visible").click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get("from")).toMatch(/^\/plan/);
  // On a phone the header opens a sheet over the Plan. A password is one tap further.
  await page.getByRole("link", { name: "More ways to sign in", exact: true }).click();
  await signInRealAccount(page, handle, account.password);
  await expect(page).toHaveURL(/\/plan(?:\?|$)/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Start at ${venueName}`, exact: true })).toBeVisible();

  // The kept pub has no confirmed step-free access, so the request must say so.
  await page.locator("details.planMore > summary").click();
  const description = page.getByRole("textbox", { name: "Describe your night", exact: true });
  await description.fill("Three pubs in Clapham, all step-free, with listed pint prices.");
  const incomplete = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/api/plans/generate"));
  await page.getByRole("button", { name: "Find pubs", exact: true }).click();
  const incompleteBody = await (await incomplete).json();
  expect(incompleteBody.outcome).toBe("anchor-conflict");
  expect(incompleteBody.reason).toBe("ANCHOR_ROUTE_CONFLICT");
  await expect(page.locator("#plan-route-status")).toHaveText(
    "We can't confirm step-free access at that pub for your plan. Your draft is kept.",
  );
  await page.screenshot({ path: testInfo.outputPath("incomplete-plan-explained.png") });

  await expect(description).toHaveValue("Three pubs in Clapham, all step-free, with listed pint prices.");
  await description.fill("Three pubs in Clapham with listed pint prices.");
  const corrected = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/api/plans/generate"));
  await page.getByRole("button", { name: "Find pubs", exact: true }).click();
  const response = await corrected;
  expect(response.request().postDataJSON().context.transportConstraints).toEqual([]);
  expect((await response.json()).outcome).toBe("route");
  await expect(page.locator(".planStop__name")).toHaveCount(3);
  await expect(page.locator(".planStop__name").first()).toHaveText(venueName);

  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route", exact: true }).click();
  await expect(page.locator("#plan-route-status")).toContainText("Route refreshed.");
  await expect(page.locator(".planStop__name").first()).toHaveText(venueName);
  const lockedNames = await page.locator(".planStop__name").allTextContents();
  await page.getByRole("button", { name: "Lock it in", exact: true }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(?:#share)?$/);

  const whatsapp = page.getByRole("link", { name: "Send on WhatsApp", exact: true });
  await expect(whatsapp).toHaveAttribute("href", /invite/);
  const text = new URL((await whatsapp.getAttribute("href"))!).searchParams.get("text");
  const shared = text?.match(/https?:\/\/[^\s]+/)?.[0];
  expect(shared).toBeTruthy();
  // One link (launch review 3.5): WhatsApp carries the public invite page.
  const invite = new URL(shared!);
  expect(invite.pathname).toMatch(/^\/invite\/[0-9a-f]{32}$/);
  const inviteToken = invite.pathname.split("/").pop()!;

  const guestContext = await browser.newContext(anotherDevice);
  try {
    const guest = await guestContext.newPage();
    // Joining a crew needs an account, so the mate signs in first.
    accounts.push(await seedRealPlanHost(guest));
    const mate = await completeRealPlanHostOnboarding(guest);
    // The plan-page join through an old /plan/{id}#invite= link still works.
    await guest.goto(`${new URL(page.url()).origin}${new URL(page.url()).pathname}#invite=${inviteToken}`);
    await expect(guest.getByRole("link", { name: "Join the crew to see the route" })).toBeVisible();
    await expect(guest.locator("main")).not.toContainText(venueName);
    const decline = guest.getByRole("button", { name: "No thanks", exact: true });
    if (await decline.isVisible()) await decline.click();
    await expect(guest.getByText(`Joining as @${mate}`, { exact: true })).toBeVisible();
    await guest.getByRole("button", { name: "I’m in", exact: true }).click();
    const route = guest.getByRole("region", { name: "The route", exact: true });
    await expect(async () => {
      const accountPrompt = guest.getByRole("dialog", { name: "Keep your nights", exact: true });
      if (await accountPrompt.isVisible()) {
        await accountPrompt.getByRole("button", { name: "Not now", exact: true }).click();
      }
      await route.scrollIntoViewIfNeeded();
      for (const name of lockedNames) await expect(route.getByText(name, { exact: true })).toBeVisible();
      await route.getByRole("link", { name: "Open on the map", exact: true }).first().click({ trial: true, timeout: 1_000 });
      await expect(guest.getByRole("dialog")).toHaveCount(0);
    }).toPass({ timeout: 20_000 });
    await expect(route).toBeInViewport();
    await expect(guest.getByRole("link", { name: "Join the crew to see the route" })).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("guest-route-revealed.png") });
    expect(await guest.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  } finally {
    await guestContext.close();
  }
});

test("a five-stop incomplete plan keeps its count after clearing, then accepts a new count", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInForPlanner(page);
  await pinLondonEvening(page);
  await page.goto("/near?patch=clapham");
  await page.getByRole("button", { name: /The Coach & Horses.*View pub/ }).click();
  await page.getByRole("dialog", { name: "The Coach & Horses", exact: true })
    .getByRole("button", { name: "Add to plan: The Coach & Horses" }).click();
  await page.locator("details.planMore > summary").click();
  const night = page.getByRole("textbox", { name: "Describe your night", exact: true });
  await night.fill("Five pubs in Clapham, all step-free, with listed pint prices.");
  await page.getByRole("button", { name: "Find pubs", exact: true }).click();
  await expect(page.locator("#plan-route-status")).toHaveText("We can't confirm step-free access at that pub for your plan. Your draft is kept.");
  await night.fill("Five pubs in Clapham with listed pint prices.");
  await page.getByRole("button", { name: "Find pubs", exact: true }).click();
  await expect(page.locator(".planStop__name")).toHaveCount(5);

  await page.getByRole("button", { name: "Tune details", exact: true }).click();
  const stops = page.getByRole("combobox", { name: "Stops", exact: true });
  await expect(stops).toHaveValue("5");
  const description = page.getByRole("textbox", { name: "Where, how many, what budget" });
  await description.click();
  await description.press("ControlOrMeta+A");
  await description.press("Backspace");
  await expect(description).toHaveValue("");
  const cleared = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().endsWith("/api/plans/generate"));
  await page.getByRole("button", { name: "Plan it again", exact: true }).click();
  const response = await cleared;
  const clearedRequest = response.request().postDataJSON();
  const clearedResult = await response.json();
  await testInfo.attach("cleared-description.json", {
    body: JSON.stringify({ request: clearedRequest, inferredContext: clearedResult.inferredContext, outcome: clearedResult.outcome }, null, 2),
    contentType: "application/json",
  });
  expect(clearedRequest.context.stopCount).toBe(5);
  expect(clearedResult.inferredContext.stopCount).toBe(5);
  await page.getByRole("button", { name: "Tune details", exact: true }).click();
  await expect(stops).toHaveValue("5");
  await page.screenshot({ path: testInfo.outputPath("cleared-description-five-stops.png") });

  await description.fill("Three pubs in Clapham with listed pint prices.");
  const resized = page.waitForResponse((next) =>
    next.request().method() === "POST" && next.url().endsWith("/api/plans/generate"));
  await page.getByRole("button", { name: "Plan it again", exact: true }).click();
  const resizedResponse = await resized;
  const resizedResult = await resizedResponse.json();
  await testInfo.attach("three-stop-description.json", {
    body: JSON.stringify({ request: resizedResponse.request().postDataJSON(), inferredContext: resizedResult.inferredContext, outcome: resizedResult.outcome }, null, 2),
    contentType: "application/json",
  });
  expect(resizedResult.inferredContext.stopCount).toBe(3);
  await page.getByRole("button", { name: "Tune details", exact: true }).click();
  await expect(stops).toHaveValue("3");
  await page.screenshot({ path: testInfo.outputPath("new-description-three-stops.png") });
});

test.describe("slow pub list", () => {
  // The service worker fetches the list past page.route().
  test.use({ serviceWorkers: "block" });

  test("Find pubs waits for a slow pub list", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const pubList = Promise.withResolvers<void>();
    let generated = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/plans/generate") generated += 1;
    });
    await page.goto("/near?patch=clapham");
    await page.getByRole("button", { name: /The Coach & Horses.*View pub/ }).click();
    const addToPlan = page.getByRole("dialog", { name: "The Coach & Horses", exact: true })
      .getByRole("button", { name: "Add to plan: The Coach & Horses" });
    await expect(addToPlan).toBeVisible();
    // The map reads the same list, so the hold starts when the pub is open.
    await page.route((url) => url.pathname === "/data/venues_slim.json", async (route) => {
      await pubList.promise;
      await route.continue();
    });
    try {
      const held = page.waitForRequest((request) =>
        new URL(request.url()).pathname === "/data/venues_slim.json" && new URL(request.frame().url()).pathname === "/plan");
      await addToPlan.click();
      await page.getByRole("button", { name: "Find pubs", exact: true }).click();
      await held;
      await expect(page.getByRole("button", { name: "Finding pubs…", exact: true })).toBeDisabled();
      expect(generated).toBe(0);
      pubList.resolve();
      await expect(page.locator(".planStop__name")).toHaveCount(3);
      expect(generated).toBe(1);
    } finally {
      pubList.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
});
