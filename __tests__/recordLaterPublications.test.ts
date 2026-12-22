// THE RECEIPT NAMES THE PAGE THAT SERVED ITS WORDS.
//
// scripts/harvest/uk-prices/record-later-publications.mjs re-reads each source
// page to keep a verbatim excerpt beside the rows it published. The host picks
// the last hop, so the excerpt can come from a page other than the source URL.
// These cases pin that the landing is asked about (source policy, then robots)
// and that the read answers the landing as `evidenceUrl`.

import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";
import { defined } from "@/__tests__/helpers/defined";

import type { RobotsChecker } from "@/lib/harvest/robots";

import { readCapturedSectionPrices, readEvidence } from "../scripts/harvest/uk-prices/record-later-publications.mjs";
import type { CapturedPriceOmission } from "../scripts/harvest/uk-prices/record-later-publications.mjs";
import { CITIES } from "../scripts/fetch_city_osm_pubs.mjs";

const ROWS = [{ priceGbp: 6.5 }];
const PAGE = "<html><body><p>Neck Oil IPA pint £6.50</p></body></html>";

/** A fetch that answers one page and reports where it landed. */
function landingFetch(landedUrl: string, body = PAGE): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    url: landedUrl,
    headers: new Headers({ "content-type": "text/html" }),
    text: async () => body,
    body: null,
  })) as unknown as typeof fetch;
}

function robotsAllowing(allowed: (url: string) => boolean): RobotsChecker {
  return async (url: string) =>
    allowed(url)
      ? { allowed: true, reason: "no-rules-published", robots: "absent", evidence: "test" }
      : { allowed: false, reason: "robots-disallowed", robots: "rules-file", evidence: "test" };
}

