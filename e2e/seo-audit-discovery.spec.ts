import { expect, test } from "@playwright/test";

test.describe("completed public discovery documents without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the Pint Index keeps its figures public without offering CSV downloads", async ({ page, request }) => {
    for (const path of ["/pint-index", "/pint-index/2026-11"]) {
      expect((await page.goto(path))?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("main [download], main a[href*='.csv'], main a[href^='data:text/csv']")).toHaveCount(0);
      const graphs = await page.locator('script[type="application/ld+json"]').allTextContents();
      expect(graphs.join("")).not.toMatch(/DataDownload|text\/csv|data\.csv/i);
      if (path === "/pint-index/2026-11") {
        await expect(page.getByRole("heading", { name: "Borough league table" })).toBeVisible();
        expect(graphs.join("")).toContain("https://pubmaxxing.com/pint-index/2026-11#dataset");
      }
      for (const method of ["GET", "HEAD"]) {
        const response = await request.fetch(`${path}/data.csv`, { method, maxRedirects: 0 });
        expect(response.status()).toBe(404);
      }
    }
  });

  test("known legacy venues redirect directly to their canonical pub section", async ({ request }) => {
    for (const [route, section] of [["ledger", "ledger"], ["bar-tab", "tab"], ["board", "board"]]) {
      for (const [id, canonicalId] of [["venue-xjf3n0", "venue-xjf3n0"], ["venue-7dqmn6", "venue-cnzol4"]]) {
        const path = `/${route}/${id}?src=shared&tag=a&tag=b`;
        const response = await request.get(path, { maxRedirects: 0 });
        expect(response.status(), path).toBe(308);
        const locations = response.headersArray().filter(({ name }) => name.toLowerCase() === "location");
        expect(locations, path).toHaveLength(1);
        const destination = new URL(locations[0]!.value, response.url());
        expect(`${destination.pathname}${destination.hash}`, path).toBe(`/pubs/${canonicalId}#${section}`);
        expect(destination.searchParams.get("src")).toBe("shared");
        expect(destination.searchParams.getAll("tag")).toEqual(["a", "b"]);
        expect(destination.searchParams.has("__legacyVenueSection")).toBe(false);
        expect((await request.get(`/pubs/${canonicalId}`, { maxRedirects: 0 })).status()).toBe(200);
      }
    }
  });

  // __tests__/historicSchema.test.tsx checks which sources each pub cites.
  test("a historic pub serves its grounded identity and canonical without JavaScript", async ({ page }) => {
    expect((await page.goto("/historic/black-lion"))?.status()).toBe(200);
    const canonical = "https://pubmaxxing.com/historic/black-lion";
    const link = page.locator('link[rel="canonical"]');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href", canonical);
    const graphs = await page.locator('script[type="application/ld+json"]').allTextContents();
    const nodes = graphs.flatMap((text) => {
      const parsed = JSON.parse(text) as Record<string, unknown> | Array<Record<string, unknown>>;
      return Array.isArray(parsed) ? parsed : [parsed];
    });
    const landmarks = nodes.filter((node) => node["@type"] === "LandmarksOrHistoricalBuildings");
    expect(landmarks).toHaveLength(1);
    expect(landmarks[0]?.url).toBe(canonical);
  });

  test("Victoria and Victorian Soho expose prices and map arrivals", async ({ page, request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();

    expect((await page.goto("/area/victoria"))?.status()).toBe(200);
    await expect(page).toHaveTitle(/^Cheapest pints in Victoria - prices checked [A-Z][a-z]{2} \d{4} \| PUBMAXX$/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com/area/victoria");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
    await expect(page.locator(".drinkBrandDirectory__from")).toHaveText(
      /^The cheapest listed pint in Victoria is £\d+\.\d{2} at .+ \(.+, checked \d{1,2} [A-Z][a-z]+ \d{4}\)\.$/,
    );
    await expect(page.getByRole("link", { name: "Open Victoria on the map" })).toHaveAttribute("href", "/map?area=victoria");
    expect(sitemap).toContain("<loc>https://pubmaxxing.com/area/victoria</loc>");

    expect((await page.goto("/routes/victorian-soho"))?.status()).toBe(200);
    await expect(page).toHaveTitle("Victorian Soho: a free, self-guided London pub crawl | PUBMAXX");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com/routes/victorian-soho");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
    await expect(page.getByText(/The whole route is.*straight-line estimate/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Plan the Victorian Soho crawl on the map" }))
      .toHaveAttribute("href", /^\/map\?mode=build&pubs=venue-/);
    expect(sitemap).toContain("<loc>https://pubmaxxing.com/routes/victorian-soho</loc>");
  });
});
