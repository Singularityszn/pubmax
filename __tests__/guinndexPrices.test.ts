// A Guinndex price reaches a pub when the page or our read of it dates it, the
// pub is the same pub, and no fresher price on record says otherwise.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { listingPackRows } from "@/lib/harvest/listingPackRows";
import { readGuinndexObservation } from "@/lib/harvest/guinndex";
import { authoritativeBundleRows, isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { indexCandidates, matchGuinndexPub, venueCandidates, writeGuinndexCache } from "../scripts/build_guinndex_prices.mjs";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingDays, ownReadingKey, pinnedReadingKeys } from "../scripts/lib/ownReadings.mjs";

it("uses a partial Guinndex read only for missing pubs until the next full snapshot", () => {
  const original = { venueId: "venue-a", sourceUrl: "https://guinndex.co.uk/pub/a", priceGbp: 5 };
  const extra = { venueId: "venue-b", sourceUrl: "https://guinndex.co.uk/pub/b", priceGbp: 6 };
  const full = { sourceId: "guinndex-uk", readAt: "2026-12-05T12:00:00Z", rows: [original] };
  const partial = {
    sourceId: "guinndex-uk", readAt: "2026-12-15T12:00:00Z",
    rows: [{ ...original, priceGbp: 4 }, { ...extra, sourceUrl: original.sourceUrl }, extra],
  };
  expect(listingPackRows(full, partial)).toEqual([original, extra]);
  expect(listingPackRows({ ...full, readAt: partial.readAt }, partial)).toEqual([original]);
  expect(listingPackRows(full, { ...partial, readAt: "unknown" })).toEqual([original]);
});

const NOW = Date.parse("2026-11-09T12:00:00Z");

function detail(pub: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    pub: { slug: "the-pub-london", guinness_price_cents: 650, currency: "GBP", price_source: "crowdsourced", ...pub },
    price_history: [],
    drink_prices: [],
    ...extra,
  };
}

const guinness = (cents: number, at: string) => ({ drink_type: "stout", drink_brand: "Guinness", price_cents: cents, created_at: at });

