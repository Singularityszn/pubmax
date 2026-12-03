import { test as base } from "@playwright/test";

// The e2e server is a production build, so it keeps production rate limits
// (lib/e2eRateLimitAllowance.ts). Every worker reaches it from loopback, so
// without this all tests share one per-address budget and a busy shard gets
// 429. Off Vercel the server reads x-real-ip, so each test sends its own.
let serial = 0;

export const test = base.extend<{ ownClientIp: string }>({
  ownClientIp: async ({}, provide, testInfo) => {
    serial += 1;
    // workerIndex is new for a replacement worker, whose serial starts again.
    await provide(`10.${testInfo.workerIndex % 256}.${(serial >> 8) & 255}.${serial & 255}`);
  },
  page: async ({ page, baseURL, ownClientIp }, provide) => {
    const origin = new URL(baseURL!).origin;
    await page.route(
      (url) => url.origin === origin && url.pathname.startsWith("/api/"),
      (route) => route.fallback({ headers: { ...route.request().headers(), "x-real-ip": ownClientIp, "x-forwarded-for": ownClientIp } }),
    );
    await provide(page);
  },
  request: async ({ playwright, baseURL, ownClientIp }, provide) => {
    const request = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { "x-real-ip": ownClientIp, "x-forwarded-for": ownClientIp },
    });
    await provide(request);
    await request.dispose();
  },
});

export { expect } from "@playwright/test";
