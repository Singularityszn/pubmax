import { expect, test } from "./helpers/routeTeardown";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

test("shows the online indicator with a text alternative", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
    localStorage.setItem("pubmax-theme", "light");
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  let peerOnline = false;
  await page.route("**/api/message-online", async (route) => {
    await route.fulfill({ json: { available: true, showOnline: true, online: peerOnline ? [ACCOUNTS.B.handle] : [] } });
  });
  await page.route("**/api/messages?**", async (route) => {
    await route.fulfill({ json: { status: "ready", conversations: [{ id: "11111111-1111-4111-8111-111111111111", otherHandle: ACCOUNTS.B.handle, otherDisplayName: ACCOUNTS.B.name, lastBody: "See you soon", lastAt: "2026-12-12T12:00:00Z", lastFromMe: false, unread: 0 }] } });
  });
  await page.goto("/messages");
  await expect(page.getByText("See you soon")).toBeVisible();
  await expect(page.getByRole("img", { name: `${ACCOUNTS.B.name} is online` })).toHaveCount(0);
  peerOnline = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("img", { name: `${ACCOUNTS.B.name} is online` })).toBeVisible();
  peerOnline = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("img", { name: `${ACCOUNTS.B.name} is online` })).toHaveCount(0);
});
