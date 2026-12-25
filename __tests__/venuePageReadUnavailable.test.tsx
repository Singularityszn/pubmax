// A READ WE COULD NOT RUN IS NOT A PUB THAT DOES NOT EXIST.
//
// astra-review P1-2. `/bar-tab/[id]` and `/ledger/[id]` call `lookupVenueDetail`,
// the same module as `/api/venue/[id]`. That module asks `lookupCanonicalVenueId`
// first. `resolveCanonicalVenueId` is the wrong door here: it turns an
// unreadable alias file into the original id, and the not-found card would
// swallow a read we could not run. An unavailable alias lookup renders the
// read-unavailable surface, and the next request reads the file again. A
// missing id calls Next's notFound(), so the document answers a real 404 and
// never a 200 "not here" page. A famous-venue seed that the
// old dataset index never held still opens, because the detail module folds
// those seeds.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VENUE_ALIAS_FILES } from "@/lib/venueAliasesFile.mjs";

vi.mock("@/components/pubs/PubMapClickScript", () => ({ default: () => null }));
vi.mock("server-only", () => ({}));
const venueLookup = vi.hoisted(() => ({ throwNext: false }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
vi.mock("@/lib/venueDetailIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueDetailIndex")>();
  return {
    ...actual,
    lookupVenueDetail: (id: string) => {
      if (venueLookup.throwNext) {
        venueLookup.throwNext = false;
        return Promise.reject(new Error("venue read threw"));
      }
      return actual.lookupVenueDetail(id);
    },
  };
});
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
// The Ledger's read-unavailable card is drawn by its error boundary, which
// reads the reader's own address from the router.
const ledgerPath = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return { ...actual, usePathname: () => ledgerPath.value, useRouter: () => ({ push: vi.fn() }) };
});
// The board page asks for a request before it reads; a test render has none.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/og", () => ({
  ImageResponse: class ImageResponse {
    element: unknown;

    constructor(element: unknown) {
      this.element = element;
    }
  },
}));

const aliases = vi.hoisted(() => ({
  fail: false,
  reads: 0,
}));
const bundleRead = vi.hoisted(() => ({ fail: false, rows: null as unknown[] | null }));

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  const readFile = actual.promises.readFile;
  const promises = {
    ...actual.promises,
    readFile: async (file: unknown, ...rest: unknown[]) => {
      if (typeof file === "string" && file.endsWith("uk_prices/rows.json")) {
        if (bundleRead.fail) throw new Error("EIO: i/o error, read");
        if (bundleRead.rows !== null) return JSON.stringify(bundleRead.rows);
      }
      if (typeof file === "string" && file.endsWith("venue_id_aliases.json")) {
        aliases.reads += 1;
        if (aliases.fail) throw new Error("EIO: i/o error, read");
      }
      return (readFile as (...args: unknown[]) => Promise<unknown>)(file, ...rest);
    },
  };
  return { ...actual, promises, default: { ...actual, promises } };
});

