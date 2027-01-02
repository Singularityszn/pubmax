import { describe, it, expect, beforeAll, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import sitemap from "@/app/sitemap";
import { DATA_CREDITS_PATH } from "@/lib/dataCredits";
import { searchablePintPub } from "@/lib/searchPubPagesBuild.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { PUBLIC_UPDATES } from "@/lib/publicUpdates";
import { submitIndexNow } from "@/scripts/indexnow";
import type { MetadataRoute } from "next";

const NEWEST_UPDATE = PUBLIC_UPDATES.map((update) => update.date).toSorted().at(-1)!;
const DAY_AFTER_NEWEST_UPDATE = new Date(Date.parse(`${NEWEST_UPDATE}T00:00:00Z`) + 86_400_000)
  .toISOString().slice(0, 10);

// The number of static hub URLs the generator emits (the fixed list in
// app/sitemap.ts). Kept here so a
// change to that list is a conscious test edit. Includes /about (founder story
// + press kit hub), /founders (the numbered public wall of the first hundred
// claimed handles), the two legal content pages (/privacy, /terms), the data
// credits page (/credits) linked from the site footer, /account/delete, the
// public account-deletion page Play Console holds in its Data safety form and
// expects to be able to open, /spoons-value, the national Wetherspoon units-per-tenner ranking,
// /price-pulse, the weekly Price Pulse and its "Where your £6 goes" explainer, and
// /time-machine, the pint price time machine over the dated history file.
// The public /feedback, /updates and /pal pages also belong in this list.
// /pub-crawl-cost is the public calculator. /guides carries pub of the week,
// short crawl guides and the oldest cited pubs.

// Wave S1.2 — sitemap sanity. Runs the real generator against the bundled
// dataset (process.cwd() is the repo root in tests, so public/data/*.json is
// read for real). Asserts the shape and, critically, that NO token/UGC/auth
// surface ever leaks into the sitemap.

const SITE = "https://pubmaxxing.com";

// Every prefix app/robots.ts disallows must be absent from the sitemap.
const FORBIDDEN_SUBSTRINGS = [
  "/api/",
  "/admin",
  "/p/",
  "/rounds/",
  "/plan/",
  "/bar-tab/",
  "/messages",
  "/profile",
  "/activity",
  "/auth",
  "/discover",
  "/drinks",
  "/feed",
  "/stories",
];

describe("sitemap()", () => {
  let entries: MetadataRoute.Sitemap;
  let urls: string[];

  beforeAll(async () => {
    entries = await sitemap();
    urls = entries.map((e) => e.url);
  });

  it("needs a pint price of a stated size and five drinks from the pub's own menu", async () => {
    const pub = (await ukBasePubsInBounds({ south: -90, north: 90, west: -180, east: 180 })).find(({ id }) => id === "venue-uk-n1455197864")!;
    const now = Date.parse("2026-12-22T12:00:00Z");
    const row = (drinkLabel: string, category = "soft-drink", servingSize?: string): UkPriceBundleRow => ({
      venueId: pub.id, name: pub.name, category, priceGbp: 5, lane: "site-harvest", standing: "listed", sourceUrl: "https://example.org/menu",
      publisher: "example.org", observedAt: "2026-12-15T12:00:00Z", basis: null, sampleSize: null, drinkLabel, ...(servingSize ? { servingSize } : {}),
    });
    const soft = ["Coca-Cola", "Lemonade", "Orange Juice", "Tonic Water"].map((name) => row(name));
    const search = (rows: UkPriceBundleRow[]) => searchablePintPub({ ...pub, listedPint: [500, "2026-12-15"] }, rows, now);
    expect(search([row("Guinness", "beer", "Pint"), ...soft])).toMatchObject({ pint: { priceGbp: 5, pintName: "Guinness", observedOn: "2026-12-15" } });
    expect(search([row("Guinness", "beer", "Pint"), ...soft.slice(1)])).toBeNull();
    expect(search([row("Guinness", "beer"), ...soft])).toBeNull();
    expect(search([row("Guinness", "beer", "Half"), ...soft])).toBeNull();
  });

  it("uses an appended newer release to date the updates page", async () => {
    // sitemap() reads the list on each call, so the loaded packs can be reused.
    const updates = PUBLIC_UPDATES as unknown as { id: string; date: string; title: string; changes: string[] }[];
    updates.push({ id: "appended-release", date: DAY_AFTER_NEWEST_UPDATE, title: "A newer release", changes: ["A verified change."] });
    try {
      const update = (await sitemap()).find((entry) => entry.url === `${SITE}/updates`);
      expect(new Date(update!.lastModified!).toISOString()).toBe(`${DAY_AFTER_NEWEST_UPDATE}T00:00:00.000Z`);
    } finally {
      updates.pop();
    }
  });

  it("lists the credits page", () => {
    expect(urls).toContain(`${SITE}${DATA_CREDITS_PATH}`);
  });

  it("accepts every sitemap page in an IndexNow dry run", async () => {
    expect(urls).toContain(`${SITE}/historic?listed=1`);
    await expect(submitIndexNow(urls)).resolves.toEqual({ pages: urls.length, submitted: 0 });
  });

  it.each(["listed=0", "listed=1&token=private", "listed=1#map"])(
    "rejects the whole batch for a noncanonical historic query %s",
    async (query) => {
      await expect(submitIndexNow([SITE, `${SITE}/historic?${query}`])).rejects.toThrow("canonical public");
    },
  );

  it("advertises no token / UGC / auth surface", () => {
    for (const url of urls) {
      const pathname = new URL(url).pathname;
      for (const bad of FORBIDDEN_SUBSTRINGS) {
        // The private /feed family does not include the public /feedback page.
        const forbidden = bad === "/feed"
          ? pathname === bad || pathname.startsWith(`${bad}/`)
          : url.includes(bad);
        expect(forbidden, `${url} must not advertise ${bad}`).toBe(false);
      }
    }
  });
});

// A SITEMAP-LISTED ROUTE CARRIES A BUDGET.
//
// The sitemap is the list of pages we ASK a crawler and a stranger to open, and
// perf/route-budgets.json is the only gate that measures what a page costs. A
// family on the first list and off the second is a page that reads as a pass
// and can never fail again: /spoons-value was crawlable, sitemap-listed and
// unbudgeted while serving 683 KB of HTML over 806 server-rendered table rows,
// the heaviest document the site publishes. scripts/check-budget-ratchet.mjs
// already refuses the REMOVAL of a budgeted route on that reasoning; it has no
// rule for a crawlable route that was never added, and this is that rule.
//
// A FAMILY is what is checked, not a URL: the sitemap lists 1,995 /ledger/{id}
// pages and one of them is measured, which is the honest shape of the budget
// (perf/route-budgets.json holds concrete instances, /map/london included).
//
// BUDGET_EXEMPT_FAMILIES is EMPTY, and it may only ever shrink back to empty: a
// row there is a family we advertise and do not measure, and it has to argue
// its own case in one sentence.
