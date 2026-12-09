import { expect, test, type Page, type TestInfo } from "@playwright/test";

import type { ConversationDTO } from "../lib/messages";
import {
  ACCOUNTS,
  DEVICE_ACCOUNTS_KEY,
  installAuthDoubles,
  seedSignedIn,
  switchRememberedAccount,
} from "./helpers/authDoubles";

type DirectoryMode = "normal" | "fail-first-hari";
type OpenedMessage = Record<string, unknown>;
type Thread = {
  id: string;
  kind: "direct" | "group";
  members: string[];
  title?: string;
};
type PickerJournal = {
  opened: OpenedMessage[];
  sent: OpenedMessage[];
};

const PEOPLE = [
  { id: "profile-hari", handle: "hari", displayName: "Hari" },
  { id: "profile-maisie", handle: "maisie", displayName: "Maisie" },
  { id: "profile-jane", handle: "jane", displayName: "Jane" },
];

async function installPickerFixture(
  page: Page,
  directoryMode: DirectoryMode = "normal",
  people = PEOPLE,
): Promise<PickerJournal> {
  const stub = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await stub.signedInAs("A");
  await page.addInitScript((handle) => {
    window.localStorage.setItem("pubmax_handle", handle);
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  }, ACCOUNTS.A.handle);

  const journal: PickerJournal = { opened: [], sent: [] };
  let failHariOnce = directoryMode === "fail-first-hari";
  let activeThread: Thread | null = null;
  const messages: Array<Record<string, unknown>> = [];

  await page.route("**/api/profiles/search**", async (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    if (query === "hari" && failHariOnce) {
      failHariOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
        body: JSON.stringify({ error: "directory unavailable" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "cache-control": "no-store" },
      body: JSON.stringify({
        matches: people.filter((person) => person.handle.startsWith(query ?? "")),
      }),
    });
  });

  await page.route("**/api/messages**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/messages" && request.method() === "POST") {
      const body = (request.postDataJSON() ?? {}) as OpenedMessage;
      journal.opened.push(body);
      const handle = typeof body.handle === "string" ? body.handle : ACCOUNTS.A.handle;
      let createdThread: Thread;
      if (body.action === "open-group") {
        const participants = Array.isArray(body.participants)
          ? body.participants.filter((item): item is string => typeof item === "string")
          : [];
        createdThread = {
          id: "group-hari-maisie",
          kind: "group",
          members: [handle, ...participants],
          ...(typeof body.title === "string" ? { title: body.title } : {}),
        };
      } else {
        const other = typeof body.other === "string" ? body.other : "hari";
        createdThread = {
          id: `dm-${other}`,
          kind: "direct",
          members: [handle, other],
        };
      }
      activeThread = createdThread;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ conversationId: createdThread.id }),
      });
      return;
    }
    if (path === "/api/messages") {
      const lastMessage = messages.at(-1);
      const conversations: ConversationDTO[] = activeThread ? [{
        id: activeThread.id,
        kind: activeThread.kind,
        otherHandle: activeThread.members[1],
        memberHandles: activeThread.members,
        ...(activeThread.title ? { title: activeThread.title } : {}),
        ...(typeof lastMessage?.body === "string" ? { lastBody: lastMessage.body } : {}),
        lastAt: typeof lastMessage?.createdAt === "string" ? lastMessage.createdAt : "2026-10-01T19:00:00.000Z",
        lastFromMe: lastMessage?.senderHandle === ACCOUNTS.A.handle,
        unread: 0,
      }] : [];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "cache-control": "no-store" },
        body: JSON.stringify({ conversations }),
      });
      return;
    }
    if (request.method() === "POST") {
      const body = (request.postDataJSON() ?? {}) as OpenedMessage;
      journal.sent.push(body);
      const message = {
        id: `message-synthetic-${journal.sent.length}`,
        conversationId: activeThread?.id ?? "group-hari-maisie",
        senderHandle: ACCOUNTS.A.handle,
        body: typeof body.body === "string" ? body.body : "",
        createdAt: "2026-10-01T19:00:00.000Z",
        read: false,
        flagged: false,
      };
      messages.push(message);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ message }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        messages,
        ...(activeThread
          ? {
              conversation: {
                id: activeThread.id,
                kind: activeThread.kind,
                members: activeThread.members,
                ...(activeThread.title ? { title: activeThread.title } : {}),
              },
            }
          : {}),
      }),
    });
  });

  return journal;
}

async function openHariPicker(page: Page) {
  await page.goto("/messages");
  await page.getByRole("button", { name: "New message" }).click();
  const dialog = page.getByRole("dialog", { name: "New message", exact: true });
  await dialog.getByRole("textbox", { name: "Search people" }).fill("hari");
  await expect(dialog.getByRole("button", { name: "Message @hari" })).toBeVisible();
  return dialog;
}

async function recordPickerJournal(testInfo: TestInfo, opened: OpenedMessage[]) {
  await testInfo.attach("synthetic-picker-requests", {
    body: JSON.stringify(opened, null, 2), contentType: "application/json",
  });
}

function latch() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

test("switching the mounted account cancels the old picker and uses the new sender", async ({ page, context }, testInfo) => {
  const journal = await installPickerFixture(page);
  await page.evaluate(({ key, accounts }) => {
    window.localStorage.setItem(key, JSON.stringify(Object.values(accounts).map((a) => ({
      userId: a.id, refreshToken: a.refreshToken, email: a.email, handle: a.handle, lastActiveAt: Date.now(),
    }))));
  }, { key: DEVICE_ACCOUNTS_KEY, accounts: ACCOUNTS });
  const control = await context.newPage();
  await control.setViewportSize({ width: 1440, height: 900 });
  await installAuthDoubles(control);
  await control.goto("/messages");
  await expect(control.getByRole("button", { name: /Account options/ }).first()).toBeVisible();
  const started = latch();
  const release = latch();
  page.once("close", release.release);
  const finished = latch();
  await page.route("**/api/messages", async (route) => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    if (body?.handle !== ACCOUNTS.A.handle) return route.fallback();
    started.release();
    await release.promise;
    try { await route.fulfill({ json: { conversationId: "old-account-late-thread" } }); }
    finally { finished.release(); }
  });
  const dialog = await openHariPicker(page);
  await dialog.getByRole("button", { name: "Message @hari" }).click();
  await started.promise;
  await switchRememberedAccount(control, "A", "B");
  await expect(dialog).toBeHidden();
  release.release();
  await finished.promise;
  await page.getByRole("button", { name: "New message" }).click();
  await dialog.getByRole("textbox", { name: "Search people" }).fill("maisie");
  await dialog.getByRole("button", { name: "Message @maisie" }).click();
  await expect(page).toHaveURL(/\/messages\/dm-maisie$/);
  expect(journal.opened).toEqual([{ action: "open", handle: ACCOUNTS.B.handle, other: "maisie" }]);
  await page.screenshot({ path: testInfo.outputPath("new-account-thread.png") });
  await recordPickerJournal(testInfo, journal.opened);
  await control.close();
});
