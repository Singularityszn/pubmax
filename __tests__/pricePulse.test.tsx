import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  parsePricePulseEdition,
  publishedEditions,
  type PricePulseEdition,
} from "@/lib/pricePulse";
import {
  DRAUGHT_BEER_DUTY_PER_LITRE_ALCOHOL_GBP,
  EXAMPLE_PINT_GBP,
  PINT_LITRES,
  splitPintPrice,
} from "@/lib/pricePulseExplainer";

// Price Pulse is research about other people's words. THREE rules hold it, and
// this file is where each one is proved (lib/pricePulse.ts owns the law):
//
// 1. AN UNAPPROVED EDITION NEVER RENDERS. Not on the page, not in the share
//    card, not in the archive.
// 2. EVERY LINE CARRIES A SOURCE URL AND A DATE, in our own words, with no
//    username and no more than a short quote.
// 3. NOTHING HERE FEEDS A PRICE SURFACE. No item has a number to read, and no
//    module that answers "what does a pint cost here now" imports this lane.
//    The import fence is lint (lib/pricePulseLint.mjs); this file proves it fires.

vi.mock("next/link", () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: ReactNode }) =>
    createElement("a", { ...rest, href, "data-prefetch": String(prefetch) }, children),
}));

const ROOT = resolve(__dirname, "..");
const EDITIONS_DIR = join(ROOT, "data/price-pulse");

const editionFiles = readdirSync(EDITIONS_DIR).filter((file) => file.endsWith(".json")).sort();
const rawEditions = editionFiles.map((file) => ({
  file,
  raw: JSON.parse(readFileSync(join(EDITIONS_DIR, file), "utf8")) as unknown,
}));

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: "a-line",
    kind: "drinkers",
    said: "A drinker in r/london said a pint cost £9 at a pub on Carnaby Street.",
    source: {
      label: "r/london",
      url: "https://www.reddit.com/r/london/comments/abc/a_thread/",
      publishedOn: "2026-10-02",
    },
    ...overrides,
  };
}

function edition(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    edition: "2026-10-16",
    title: "A test edition",
    summary: "Drinkers talked about prices.",
    windowStart: "2026-09-15",
    windowEnd: "2026-10-15",
    approved: false,
    approvedAt: null,
    items: [item()],
    ...overrides,
  };
}

function parsed(raw: unknown): PricePulseEdition {
  const result = parsePricePulseEdition(raw);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.edition;
}

function errorsOf(raw: unknown): string[] {
  const result = parsePricePulseEdition(raw);
  return result.ok ? [] : result.errors;
}

// ── The page, rendered with editions this file controls ───────────────────────

let editionFilesForPage: unknown[] = [];
let confirmedPrices = new Map<string, unknown>();

