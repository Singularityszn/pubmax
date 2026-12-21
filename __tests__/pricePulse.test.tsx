import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { ESLint } from "eslint";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  isCalendarDay,
  MAX_QUOTE_WORDS,
  parsePricePulseEdition,
  pricePulseLastModified,
  publishedEditions,
  type PricePulseEdition,
} from "@/lib/pricePulse";
import * as explainer from "@/lib/pricePulseExplainer";
import {
  DRAUGHT_BEER_DUTY_PER_LITRE_ALCOHOL_GBP,
  EXAMPLE_PINT_GBP,
  EXPLAINER_RATES,
  EXPLAINER_VIEWS,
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

const eslint = new ESLint({ cwd: ROOT });

async function fenceErrors(file: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, file) });
  const fatal = result!.messages.find((message) => message.fatal);
  if (fatal) throw new Error(`${file} did not parse: ${fatal.message}`);
  return result!.messages.filter((message) => message.ruleId === "price-pulse/imports").length;
}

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
  it("ships at least one edition, and every file is registered", async () => {
    // The page tests below mock the registry, so this reads the real one.
    const { PRICE_PULSE_EDITION_FILES: registered } =
      await vi.importActual<typeof import("@/lib/pricePulseEditions")>("@/lib/pricePulseEditions");
    expect(editionFiles.length).toBeGreaterThan(0);
    expect(registered).toHaveLength(editionFiles.length);
    for (const { file, raw } of rawEditions) {
      expect(registered, `${file} is not in lib/pricePulseEditions.ts`).toContainEqual(raw);
    }
  });

  it.each(rawEditions)("$file parses, and its name is its edition day", ({ file, raw }) => {
    const result = parsePricePulseEdition(raw);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(`${parsed(raw).edition}.json`).toBe(file);
  });

  it.each(rawEditions)("$file: every line has an https source and a real date", ({ raw }) => {
    const ed = parsed(raw);
    for (const line of ed.items) {
      expect(line.source.url).toMatch(/^https:\/\/[^\s]+$/);
      expect(isCalendarDay(line.source.publishedOn)).toBe(true);
      // A source published after the edition is a typo, not news.
      expect(line.source.publishedOn <= ed.edition, line.id).toBe(true);
    }
  });

  it.each(rawEditions)("$file: the words follow docs/VOICE.md", ({ raw }) => {
    const ed = parsed(raw);
    const prose = [ed.title, ed.summary, ...ed.items.flatMap((l) => [l.said, l.quote?.text ?? "", l.quote?.attribution ?? ""])];
    for (const text of prose) {
      expect(text).not.toContain("—");
      expect(text).not.toContain("!");
    }
  });

  it("the first edition is a draft until the owner approves it", () => {
    const first = parsed(rawEditions[0]?.raw);
    expect(first.edition).toBe("2026-10-16");
    expect(first.approved).toBe(false);
    expect(first.approvedAt).toBeNull();
  });
});

