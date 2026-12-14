import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";

import { ACCOUNTS, installAuthDoubles, readDeviceAccounts, readDeviceIdentity, seedSignedIn, type AccountKey } from "./helpers/authDoubles";
import { storeThemeChoice } from "./helpers/themeClock";

const PHOTO = `/api/avatar/${ACCOUNTS.A.id}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const PROVIDER_PHOTO = `/api/avatar/${ACCOUNTS.A.id}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;

async function installProfileCards(page: Page) {
  const stub = await installAuthDoubles(page, { providerAvatars: { A: PROVIDER_PHOTO, B: PHOTO } });
  for (const [path, background] of [[PHOTO, "coral"], [PROVIDER_PHOTO, "royalblue"]] as const) {
    const image = await sharp({ create: { width: 80, height: 80, channels: 3, background } }).png().toBuffer();
    await page.route((url) => url.pathname === path, (route) => route.fulfill({ contentType: "image/png", body: image }));
  }
  let holdSecondary = false;
  let heldRequests = 0;
  let completedHeldRequests = 0;
  const updatedSecondaryName = "Karan Updated M";
  let releaseSecondary = () => {};
  const secondaryRead = new Promise<void>((resolve) => { releaseSecondary = resolve; });
  await page.route((url) => /^\/api\/profiles\/(karan|karansznx)$/.test(url.pathname), async (route) => {
    const primary = new URL(route.request().url()).pathname.endsWith("/karan");
    const account = primary ? ACCOUNTS.A : ACCOUNTS.B;
    const delayed = !primary && holdSecondary;
    if (delayed) {
      heldRequests += 1;
      await secondaryRead;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({
      profile: { id: account.id, handle: account.handle, displayName: delayed ? updatedSecondaryName : account.name,
        ...(primary ? { avatarUrl: PHOTO } : {}),
        bio: "Good pubs. Better company.", favouriteDrink: "Whisky", homeCity: "London",
        createdAt: "2026-08-01T12:00:00.000Z", updatedAt: "2026-08-01T12:00:00.000Z" },
      counts: { followers: 4, following: 3 }, socialLinks: [],
    }) });
    if (delayed) completedHeldRequests += 1;
  });
  return {
    stub,
    updatedSecondaryName,
    heldProfileState: () => ({ requested: heldRequests, completed: completedHeldRequests }),
    holdProfile: () => { holdSecondary = true; },
    releaseProfile: () => releaseSecondary(),
  };
}

