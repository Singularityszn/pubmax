import { expect, test } from "@playwright/test";

const site = "https://pubmaxxing.com";
const routes = [
  { path: "/map", title: "London pub map", image: "/api/city-map-card?city=london" },
  { path: "/pal", title: "Plan your night with Pub Pal", image: "/pal/circuit-robin-512.png" },
];

test("the sitemap advertises Pub Pal's public introduction once", async ({ request }) => {
  const response = await request.get("/sitemap.xml");
  expect(response.status()).toBe(200);
  const xml = await response.text();
  expect(xml.match(/<loc>https:\/\/pubmaxxing\.com\/pal<\/loc>/g)).toHaveLength(1);
  expect(xml).not.toContain("/pal/chat");
});

for (const route of routes) {
  test(`${route.path} publishes its own metadata without JavaScript`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      expect((await page.goto(route.path))?.status()).toBe(200);
      await expect(page).toHaveTitle(`${route.title} | PUBMAXX`);
      const canonical = page.locator('link[rel="canonical"]');
      await expect(canonical).toHaveCount(1);
      await expect(canonical).toHaveAttribute("href", `${site}${route.path}`);
      for (const [selector, content] of [
        ['meta[property="og:title"]', route.title],
        ['meta[property="og:url"]', `${site}${route.path}`],
        ['meta[property="og:image"]', `${site}${route.image}`],
        ['meta[name="twitter:title"]', route.title],
        ['meta[name="twitter:image"]', `${site}${route.image}`],
      ] as const) {
        const tag = page.locator(selector);
        await expect(tag).toHaveCount(1);
        await expect(tag).toHaveAttribute("content", content);
      }
      if (route.path === "/map") {
        await expect(page.locator("h1")).toHaveCount(1);
        await expect(page.locator("h1")).toHaveText("London pub map");
      }
    } finally {
      await context.close();
    }
  });
}

for (const width of [390, 1440]) {
  test(`the loaded map retains one London heading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    expect((await page.goto("/map"))?.status()).toBe(200);
    await expect(page.locator(".mapStage")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("h1")).toHaveText("London pub map");
    await expect(page.locator("h1")).toHaveCSS("position", "absolute");
  });
}

test("missing shared profile cards render a useful 404 without JavaScript", async ({ request }) => {
  for (const kind of ["been", "boroughs", "top-ten"]) {
    const response = await request.get(`/u/fake/${kind}/fake`);
    expect(response.status(), kind).toBe(404);
    const { JSDOM } = await import("jsdom");
    const document = new JSDOM(await response.text()).window.document;
    const main = document.querySelector("main");
    expect(main?.querySelector("h1")?.textContent?.trim(), kind).toBeTruthy();
    expect(main?.querySelector('a[href="/map"]')?.textContent?.trim(), kind).toBeTruthy();
  }
});