describe("Price Pulse: the parser refuses a bad line", () => {
  it("accepts a good draft", () => {
    expect(errorsOf(edition())).toEqual([]);
  });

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

  it("refuses a line dated outside the window the edition says it covers", () => {
    for (const publishedOn of ["2026-09-14", "2026-10-16"]) {
      const outside = item({ source: { label: "Metro", url: "https://metro.co.uk/x", publishedOn } });
      expect(errorsOf(edition({ items: [outside] }))).toContain(
        "items[0].source.publishedOn is outside the edition window",
      );
    }
    for (const publishedOn of ["2026-09-15", "2026-10-15"]) {
      const edge = item({ source: { label: "Metro", url: "https://metro.co.uk/x", publishedOn } });
      expect(errorsOf(edition({ items: [edge] }))).toEqual([]);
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

  it("refuses loaded words about a venue", () => {
    for (const said of ["A rip-off at £9.", "Daylight robbery near Liverpool Street.", "An extortionate pint."]) {
      expect(errorsOf(edition({ items: [item({ said })] }))).toContain(
        "items[0].said uses loaded wording about a venue",
      );
    }
  });

  it("refuses a quote longer than a short one", () => {
    const words = Array.from({ length: MAX_QUOTE_WORDS + 1 }, () => "pint").join(" ");
    const quote = { text: words, attribution: "A reply" };
    expect(errorsOf(edition({ items: [item({ quote })] }))).toContain("items[0].quote.text is longer than a short quote");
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

  it("publishes only literal approvals, latest first", () => {
    expect(publishedEditions([draft])).toEqual([]);
    expect(publishedEditions([edition({ approved: true, approvedAt: null })])).toEqual([]);
    expect(publishedEditions([edition({ approved: "yes", approvedAt: "2026-10-16T09:00:00.000Z" })])).toEqual([]);
    expect(publishedEditions([edition({ approved: false, approvedAt: "2026-10-16T09:00:00.000Z" })])).toEqual([]);
    expect(publishedEditions([older, draft, approved]).map((e) => e.edition)).toEqual(["2026-10-16", "2026-10-09"]);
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

  it("the page shows none of the shipped draft, and still shows the explainer", async () => {
    editionFilesForPage = rawEditions.map((e) => e.raw);
    const html = await renderPage();
    for (const { raw } of rawEditions) {
      const ed = parsed(raw);
      if (ed.approved) continue;
      expect(html).not.toContain(ed.title.replace(/'/g, "&#x27;"));
      for (const line of ed.items) expect(html).not.toContain(line.said.replace(/"/g, "&quot;").replace(/'/g, "&#x27;"));
    }
    // With no approved edition the page never opens on an empty state (taste
    // plan, 18 Oct 2026): the explainer leads, and one line at the foot says
    // editions go up once each is checked.
    expect(html).not.toContain("No edition is published yet");
    expect(html).toContain('id="where-your-6-goes"');
    expect(html).toContain("Where your £6 goes");
    expect(html).toContain("once each is checked by hand");
    expect(html.indexOf('id="where-your-6-goes"')).toBeLessThan(html.indexOf("once each is checked by hand"));
  });

  it("the share card carries no edition at all", async () => {
    const card = "app/price-pulse/opengraph-image.tsx";
    expect(await fenceErrors(card, 'import { splitPintPrice } from "@/lib/pricePulseExplainer";\nexport const a = splitPintPrice;\n')).toBe(0);
    expect(await fenceErrors(card, 'import { PRICE_PULSE_EDITION_FILES } from "@/lib/pricePulseEditions";\nexport const a = PRICE_PULSE_EDITION_FILES;\n')).toBe(1);
    expect(await fenceErrors(card, 'import { publishedEditions } from "@/lib/pricePulse";\nexport const a = publishedEditions;\n')).toBe(1);
  });

  it("shows a held price without adding a missing-price hedge to other news", async () => {
    const withVenue = edition({
      approved: true,
      approvedAt: "2026-10-16T09:00:00.000Z",
      items: [item({ id: "named-pub", venueId: "venue-eltcmh" }), item({ id: "unnamed" })],
    });
    editionFilesForPage = [withVenue];
    confirmedPrices = new Map([
      [
        "venue-eltcmh",
        {
          standing: "confirmed",
          reason: "confirmed",
          priceGbp: 6.2,
          sourceUrl: null,
          asOf: "2026-10-10T20:00:00.000Z",
          basis: null,
          sampleSize: null,
        },
      ],
    ]);
    const html = await renderPage();
    expect(html).toContain("Our price");
    expect(html).toContain("£6.20");
    expect(html).not.toContain("Not checked");
    expect(html).not.toContain("2026-10-10");
    expect(html).toContain("r/london");
  });
});

describe("Price Pulse: nothing feeds a price surface", () => {
  it("is imported by its own route and nothing else", async () => {
    const importIt = 'import { publishedEditions } from "@/lib/pricePulse";\nexport const a = publishedEditions;\n';
    expect(await fenceErrors("app/price-pulse/page.tsx", importIt)).toBe(0);
    expect(await fenceErrors("app/sitemap.ts", importIt)).toBe(0);
    for (const file of ["lib/venuePriceIndex.ts", "components/map/canvas/buildScene.ts", "app/today/TodayPintsCard.tsx"]) {
      expect(await fenceErrors(file, 'import { splitPintPrice } from "@/lib/pricePulseExplainer";\nexport const a = splitPintPrice;\n'), file).toBe(1);
      expect(await fenceErrors(file, 'export const load = () => import("../lib/pricePulse.server");\n'), file).toBe(1);
    }
  });

  it("its edition files are read by the registry alone", async () => {
    const readEdition = 'import edition from "@/data/price-pulse/2026-10-16.json";\nexport default edition;\n';
    expect(await fenceErrors("lib/pricePulseEditions.ts", readEdition)).toBe(0);
    expect(await fenceErrors("lib/pintIndex.ts", readEdition)).toBe(1);
  });

  it("an item holds no number, so a merge has no figure to take", () => {
    for (const { raw } of rawEditions) {
      const items = (raw as { items: unknown[] }).items;
      const walk = (value: unknown, path: string) => {
        expect(typeof value, `${path} is a number`).not.toBe("number");
        if (value && typeof value === "object") {
          for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
        }
      };
      items.forEach((line, i) => walk(line, `items[${i}]`));
    }
  });

  it("no edition source has been written into a price feed", () => {
    const feeds = [
      "public/data/drink_price_updates/latest.json",
      "public/data/price_updates/latest.json",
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

  it("cites a dated GOV.UK page for every rate", () => {
    expect(EXPLAINER_RATES.map((r) => r.id).sort()).toEqual(["duty", "vat"]);
    for (const rate of EXPLAINER_RATES) {
      expect(rate.source.url).toMatch(/^https:\/\/www\.gov\.uk\//);
      expect(isCalendarDay(rate.source.publishedOn)).toBe(true);
    }
  });

  it("puts the tax view and the pub-company view side by side, each sourced and dated", () => {
    expect(EXPLAINER_VIEWS.map((v) => v.id)).toEqual(["tax", "tie"]);
    for (const view of EXPLAINER_VIEWS) {
      expect(view.points.length).toBeGreaterThan(0);
      for (const point of view.points) {
        expect(point.source.url).toMatch(/^https:\/\//);
        expect(isCalendarDay(point.source.publishedOn)).toBe(true);
      }
    }
  });

  it("estimates no margin for any pub", () => {
    const keys = new Set<string>();
    const walk = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        keys.add(key);
        walk(child);
      }
    };
    walk(Object.values(explainer).filter((value) => typeof value !== "function"));
    walk(splitPintPrice(EXAMPLE_PINT_GBP));
    expect(keys.size).toBeGreaterThan(0);
    for (const fenced of ["venueId", "marginGbp", "profitGbp"]) expect(keys).not.toContain(fenced);
  });
});

describe("Price Pulse: the doors in", () => {
  it("the map's price key links to it", async () => {
    const { default: MapKey } = await import("@/components/map/MapKey");
    const { mapPriceLegend } = await import("@/lib/mapPriceLegend");
    const html = renderToStaticMarkup(
      createElement(MapKey, {
        legend: mapPriceLegend({
          kind: "default",
          renderedState: { priceBands: [], storyColour: null, clusterPrices: false },
        }),
      }),
    );
    expect(html).toContain('href="/price-pulse"');
  });

  it("/today's pint card links to it", async () => {
    const { default: TodayPintsCard } = await import("@/app/today/TodayPintsCard");
    const { TODAY_PINTS_DEFAULT_PATCH_ID } = await import("@/app/today/todayPints");
    const html = renderToStaticMarkup(createElement(TodayPintsCard, {
      index: { [TODAY_PINTS_DEFAULT_PATCH_ID]: { patchId: TODAY_PINTS_DEFAULT_PATCH_ID, areaName: "Soho", rows: [] } },
    }));
    // Warmed on intent, never on sight: /today's own budget pays for nothing.
    expect(html).toMatch(/<a [^>]*href="\/price-pulse" data-prefetch="false"[^>]*>Price Pulse/);
  });

  it("the sitemap dates it by its newest approval", () => {
    const approved = parsed(edition({ approved: true, approvedAt: "2026-10-23T09:00:00.000Z" }));
    expect(pricePulseLastModified([approved], "2026-10-16").toISOString()).toBe("2026-10-23T09:00:00.000Z");
    expect(pricePulseLastModified([], "2026-10-16").toISOString()).toBe("2026-10-16T00:00:00.000Z");
  });
});
