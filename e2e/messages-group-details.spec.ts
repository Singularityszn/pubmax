import { expect, test } from "@playwright/test";

import type { MessageDTO } from "@/lib/messages";
import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

const PHONE = { width: 390, height: 844 };
const ME = ACCOUNTS.A.handle;

test("edits group details and crops, replaces and removes its photo", async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  await page.addInitScript((handle) => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax_handle", handle);
  }, ME);
  const id = "c-group-edit";
  const createdAt = new Date().toISOString();
  const members = [ME, "tom", "maisie"];
  const messages: MessageDTO[] = [{
    id: "chat-1", conversationId: id, senderHandle: "tom", body: "The Harp at seven?",
    createdAt, read: true, flagged: false,
  }];
  let title = "Friday regulars";
  let photoGeneration: string | undefined;
  let photoWrites = 0;

  await page.route("**/api/messages?**", (route) => route.fulfill({
    json: { conversations: [{
      id, kind: "group", title, photoGeneration, memberHandles: members, otherHandle: "tom",
      lastBody: messages.at(-1)?.body, lastGroupEvent: messages.at(-1)?.groupEvent,
      lastAt: createdAt, unread: 0,
    }] },
  }));
  await page.route(`**/api/messages/${id}**`, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      const photo = new URL(request.url()).searchParams.get("groupPhoto");
      if (photo) {
        expect(photo).toBe(photoGeneration);
        expect(request.headers().authorization).toMatch(/^Bearer /);
        await route.fulfill({ path: "e2e/fixtures/bill.jpg", contentType: "image/jpeg" });
      } else {
        await route.fulfill({ json: { conversation: { kind: "group", members, title, photoGeneration }, messages } });
      }
      return;
    }
    let line: string;
    if (request.headers()["content-type"]?.includes("multipart/form-data")) {
      const sent = request.postData() ?? "";
      expect(sent).toContain('"action":"set-group-photo"');
      expect(sent).toContain("Content-Type: image/jpeg");
      photoGeneration = String(++photoWrites);
      line = `@${ME} changed the group photo.`;
    } else {
      const sent = request.postDataJSON() as { action: string; title?: string };
      if (sent.action === "rename-group") {
        title = sent.title ?? "";
        line = `@${ME} renamed the group to “${title}”.`;
      } else {
        expect(sent.action).toBe("remove-group-photo");
        photoGeneration = undefined;
        line = `@${ME} removed the group photo.`;
      }
    }
    messages.push({
      id: `event-${messages.length}`, conversationId: id, senderHandle: ME,
      body: line, createdAt, read: false, flagged: false, groupEvent: true,
    });
    await route.fulfill({ json: { updated: true } });
  });

  await page.goto("/messages");
  await page.getByRole("link", { name: /Friday regulars/ }).click();
  const header = page.locator(".threadHeader");
  const photo = header.locator(".messageAvatarGroup img");
  const chatOptions = header.getByRole("button", { name: "Chat options" });
  const details = page.getByRole("dialog");
  async function editDetails() {
    await expect(async () => {
      await chatOptions.click();
      await expect(page.getByRole("menuitem", { name: "Edit group details" })).toBeVisible();
    }).toPass();
    await page.getByRole("menuitem", { name: "Edit group details" }).click();
    await expect(details).toBeVisible();
  }
  async function choosePhoto(buttonName: string) {
    const choosing = page.waitForEvent("filechooser");
    await details.getByRole("button", { name: buttonName }).click();
    await (await choosing).setFiles("e2e/fixtures/bill.jpg");
    const crop = page.getByRole("dialog", { name: "Crop group photo" });
    await expect(crop.getByRole("button", { name: "Use photo" })).toBeEnabled();
    await expect(crop.locator(".profileCropMask")).toHaveCSS("border-radius", "50%");
    return crop;
  }

  await expect(header.getByText("Friday regulars", { exact: true })).toBeVisible();
  await expect(header.locator(".messageAvatarGroup svg")).toBeVisible();
  await editDetails();
  await details.getByRole("textbox", { name: "Group name" }).fill("Saturday at the Harp");
  await details.getByRole("button", { name: "Save name" }).click();
  await expect(header.getByText("Saturday at the Harp", { exact: true })).toBeVisible();
  await expect(page.getByText(`@${ME} renamed the group to “Saturday at the Harp”.`, { exact: true })).toBeVisible();

  await editDetails();
  const crop = await choosePhoto("Add group photo");
  await page.screenshot({ path: testInfo.outputPath("group-photo-crop-390.png") });
  await crop.getByRole("button", { name: "Use photo" }).click();
  await expect(details.getByText("Group photo saved.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(photo).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("group-photo-thread-390.png") });

  await page.getByRole("link", { name: "Back to inbox" }).click();
  const row = page.getByRole("link", { name: /Saturday at the Harp/ });
  await expect(row.locator(".messageAvatarGroup img")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("group-photo-inbox-390.png") });
  await row.click();
  await expect(photo).toBeVisible();
  const originalPhoto = await photo.getAttribute("src");
  await editDetails();
  await (await choosePhoto("Replace group photo")).getByRole("button", { name: "Use photo" }).click();
  await expect(details.getByText("Group photo saved.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(photo).toBeVisible();
  await expect(photo).not.toHaveAttribute("src", originalPhoto ?? "");
  await editDetails();
  await details.getByRole("button", { name: "Remove photo" }).click();
  await expect(details.getByText("Group photo removed.")).toBeVisible();
  await details.getByRole("button", { name: "Close" }).click();
  await expect(header.locator(".messageAvatarGroup svg")).toBeVisible();
  await expect(page.getByText(`@${ME} removed the group photo.`, { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  expect(photoWrites).toBe(2);
});