describe("the evidence re-read", () => {
  it("keeps the complete menu for replay, including headings and later prices", async () => {
    const menu = `Cocktails ${"Menu introduction. ".repeat(50)}Golden Fig £12 ${"Menu description. ".repeat(50)}Jungle Bird £13`;
    const read = await readEvidence(
      "https://thelamb.example/menu", [{ priceGbp: 12 }], robotsAllowing(() => true),
      landingFetch("https://thelamb.example/menu", `<html><body>${menu}</body></html>`),
    );
    expect(read.evidence).toBe(menu);
  });

  it("captures the text layer of a permitted PDF menu for replay", async () => {
    const stream = "BT /F1 12 Tf 40 760 Td (Cocktails) Tj 0 -20 Td (Manhattan \\24312.50) Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let pdf = "%PDF-1.4\n";
    const offsets = objects.map((body, i) => {
      const offset = pdf.length;
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `).join("\n")}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const response = new Response(Buffer.from(pdf, "latin1"), { headers: { "content-type": "application/pdf" } });
    const read = await readEvidence(
      "https://thelamb.example/menu.pdf", [{ priceGbp: 12.5 }], robotsAllowing(() => true),
      (async () => response) as typeof fetch,
    );
    expect(readCapturedSectionPrices(read.evidence, ["Manhattan"])).toEqual([
      { drinkLabel: "Manhattan", category: "cocktail", priceGbp: 12.5 },
    ]);
  });

  it("names the landing page when a permitted redirect serves the excerpt", async () => {
    const read = await readEvidence(
      "https://thelamb.example/menu",
      ROWS,
      robotsAllowing(() => true),
      landingFetch("https://thelamb.example/drinks/2026"),
    );
    expect(read.evidence).toContain("£6.50");
    expect(read.evidenceUrl).toBe("https://thelamb.example/drinks/2026");
  });

  it("keeps no excerpt when the landing page's robots rules refuse it", async () => {
    const read = await readEvidence(
      "https://thelamb.example/menu",
      ROWS,
      robotsAllowing((url) => !url.includes("/drinks/")),
      landingFetch("https://thelamb.example/drinks/2026"),
    );
    expect(read.evidence).toMatch(/^not re-read: redirected to https:\/\/thelamb\.example\/drinks\/2026, robots/);
    expect(read.evidence).not.toContain("£6.50");
  });

  it("names the source itself when nothing redirected", async () => {
    const read = await readEvidence(
      "https://thelamb.example/menu",
      ROWS,
      robotsAllowing(() => true),
      landingFetch("https://thelamb.example/menu"),
    );
    expect(read.evidenceUrl).toBe("https://thelamb.example/menu");
  });
});

describe("saved menu section reader", () => {
  it("reads printed titles after ingredients and letter-spaced PDF headings", () => {
    const text = "CO C K TA I L S\nNegroni £12.50\nGin, Campari, vermouth\nJungle Bird £12.50\nRum, pineapple\nGolden Fig   .......... £11.50\nTequila, fig\nSPARKLING & CHAMPAGNE\nProsecco £39.50";
    expect(readCapturedSectionPrices(text, ["Negroni", "Jungle Bird", "Golden Fig", "Gin"])).toEqual([
      { drinkLabel: "Negroni", category: "cocktail", priceGbp: 12.5 },
      { drinkLabel: "Jungle Bird", category: "cocktail", priceGbp: 12.5 },
      { drinkLabel: "Golden Fig", category: "cocktail", priceGbp: 11.5 },
    ]);
  });

  it("reads a title before its price after the preceding drink's inline ingredients", () => {
    expect(readCapturedSectionPrices("Cocktails Picante Spritz £12 Tequila, Honey, Lime, Soda Yuzu Honeybee £13 Jameson Irish Whiskey, Ginger Ale", ["Picante Spritz", "Yuzu Honeybee", "Tequila"])).toEqual([
      { drinkLabel: "Picante Spritz", category: "cocktail", priceGbp: 12 },
      { drinkLabel: "Yuzu Honeybee", category: "cocktail", priceGbp: 13 },
    ]);
  });

  it("reads the Marquess drinks excerpt without classifying its snacks as drinks", () => {
    const text = "Savoursmith crisps £1.6 Dry Roasted Peanuts or Salted Crust Peanuts £2.25 Tea & Coffee Birchall Tea £3.5 English Breakfast, Peppermint, Earl Grey, Green Tea Flat White £3.75 Cafe Latte £4 Espresso £3 Hot Chocolate £4.25";
    expect(readCapturedSectionPrices(text)).toEqual([
      { drinkLabel: "Birchall Tea", category: "other", priceGbp: 3.5 },
      { drinkLabel: "Flat White", category: "coffee", priceGbp: 3.75 },
      { drinkLabel: "Cafe Latte", category: "coffee", priceGbp: 4 },
      { drinkLabel: "Espresso", category: "coffee", priceGbp: 3 },
      { drinkLabel: "Hot Chocolate", category: "other", priceGbp: 4.25 },
    ]);
  });

  it("does not keep an unnamed item under a drinks heading when it is food", () => {
    expect(readCapturedSectionPrices("Cocktails Garlic bread, mozzarella, rocket £6.50 Negroni Gin, Campari £12", ["Negroni"])).toEqual([
      { drinkLabel: "Negroni", category: "cocktail", priceGbp: 12 },
    ]);
  });

  it("names a drink by the clean title printed just before its price", () => {
    const foggs = "Cocktails\n12 Years Old Scotch whisky,\nBacardi Caribbean Spiced rum, chocolate & orange bitters \nPERFECT TIMING   £15 \nSPICY / VIBRANT \n"
      + "Patrón Silver tequila, Cointreau, chipotle chilli\nAZTEC EMBERS   £15 \nAROMATIC / CITRUSY \nDel Maguey Vida mezcal, Aperol\n"
      + "Moscow Mule   £13.5 \n42 Below vodka, lime,\nFranklin & Sons Ginger Beer \n";
    expect(readCapturedSectionPrices(foggs)).toEqual([
      { drinkLabel: "PERFECT TIMING", category: "cocktail", priceGbp: 15 },
      { drinkLabel: "AZTEC EMBERS", category: "cocktail", priceGbp: 15 },
      { drinkLabel: "Moscow Mule", category: "cocktail", priceGbp: 13.5 },
    ]);
  });

  it("names a flattened drink by the title after the previous drink's calorie note", () => {
    const richard = "Winter Coolers Apple & Elderflower £5.20 Elderflower, Apple, Raspberry, Orange Blossom, Soda 88 kcal Cranberry & Mint £5.20 "
      + "Cranberry, Moroccan & English Mint, Fever-Tree Ginger Ale 45 kcal Mindful Blends TRIP Elderflower Mint £4.70 Magnesium, Lion's Mane, Lemon Balm 22 kcal "
      + "Ginger Yuzu Fizz £7.50 Three Spirit Social, Yuzu Sherbet, Fever-Tree Ginger Ale 84 kcal";
    expect(readCapturedSectionPrices(richard)).toEqual([
      { drinkLabel: "Apple & Elderflower", category: "soft-drink", priceGbp: 5.2 },
      { drinkLabel: "Cranberry & Mint", category: "soft-drink", priceGbp: 5.2 },
      { drinkLabel: "TRIP Elderflower Mint", category: "alcohol-free", priceGbp: 4.7 },
      { drinkLabel: "Ginger Yuzu Fizz", category: "alcohol-free", priceGbp: 7.5 },
    ]);
  });

  it("reads a dot-leader title and files a zero-strength cocktail as alcohol-free", () => {
    const bear = "Cocktails\nFig Negroni   ...............................   £13.5 \nPlymouth Gin, Campari, Fig Liqueur \n"
      + "Negroni 0.0   AF   ...................   £10.5 \nTanqueray 0.0%, Lyre’s Italian Spritz \n";
    expect(readCapturedSectionPrices(bear)).toEqual([
      { drinkLabel: "Fig Negroni", category: "cocktail", priceGbp: 13.5 },
      { drinkLabel: "Negroni 0.0 AF", category: "alcohol-free", priceGbp: 10.5 },
    ]);
  });

  it("does not file an alcoholic title under a scrambled alcohol-free heading", () => {
    const balls = "NO & LOW \nSHOOTERS \nAperol Spritz   £12.50 \nAperol, prosecco, soda \nHugo Spritz   £12.50 \nBeefeater gin, prosecco \n";
    expect(readCapturedSectionPrices(balls)).toEqual([]);
  });

  it("skips a glass, bottle and magnum row whose columns state no measure on the line", () => {
    const foggs = "Cocktails\nGlass   Bottle   Magnum \nMOËT & CHANDON IMPÉRIAL BLANC N.V.   £15   £79   £185 \n";
    expect(readCapturedSectionPrices(foggs)).toEqual([]);
    for (const columns of ["£12 / £23 / £46", "£12/£23/£46", "£12 | £23 | £46"]) {
      expect(readCapturedSectionPrices(`Cocktails\nGarden Punch ${columns}\n`)).toEqual([]);
    }
  });

  it("names a comma-line item by its leading title, not its ingredient list", () => {
    const duke = "Menu Spritz Pomegranate gi Fizz Plymouth Gin, Elderflower, Pomegranate, Cranberry, Prosecco, Soda £12.00 "
      + "Winter Sangria Martini Rosso, Burnt Faith Peach Liqueur, Fever-Tree Blood Orange Soda £11.50 "
      + "Passion Fruit Martini Absolut Vanilia Vodka, Passion Fruit, Pineapple, Prosecco £12.50";
    expect(readCapturedSectionPrices(duke, ["Winter Sangria"])).toEqual([
      { drinkLabel: "Pomegranate gi Fizz", category: "cocktail", priceGbp: 12 },
      { drinkLabel: "Winter Sangria", category: "cocktail", priceGbp: 11.5 },
      { drinkLabel: "Passion Fruit Martini", category: "cocktail", priceGbp: 12.5 },
    ]);
  });

  it("refuses a comma-line whose leading words are only an ingredient", () => {
    const text = "Cocktails Plymouth Gin, Elderflower, Soda £12 Garlic bread, mozzarella, rocket £6.50";
    expect(readCapturedSectionPrices(text)).toEqual([]);
  });

  it("records an omission for an ingredient-only comma line, never a bogus title", () => {
    const omissions: CapturedPriceOmission[] = [];
    expect(readCapturedSectionPrices("Cocktails London dry gin, lemon, soda £12", [], omissions)).toEqual([]);
    expect(omissions).toEqual([
      { priceGbp: 12, verbatim: "£12", section: "Cocktails", reason: "no-clean-title-before-price" },
    ]);
  });

  it("never takes a size word or a serving marker as a title", () => {
    const text = "Cocktails\nLarge   £5 \nGermany   ..........   S   £7 \n";
    expect(readCapturedSectionPrices(text)).toEqual([]);
  });

  it("never publishes a food title under a drinks heading", () => {
    expect(readCapturedSectionPrices("Cocktails Garlic bread £6.50 Lunch pie £9")).toEqual([]);
  });

  it("reports every priced figure it cannot keep, with its reason", () => {
    const omissions: CapturedPriceOmission[] = [];
    const text = "Cocktails Negroni £12 Soda, lime, mint £4\nStarters\nSoup £7";
    expect(readCapturedSectionPrices(text, ["Negroni"], omissions)).toEqual([
      { drinkLabel: "Negroni", category: "cocktail", priceGbp: 12 },
    ]);
    expect(omissions).toEqual([
      { priceGbp: 4, verbatim: "£4", section: "Cocktails", reason: "no-clean-title-before-price" },
      { priceGbp: 7, verbatim: "£7", section: null, reason: "outside-a-drinks-section" },
    ]);
  });

  it("uses a drink heading for the Duke titles without using their ingredients as names", () => {
    const text = "Back to the top of the Menu Spritz Winter Sangria Martini Rosso, Burnt Faith Peach Liqueur, Fever-Tree Blood Orange Soda £11.50 Yuzu Honeybee Jameson Irish Whiskey, Beesou Honey Aperitif, Yuzu Sherbet, Fever-Tree Ginger Ale £13.00 Cocktails Espresso Martini Absolut Vodka, Kahlúa, Coffee £12.50";
    expect(readCapturedSectionPrices(text, ["Winter Sangria", "Yuzu Honeybee", "Espresso Martini", "Jameson"])).toEqual([
      { drinkLabel: "Winter Sangria", category: "cocktail", priceGbp: 11.5 },
      { drinkLabel: "Yuzu Honeybee", category: "cocktail", priceGbp: 13 },
      { drinkLabel: "Espresso Martini", category: "cocktail", priceGbp: 12.5 },
    ]);
    expect(readCapturedSectionPrices("Yuzu Honeybee Jameson Irish Whiskey, Soda £13", ["Yuzu Honeybee"])).toEqual([]);
  });

  it("takes figures from the saved page and preserves each explicit measure", () => {
    expect(readCapturedSectionPrices("Bottled Beers/Ciders\nHeineken £4.35\nStella £4.35\nWine\nOrchard Light 125ml £5.50 250ml £9 Bottle £25", ["Heineken", "Stella", "Orchard Light"])).toEqual([
      { drinkLabel: "Heineken", category: "beer", priceGbp: 4.35, servingSize: "bottle" },
      { drinkLabel: "Stella", category: "beer", priceGbp: 4.35, servingSize: "bottle" },
      { drinkLabel: "Orchard Light", category: "wine", priceGbp: 5.5, servingSize: "125ml" },
      { drinkLabel: "Orchard Light", category: "wine", priceGbp: 9, servingSize: "250ml" },
      { drinkLabel: "Orchard Light", category: "wine", priceGbp: 25, servingSize: "bottle" },
    ]);
  });

  it("ends category inheritance at a food heading", () => {
    expect(readCapturedSectionPrices("Cocktails\nGolden Fig £12\nFood\nBombay Aloo £6\nSoft Drinks\nGarden Fizz £4", ["Golden Fig", "Bombay Aloo", "Garden Fizz"])).toEqual([
      { drinkLabel: "Golden Fig", category: "cocktail", priceGbp: 12 },
      { drinkLabel: "Garden Fizz", category: "soft-drink", priceGbp: 4 },
    ]);
    expect(readCapturedSectionPrices("not re-read as text: the page is a PDF", ["Jungle Bird"])).toEqual([]);
    expect(readCapturedSectionPrices("Cocktails\nGolden Fig 2 for £9", ["Golden Fig"])).toEqual([]);
    expect(readCapturedSectionPrices("Beer\nHeineken £4.35", ["Heineken"])).toEqual([]);
  });
});

describe("saved publication replay ledger preservation", () => {
  function fixture(unrecordedTail: boolean) {
    const root = mkdtempSync(join(process.cwd(), ".publication-replay-"));
    const row = {
      venueId: "venue-test", category: "cocktail", drinkLabel: "Negroni", priceGbp: 12,
      sourceUrl: "https://thelamb.example/menu", observedAt: "2026-11-22T12:00:00.000Z",
    };
    const prefix = `${JSON.stringify({ ...row, drinkLabel: "Old Fashioned" })}\n`;
    const evidencePath = "data/uk_prices/later_publications/menu.json";
    const files = {
      "data/uk_prices/site_harvest.jsonl": prefix + `${JSON.stringify(row)}\n`
        + (unrecordedTail ? `${JSON.stringify({ ...row, drinkLabel: "Unrecorded Martini" })}\n` : ""),
      "data/uk_prices/site_harvest_reconciliation.json": JSON.stringify({
        postReconciliationPublication: {
          currentLedger: { rowCount: 1, sha256: createHash("sha256").update(prefix).digest("hex") },
        },
        laterPublications: [{
          sourceEvidencePath: evidencePath, sourceObservedAt: row.observedAt,
          sourceUrl: row.sourceUrl, currentLedger: { rowCount: 2 },
        }],
      }),
      [evidencePath]: JSON.stringify({
        sourceUrl: row.sourceUrl, reader: "test capture", rows: [row],
        evidence: "Cocktails Negroni £12 Negroni £14 Jungle Bird £13 Crisps, nuts £3",
      }),
      "public/data/uk_prices/rows.json": JSON.stringify([
        { ...row, drinkLabel: "Old Fashioned", lane: "site-harvest" },
        { ...row, lane: "site-harvest" },
      ]),
      "data/osm/uk/uk_osm_pubs.json": JSON.stringify({ pubs: [] }),
      "data/osm/uk/uk_osm_unnamed_pubs.json": JSON.stringify({ pubs: [] }),
      "data/osm/uk/uk_osm_venues_drink.json": JSON.stringify({ venues: [] }),
      "public/data/venues_slim.json": JSON.stringify({ rows: [] }),
      "data/generated/venue_details.jsonl": "",
      ...Object.fromEntries(Object.values(CITIES).filter((city) => city.enabled)
        .flatMap((city) => [
          [`public/data/cities/${city.id}/venues_slim.json`, JSON.stringify({ rows: [] })],
          [`data/cities/${city.id}/osm_pubs.json`, JSON.stringify({ pubs: [] })],
        ])),
      "candidates.jsonl": JSON.stringify({ sourceUrl: row.sourceUrl, drinkLabel: "Jungle Bird" }),
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const replay = (options: string[] = []) => spawnSync(process.execPath, [
      "--import", join(process.cwd(), "node_modules/tsx/dist/loader.mjs"),
      join(process.cwd(), "scripts/harvest/uk-prices/record-later-publications.mjs"),
      "--replay-saved", "2026-11-22", "--candidates", join(root, "candidates.jsonl"), ...options,
    ], {
      cwd: root, encoding: "utf8",
      env: { ...process.env, TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json") },
    });
    const runScript = (script: string, epoch?: string) => spawnSync(process.execPath, [
      "--import", join(process.cwd(), "node_modules/tsx/dist/loader.mjs"),
      join(process.cwd(), script),
    ], { cwd: root, encoding: "utf8", env: { ...process.env, ...(epoch === undefined ? {} : { SOURCE_DATE_EPOCH: epoch }), TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json") } });
    return { root, files, replay, runScript };
  }

  it("rebuilds identical price files at a fixed source date", () => {
    const { root, runScript } = fixture(false);
    try {
      const paths = ["rows.json", "manifest.json", "listed_coverage.json"];
      const first = runScript("scripts/build_uk_price_bundle.mjs", "1796391885");
      expect(first.status).toBe(0);
      const outputs = paths.map((file) => readFileSync(join(root, "public/data/uk_prices", file)));
      expect(JSON.parse(defined(outputs[1]).toString()).generatedAt).toBe("2026-12-04T13:44:45.000Z");
      const second = runScript("scripts/build_uk_price_bundle.mjs", "1796391885");
      expect(second.status).toBe(0);
      expect(paths.map((file) => readFileSync(join(root, "public/data/uk_prices", file)))).toEqual(outputs);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("validation preserves committed data without clock or revision overrides", () => {
    const root = mkdtempSync(join(process.cwd(), ".reproducible-packs-"));
    try {
      // A fresh checkout has no places enrichment files, so validation has to build its own.
      const generatedPlaces = join(process.cwd(), "data/generated/places_enrichment");
      for (const directory of ["scripts", "lib", "data", "public"]) {
        cpSync(join(process.cwd(), directory), join(root, directory), {
          recursive: true, mode: constants.COPYFILE_FICLONE, filter: (source) => source !== generatedPlaces,
        });
      }
      for (const file of ["package.json", "tsconfig.json"]) cpSync(join(process.cwd(), file), join(root, file));
      symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
      const tracked = spawnSync("git", ["ls-files", "-z", "public/data"], { encoding: "utf8" });
      expect(tracked.status).toBe(0);
      const files = tracked.stdout.split("\0").filter(Boolean);
      expect(files.length).toBeGreaterThan(0);
      const hashes = () => files.map((file) => createHash("sha256").update(readFileSync(join(root, file))).digest("hex"));
      const before = hashes();
      // tsx scans its whole cache folder in TMPDIR each time it starts. The shared one fills with
      // entries for deleted copies like this one, so this copy keeps its own and removes it.
      const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: join(root, "tmp") };
      mkdirSync(join(root, "tmp"));
      for (const key of ["SOURCE_DATE_EPOCH", "NEXT_PUBLIC_SW_VERSION", "DEPLOYMENT_VERSION", "VERCEL_DEPLOYMENT_ID", "VERCEL_GIT_COMMIT_SHA", "GITHUB_SHA", "PUBMAX_VERIFY_COMMITTED_DATA"]) delete env[key];
      const result = spawnSync("npm", ["run", "validate-data"], { cwd: root, encoding: "utf8", env });
      expect(result.status, result.stderr).toBe(0);
      expect(hashes()).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([false, true])("refuses an unrecorded crawl tail before any write (dry run: %s)", (dryRun) => {
    const { root, files, replay } = fixture(true);
    try {
      const result = replay(dryRun ? ["--dry-run"] : []);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("unrecorded ledger rows");
      for (const [file, text] of Object.entries(files)) {
        expect(readFileSync(join(root, file), "utf8")).toBe(text);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["2026-11-21T12:00:00.000Z", "2026-11-23T12:00:00.000Z"])(
    "reconciles a competing region row observed at %s", (observedAt) => {
      const { root, replay, runScript } = fixture(false);
      try {
        const region = { venueId: "venue-test", category: "cocktail", drinkLabel: "Negroni", priceGbp: 15,
          sourceUrl: "https://region.example/menu", observedAt };
        writeFileSync(join(root, "data/uk_prices/london_scrape.jsonl"), `${JSON.stringify(region)}\n`);
        expect(replay().status).toBe(0);
        const build = runScript("scripts/build_uk_price_bundle.mjs");
        expect(build.status, build.stderr).toBe(0);
        const audit = runScript("scripts/harvest/uk-prices/record-later-publications.mjs");
        expect(audit.status, audit.stderr).toBe(0);
        const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(join(root, "public/data/uk_prices/rows.json"), "utf8")));
        expect((bundle as { drinkLabel: string; priceGbp: number }[]).find(row => row.drinkLabel === "Negroni")?.priceGbp)
          .toBe(observedAt.startsWith("2026-11-23") ? 15 : 12);
        if (observedAt.startsWith("2026-11-23")) {
          const reportPath = join(root, "data/uk_prices/site_harvest_reconciliation.json");
          const recorded = readFileSync(reportPath, "utf8");
          writeFileSync(join(root, "data/uk_prices/london_scrape.jsonl"), `${JSON.stringify({ ...region, priceGbp: 16 })}\n`);
          const stale = runScript("scripts/harvest/uk-prices/record-later-publications.mjs");
          expect(stale.status).toBe(1);
          expect(readFileSync(reportPath, "utf8")).toBe(recorded);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("refuses divergent live rows without changing either ledger", () => {
    const { root, files, replay } = fixture(false);
    try {
      const livePath = join(root, "data-harvest/uk_prices/rows.jsonl");
      const live = `${files["data/uk_prices/site_harvest.jsonl"]}{"drinkLabel":"newer"}\n`;
      mkdirSync(dirname(livePath), { recursive: true });
      writeFileSync(livePath, live);
      const result = replay();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("live and published ledgers differ");
      expect(readFileSync(livePath, "utf8")).toBe(live);
      for (const [file, text] of Object.entries(files)) {
        expect(readFileSync(join(root, file), "utf8")).toBe(text);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([false, true])("preserves replay rows through rebuild and audit (live ledger: %s)", (live) => {
    const { root, files, replay, runScript } = fixture(false);
    try {
      if (live) {
        mkdirSync(join(root, "data-harvest/uk_prices"), { recursive: true });
        writeFileSync(join(root, "data-harvest/uk_prices/rows.jsonl"), files["data/uk_prices/site_harvest.jsonl"]);
      }
      const result = replay();
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const ledger = readFileSync(join(root, "data/uk_prices/site_harvest.jsonl"), "utf8")
        .trim().split("\n").map((line) => JSON.parse(line));
      expect(ledger.map((row) => row.drinkLabel)).toEqual(["Old Fashioned", "Negroni", "Jungle Bird"]);
      expect(ledger[2]).toMatchObject({ category: "cocktail", priceGbp: 13 });
      const report = JSON.parse(readFileSync(join(root, "data/uk_prices/site_harvest_reconciliation.json"), "utf8"));
      expect(report.laterPublications[0].currentLedger.rowCount).toBe(3);
      expect(report.bundleReconciliations).toBeUndefined();
      expect(runScript("scripts/harvest/uk-prices/record-later-publications.mjs").status).toBe(1);
      const build = runScript("scripts/build_uk_price_bundle.mjs");
      expect(build.stderr).toBe("");
      expect(build.status).toBe(0);
      const audit = runScript("scripts/harvest/uk-prices/record-later-publications.mjs");
      expect(audit.stderr).toBe("");
      expect(audit.status).toBe(0);
      const audited = JSON.parse(readFileSync(join(root, "data/uk_prices/site_harvest_reconciliation.json"), "utf8"));
      expect(audited.bundleReconciliations.at(-1).currentLedger).toEqual(report.laterPublications[0].currentLedger);
      const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(join(root, "public/data/uk_prices/rows.json"), "utf8")));
      expect(bundle).toEqual(expect.arrayContaining([expect.objectContaining({ drinkLabel: "Jungle Bird", priceGbp: 13 })]));
      const saved = JSON.parse(readFileSync(join(root, "data/uk_prices/later_publications/menu.json"), "utf8"));
      expect(saved.pricedFigureOmissions).toEqual([
        { priceGbp: 3, verbatim: "£3", section: "Cocktails", reason: "no-clean-title-before-price" },
        { drinkLabel: "Negroni", priceGbp: 12, section: null, reason: "already-published" },
        { drinkLabel: "Negroni", priceGbp: 14, section: null, reason: "conflicting-price" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("bundle reconciliation without new ledger rows", () => {
  it("appends one bundle audit without changing the publication history", () => {
    const root = mkdtempSync(join(process.cwd(), ".bundle-audit-"));
    const row = { venueId: "venue-test", category: "beer", drinkLabel: "Lager", priceGbp: 5, sourceUrl: "https://thelamb.example/menu", observedAt: "2026-11-22T12:00:00.000Z" };
    const published = { ...row, name: null, lane: "site-harvest", standing: "listed", publisher: null, basis: null, sampleSize: null, drinkSubtype: "beer-lager" };
    const ledger = `${JSON.stringify(row)}\n`;
    const publication = { sourceUrl: row.sourceUrl, currentLedger: { rowCount: 1, sha256: createHash("sha256").update(ledger).digest("hex") }, currentBundle: { rowCount: 1, siteHarvestRows: 1 } };
    const files: Record<string, string> = {
      "data/uk_prices/site_harvest.jsonl": ledger,
      "data/uk_prices/site_harvest_reconciliation.json": JSON.stringify({ laterPublications: [publication] }),
      "public/data/uk_prices/rows.json": JSON.stringify([published]),
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const run = (...args: string[]) => spawnSync(process.execPath, ["--import", join(process.cwd(), "node_modules/tsx/dist/loader.mjs"), join(process.cwd(), "scripts/harvest/uk-prices/record-later-publications.mjs"), ...args], { cwd: root, encoding: "utf8", env: { ...process.env, TSX_TSCONFIG_PATH: join(process.cwd(), "tsconfig.json") } });
    try {
      expect(run("--dry-run").status).toBe(0);
      expect(readFileSync(join(root, "data/uk_prices/site_harvest_reconciliation.json"), "utf8")).toBe(files["data/uk_prices/site_harvest_reconciliation.json"]);
      expect(run().status).toBe(0);
      const reportPath = join(root, "data/uk_prices/site_harvest_reconciliation.json");
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      expect(report.laterPublications).toEqual([publication]);
      expect(report.bundleReconciliations).toHaveLength(1);
      expect(report.bundleReconciliations[0]).toMatchObject({ afterLaterPublications: 1, currentBundle: { rowCount: 1, siteHarvestRows: 1 } });
      expect(readFileSync(join(root, "data/uk_prices/site_harvest.jsonl"), "utf8")).toBe(ledger);
      expect(run().status).toBe(0);
      expect(JSON.parse(readFileSync(reportPath, "utf8")).bundleReconciliations).toHaveLength(1);
      const recorded = readFileSync(reportPath, "utf8");
      const compactText = JSON.stringify([{ ...published, basis: undefined, sampleSize: undefined }]) + "\n";
      writeFileSync(join(root, "public/data/uk_prices/rows.json"), compactText);
      expect(run().status).toBe(0);
      const compactAudit = JSON.parse(readFileSync(reportPath, "utf8")).bundleReconciliations;
      expect(compactAudit).toHaveLength(2);
      expect(compactAudit[1].bundleSha256).toBe(createHash("sha256").update(compactText).digest("hex"));
      writeFileSync(reportPath, recorded);
      for (const mutation of [
        { basis: "unexpected" }, { sampleSize: 1 },
        { sourceUrl: "https://other.example/menu" }, { venueId: "venue-other" },
        { category: "wine" }, { drinkLabel: "Stout" }, { servingSize: "pint" },
        { drinkSubtype: "beer-stout" }, { lat: 51.5 }, { lng: -0.1 }, { name: "Changed" },
      ]) {
        writeFileSync(join(root, "public/data/uk_prices/rows.json"), JSON.stringify([{ ...published, ...mutation }]));
        const refused = run();
        expect(refused.status).toBe(1);
        expect(refused.stderr).toContain("without a matching ledger identity");
        expect(readFileSync(reportPath, "utf8")).toBe(recorded);
      }
      writeFileSync(join(root, "public/data/uk_prices/rows.json"), JSON.stringify([published, published]));
      expect(run().status).toBe(1);
      expect(readFileSync(reportPath, "utf8")).toBe(recorded);
      const newer = { ...row, priceGbp: 6, observedAt: "2026-11-23T12:00:00.000Z" };
      const updatedLedger = `${ledger}${JSON.stringify(newer)}\n`;
      writeFileSync(join(root, "data/uk_prices/site_harvest.jsonl"), updatedLedger);
      const updatedReport = JSON.parse(recorded);
      updatedReport.laterPublications[0].currentLedger = { rowCount: 2, sha256: createHash("sha256").update(updatedLedger).digest("hex") };
      writeFileSync(reportPath, JSON.stringify(updatedReport));
      writeFileSync(join(root, "public/data/uk_prices/rows.json"), JSON.stringify([published]));
      expect(run().status).toBe(1);
      const additional = { ...row, drinkLabel: "Stout", priceGbp: 6 };
      const expandedLedger = `${ledger}${JSON.stringify(additional)}\n`;
      writeFileSync(join(root, "data/uk_prices/site_harvest.jsonl"), expandedLedger);
      updatedReport.laterPublications[0].currentLedger = { rowCount: 2, sha256: createHash("sha256").update(expandedLedger).digest("hex") };
      writeFileSync(reportPath, JSON.stringify(updatedReport));
      const beforeMissingAudit = readFileSync(reportPath, "utf8");
      const missing = run();
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain("missing a selected ledger identity");
      expect(readFileSync(reportPath, "utf8")).toBe(beforeMissingAudit);
      writeFileSync(join(root, "data/uk_prices/site_harvest.jsonl"), ledger);
      writeFileSync(reportPath, recorded);
      writeFileSync(join(root, "public/data/uk_prices/rows.json"), JSON.stringify([published, { lane: "estimate", priceGbp: 6 }]));
      expect(run().status).toBe(0);
      expect(JSON.parse(readFileSync(reportPath, "utf8")).bundleReconciliations).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
