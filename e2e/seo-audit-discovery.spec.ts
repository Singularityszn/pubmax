import { expect, test } from "@playwright/test";

test.describe("completed public discovery documents without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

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

  for (const record of [
    { slug: "prospect-of-whitby", sameAs: ["https://en.wikipedia.org/wiki/Prospect_of_Whitby"] },
    { slug: "the-grapes", sameAs: ["https://en.wikipedia.org/wiki/The_Grapes,_Limehouse"] },
    { slug: "black-lion", sameAs: ["https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"] },
    { slug: "white-lion", sameAs: ["https://en.wikipedia.org/wiki/The_White_Lion,_Putney"] },
    { slug: "the-old-pack-horse", sameAs: ["https://en.wikipedia.org/wiki/Old_Pack_Horse"] },
  ] as const) {
    test(`historic ${record.slug} serves its grounded identity and canonical without JavaScript`, async ({ page }) => {
      expect((await page.goto(`/historic/${record.slug}`))?.status()).toBe(200);
      const canonical = `https://pubmaxxing.com/historic/${record.slug}`;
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
      expect(landmarks[0]?.sameAs).toEqual(record.sameAs);
      if (record.slug === "the-grapes") {
        await expect(page.locator('a[href="https://www.alastairhiltonphotographer.com/product-page/the-grapes"]').first()).toBeVisible();
      }
      if (record.slug === "black-lion") {
        // The Hammersmith page cites only its own pub, never the Kilburn namesake.
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"]').first()).toBeVisible();
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/Black_Lion,_Kilburn"]')).toHaveCount(0);
      }
      if (record.slug === "the-old-pack-horse") {
        // The page cites the pub's real article, never a title that does not exist.
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/Old_Pack_Horse"]').first()).toBeVisible();
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/The_Old_Pack_Horse,_Chiswick"]')).toHaveCount(0);
      }
      if (record.slug === "white-lion") {
        // The Putney page cites only its own pub, never the Covent Garden namesake.
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/The_White_Lion,_Putney"]').first()).toBeVisible();
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/White_Lion,_Covent_Garden"]')).toHaveCount(0);
      }
    });
  }

  test("Victoria and Victorian Soho expose prices and map arrivals", async ({ page, request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();

    expect((await page.goto("/area/victoria"))?.status()).toBe(200);
    await expect(page).toHaveTitle(/^Cheapest pints in Victoria - prices checked [A-Z][a-z]{2} \d{4} \| PUBMAXX$/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com/area/victoria");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
    await expect(page.locator(".drinkBrandDirectory__from")).toHaveText(
      /^The cheapest listed pint in Victoria is £2\.99 at The Willow Walk \(Bud Light, checked \d{1,2} [A-Z][a-z]+ \d{4}\)\.$/,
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