import BarTabCard from "@/app/bar-tab/[id]/opengraph-image";
import LedgerPage, { generateMetadata as barTabMetadata } from "@/app/pubs/[id]/page";
import { clampOgText } from "@/lib/ogCardText";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import { resetUkPriceBundleForTests, ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { resetVenueDetailCachesForTests, setVenueDetailIndexFileForTests, setVenueDetailRowsFileForTests } from "@/lib/venueDetailIndex";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = process.cwd();
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

const rows = JSON.parse(read("public/data/pint_prices_app_dataset.json")) as VenuePrice[];
const venue = defined(groupVenuePrices(rows)[0]);
const FAMOUS_BAR_ID = "bar-american-bar-savoy";
const FAMOUS_BAR_NAME = "American Bar at The Savoy";

// A real merged duplicate id (D1): the only id whose page read must consult the
// alias artifact, so it is the id that proves an unreadable alias file is not an
// absent pub.
const aliasDoc = JSON.parse(read("public/data/venue_id_aliases.json")) as {
  aliases: Record<string, string>;
};
const mergedId = "venue-1qxsjqv";
const mergedCanonical = groupVenuePrices(rows).find(
  (row) => row.id === aliasDoc.aliases[defined(mergedId)],
)!;

// What next/navigation's notFound() throws. Next answers 404 for it.
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

async function render(page: (props: { params: Promise<{ id: string }> }) => Promise<unknown>, id: string) {
  const element = await page({ params: Promise.resolve({ id }) });
  return renderToStaticMarkup(createElement(() => element as React.ReactElement));
}

function visibleText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(visibleText).join("");
  if (typeof node === "object" && "props" in node) {
    return visibleText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

async function renderCard(id: string): Promise<string> {
  const response = (await BarTabCard({
    params: Promise.resolve({ id }),
  })) as unknown as { element: ReactNode };
  return visibleText(response.element);
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-01T12:00:00Z"));
  bundleRead.fail = false;
  bundleRead.rows = null;
  resetUkPriceBundleForTests();
  aliases.fail = false;
  aliases.reads = 0;
  venueLookup.throwNext = false;
  resetVenueAliasesForTests();
  resetVenueDetailCachesForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  {
    surface: "the pub page",
    page: LedgerPage,
    metadata: barTabMetadata,
    base: "/pubs",
    href: `/pubs/${encodeURIComponent(venue.id)}`,
    notFoundLine: "on the tab",
    titleClass: "pubPage__emptyTitle",
  },
])("$surface when lookupCanonicalVenueId cannot read the alias file", ({ page, metadata, href, notFoundLine, titleClass }) => {
  it.each(["manifest", "detail rows"] as const)("recovers the rendered page after an unavailable %s read", async (failure) => {
    const dir = mkdtempSync(join(tmpdir(), "venue-page-recovery-"));
    const indexFile = join(dir, "venue_detail_index.json");
    const rowsFile = join(dir, "venue_details.jsonl");
    const detail = `${JSON.stringify({ id: venue.id, rows: venue.prices })}\n`;
    const index = JSON.stringify({
      version: 1, detailsFile: "venue_details.jsonl", count: 1,
      venues: { [venue.id]: { offset: 0, length: Buffer.byteLength(detail), rowCount: venue.prices.length } },
    });
    vi.stubEnv("NODE_ENV", "production");
    setVenueDetailIndexFileForTests(indexFile);
    setVenueDetailRowsFileForTests(rowsFile);
    try {
      if (failure !== "manifest") writeFileSync(indexFile, index);
      if (failure !== "detail rows") writeFileSync(rowsFile, detail);
      const failed = await render(page, venue.id);
      expect(failed).toContain("We could not load this pub");
      expect(failed).toContain("Try again");
      expect(failed).not.toContain(notFoundLine);
      writeFileSync(indexFile, index);
      writeFileSync(rowsFile, detail);
      const recovered = await render(page, venue.id);
      expect(recovered).toContain(venue.name);
      expect(recovered).not.toContain("We could not load this pub");
    } finally {
      resetVenueDetailCachesForTests();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("answers unavailable, reads again on the next request, and does not cache the failure", async () => {
    // This id is in the dataset under its own key. The old page returned it
    // without asking the alias file. The detail module asks first, so an
    // unreadable alias file is unavailable, never a found pub and never the
    // not-found card.
    aliases.fail = true;
    const markup = await render(page, venue.id);
    expect(markup).toContain("We could not load this pub");
    // One route family, one heading structure: the not-found card on these two
    // routes ships an h1, and this document must ship one too.
    expect(markup).toMatch(
      new RegExp(`<h1 class="${titleClass}">We could not load this pub</h1>`),
    );
    expect(markup).toContain("did not answer just now");
    expect(markup).toContain(`href="${href}"`);
    expect(markup).toContain("Try again");
    expect(markup).not.toContain(notFoundLine);
    expect(markup).not.toContain("moved");
    // docs/VOICE.md: never a closed door.
    expect(markup).not.toMatch(/check back later|try again later|please try again/i);
    expect(aliases.reads).toBe(1);

    // The unfurl claims nothing either way.
    const failed = await metadata({ params: Promise.resolve({ id: venue.id }) });
    expect(JSON.stringify(failed)).not.toContain(venue.name);
    expect(failed.robots).toEqual({ index: false, follow: false });
    expect(aliases.reads).toBe(2);

    // The failure was not cached: the files are readable again, and this
    // request opens every alias file and finds the pub.
    aliases.fail = false;
    const found = await metadata({ params: Promise.resolve({ id: venue.id }) });
    expect(String(found.title)).toContain(venue.name);
    expect(aliases.reads).toBe(2 + VENUE_ALIAS_FILES.length);
  });

  it.each(["venue-uk-w234967160", "venue-1137z1c"])("keeps drink servings and evidence separate for %s", async (id) => {
    const listed = {
      venueId: id, name: "The Turks Head", lane: "site-harvest", standing: "listed",
      sourceUrl: "https://example.com/drinks", publisher: "Pub menu",
      observedAt: "2026-11-22T12:00:00Z", basis: null, sampleSize: null,
    };
    bundleRead.rows = [
      { ...listed, category: "beer", drinkLabel: "Test lager", servingSize: "Pint", priceGbp: 5.5 },
      { ...listed, category: "wine", drinkLabel: "House red", servingSize: "125ml", priceGbp: 4.5 },
      { ...listed, category: "wine", drinkLabel: "House red", servingSize: "Btl", priceGbp: 24,
        sourceUrl: "https://example.com/wine", publisher: "Wine menu", observedAt: "2026-08-20T23:30:00Z" },
      { ...listed, category: "coffee", priceGbp: 3, publisher: null },
      { ...listed, category: "beer", drinkLabel: "Sample lager", servingSize: "unknown", priceGbp: 5.25 },
      { ...listed, venueId: "venue-uk-n616235574", category: "cocktail", drinkLabel: "Another pub's drink", priceGbp: 9 },
      { ...listed, category: "beer", drinkLabel: "Modelled lager", priceGbp: 6.75,
        standing: "estimate", lane: "estimate", sourceUrl: null, publisher: null, basis: "regional_baseline", sampleSize: 42 },
    ];
    const document = new JSDOM(await render(page, id)).window.document;
    const drinks = [...document.querySelectorAll('section[aria-labelledby="pub-drinks-title"] li')];
    expect(drinks).toHaveLength(5);
    for (const [name, serving, price, , , publisher] of [
      ["Test lager", "Pint", "£5.50", "drinks", "2026-11-22", "Pub menu"],
      ["House red", "125ml", "£4.50", "drinks", "2026-11-22", "Pub menu"],
      ["House red", "Btl", "£24.00", "wine", "2026-08-21", "Wine menu"],
      ["Coffee", "", "£3.00", "drinks", "2026-11-22", "https://example.com/drinks"],
      ["Sample lager", "pint", "£5.25", "drinks", "2026-11-22", "Pub menu"],
    ] as const) {
      const row = defined(drinks.find((item) => item.textContent?.includes(name) && item.textContent?.includes(serving)));
      expect(row.textContent).toContain(price);
      expect(row.textContent).not.toContain(publisher);
      expect(row.querySelector("a")).toBeNull();
      expect(row.querySelector("time")).toBeNull();
    }
    for (const name of ["Coffee"]) {
      const row = defined(drinks.find((item) => item.textContent?.includes(name)));
      expect(row.querySelectorAll("p")).toHaveLength(0);
      expect(row.textContent).not.toMatch(/unknown|not recorded/i);
    }
    expect(document.body.textContent).not.toContain("Modelled lager");
    expect(document.body.textContent).not.toContain("Another pub's drink");
  });

  it.each([
    { id: "venue-uk-w234967160", emptyLine: true },
    // The page's Price record owns the answer, so the empty section stands down.
    { id: "venue-1137z1c", emptyLine: false },
  ])("distinguishes unavailable and empty drink records for $id", async ({ id, emptyLine }) => {
    bundleRead.fail = true;
    const failed = await render(page, id);
    expect(failed).toContain("The price record did not answer just now");
    expect(failed).not.toContain('href="#pub-drinks-title"');
    expect(failed).not.toContain("No drink prices here yet");
    bundleRead.fail = false;
    bundleRead.rows = [];
    const recovered = await render(page, id);
    expect(recovered.includes("No drink prices here yet")).toBe(emptyLine);
    expect(recovered).not.toContain('href="#pub-drinks-title"');
    expect(recovered).not.toContain("No published drink prices recorded here yet");
    expect(recovered).not.toContain("The price record did not answer just now");
  });

  it.each([
    ["venue-168ndjw", "venue-172mx8n"],
    ["venue-uk-n316951209", "venue-uk-w1499736517"],
  ])("keeps current and former-id drink evidence together for %s", async (id, formerId) => {
    const listed = {
      name: "Fixture pub", lane: "site-harvest", standing: "listed",
      category: "cocktail", servingSize: "250ml", priceGbp: 123.45,
      sourceUrl: "https://example.com/current-menu", publisher: "Current fixture menu",
      observedAt: "2026-11-22T12:00:00Z", basis: null, sampleSize: null,
    };
    bundleRead.rows = [
      { ...listed, venueId: formerId, drinkLabel: "Fixture sour", priceGbp: 234.56 },
      { ...listed, venueId: formerId, drinkLabel: "Fixture spritz", priceGbp: 345.67,
        sourceUrl: "https://example.com/former-menu", publisher: "Former fixture menu",
        observedAt: "2026-04-12T12:00:00Z" },
      { ...listed, venueId: id, drinkLabel: "Fixture spritz" },
      { ...listed, venueId: "venue-unrelated-fixture", drinkLabel: "Unrelated fixture drink" },
    ];
    for (const requestedId of [id, formerId]) {
      const read = await ukPriceBundleRowsFor(requestedId);
      expect(read.status).toBe("ready");
      expect(read.rows.map((row) => [row.venueId, row.drinkLabel, row.priceGbp])).toEqual([
        [id, "Fixture spritz", 123.45],
        [formerId, "Fixture sour", 234.56],
        [formerId, "Fixture spritz", 345.67],
      ]);
    }
    await expect(render(page, formerId)).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;replace;/pubs/${id};308;`,
    });
    const document = new JSDOM(await render(page, id)).window.document;
    const drinks = [...document.querySelectorAll('section[aria-labelledby="pub-drinks-title"] li')];
    expect(drinks).toHaveLength(3);
    expect(document.querySelector('.pubPage__answer a[href="#pub-drinks-title"]')?.textContent).toBe("Drink prices");
    expect(drinks[0]?.querySelector(".priceBadge")?.textContent).toBe("£123.45");
    expect(drinks[1]?.textContent).toContain("Fixture sour");
    expect(drinks[1]?.querySelector(".priceBadge")?.textContent).toBe("£234.56");
    const historic = defined(drinks[2]);
    expect(historic.textContent).toContain("Fixture spritz");
    expect(historic.querySelector(".priceBadge")?.textContent).toBe("£345.67");
    expect(historic.querySelector("a")).toBeNull();
    expect(historic.querySelector("time")).toBeNull();
  });

  it("answers a pub that left the map with a real not-found, never a live page", async () => {
    // Henman & Cooper, Birmingham: retired in public/data/cities/venue_id_aliases.json.
    await expect(render(page, "venue-bhm-y7p3wr")).rejects.toMatchObject(NOT_FOUND);
    const meta = await metadata({ params: Promise.resolve({ id: "venue-bhm-y7p3wr" }) });
    expect(JSON.stringify(meta)).not.toContain("Henman");
  });
});

describe("the Bar Tab share card", () => {
  it("names the same pub the page title names", async () => {
    for (const [id, named] of [[venue.id, venue.name], [defined(mergedId), mergedCanonical.name], [FAMOUS_BAR_ID, FAMOUS_BAR_NAME]] as const) {
      const meta = await barTabMetadata({ params: Promise.resolve({ id }) });
      expect(String(meta.title).split(", ")[0]).toBe(named);
      expect(meta.openGraph?.title).toBe(`${named} · PUBMAXX`);
      const card = await renderCard(id);
      const painted = clampOgText(named, 36, "A London pub", {
        collapseWhitespace: true,
        collapseBeforeFilter: true,
      });
      expect(painted, id).not.toBe("A London pub");
      expect(card, id).toContain(painted);
    }
  });

  it("does not name a pub the page could not load", async () => {
    aliases.fail = true;
    for (const { id, name } of [
      { id: venue.id, name: venue.name },
      { id: defined(mergedId), name: mergedCanonical.name },
    ]) {
      const meta = await barTabMetadata({ params: Promise.resolve({ id }) });
      const card = await renderCard(id);
      expect(String(meta.title), id).not.toContain(name);
      expect(card, id).not.toContain(name);
      expect(card, id).toContain("A London pub");
      expect(card, id).not.toContain("the cheapest pint on the tab");
    }
  });
});
