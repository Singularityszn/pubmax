import { expect, test } from "@playwright/test";
import { ACCOUNTS, accessJwt, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

type RoundState = {
  round: { code: string; title: string };
  members: Array<{ handle: string }>;
  stops: Array<{ venueName: string; addedByHandle: string }>;
};

test("mobile Round lifecycle: join, copy code, add a pub, and host closes", async ({
  page,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const host = `codexhost_${suffix}`;
  const mate = `codexmate_${suffix}`;

  const create = await request.post("/api/rounds", {
    data: {
      handle: host,
      title: "Codex mobile Round",
    },
  });
  expect(create.status()).toBe(201);
  const created = (await create.json()) as RoundState;
  const code = created.round.code;

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((initialMate) => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The Round page reads its own anonymous identity (lib/roundRequest.ts),
    // never the shared `pubmax_handle`, since #673.
    window.localStorage.setItem(
      "pubmax_round_anonymous_identity_v1",
      JSON.stringify({ owner: "anonymous", handle: initialMate }),
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          window.sessionStorage.setItem("pubmax-e2e-round-code", value);
        },
      },
    });
  }, mate);

  const response = await page.goto(`/rounds/${code}`);
  expect(response?.status()).toBe(200);

  await expect(page.locator(".roundBoard")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Codex mobile Round" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "1 out · still going" })).toBeVisible();

  await page.getByRole("button", { name: `Copy the Round code ${code}` }).click();
  await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem("pubmax-e2e-round-code"))).toBe(code);
  await expect(page.getByRole("status").filter({ hasText: "Code copied." })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Join this Round" })).toBeVisible();
  await page.getByRole("button", { name: "I'm out too. Join the Round" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 out · still going" })).toBeVisible();
  await expect(page.getByRole("link", { name: `@${mate}` })).toBeVisible();

  const addSection = page.getByRole("region", { name: "Add a pub to the Round" });
  await expect(addSection).toBeVisible();
  await addSection.getByPlaceholder("Search a pub by name…").fill("Arnos");
  const arnos = addSection.getByRole("button", { name: /Arnos Arms/i }).first();
  await expect(arnos).toBeVisible();
  await expect
    .poll(async () => Math.round((await arnos.boundingBox())?.height ?? 0))
    .toBeGreaterThanOrEqual(44);
  await arnos.click();

  const route = page.getByRole("region", { name: "The Round's route" });
  await expect(route).toBeVisible();
  await expect(route).toContainText("Arnos Arms");
  await expect(route).toContainText(`added by @${mate}`);

  const money = page.getByRole("region", { name: "Whose round and what it cost" });
  await expect(money).toBeVisible();
  await expect(money.getByText("Up now")).toBeVisible();
  await expect(money.getByText(`@${host}`, { exact: true })).toBeVisible();
  await expect(money).toContainText("No round logged yet");

  await page.getByRole("button", { name: "Put this round on the mat" }).click();
  const spendForm = page.getByRole("region", { name: "Record this round" });
  const totalInput = spendForm.getByLabel("Round total");
  const keepButton = spendForm.getByRole("button", { name: "Keep £26.80" });
  await totalInput.fill("26.80");
  await expect
    .poll(async () => Math.round((await totalInput.boundingBox())?.height ?? 0))
    .toBeGreaterThanOrEqual(44);
  await expect
    .poll(async () => Math.round((await keepButton.boundingBox())?.height ?? 0))
    .toBeGreaterThanOrEqual(44);
  await keepButton.click();

  await expect(money.getByText("£26.80", { exact: true })).toBeVisible();
  await expect(money.getByText(`@${mate}`, { exact: true })).toBeVisible();
  await expect(money).toContainText(`paid by @${host}`);
  await expect(page.getByRole("region", { name: "Rounds kept tonight" })).toContainText(
    "Arnos Arms",
  );

  const groupTab = page.getByRole("region", { name: "Group tab" });
  await expect(groupTab.getByRole("listitem").filter({ hasText: host })).toContainText("Gets back £13.40");
  await expect(groupTab.getByRole("listitem").filter({ hasText: mate })).toContainText("Owes £13.40");

  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth,
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(Math.max(overflow.body, overflow.document)).toBeLessThanOrEqual(overflow.viewport);

  const hostPage = await page.context().newPage();
  await hostPage.setViewportSize({ width: 390, height: 844 });
  await hostPage.addInitScript((hostHandle) => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // RoundStarter writes this key for the device that starts the Round.
    window.localStorage.setItem(
      "pubmax_round_anonymous_identity_v1",
      JSON.stringify({ owner: "anonymous", handle: hostHandle }),
    );
  }, host);

  await hostPage.goto(`/rounds/${code}`);
  await expect(hostPage.locator(".roundBoard")).toBeVisible();
  // Closing is a two-tap confirm (irreversible, crew-wide): arm, then commit.
  await hostPage.getByRole("button", { name: "Call the Round (close it)" }).click();
  await hostPage.getByRole("button", { name: "Yes, call it" }).click();
  await expect(
    hostPage
      .getByRole("status")
      .filter({ hasText: "This Round has been called. It's closed." }),
  ).toBeVisible();
  await expect(hostPage.getByRole("region", { name: "Group tab" })).toContainText("£26.80");
  const settlement = hostPage.getByRole("region", { name: "Settle up" });
  await expect(settlement.getByRole("listitem")).toHaveText(`@${mate} pays @${host}£13.40`);
  await expect(settlement.getByRole("link", { name: "Sign in to share your payment link" })).toBeVisible();
  await hostPage.close();
});

