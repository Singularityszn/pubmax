import { expect, test } from "@playwright/test";

import { addSessionHint, installAuthDoubles } from "./helpers/authDoubles";
import { openHeaderThemeControl } from "./helpers/headerThemeControl";

test.describe("prepared briefs after hydration", () => {
  test.use({ timezoneId: "America/New_York" });

  test("/today keeps its serialized London preparation label after hydration", async ({ page, baseURL }) => {
    await installAuthDoubles(page);
    await page.goto("/nearby");
    await page.evaluate(() => localStorage.setItem("__e2e_signed_in_account", "A"));
    await addSessionHint(page, baseURL!);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto("/today");
    const html = await response!.text();
    const serialized = await page.evaluate((documentHtml) =>
      new DOMParser().parseFromString(documentHtml, "text/html")
        .querySelector('[data-testid="brief-prepared-at"] time')?.textContent,
    html);
    expect(serialized).toMatch(/ (?:GMT|BST)$/);

    // A successful theme toggle proves the client has attached before comparing.
    const initialTheme = await page.locator("html").getAttribute("data-theme");
    await expect(async () => {
      await (await openHeaderThemeControl(page)).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", initialTheme === "dark" ? "light" : "dark", { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByTestId("brief-prepared-at").locator("time")).toHaveText(serialized!);
    expect(errors).toEqual([]);
  });
});

for (const width of [390, 1440]) {
  test(`crawl estimate names its straight-line basis at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/crawls?pack=old-london");
    await expect(page.locator("main")).toHaveAttribute("data-venue-index-status", "ready");
    const featured = page.locator("#victorian-soho.curatedFeaturedCard");
    await expect(featured).toContainText("straight-line estimate");
    await expect(featured).not.toContainText(/\d+ min walk/);
    await expect(featured.getByRole("link", { name: /Plan the Victorian Soho crawl/ }))
      .toHaveAttribute("href", /\/map\?mode=build&pubs=/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test.describe("completed public discovery documents without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the legacy homepage alias redirects to the canonical homepage", async ({ request }) => {
    const response = await request.get("/index", { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe("/");
  });

  test("an unknown venue, city or Pint Index edition answers 404 in the status line, not only in its words", async ({ request }) => {
    for (const path of ["/ledger/venue-nope", "/bar-tab/venue-nope", "/board/venue-nope", "/pubs/venue-nope", "/map/atlantis", "/pint-index/2099-12", "/pint-index/garbage"]) {
      expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
    }
    expect((await request.get("/map/manchester", { maxRedirects: 0 })).status()).toBe(200);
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

  test("homepage exposes planning and price-discovery doors in completed HTML", async ({ page }) => {
    expect((await page.goto("/"))?.status()).toBe(200);
    await expect(page).toHaveTitle("PUBMAXX | Cheap pints, pubs and bars in London");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com");
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /Plan a crawl and share the route with your mates/);
    await expect(page.getByRole("link", { name: /^Open the map(?: →)?$/u })).toHaveAttribute("href", /^\/map(\?|$)/);
    await expect(page.getByRole("link", { name: "Pick your city", exact: true })).toHaveAttribute("href", "/places");
    await expect(page.getByRole("link", { name: "London pub crawl routes", exact: true })).toHaveAttribute("href", "/crawls");
    await expect(page.locator("#faq")).toContainText("sign in if asked");
    const graph = await page.locator('script[type="application/ld+json"]').first().textContent();
    const nodes = JSON.parse(graph ?? "[]") as Array<Record<string, unknown>>;
    const website = nodes.find((node) => node["@type"] === "WebSite");
    const organization = nodes.find((node) => node["@type"] === "Organization");
    expect(website?.["@id"]).toBe("https://pubmaxxing.com/#website");
    expect(website?.description).toContain("planning crawls with friends and sharing routes");
    expect(organization?.["@id"]).toBe("https://pubmaxxing.com/#organization");
    expect(organization).not.toHaveProperty("sameAs");
    expect(nodes.map((node) => node["@type"])).not.toContain("FAQPage");
  });

  for (const record of [
    { slug: "prospect-of-whitby", sameAs: ["https://en.wikipedia.org/wiki/Prospect_of_Whitby"] },
    { slug: "the-grapes", sameAs: ["https://en.wikipedia.org/wiki/The_Grapes,_Limehouse"] },
    { slug: "black-lion", sameAs: ["https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"] },
    { slug: "white-lion", sameAs: ["https://en.wikipedia.org/wiki/The_White_Lion,_Putney"] },
    { slug: "the-old-pack-horse", sameAs: null },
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
      if (record.sameAs === null) {
        // The two cited identities remain unresolved. The served page must not
        // assert that their descriptions or locations identify one building.
        expect(landmarks).toHaveLength(0);
        const pages = nodes.filter((node) => node["@type"] === "WebPage" && node.url === canonical);
        expect(pages).toHaveLength(1);
        expect(pages[0]?.name).toBe("The Old Pack Horse");
        for (const claim of ["sameAs", "description", "address", "geo"]) {
          expect(pages[0]).not.toHaveProperty(claim);
        }
      } else {
        expect(landmarks).toHaveLength(1);
        expect(landmarks[0]?.url).toBe(canonical);
        expect(landmarks[0]?.sameAs).toEqual(record.sameAs);
      }
      if (record.slug === "the-grapes") {
        await expect(page.locator('a[href="https://www.alastairhiltonphotographer.com/product-page/the-grapes"]').first()).toBeVisible();
      }
      if (record.slug === "black-lion") {
        // The Hammersmith page cites only its own pub, never the Kilburn namesake.
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"]').first()).toBeVisible();
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/Black_Lion,_Kilburn"]')).toHaveCount(0);
      }
      if (record.slug === "white-lion") {
        // The Putney page cites only its own pub, never the Covent Garden namesake.
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/The_White_Lion,_Putney"]').first()).toBeVisible();
        await expect(page.locator('a[href="https://en.wikipedia.org/wiki/White_Lion,_Covent_Garden"]')).toHaveCount(0);
      }
    });
  }

  test("About explains anonymous saves and account features without JavaScript", async ({ page }) => {
    expect((await page.goto("/about"))?.status()).toBe(200);
    const description = page.locator('section[aria-labelledby="map"]');
    await expect(description).toContainText("Browse pubs, save them and plan a crawl on this device without an account");
    await expect(description).toContainText("Sign in to keep the crawl, send its invite link");
    await expect(description).toContainText("sync saves, log prices and use Social");
  });

  test("Victoria and Victorian Soho expose prices and map arrivals", async ({ page, request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();

    expect((await page.goto("/area/victoria"))?.status()).toBe(200);
    await expect(page).toHaveTitle(/^Cheapest pints in Victoria - prices checked [A-Z][a-z]{2} \d{4} \| PUBMAXX$/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com/area/victoria");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /^index, follow/);
    await expect(page.locator(".drinkBrandDirectory__from")).toHaveText(
      /^The cheapest listed pint in Victoria is £4\.39 at The Willow Walk \(Bud Light, checked \d{1,2} [A-Z][a-z]+ \d{4}\)\.$/,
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

  test("crawl directory exposes the named routes and ordered map links", async ({ page }) => {
    const response = await page.goto("/crawls");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "London pub crawl routes" })).toBeVisible();
    for (const name of ["Victorian Soho", "Camden Market crawl", "Borough Market crawl", "Fleet Street & the Writers"]) {
      const link = page.getByRole("link", { name: `Plan the ${name} crawl on the map` });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", /\/map\?mode=build&pubs=venue-/);
    }
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://pubmaxxing.com/crawls");
  });

  test("Pint Index is indexable and publishes the borough league without the retired June edition", async ({ page }) => {
    const response = await page.goto("/pint-index");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("London pint prices by borough and fare zone | PUBMAXX");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("London pint prices by borough and fare zone");
    await expect(page.getByRole("heading", { name: "By fare zone", exact: true })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
    await expect(page.locator('a[href="/pint-index/2026-06"]')).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Borough league table" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Download the CSV" })).toHaveAttribute("href", "/pint-index/data.csv");
  });

  test("Tonight renders curated Vibes for visitors and stays out of search", async ({ page, request }) => {
    const response = await page.goto("/tonight");
    expect(response?.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", "https://pubmaxxing.com/tonight/opengraph-image");
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute("content", "https://pubmaxxing.com/tonight/opengraph-image");
    await expect(page.getByTestId("tonight-screen")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await (await request.get("/sitemap.xml")).text()).not.toContain("<loc>https://pubmaxxing.com/tonight</loc>");
  });
});
