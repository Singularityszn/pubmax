import { chromium, expect, test } from "@playwright/test";

test("the real Chromium worker shows a message push and collapses the next one for the same thread", async ({ baseURL }, testInfo) => {
  const context = await chromium.launchPersistentContext(testInfo.outputPath("notification-profile"), { baseURL, channel: process.env.UI_UX_BROWSER_CHANNEL ?? "chromium", headless: process.env.PW_MESSAGE_PUSH_HEADED !== "1" });
  const page = context.pages()[0];
  try {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === baseURL && ["/", "/map", "/tonight"].includes(url.pathname)) {
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Public offline shell fixture</title>" });
      }
      return route.continue();
    });
    await page.goto("/offline.html");
    await context.grantPermissions(["notifications"], { origin: new URL(page.url()).origin });
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js?v=message-notification-proof&message-previews=1");
      await navigator.serviceWorker.ready;
    });
    const worker = context.serviceWorkers().find((candidate) => candidate.url().includes("/sw.js"));
    expect(worker).toBeDefined();
    const payload = { title: "New message", body: "Open PubMaxxing to read it.", tag: "message:thread-proof", data: { kind: "message", recipientId: "recipient-proof", url: "/messages/thread-proof" } };
    const dispatch = (data: typeof payload) => worker!.evaluate((data) => {
      const scope = self as unknown as { PushEvent: new (type: string, init: { data: string }) => Event; dispatchEvent(event: Event): boolean };
      scope.dispatchEvent(new scope.PushEvent("push", { data: JSON.stringify(data) }));
    }, data);
    const read = () => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return (await registration?.getNotifications() ?? []).map((notification) => ({ title: notification.title, body: notification.body, tag: notification.tag, data: notification.data }));
    });
    await dispatch(payload);
    await expect.poll(read).toEqual([{ title: payload.title, body: payload.body, tag: payload.tag, data: { url: payload.data.url, recipientId: payload.data.recipientId } }]);
    await dispatch({ ...payload, body: "Another message is waiting." });
    await expect.poll(read).toEqual([{ title: payload.title, body: "Another message is waiting.", tag: payload.tag, data: { url: payload.data.url, recipientId: payload.data.recipientId } }]);
  } finally {
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      for (const notification of await registration?.getNotifications() ?? []) notification.close();
      await registration?.unregister();
    }).catch(() => undefined);
    await context.close();
  }
});