test("a signed-in recipient can share their link for one payer after the Round closes", async ({ page }) => {
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  const recipient = ACCOUNTS.A.handle;
  const payer = ACCOUNTS.B.handle;
  const otherPayer = "fake_tab_yak";
  const at = "2026-01-01T18:00:00Z";
  await page.route("**/api/rounds/BCDFGH", async route => {
    const request = route.request();
    expect(request.method()).toBe("GET");
    const bearer = request.headers().authorization;
    const viewerMemberHandle = bearer === `Bearer ${accessJwt(ACCOUNTS.A)}` ? recipient
      : bearer === `Bearer ${accessJwt(ACCOUNTS.B)}` ? payer : undefined;
    await route.fulfill({ json: {
      round: { id: "fake-settlement", code: "BCDFGH", title: "Test pub night", createdByHandle: recipient, createdAt: at, closedAt: at },
      members: [recipient, payer, otherPayer].map(handle => ({ handle, joinedAt: at })), stops: [],
      spends: [{ id: "fake-turn", clientRef: "fake-turn", payerHandle: recipient, recordedByHandle: recipient,
        venueId: "test-pub", venueName: "Test pub", totalPence: 1800, items: [], recordedAt: at }], viewerMemberHandle,
    } });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: async (payload: ShareData) => {
      sessionStorage.setItem("test-captured-share", JSON.stringify(payload));
    } });
  });
  await page.goto("/rounds/BCDFGH");
  const summary = page.getByRole("region", { name: "Settle up" });
  await summary.getByText("Share a payment request").click();
  const profile = summary.getByRole("textbox", { name: "Your Monzo or Revolut profile link" });
  await summary.getByLabel("Request from").selectOption(otherPayer);
  await profile.fill("https://example.test/fake-tab");
  const share = summary.getByRole("button", { name: `Share £6.00 request for @${otherPayer}` });
  await share.click();
  await expect(summary.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("test-captured-share"))).toBeNull();

  await profile.fill("https://monzo.me/fake-example/");
  await share.click();
  await expect(summary.getByRole("status")).toHaveText("Request shared.");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("test-captured-share")!))).toEqual({
    title: "Round tab", text: `@${otherPayer}, your share to pay @${recipient} is £6.00.`, url: "https://monzo.me/fake-example",
  });

  await auth.signedInAs("B");
  await page.goto("/rounds/BCDFGH");
  await expect(summary.getByRole("listitem")).toHaveCount(2);
  await expect(summary.getByText("Share a payment request")).toHaveCount(0);
});