for (const mode of [
  { name: "desktop", viewport: { width: 1440, height: 1000 }, touch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, touch: true },
] as const) {
  test.describe(mode.name, () => {
    test.use({ viewport: mode.viewport, hasTouch: mode.touch, isMobile: mode.touch });

    test("an account without a profile photo never borrows the provider picture", async ({ page }, testInfo) => {
      test.setTimeout(60_000);
      await storeThemeChoice(page, "light");
      const browserTime = Date.now();
      await page.clock.setFixedTime(browserTime);
      const { stub, holdProfile, releaseProfile, heldProfileState, updatedSecondaryName } = await installProfileCards(page);
      await seedSignedIn(page, "A");
      await page.goto("/login");
      const loginCard = page.getByRole("region", { name: "Signed-in account" });
      await expect(loginCard.locator(".loginPageWho")).toHaveText(ACCOUNTS.A.name);
      await expect(loginCard.locator(".loginPageHandle")).toHaveText(`@${ACCOUNTS.A.handle}`);
      await expect(loginCard.locator(".loginPageIdentity img")).toHaveAttribute("src", new RegExp(PHOTO));

      await page.goto(`/u/${ACCOUNTS.A.handle}`);
      const nav = page.locator(".siteNavBar");
      const trigger = nav.getByRole("button", { name: /^Account options for / });
      const menu = page.locator(".authAccountMenu");
      const list = menu.locator(".authSwitcherList");
      const activate = (control: Locator) => mode.touch ? control.tap() : control.click();
      const openMenu = async () => {
        await expect(async () => {
          if (!(await menu.isVisible())) await activate(trigger);
          await expect(menu).toBeVisible({ timeout: 1000 });
        }).toPass({ timeout: 20_000 });
      };
      const targetAccount = async (key: AccountKey) => {
        if (!(await list.isVisible())) {
          await activate(menu.getByRole("button", { name: "Switch account", exact: true }));
        }
        return list.locator(".authSwitcherRow").filter({
          has: page.getByText(`@${ACCOUNTS[key].handle}`, { exact: true }),
        });
      };
      const expectSecondaryAvatar = async (name: string) => {
        await expect(trigger).toHaveAttribute("aria-label", `Account options for ${name}`);
        await expect(trigger.locator("img")).toHaveCount(0);
        await expect(trigger.locator(".authAvatarFallback")).toHaveAttribute("data-initials", "KM");
        await openMenu();
        await expect(menu.locator(".authAccountName")).toHaveText(name);
        await expect(menu.locator(".authAccountHandle")).toHaveText(`@${ACCOUNTS.B.handle}`);
        await expect(menu.locator(".authAccountCard img")).toHaveCount(0);
        await expect(menu.locator(".authAccountAvatarFallback")).toHaveText("KM");
      };

      await expect(page.locator(".profileAvatar")).toHaveAttribute("src", new RegExp(PHOTO));
      await expect(trigger).toHaveAttribute("aria-label", `Account options for ${ACCOUNTS.A.name}`);
      await expect(trigger.locator("img")).toHaveAttribute("src", new RegExp(PHOTO));

      await stub.signedInAs("B");
      await page.goto(`/u/${ACCOUNTS.B.handle}`);
      await expect(page.locator(".profileHandle")).toHaveText(`@${ACCOUNTS.B.handle}`);
      await expect(page.locator(".profileAvatarFallback")).toHaveText("K");
      await expectSecondaryAvatar(ACCOUNTS.B.name);
      let mountedUrl = page.url();
      await page.locator("html").evaluate((root) => root.setAttribute("data-you-switch-document", "mounted"));
      const expectSameDocument = async () => {
        await expect(page).toHaveURL(mountedUrl);
        await expect(page.locator("html")).toHaveAttribute("data-you-switch-document", "mounted");
      };

      // Outside the active account's own profile, phones show its You link instead of the menu.
      const openOwnProfile = async (key: AccountKey) => {
        await expectSameDocument();
        const you = nav.getByRole("link", { name: "You", exact: true });
        const path = `/u/${ACCOUNTS[key].handle}`;
        await expect(you).toHaveAttribute("href", path);
        if (key === "A") await expect(you.locator("img")).toHaveAttribute("src", new RegExp(PHOTO));
        else await expect(you.locator("img")).toHaveCount(0);
        await you.tap();
        mountedUrl = new URL(path, mountedUrl).href;
        await expectSameDocument();
      };

      await activate(await targetAccount("A"));
      await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
      if (mode.touch) await openOwnProfile("A");
      await expect(trigger).toHaveAttribute("aria-label", `Account options for ${ACCOUNTS.A.name}`);
      await expect(trigger.locator("img")).toHaveAttribute("src", new RegExp(PHOTO));
      await openMenu();
      await expect(menu.locator(".authAccountName")).toHaveText(ACCOUNTS.A.name);
      await expect(menu.locator(".authAccountHandle")).toHaveText(`@${ACCOUNTS.A.handle}`);
      await expect(menu.locator(".authAccountCard img")).toHaveAttribute("src", new RegExp(PHOTO));
      await expectSameDocument();

      const secondary = await targetAccount("B");
      await expect(secondary.locator(".authSwitcherName")).toHaveText(ACCOUNTS.B.name);
      await expect(secondary.locator("img")).toHaveCount(0);
      // Expire the prefetched public card. The pending read must not preserve A's photo.
      await page.clock.setFixedTime(browserTime + 61_000);
      holdProfile();
      try {
        await activate(secondary);
        await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
        if (mode.touch) await openOwnProfile("B");
        await expectSecondaryAvatar(ACCOUNTS.B.name);
        await expect.poll(() => heldProfileState().requested).toBeGreaterThan(0);
        expect(heldProfileState().completed).toBe(0);
        await expectSameDocument();
        await page.screenshot({ path: testInfo.outputPath("switch-pending-profile.png") });

        const receivedProfile = page.waitForResponse(async (response) => {
          if (new URL(response.url()).pathname !== `/api/profiles/${ACCOUNTS.B.handle}` || response.status() !== 200) return false;
          const body = await response.json() as { profile?: { displayName?: string } };
          return body.profile?.displayName === updatedSecondaryName;
        });
        releaseProfile();
        const response = await receivedProfile;
        expect(await response.finished()).toBeNull();
        expect(await response.json()).toMatchObject({ profile: {
          id: ACCOUNTS.B.id, handle: ACCOUNTS.B.handle, displayName: updatedSecondaryName,
        } });
        await expect.poll(() => heldProfileState().completed).toBeGreaterThan(0);
        await expectSecondaryAvatar(updatedSecondaryName);
        await expect(page.locator(".profileHandle")).toHaveText(`@${ACCOUNTS.B.handle}`);
        await expectSameDocument();
      } finally {
        releaseProfile();
      }

      await page.goto("/login");
      await expect(loginCard.locator(".loginPageIdentity img")).toHaveCount(0);
      await expect(loginCard.locator(".loginPageWho")).toHaveText(updatedSecondaryName);
      await expect(loginCard.locator(".loginPageHandle")).toHaveText(`@${ACCOUNTS.B.handle}`);
      await expect(loginCard.locator(".loginPageIdentity .authAvatarFallback")).toHaveText("KM");
      await page.screenshot({ path: testInfo.outputPath("login-active-account-initials.png") });

      if (mode.touch) {
        // Signing out only B would activate the remembered A session.
        await loginCard.getByRole("button", { name: "Sign out of all accounts", exact: true }).tap();
        await expect.poll(async () => (await readDeviceAccounts(page)).length).toBe(0);
        await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBeNull();
        await expect(loginCard).toHaveCount(0);

        // A new document would otherwise re-seed B from the fixture after the verified sign-out.
        await stub.signedInAs(null);
        await page.goto("/nearby");
        const you = page.locator(".nearbyHeader").getByRole("link", { name: "You", exact: true });
        await expect(you).toHaveAttribute("href", "/u/you");
        await expect(async () => {
          await you.tap();
          await expect(page.getByRole("heading", { name: "Your profile", exact: true }))
            .toBeVisible({ timeout: 1_000 });
        }).toPass({ timeout: 20_000 });
        await expect(page).toHaveURL(/\/u\/you$/);
        await expect(page.locator(".profileHandle, .profileDisplayName, .profileAvatar, .siteNavBar img.authAvatar"))
          .toHaveCount(0);
        await expect(page.getByRole("link", { name: "Sign in to follow", exact: true })).toHaveCount(0);
      }
    });
  });
}