describe("Guinndex cache-only build", () => {
  const root = process.cwd();
  const committedPack = readFileSync(path.join(root, "data/uk_prices/guinndex.json"));
  const previousReport = '[{"slug":"keep-existing-report"}]\n';
  const pub = { slug: "the-pub-london", name: "The Pub", lat: 51.5, lng: -0.1, guinness_price_cents: 650 };

  function runBuilder(cwd: string) {
    return spawnSync(process.execPath, [
      "--import", createRequire(import.meta.url).resolve("tsx"),
      path.join(root, "scripts/build_guinndex_prices.mjs"),
    ], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, TSX_TSCONFIG_PATH: path.join(root, "tsconfig.json") },
    });
  }

  function fixture() {
    const cwd = mkdtempSync(path.join(root, ".guinndex-build-test-"));
    mkdirSync(path.join(cwd, "data/uk_prices"), { recursive: true });
    writeFileSync(path.join(cwd, "data/uk_prices/guinndex.json"), committedPack);
    mkdirSync(path.join(cwd, "public/data"), { recursive: true });
    writeFileSync(path.join(cwd, "public/data/venues_slim.json"), JSON.stringify({
      rows: [{ id: "venue-the-pub", name: pub.name, lat: pub.lat, lng: pub.lng }],
    }));
    return cwd;
  }

  it.each(["missing", "empty", "county-only", "pub-only", "no-listed-pubs", "undated-prices"])(
    "refuses a %s cache without changing the committed pack or report",
    (state) => {
      const cwd = fixture();
      const cache = path.join(cwd, "data-harvest/guinndex");
      try {
        if (state !== "missing") {
          mkdirSync(path.join(cache, "county"), { recursive: true });
          mkdirSync(path.join(cache, "pub"), { recursive: true });
          writeFileSync(path.join(cache, "unmatched.json"), previousReport);
        }
        if (["county-only", "no-listed-pubs", "undated-prices"].includes(state)) {
          writeGuinndexCache(cache, "county", "Greater London", { pubs: state === "no-listed-pubs" ? [] : [pub] });
        }
        if (["pub-only", "no-listed-pubs", "undated-prices"].includes(state)) {
          writeGuinndexCache(cache, "pub", pub.slug, detail(pub));
        }

        const result = runBuilder(cwd);
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(1);
        expect(result.stderr).toContain(
          ["no-listed-pubs", "undated-prices"].includes(state)
            ? "cache produced no publishable prices"
            : "cache requires county lists and pub pages",
        );
        expect(readFileSync(path.join(cwd, "data/uk_prices/guinndex.json"))).toEqual(committedPack);
        if (state === "missing") {
          expect(() => readFileSync(path.join(cache, "unmatched.json"))).toThrow();
        } else {
          expect(readFileSync(path.join(cache, "unmatched.json"), "utf8")).toBe(previousReport);
        }
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it("rebuilds a matched, dated price from both cache inputs", () => {
    const cwd = fixture();
    const cache = path.join(cwd, "data-harvest/guinndex");
    try {
      writeGuinndexCache(cache, "county", "Greater London", { pubs: [pub] });
      writeGuinndexCache(cache, "pub", pub.slug, detail(pub, {
        drink_prices: [guinness(650, "2026-06-01T09:00:00Z")],
      }));

      const result = runBuilder(cwd);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      const pack = JSON.parse(readFileSync(path.join(cwd, "data/uk_prices/guinndex.json"), "utf8"));
      expect(pack.rows).toEqual([{
        venueId: "venue-the-pub",
        venueName: "The Pub",
        london: true,
        sourceUrl: "https://guinndex.co.uk/pub/the-pub-london",
        priceGbp: 6.5,
        observedAt: "2026-06-01T09:00:00.000Z",
        drinkLabel: "Guinness",
        servingSize: "Pint",
        priceSource: "crowdsourced",
      }]);
      expect(JSON.parse(readFileSync(path.join(cache, "unmatched.json"), "utf8"))).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("Guinndex persisted cache contract", () => {
  it("persists only approved facts in county and pub responses", () => {
    const dir = mkdtempSync(path.join(process.cwd(), ".guinndex-cache-test-"));
    const pub = { slug: "the-pub-london", name: "The Pub", lat: 51.5, lng: -0.1, formatted_address: "London SW1A 1AA", guinness_price_cents: 650, currency: "GBP", price_source: "crowdsourced" };
    const record = guinness(650, "2026-06-01T09:00:00Z");
    const unrelated = { google_place_id: "secret-place", rating: 5, opening_hours: ["always"], phone: "012345", photos: ["photo"], taps: ["lager"] };
    try {
      writeGuinndexCache(dir, "county", "Greater London", { pubs: [{ ...pub, ...unrelated }], ...unrelated });
      expect(JSON.parse(readFileSync(path.join(dir, "county/Greater%20London.json"), "utf8"))).toEqual({ pubs: [pub] });
      writeGuinndexCache(dir, "pub", pub.slug, {
        pub: { ...pub, ...unrelated },
        ...unrelated,
        drink_prices: [{ ...record, contributor: "private-name", ...unrelated }, { ...record, drink_brand: "Other tap" }],
        price_history: [{ new_price_cents: 650, created_at: record.created_at, contributor: "private-name" }],
      });
      const cached = JSON.parse(readFileSync(path.join(dir, `pub/${pub.slug}.json`), "utf8"));
      expect(cached).toEqual({
        pub,
        drink_prices: [record],
        price_history: [{ new_price_cents: 650, created_at: record.created_at, flag_reason: null }],
      });
      expect(readGuinndexObservation(cached, NOW)).toEqual({
        ok: true,
        observation: { slug: pub.slug, priceGbp: 6.5, observedAt: "2026-06-01T09:00:00.000Z", priceSource: "crowdsourced" },
      });
      writeGuinndexCache(dir, "pub", pub.slug, { pub, read_at: "2026-11-08T07:00:00.000Z", ...unrelated });
      expect(JSON.parse(readFileSync(path.join(dir, `pub/${pub.slug}.json`), "utf8"))).toEqual({
        pub, drink_prices: [], price_history: [], read_at: "2026-11-08T07:00:00.000Z",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    { pub: { price_source: "ai_call", call_completed_at: "2026-06-01T09:00:00Z" }, extra: {}, expected: { ok: true, observation: { slug: "the-pub-london", priceGbp: 6.5, observedAt: "2026-06-01T09:00:00.000Z", priceSource: "ai_call" } } },
    { pub: { price_source: "placeholder" }, extra: { price_history: [{ new_price_cents: 650, created_at: "2026-06-01T09:00:00Z" }] }, expected: { ok: false, reason: "placeholder" } },
    { pub: {}, extra: { price_history: [{ new_price_cents: 650, created_at: "2026-06-01T09:00:00Z", flag_reason: "untrusted submission" }] }, expected: { ok: false, reason: "flagged" } },
    { pub: {}, extra: { drink_prices: [guinness(700, "2026-06-01T09:00:00Z")] }, expected: { ok: false, reason: "newer-record-disagrees" } },
    { pub: { business_status: "CLOSED_PERMANENTLY" }, extra: {}, expected: { ok: false, reason: "closed" } },
    { pub: { currency: "EUR" }, extra: {}, expected: { ok: false, reason: "not-gbp" } },
  ])("preserves the observation decision after trimming: $expected", ({ pub, extra, expected }) => {
    const dir = mkdtempSync(path.join(process.cwd(), ".guinndex-cache-test-"));
    try {
      writeGuinndexCache(dir, "pub", "the-pub-london", detail(pub, extra));
      const cached = JSON.parse(readFileSync(path.join(dir, "pub/the-pub-london.json"), "utf8"));
      expect(readGuinndexObservation(cached, NOW)).toEqual(expected);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("readGuinndexObservation", () => {

  it("takes the headline price dated by the newest record that states it", () => {
    const read = readGuinndexObservation(
      detail({}, { drink_prices: [guinness(650, "2026-04-22T10:35:15Z"), guinness(650, "2026-06-01T09:00:00Z")] }),
      NOW,
    );
    expect(read).toEqual({
      ok: true,
      observation: { slug: "the-pub-london", priceGbp: 6.5, observedAt: "2026-06-01T09:00:00.000Z", priceSource: "crowdsourced" },
    });
  });

  it("never dates a price from the record's own update stamp", () => {
    expect(readGuinndexObservation(detail({ updated_at: "2026-07-05T18:49:54Z", price_source: "ai_call" }), NOW)).toEqual({
      ok: false,
      reason: "undated",
    });
  });

  it("dates a price the page does not date by the day we read the page", () => {
    const readAt = "2026-11-08T07:00:00.000Z";
    for (const source of ["wetherspoon_api", "ai_call", "worldcup_call"]) {
      expect(readGuinndexObservation(detail({ price_source: source, updated_at: "2026-07-05T18:49:54Z" }, { read_at: readAt }), NOW)).toEqual({
        ok: true,
        observation: { slug: "the-pub-london", priceGbp: 6.5, observedAt: readAt, priceSource: source, readDated: true },
      });
    }
    expect(readGuinndexObservation(detail({}, { read_at: "2027-01-01T00:00:00Z" }), NOW)).toEqual({ ok: false, reason: "undated" });
    expect(readGuinndexObservation(detail({ price_source: "placeholder" }, { read_at: readAt }), NOW)).toEqual({ ok: false, reason: "placeholder" });
    const dated = readGuinndexObservation(detail({}, { read_at: readAt, drink_prices: [guinness(650, "2026-06-01T09:00:00Z")] }), NOW);
    expect(dated.ok && dated.observation.observedAt).toBe("2026-06-01T09:00:00.000Z");
    expect(dated.ok && dated.observation.readDated).toBeUndefined();
  });

  it("dates a phoned price by the finished call", () => {
    const read = readGuinndexObservation(detail({ price_source: "ai_call", call_completed_at: "2026-03-17T20:00:00Z" }), NOW);
    expect(read.ok && read.observation.observedAt).toBe("2026-03-17T20:00:00.000Z");
  });

  it("skips a price a newer record contradicts", () => {
    const read = readGuinndexObservation(
      detail({}, { drink_prices: [guinness(650, "2026-04-01T00:00:00Z"), guinness(700, "2026-05-01T00:00:00Z")] }),
      NOW,
    );
    expect(read).toEqual({ ok: false, reason: "newer-record-disagrees" });
  });

  it("skips a price Guinndex itself flagged", () => {
    const read = readGuinndexObservation(
      detail(
        { guinness_price_cents: 860 },
        {
          price_history: [{ new_price_cents: 860, flag_reason: "Price too high: £8.60", created_at: "2026-04-22T10:35:14Z" }],
          drink_prices: [guinness(860, "2026-04-22T10:35:15Z")],
        },
      ),
      NOW,
    );
    expect(read).toEqual({ ok: false, reason: "flagged" });
  });

  it("skips a figure outside the pint band, a closed pub and a date in the future", () => {
    const dated = { drink_prices: [guinness(150, "2026-04-01T00:00:00Z")] };
    expect(readGuinndexObservation(detail({ guinness_price_cents: 150 }, dated), NOW)).toEqual({ ok: false, reason: "implausible-price" });
    expect(
      readGuinndexObservation(detail({ business_status: "CLOSED_PERMANENTLY" }, { drink_prices: [guinness(650, "2026-04-01T00:00:00Z")] }), NOW),
    ).toEqual({ ok: false, reason: "closed" });
    expect(readGuinndexObservation(detail({}, { drink_prices: [guinness(650, "2027-01-01T00:00:00Z")] }), NOW)).toEqual({
      ok: false,
      reason: "undated",
    });
  });
});

describe("matchGuinndexPub", () => {
  const grid = indexCandidates(
    venueCandidates({
      baseRows: [
        ["n1", "The Kings Ford", "250 Chingford Mount Road, E4 8JL", 51.6200, -0.0130, ""],
        ["n2", "The Red Lion", "1 High Street, SW1A 1AA", 51.5000, -0.1400, "venue-curated-red-lion"],
        ["n3", "Red Lion", "2 High Street, SW1A 1AB", 51.50005, -0.14005, ""],
        ["n4", "The Crown", "9 Other Road, N1 1AA", 51.5400, -0.1000, ""],
      ],
      slimRows: [{ id: "venue-slim-only", name: "The Harp", lat: 51.5100, lng: -0.1250, filterHints: { searchText: "the harp 47 chandos place wc2n 4hs" } }],
    }),
  );

  it("matches the same pub under an operator suffix and a dropped apostrophe", () => {
    expect(
      matchGuinndexPub({ name: "The King's Ford - JD Wetherspoon", lat: 51.6201, lng: -0.0131, formatted_address: "250-252 Chingford Mount Rd, London E4 8JL, UK" }, grid),
    ).toMatchObject({ ok: true, venueId: "venue-uk-n1" });
  });

  it("matches a curated venue that no base pub hands to", () => {
    expect(matchGuinndexPub({ name: "The Harp", lat: 51.5101, lng: -0.1251, formatted_address: "47 Chandos Pl, London WC2N 4HS, UK" }, grid)).toMatchObject({
      ok: true,
      venueId: "venue-slim-only",
    });
  });

  it.each([
    ["The King's Arms, Woodstock", "Woodstock Arms", false],
    ["Woodstock Arms", "The King's Arms, Woodstock", false],
    ["The King's Arms, Woodstock", "Woodstock Arms", true],
    ["Woodstock Arms", "The King's Arms, Woodstock", true],
  ])("refuses locality-only name overlap: %s versus %s (curated: %s)", (name, candidateName, curated) => {
    const candidates = indexCandidates(venueCandidates({
      baseRows: curated ? [] : [["n34043327", candidateName, "8 Market Street, Woodstock OX20 1SX", 51.84753, -1.35521, ""]],
      slimRows: curated ? [{ id: "venue-woodstock", name: candidateName, lat: 51.84753, lng: -1.35521 }] : [],
    }));
    expect(matchGuinndexPub({
      name, lat: 51.8479246, lng: -1.3546192, formatted_address: "19 Market St, Woodstock OX20 1SU, UK",
    }, candidates)).toEqual({ ok: false, reason: "no-venue" });
  });

  it.each([
    ["The Old Hat, Ealing", "Old Hat"],
    ["Old Hat", "The Old Hat, Ealing"],
    ["Old Hat Ealing", "Old Hat"],
    ["Old Hat", "Old Hat Ealing"],
  ])("keeps near-name matches for the same pub: %s versus %s", (name, candidateName) => {
    const candidates = indexCandidates(venueCandidates({
      baseRows: [],
      slimRows: [{ id: "venue-same-pub", name: candidateName, lat: 51.5, lng: -0.1 }],
    }));
    expect(matchGuinndexPub({ name, lat: 51.5001, lng: -0.1001 }, candidates))
      .toMatchObject({ ok: true, venueId: "venue-same-pub" });
  });

  it("keeps the wider exact-name radius when both names include a locality", () => {
    const candidates = indexCandidates(venueCandidates({
      baseRows: [["n1", "The King's Arms, Woodstock", "", 51.5, -0.1, ""]],
      slimRows: [],
    }));
    expect(matchGuinndexPub({ name: "The King's Arms, Woodstock", lat: 51.501, lng: -0.1 }, candidates))
      .toMatchObject({ ok: true, venueId: "venue-uk-n1" });
    expect(matchGuinndexPub({ name: "Kings Arms", lat: 51.501, lng: -0.1 }, candidates))
      .toEqual({ ok: false, reason: "no-venue" });
  });

  it("refuses two pubs of one name side by side", () => {
    expect(matchGuinndexPub({ name: "Red Lion", lat: 51.50002, lng: -0.14002, formatted_address: "London SW1A 1AA, UK" }, grid)).toEqual({
      ok: false,
      reason: "ambiguous",
    });
  });

  it("refuses a shared name in another postcode district or too far away", () => {
    expect(matchGuinndexPub({ name: "The Crown", lat: 51.5401, lng: -0.1001, formatted_address: "London N7 1AA, UK" }, grid)).toEqual({
      ok: false,
      reason: "no-venue",
    });
    expect(matchGuinndexPub({ name: "The Crown", lat: 51.5430, lng: -0.1000, formatted_address: "London N1 1AA, UK" }, grid)).toEqual({
      ok: false,
      reason: "no-venue",
    });
  });
});

describe("addListingSiteRows", () => {
  const row = (venueId: string, observedAt = "2026-06-01T09:00:00.000Z", sourceUrl = "https://guinndex.co.uk/pub/the-pub-london") => ({
    venueId,
    venueName: "The Pub",
    sourceUrl,
    priceGbp: 6.5,
    observedAt,
    drinkLabel: "Guinness",
    servingSize: "Pint",
  });
  const guinndex = { sourceId: "guinndex-uk", publisher: "Guinndex" };
  const pubwatch = { sourceId: "pubwatch-uk", publisher: "PubWatch UK" };

  type Pack = { listing: { sourceId: string; publisher: string }; rows: Record<string, unknown>[] };

  function run(
    rows: Record<string, unknown>[],
    {
      baselineDays = new Map<string, string>(),
      pinnedKeys = new Set<string>(),
      before = [] as Pack[],
      after = [] as Pack[],
      now = NOW,
    } = {},
  ) {
    const pushed: UkPriceBundleRow[] = [];
    const report = {
      droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0, droppedReadDatedUnsourced: 0,
    };
    addListingSiteRows([...before, { listing: guinndex, rows }, ...after], {
      owners: new Map([["n9", "venue-curated-nine"], ["n2", "venue-13sug69"]]),
      servedRefs: new Set(["n1", "n2", "n9", "w186004389"]),
      pubIdentities: new Map([["node/2", { name: "The Crown Tavern" }]]),
      venueAliases: { "venue-old": "venue-new" },
      baselineDays,
      pinnedKeys,
      now,
      push: (pushedRow) => pushed.push(pushedRow),
      report,
    });
    return { pushed, report };
  }

  it("holds back the Savoy price from its former Wetherspoon operator", () => {
    const stale = row("venue-uk-w186004389", "2026-04-12T16:16:30.041Z", "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon");
    const { pushed } = run([stale]);
    expect(pushed).toEqual([]);
  });

  it("writes a listed Guinness pint credited to Guinndex under the venue that serves the pub", () => {
    const { pushed } = run([row("venue-uk-n9"), row("venue-old"), row("venue-uk-n1")]);
    expect(pushed.map((pushedRow) => pushedRow.venueId)).toEqual(["venue-curated-nine", "venue-new", "venue-uk-n1"]);
    expect(pushed[0]).toMatchObject({
      category: "beer",
      lane: "listing-site",
      standing: "listed",
      publisher: "Guinndex",
      sourceUrl: "https://guinndex.co.uk/pub/the-pub-london",
      drinkLabel: "Guinness",
      servingSize: "Pint",
      observedAt: "2026-06-01T09:00:00.000Z",
    });
  });

  it("drops a row off the registered host, a pub that left the base layer, and one older than the price on record", () => {
    const { pushed, report } = run(
      [row("venue-uk-n1", undefined, "https://example.com/pub/x"), row("venue-uk-n404"), row("venue-curated", "2026-06-01T09:00:00.000Z")],
      { baselineDays: new Map([[ownReadingKey("venue-curated", "beer"), "2026-10-02"]]) },
    );
    expect(pushed).toEqual([]);
    expect(report).toEqual({
      droppedRefusedHost: 1, droppedUnresolvedVenue: 1, droppedOlderThanOnRecord: 1, droppedReadDatedOnPriced: 0, droppedReadDatedUnsourced: 0,
    });
  });

  describe("a price dated only by our read of the page", () => {
    const crownTavern = {
      venueId: "venue-13sug69",
      venueName: "The Crown Tavern",
      sourceUrl: "https://guinndex.co.uk/pub/the-crown-tavern-london",
      priceGbp: 3,
      observedAt: "2026-12-01T02:20:51.694Z",
      drinkLabel: "Guinness",
      servingSize: "Pint",
      priceSource: "ai_call",
      dateBasis: "read",
    };

    const READ_NOW = Date.parse("2026-12-06T12:00:00Z");
    const ownMenuBeer = (observedAt: string, servingSize: string | undefined, drinkLabel = "Guinness", priceGbp = 7.3) =>
      ({
        venueId: "venue-13sug69", category: "beer", priceGbp, lane: "site-harvest", standing: "listed",
        sourceUrl: "https://crowntavern.example/drinks", publisher: "crowntavern.example", observedAt, basis: null, sampleSize: null,
        drinkLabel, ...(servingSize === undefined ? {} : { servingSize }),
      }) as UkPriceBundleRow;
    const onRecord = (heldRows: UkPriceBundleRow[]) => ({
      baselineDays: ownReadingDays(heldRows, new Map()),
      pinnedKeys: pinnedReadingKeys(heldRows, []),
      now: READ_NOW,
    });
    const pubwatchBeer = (observedAt: string, servingSize: string) => ({
      listing: pubwatch,
      rows: [{
        venueId: "venue-uk-n2", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-crown-tavern--n2",
        category: "beer", drinkLabel: "Ale & Bitter", servingSize, priceGbp: 3.5, observedAt,
      }],
    });

    it("never replaces a live pint on record, though the read day is newer", () => {
      const { pushed, report } = run([crownTavern], onRecord([ownMenuBeer("2026-11-09T19:00:00.000Z", "Pint")]));
      expect(pushed).toEqual([]);
      expect(report.droppedReadDatedOnPriced).toBe(1);
    });

    it("never replaces a curated pint that still prices the pin", () => {
      const { pushed, report } = run([crownTavern], { pinnedKeys: new Set([ownReadingKey("venue-13sug69", "beer")]), now: READ_NOW });
      expect(pushed).toEqual([]);
      expect(report.droppedReadDatedOnPriced).toBe(1);
    });

    it("fills a pub whose only other beer is a bottle or names no serving", () => {
      const held = onRecord([ownMenuBeer("2026-11-20T19:00:00.000Z", "Bottle", "Peroni"), ownMenuBeer("2026-11-20T19:00:00.000Z", undefined, "Young's Original")]);
      const fromMenu = run([crownTavern], held);
      expect(fromMenu.pushed.map((pushedRow) => pushedRow.publisher)).toEqual(["Guinndex"]);
      expect(fromMenu.report.droppedReadDatedOnPriced).toBe(0);
      const fromListing = run([crownTavern], { before: [pubwatchBeer("2026-11-02", "Bottle")], now: READ_NOW });
      expect(fromListing.pushed.map((pushedRow) => pushedRow.publisher)).toEqual(["PubWatch UK", "Guinndex"]);
      expect(fromListing.report.droppedReadDatedOnPriced).toBe(0);
    });

    it("keeps an older recorded pint ahead of a read-dated price", () => {
      const fromMenu = run([crownTavern], onRecord([ownMenuBeer("2026-03-01T19:00:00.000Z", "Pint")]));
      expect(fromMenu.pushed).toEqual([]);
      expect(fromMenu.report.droppedReadDatedOnPriced).toBe(1);
      const fromListing = run([crownTavern], { before: [pubwatchBeer("2026-03-01", "Pint")], now: READ_NOW });
      expect(fromListing.pushed.map((pushedRow) => pushedRow.publisher)).toEqual(["PubWatch UK"]);
      expect(fromListing.report.droppedReadDatedOnPriced).toBe(1);
    });

    it("prices a pub that has no other listed price, without carrying the date basis into the bundle", () => {
      const { pushed, report } = run([crownTavern]);
      expect(pushed).toHaveLength(1);
      expect(pushed[0]).toMatchObject({ venueId: "venue-13sug69", priceGbp: 3, publisher: "Guinndex", observedAt: "2026-12-01T02:20:51.694Z" });
      expect(pushed[0]).not.toHaveProperty("dateBasis");
      expect(report.droppedReadDatedOnPriced).toBe(0);
    });

    const exchange = (drinkLabel: string): Pack => ({
      listing: { sourceId: "pubexchange-uk", publisher: "The Pub Exchange" },
      rows: [{
        venueId: crownTavern.venueId, sourceUrl: "https://thepubexchange.com/pubs/the-crown-tavern",
        category: "beer", drinkLabel, servingSize: "Pint", priceGbp: 5.4, observedAt: "2026-09-09",
      }],
    });

    it("keeps a separately named Guinness on the menu when the dated page lists only a different brand", () => {
      const lager = exchange("Asahi");
      for (const order of [{ before: [lager] }, { after: [lager] }]) {
        const { pushed } = run([crownTavern], { ...order, now: READ_NOW });
        expect(pushed).toHaveLength(2);
        expect(pushed[0]).toMatchObject({ drinkLabel: "Asahi", priceGbp: 5.4 });
        expect(pushed[0]).not.toHaveProperty("menuOnly");
        expect(pushed[1]).toMatchObject({
          drinkLabel: "Guinness", menuOnly: true, observedAt: crownTavern.observedAt, priceGbp: 3,
        });
        expect(authoritativeBundleRows(pushed)).toEqual([pushed[0]]);
        expect(pushed.filter(isListedMenuRow)).toEqual(pushed);
      }
    });

    it("does not add an undated second quote for an existing pint or a menu with stronger evidence", () => {
      const lager = exchange("Asahi");
      for (const before of [
        [exchange("Lager")], [exchange("Guinness Draught")],
        [exchange("Guinness"), lager], [lager, exchange("Guinness")],
        [pubwatchBeer("2026-11-02", "Pint"), lager], [lager, pubwatchBeer("2026-11-02", "Pint")],
      ]) {
        expect(run([crownTavern], { before, now: READ_NOW }).pushed.some((r) => r.publisher === "Guinndex")).toBe(false);
      }
      const pinned = new Set([ownReadingKey(crownTavern.venueId, "beer")]);
      expect(run([crownTavern], { before: [lager], pinnedKeys: pinned, now: READ_NOW }).pushed).toHaveLength(1);
      const anonymous = { ...crownTavern, priceSource: "crowdsourced" };
      expect(run([anonymous], { before: [lager], now: READ_NOW }).pushed).toHaveLength(1);
    });

    it("never replaces a price another listing dated, whichever pack is read first", () => {
      const pubwatchAle = {
        venueId: "venue-uk-n2",
        sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-crown-tavern--n2",
        category: "beer",
        drinkLabel: "Ale & Bitter",
        servingSize: "Pint",
        priceGbp: 3.5,
        observedAt: "2026-11-02",
      };
      for (const order of [{ after: [{ listing: pubwatch, rows: [pubwatchAle] }] }, { before: [{ listing: pubwatch, rows: [pubwatchAle] }] }]) {
        const { pushed, report } = run([crownTavern], { ...order, now: READ_NOW });
        expect(pushed.map((pushedRow) => pushedRow.publisher)).toEqual(["PubWatch UK"]);
        expect(report.droppedReadDatedOnPriced).toBe(1);
      }
    });

    describe("with no named source behind the headline", () => {
      const oldCrown = {
        venueId: "venue-jo9s88",
        venueName: "The Old Crown",
        sourceUrl: "https://guinndex.co.uk/pub/the-old-crown-london",
        priceGbp: 3,
        observedAt: "2026-12-01T02:20:56.368Z",
        drinkLabel: "Guinness",
        servingSize: "Pint",
        priceSource: "crowdsourced",
        dateBasis: "read",
      };

      it("never prices a pub from a crowdsourced headline that no dated submission backs", () => {
        const { pushed, report } = run([oldCrown], { now: READ_NOW });
        expect(pushed).toEqual([]);
        expect(report.droppedReadDatedUnsourced).toBe(1);
        expect(report.droppedReadDatedOnPriced).toBe(0);
      });

      it("never prices a pub from a headline that names no source", () => {
        const noSource: Record<string, unknown> = { ...oldCrown };
        delete noSource.priceSource;
        for (const unsourced of [{ ...oldCrown, priceSource: null }, noSource]) {
          const { pushed, report } = run([unsourced], { now: READ_NOW });
          expect(pushed).toEqual([]);
          expect(report.droppedReadDatedUnsourced).toBe(1);
        }
      });

      it("prices the pub when the headline names a chain feed", () => {
        const { pushed, report } = run([{ ...oldCrown, priceSource: "wetherspoon_api" }], { now: READ_NOW });
        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({ venueId: "venue-jo9s88", priceGbp: 3, publisher: "Guinndex" });
        expect(report.droppedReadDatedUnsourced).toBe(0);
      });

      it("still prices the pub from a dated crowdsourced submission", () => {
        const { pushed, report } = run([{ ...oldCrown, dateBasis: undefined, observedAt: "2026-11-20T18:00:00.000Z" }], { now: READ_NOW });
        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({ venueId: "venue-jo9s88", priceGbp: 3, observedAt: "2026-11-20T18:00:00.000Z" });
        expect(report.droppedReadDatedUnsourced).toBe(0);
      });
    });

    describe("from a reviewed Guinndex gap read", () => {
      type GapRow = {
        venueId: string; venueName: string; sourceUrl: string; priceGbp: number; observedAt?: string;
        drinkLabel?: string; servingSize?: string; priceSource?: string | null; dateBasis?: string; category?: string;
      };
      const hackney: GapRow = {
        venueId: "venue-hackney-carriage-sidcup",
        venueName: "The Hackney Carriage",
        sourceUrl: "https://guinndex.co.uk/pub/the-hackney-carriage-sidcup",
        priceGbp: 6.5,
        observedAt: "2026-12-05T09:58:12.000Z",
        drinkLabel: "Guinness",
        servingSize: "Pint",
        priceSource: "crowdsourced",
        dateBasis: "read",
      };
      const onHackney = (candidate: { venueId?: unknown }) => candidate.venueId === hackney.venueId;
      const gapRows = (rows: GapRow[], readAt = "2026-12-05T10:00:00.000Z"): GapRow[] => [...listingPackRows<GapRow>(
        { sourceId: "guinndex-uk", readAt: "2026-12-01T00:00:00.000Z", rows: [crownTavern] },
        { sourceId: "guinndex-uk", readAt, rows },
      )];

      it.each(["crowdsourced", null])("keeps the pub page and read date when the contributor is %s", (priceSource) => {
        const { pushed, report } = run(gapRows([{ ...hackney, priceSource }]), { now: READ_NOW });
        const priced = pushed.filter(onHackney);
        expect(priced).toHaveLength(1);
        expect(priced[0]).toMatchObject({
          venueId: hackney.venueId, priceGbp: 6.5, lane: "listing-site", standing: "listed", publisher: "Guinndex",
          sourceUrl: hackney.sourceUrl, observedAt: hackney.observedAt, drinkLabel: "Guinness", servingSize: "Pint",
        });
        expect(priced[0]).not.toHaveProperty("dateBasis");
        expect(report.droppedReadDatedUnsourced).toBe(0);
      });

      const ownBeer = (servingSize: string, drinkLabel?: string) =>
        ({ ...ownMenuBeer("2026-11-20T19:00:00.000Z", servingSize, drinkLabel), venueId: hackney.venueId });
      const gapReadPushed = (pushed: UkPriceBundleRow[]) =>
        pushed.filter((pushedRow) => onHackney(pushedRow) && pushedRow.priceGbp === 6.5 && pushedRow.observedAt === hackney.observedAt);

      it.each(["crowdsourced", null])("yields to a held or named pint when the contributor is %s", (priceSource) => {
        for (const held of [
          onRecord([ownBeer("Pint")]),
          { pinnedKeys: new Set([ownReadingKey(hackney.venueId, "beer")]), now: READ_NOW },
          { before: [{ listing: guinndex, rows: [{ ...hackney, dateBasis: undefined, observedAt: "2026-11-20T18:00:00.000Z" }] }], now: READ_NOW },
          { after: [{ listing: guinndex, rows: [{ ...hackney, priceSource: "wetherspoon_api", priceGbp: 5.2 }] }], now: READ_NOW },
        ]) {
          const { pushed, report } = run(gapRows([{ ...hackney, priceSource }]), held);
          expect(gapReadPushed(pushed)).toEqual([]);
          expect(report.droppedReadDatedOnPriced).toBe(1);
        }
      });

      it("still fills the pint when the pub's only other beer price is a bottle", () => {
        const datedBottle = { ...hackney, dateBasis: undefined, servingSize: "Bottle", priceGbp: 4.8, observedAt: "2026-11-20T18:00:00.000Z" };
        for (const held of [onRecord([ownBeer("Bottle", "Peroni")]), { before: [{ listing: guinndex, rows: [datedBottle] }], now: READ_NOW }]) {
          const { pushed, report } = run(gapRows([hackney]), held);
          expect(gapReadPushed(pushed)).toHaveLength(1);
          expect(report.droppedReadDatedOnPriced).toBe(0);
        }
      });

      it("rejects bulk, copied, incomplete, malformed and reused pub page reads", () => {
        const noSource: GapRow = { ...hackney };
        delete noSource.priceSource;
        const cases: Record<string, unknown>[][] = [
          [hackney],
          gapRows([hackney]).map((reviewed) => ({ ...reviewed })),
          gapRows([{ ...hackney, priceSource: null, servingSize: "Half" }]),
          gapRows([noSource]),
          ...[
            { sourceUrl: "https://guinndex.co.uk/county/greater-london" },
            { sourceUrl: "https://guinndex.co.uk/pub/the-hackney-carriage-sidcup?ref=map" },
            { sourceUrl: "not a url" },
            { observedAt: "2026-12-05" },
            { observedAt: "2026-12-05T10:00:01.000Z" },
            { observedAt: "2026-11-30T23:59:59.000Z" },
            { observedAt: "2026-12-32T09:00:00.000Z" },
            { drinkLabel: "Stout" },
            { servingSize: "Half" },
            { servingSize: undefined },
            { category: "wine" },
          ].map((change) => gapRows([{ ...hackney, ...change }])),
        ];
        for (const rows of cases) {
          expect(run(rows, { now: READ_NOW }).pushed.filter(onHackney)).toEqual([]);
        }
        const reused = run([], { before: [{ listing: pubwatch, rows: gapRows([hackney]) }], now: READ_NOW });
        expect(reused.pushed.filter(onHackney)).toEqual([]);
      });
    });

    it("leaves a dated Guinndex price newer than the price on record as it was", () => {
      const { pushed } = run(
        [{ ...crownTavern, dateBasis: undefined, priceGbp: 7.5 }],
        { baselineDays: new Map([[ownReadingKey("venue-13sug69", "beer"), "2026-11-09"]]) },
      );
      expect(pushed).toHaveLength(1);
      expect(pushed[0]).toMatchObject({ venueId: "venue-13sug69", priceGbp: 7.5, publisher: "Guinndex" });
    });
  });
});