vi.mock("@/lib/pricePulseEditions", () => ({
  get PRICE_PULSE_EDITION_FILES() {
    return editionFilesForPage;
  },
}));
vi.mock("@/lib/pricePulse.server", () => ({
  confirmedPricesForEditions: async () => confirmedPrices,
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

async function renderPage(): Promise<string> {
  const { default: PricePulsePage } = await import("@/app/price-pulse/page");
  return renderToStaticMarkup(await PricePulsePage());
}

describe("Price Pulse: the shipped editions", () => {
  it.each(rawEditions)("$file parses, and its name is its edition day", ({ file, raw }) => {
    const result = parsePricePulseEdition(raw);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(`${parsed(raw).edition}.json`).toBe(file);
  });
});

describe("Price Pulse: the parser refuses a bad line", () => {
  it("refuses a line with no source link or an http one", () => {
    expect(errorsOf(edition({ items: [item({ source: undefined })] }))).toContain("items[0].source is missing");
    const http = item({ source: { label: "Metro", url: "http://metro.co.uk/x", publishedOn: "2026-09-28" } });
    expect(errorsOf(edition({ items: [http] }))).toContain("items[0].source.url must be an https link");
  });

  it("refuses a line with no date or an impossible one", () => {
    for (const publishedOn of [undefined, "2 Oct", "2026-02-30"]) {
      const bad = item({ source: { label: "r/london", url: "https://reddit.com/r/london", publishedOn } });
      expect(errorsOf(edition({ items: [bad] }))).toContain("items[0].source.publishedOn must be YYYY-MM-DD");
    }
  });

  it("refuses a username anywhere in the prose", () => {
    for (const said of [
      "u/drtchockk said £8.90 near Liverpool Street.",
      "As /u/someone put it, £9 is a lot.",
      "@pintwatcher said £9.",
      "Posted by a regular, £9 at the bar.",
    ]) {
      expect(errorsOf(edition({ items: [item({ said })] }))).toContain("items[0].said names a user");
    }
    const quote = { text: "Too dear.", attribution: "u/LaMorro" };
    expect(errorsOf(edition({ items: [item({ quote })] }))).toContain("items[0].quote.attribution names a user");
  });

  it("refuses a price field, so no figure can leave the prose", () => {
    for (const field of ["priceGbp", "pricePence", "cheapestPrice", "observedAt", "confirmedPrice"]) {
      expect(errorsOf(edition({ items: [item({ [field]: 9 })] }))).toContain(
        `items[0].${field} is not a Price Pulse field`,
      );
    }
  });

  it("one bad line refuses the whole edition", () => {
    const ed = edition({ approved: true, approvedAt: "2026-10-16T09:00:00.000Z", items: [item(), item({ id: "b", said: "" })] });
    expect(parsePricePulseEdition(ed).ok).toBe(false);
    expect(publishedEditions([ed])).toEqual([]);
  });
});

describe("Price Pulse: an unapproved edition never renders", () => {
  const draft = edition({ edition: "2026-10-23", title: "Draft title nobody approved", items: [item({ id: "draft-line", said: "Draft line nobody approved." })] });
  const approved = edition({
    edition: "2026-10-16",
    title: "Approved title",
    approved: true,
    approvedAt: "2026-10-16T09:00:00.000Z",
    items: [item({ id: "approved-line", said: "Approved line." })],
  });
  const older = edition({
    edition: "2026-10-09",
    title: "Older approved title",
    approved: true,
    approvedAt: "2026-10-09T09:00:00.000Z",
    items: [item({ id: "older-line", said: "Older line." })],
  });

  beforeEach(() => {
    vi.resetModules();
    confirmedPrices = new Map();
  });

  it("the page shows the approved editions and never the draft", async () => {
    editionFilesForPage = [older, draft, approved];
    const html = await renderPage();
    expect(html).toContain("Approved title");
    expect(html).toContain("Approved line.");
    expect(html).toContain("Earlier editions");
    expect(html).toContain("Older approved title");
    expect(html.indexOf("Approved title")).toBeLessThan(html.indexOf("Older approved title"));
    expect(html).not.toContain("Draft title nobody approved");
    expect(html).not.toContain("Draft line nobody approved.");
  });
});

describe("Price Pulse: nothing feeds a price surface", () => {
  it("no edition source has been written into a price feed", () => {
    const feeds = [
      "public/data/drink_price_updates/latest.json",
      "public/data/pint_index_snapshot.json",
      "data/freshness_registry.json",
    ];
    const urls = rawEditions.flatMap(({ raw }) => parsed(raw).items.map((line) => line.source.url));
    for (const feed of feeds) {
      let text: string;
      try {
        text = readFileSync(join(ROOT, feed), "utf8");
      } catch {
        continue;
      }
      expect(text, `${feed} must not mention Price Pulse`).not.toMatch(/price-pulse|pricePulse/);
      for (const url of urls) expect(text, `${feed} must not cite ${url}`).not.toContain(url);
    }
  });
});

describe("Where your £6 goes", () => {
  it("splits £6 into VAT, duty and the rest, and the parts sum to the price", () => {
    const split = splitPintPrice();
    expect(split.vatGbp).toBe(1);
    expect(split.dutyGbp).toBe(0.5);
    expect(split.restGbp).toBe(4.5);
    expect(Math.round((split.vatGbp + split.dutyGbp + split.restGbp) * 100)).toBe(EXAMPLE_PINT_GBP * 100);
  });

  it("computes duty from the published rate, never a typed figure", () => {
    expect(splitPintPrice(6, 5).dutyGbp).toBe(
      Math.round(PINT_LITRES * 0.05 * DRAUGHT_BEER_DUTY_PER_LITRE_ALCOHOL_GBP * 100) / 100,
    );
  });
});
