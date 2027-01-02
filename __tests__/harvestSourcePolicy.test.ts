// The source table is the fence between "we did not harvest this" and "we did
// not notice this". Every source carries a decision, and every refusal carries
// the rule and the day it was checked.

import { describe, expect, it, vi } from "vitest";

import {
  allowedHarvestSources,
  HARVEST_SOURCES,
  harvestSource,
  hasRecordedHarvestPermission,
  harvestRedirectLanding,
  harvestSourcesOfKind,
  isHarvestableAreaNewsUrl,
  isHarvestableChainMenuUrl,
  isHarvestableDrinkUpdateUrl,
  isHarvestableOperatorUrl,
  openDataSourceUrl,
} from "@/lib/harvest/sourcePolicy";
import { fetchOverpass, OVERPASS_ENDPOINTS } from "../scripts/lib/overpassClient.mjs";
import { createHarvestReporter, countDrops, harvestShortfallLines } from "@/lib/harvest/runReport";
import {
  COMMON_FETCH_GAP_MS,
  COMMON_SITEMAP_URL,
  COMMON_SOURCE,
} from "../scripts/whatson/commonRefresh.mjs";
import {
  WETHERSPOON_DIRECTORY_SOURCE_ID,
  wetherspoonDirectoryEndpoint,
} from "../scripts/fetch_wetherspoons_pubs.mjs";

describe("every source is a decision with evidence", () => {
  it("gives every source a unique id and an http(s) provenance url", () => {
    const ids = HARVEST_SOURCES.map((source) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const source of HARVEST_SOURCES) {
      expect(source.label.length).toBeGreaterThan(0);
      expect(() => new URL(source.url)).not.toThrow();
      expect(new URL(source.url).protocol).toMatch(/^https?:$/);
    }
  });

  it("records evidence and a checked date on every access decision", () => {
    for (const source of HARVEST_SOURCES) {
      expect(source.access.evidence.length).toBeGreaterThan(20);
      expect(source.access.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("allows a source that owns nothing it publishes only as a named exception", () => {
    for (const source of HARVEST_SOURCES) {
      if (source.firstParty || !source.access.allowed) continue;
      expect(source.nonFirstPartyException?.length ?? 0).toBeGreaterThan(20);
    }
    for (const source of allowedHarvestSources("chain-deals")) {
      expect(source.firstParty).toBe(true);
    }
  });

  it("binds the Common reader to its own register entry", () => {
    // The register is the permission, so the crawler may not read a host, or at
    // a rate, the table does not carry. Both halves are the running values.
    const common = harvestSource("common-social-posts");
    expect(common?.access.allowed).toBe(true);
    expect(common?.url).toBe(COMMON_SITEMAP_URL);
    expect(common?.label).toBe(COMMON_SOURCE.label);
    expect((common?.crawlDelaySeconds ?? 0) * 1000).toBeLessThanOrEqual(COMMON_FETCH_GAP_MS);
    expect(isHarvestableOperatorUrl(COMMON_SITEMAP_URL)).toBe(true);
  });

  it("binds the Wetherspoon directory refresh to its own register entry", () => {
    // The directory refresh reads the chain's own pub directory. The register
    // is the permission, so the script takes its endpoint and its delay from
    // this entry and names no URL of its own.
    const directory = harvestSource(WETHERSPOON_DIRECTORY_SOURCE_ID);
    expect(directory?.kind).toBe("pub-directory");
    expect(directory?.firstParty).toBe(true);
    expect(directory?.access.allowed).toBe(true);
    expect(directory?.url).toBe("https://www.jdwetherspoon.com/wp-json/wp/v2/pubs");
    expect(directory?.crawlDelaySeconds).toBe(10);
    expect(isHarvestableOperatorUrl(directory?.url)).toBe(true);
    expect(wetherspoonDirectoryEndpoint("pubs", 2)).toBe(
      "https://www.jdwetherspoon.com/wp-json/wp/v2/pubs?per_page=100&page=2",
    );
    expect(wetherspoonDirectoryEndpoint("pub-status", 1)).toBe(
      "https://www.jdwetherspoon.com/wp-json/wp/v2/pub-status?per_page=100&page=1",
    );
  });

  it("keeps Skiddle refused on its own commercial terms, not on robots", () => {
    const skiddle = harvestSource("skiddle-listings");
    expect(skiddle?.access.allowed).toBe(false);
    if (skiddle?.access.allowed === false) {
      expect(skiddle.access.reason).toBe("terms-forbid-commercial-use");
    }
  });

  it("keeps a registered Overpass read on its own host and refuses a redirect", async () => {
    const asked: [string, RequestInit["redirect"]][] = [];
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      asked.push([url, init.redirect]);
      return new Response("busy", { status: 504 });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { href: endpoint } = openDataSourceUrl("osm-overpass-place-nodes", "/api/interpreter");
      const read = expect(fetchOverpass("query", { endpoint })).rejects.toThrow(/504/);
      await vi.runAllTimersAsync();
      await read;
      expect(asked.length).toBeGreaterThan(1);
      expect(new Set(asked.map(String))).toEqual(new Set(["https://overpass-api.de/api/interpreter,error"]));
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("registers the open-data APIs, and hands their builders only their own host", () => {
    expect(harvestSourcesOfKind("open-data").map((source) => source.id).sort()).toEqual([
      "football-data-fixtures",
      "fsa-fhrs-api",
      "historic-england-nhle",
      "openfootball-fixtures",
      "osm-crawl-streets",
      "osm-geofabrik-london-restaurants",
      "osm-overpass-hotels",
      "osm-overpass-place-nodes",
      "osm-overpass-train-lines",
      "tfl-unified-api",
      "ticketmaster-discovery",
      "wikidata-query-service",
    ]);
    for (const source of harvestSourcesOfKind("open-data")) {
      // An open-data API states facts about businesses it does not own.
      expect(source.firstParty, source.id).toBe(false);
      expect(new URL(source.url).protocol, source.id).toBe("https:");
      // Each row says the day its terms were read live, or what was not read
      // live, so the first networked run knows to.
      expect(source.access.evidence, source.id).toMatch(/NOT read live|Read live on \d{1,2} [A-Z][a-z]{2} \d{4}/);
    }
    expect(openDataSourceUrl("fsa-fhrs-api", "/Establishments/1").href).toBe(
      "https://api.ratings.food.gov.uk/Establishments/1",
    );
    expect(openDataSourceUrl("wikidata-query-service", "?format=json&query=ASK%7B%7D").href).toBe(
      "https://query.wikidata.org/sparql?format=json&query=ASK%7B%7D",
    );
    expect(openDataSourceUrl("osm-geofabrik-london-restaurants", "").href).toBe(
      "https://download.geofabrik.de/europe/united-kingdom/england/greater-london-latest.osm.pbf",
    );
    expect(() => openDataSourceUrl("osm-geofabrik-london-restaurants", "https://example.com/london.pbf"))
      .toThrow(/is not osm-geofabrik-london-restaurants/);
    expect(() => openDataSourceUrl("fsa-fhrs-api", "//example.com/x")).toThrow(/is not fsa-fhrs-api/);
    expect(() => openDataSourceUrl("fsa-fhrs-api", "http://api.ratings.food.gov.uk/x")).toThrow(/is not/);
    expect(() => openDataSourceUrl("wikidata-query-service", "https://evil.example/sparql")).toThrow(/is not/);
    expect(openDataSourceUrl("openfootball-fixtures", "commits?path=2026-27%2Fen.1.json").hostname).toBe("api.github.com");
    expect(() => openDataSourceUrl("openfootball-fixtures", "https://evil.example/fixtures")).toThrow(/is not/);
    expect(openDataSourceUrl("historic-england-nhle", "?f=json").href).toBe(
      "https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/ArcGIS/rest/services/National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer/0/query?f=json",
    );
    expect(() => openDataSourceUrl("nope", "/")).toThrow(/no open-data source/);
    for (const mirror of OVERPASS_ENDPOINTS.slice(1)) {
      expect(() => openDataSourceUrl("osm-overpass-place-nodes", mirror)).toThrow(/is not osm-overpass-place-nodes/);
    }
    // Only an open-data row hands out a URL, however permitted another row is.
    expect(() => openDataSourceUrl("wetherspoon-food-drink", "/")).toThrow(/no open-data source/);
  });

  it("lets only the area-news job read a news publisher, and lets nothing ask Keenable", () => {
    const article = "https://catererlicensee.com/new-pub-opens/";
    expect(isHarvestableAreaNewsUrl(article)).toBe(true);
    expect(isHarvestableOperatorUrl(article)).toBe(false);
    expect(hasRecordedHarvestPermission(article)).toBe(false);
    for (const refused of [
      "https://catererlicensee.com/WP-admin/",
      "https://catererlicensee.com/%77p-admin/",
      "https://catererlicensee.com:8443/new-pub-opens/",
      "https://news.catererlicensee.com/new-pub-opens/",
      "https://www.common-social.com/post/1",
      "https://api.keenable.ai/v1/search",
    ]) expect(isHarvestableAreaNewsUrl(refused)).toBe(false);

    expect(harvestSource("keenable-search")?.access).toMatchObject({
      allowed: false,
      reason: "terms-forbid-commercial-use",
    });
    expect(() => openDataSourceUrl("keenable-search", "/v1/search")).toThrow("sourcePolicy refuses keenable-search");
  });

  it("hands the Guinndex builder its own host and never a path its robots.txt disallows", () => {
    const guinndex = harvestSource("guinndex-uk");
    expect(guinndex?.kind).toBe("price-listing");
    expect(guinndex?.firstParty).toBe(false);
    expect(guinndex?.crawlDelaySeconds).toBeGreaterThan(6);
    expect(openDataSourceUrl("guinndex-uk", "/api/pub/trafalgar-tavern-london").href).toBe(
      "https://guinndex.co.uk/api/pub/trafalgar-tavern-london",
    );
    for (const path of ["/spoons", "/spoons/map", "/api/spoons?x=1", "/API/Spoons", "/api/%73poons", "/spoonsfinder"]) {
      expect(() => openDataSourceUrl("guinndex-uk", path), path).toThrow(/robots\.txt disallows/);
    }
    expect(() => openDataSourceUrl("guinndex-uk", "https://guinndex.ai/api/pub/x")).toThrow(/is not guinndex-uk/);
  });

  it.each([
    ["pints-lol-uk", "www.pints.lol", "/"],
    ["whoozgot-uk", "whoozgot.com", "/bars"],
    ["unipints-uk", "www.unipints.com", "/pints"],
  ])("binds the authorised %s listing to its publisher", (id, host, path) => {
    expect(harvestSource(id)).toMatchObject({
      kind: "price-listing",
      firstParty: false,
      access: { allowed: true, checkedOn: "2026-12-18" },
      nonFirstPartyException: expect.stringContaining("commercial reuse"),
    });
    const index = openDataSourceUrl(id, path);
    expect(index.href).toBe(`https://${host}${path}`);
    expect(hasRecordedHarvestPermission(index.href)).toBe(true);
    expect(isHarvestableOperatorUrl(index.href)).toBe(true);
    for (const other of ["/account", "/reviews", "/private", "/api/drinks", "/admin"]) {
      const url = new URL(other, index).href;
      expect(() => openDataSourceUrl(id, other), other).toThrow();
      expect(hasRecordedHarvestPermission(url), other).toBe(false);
      expect(harvestRedirectLanding(index.href, url).outcome, other).toBe("refused");
    }
    for (const origin of [`http://${host}`, `https://${host}.example`, `https://${host}:8443`]) {
      expect(() => openDataSourceUrl(id, origin + path)).toThrow(/is not/);
    }
  });

  it.each([
    ["whoozgot-uk", "/deals"],
    ["whoozgot-uk", "/drink"],
    ["whoozgot-uk", "/drink/guinness-draught"],
    ["whoozgot-uk", "/drinks"],
    ["whoozgot-uk", "/nearby"],
    ["whoozgot-uk", "/fiver"],
    ["whoozgot-uk", "/cheap-pints/mosley-common"],
    ["unipints-uk", "/pubs"],
    ["unipints-uk", "/deals"],
    ["unipints-uk", "/deals/student-discount"],
    ["unipints-uk", "/deals/headingley-taps/student-drink-deals"],
    ["unipints-uk", "/whats-on"],
    ["unipints-uk", "/whats-on/terrace/cocktail-thursdays-mul7gnm1"],
  ] as const)("allows %s %s only to find linked venues and offers", (id, path) => {
    const page = openDataSourceUrl(id, path, "discovery");
    expect(page.pathname).toBe(path);
    expect(() => openDataSourceUrl(id, page.href)).toThrow();
    expect(hasRecordedHarvestPermission(page.href)).toBe(false);
    expect(isHarvestableDrinkUpdateUrl(page.href)).toBe(false);
    for (const other of [path + "?page=2", path + "#prices", path + "/extra/field/private", "//example.com" + path]) {
      expect(() => openDataSourceUrl(id, other, "discovery"), other).toThrow();
    }
  });

  it.each([
    ["whoozgot-uk", ["/api/bars", "/search", "/profile", "/drink/ipa/reviews", "/cheap-pints/manchester/map", "/drink/-"]],
    ["unipints-uk", ["/api/pints", "/login", "/search", "/report", "/deals/headingley-taps", "/whats-on/old-bar/"]],
  ] as const)("rejects unrelated %s pages during discovery", (id, paths) => {
    for (const path of paths) expect(() => openDataSourceUrl(id, path, "discovery"), path).toThrow();
  });

  it.each([
    ["whoozgot-uk", "/venue/the-paramount", ["/search", "/api/bars", "/%61pi/drinks", "/admin", "/dashboard", "/profile", "/saved"]],
    ["unipints-uk", "/pints/cruzcampo", ["/api/pints", "/search"]],
    ["unipints-uk", "/pubs/the-fenton", ["/admin", "/dashboard", "/api/pints", "/%61pi/drinks", "/login", "/search"]],
  ] as const)("respects %s path restrictions on public reads", (id, pub, blocked) => {
    const page = openDataSourceUrl(id, pub);
    expect(page.pathname).toBe(pub);
    expect(hasRecordedHarvestPermission(page.href)).toBe(true);
    expect(isHarvestableOperatorUrl(page.href)).toBe(true);
    expect(isHarvestableOperatorUrl(page.href + "/reviews")).toBe(false);
    for (const path of blocked) {
      expect(() => openDataSourceUrl(id, path), path).toThrow(/robots\.txt disallows/);
      expect(hasRecordedHarvestPermission(new URL(path, page).href), path).toBe(false);
      expect(isHarvestableOperatorUrl(new URL(path, page).href), path).toBe(false);
    }
  });
});

describe("a venue's own site is harvestable; a refused host wearing its name is not", () => {

  it("accepts a Fuller's pub site under the 3 Dec 2026 public pub data ruling", () => {
    expect(isHarvestableOperatorUrl("https://www.dovehammersmith.co.uk/")).toBe(true);
    expect(isHarvestableOperatorUrl("https://www.fullers.co.uk/event-finder")).toBe(true);
  });

  it("refuses a host the policy already refused", () => {
    expect(isHarvestableOperatorUrl("https://www.skiddle.com/whats-on/London/")).toBe(false);
    expect(isHarvestableOperatorUrl("https://dice.fm/browse/london")).toBe(false);
    expect(isHarvestableOperatorUrl("https://www.slugandlettuce.co.uk/bars/soho/menus")).toBe(false);
  });

  it.each([
    "crafted-social.co.uk",
    "greatukpubs.co.uk",
    "craftunionpubs.com",
    "socialpubandkitchen.co.uk",
  ])("refuses own-site reads and redirect landings on %s under the captain's estate ruling", (host) => {
    for (const prefix of ["", "www.", "menus."]) {
      const url = `https://${prefix}${host}/whats-on`;
      expect(isHarvestableOperatorUrl(url)).toBe(false);
      expect(harvestRedirectLanding("https://www.arnosarms.co.uk/", url)).toEqual({ outcome: "refused", url });
    }
  });

  it("binds chain menu URLs to their recorded source and refuses chains with no web prices", () => {
    expect(
      isHarvestableChainMenuUrl(
        "https://www.youngs.co.uk/our-pubs",
        "youngs-menu-prices",
      ),
    ).toBe(true);
    expect(
      isHarvestableChainMenuUrl(
        "https://www.slugandlettuce.co.uk/bars/soho/menus",
        "youngs-menu-prices",
      ),
    ).toBe(false);
    expect(
      isHarvestableChainMenuUrl(
        "https://www.jdwetherspoon.com/pub-menus/a-pub/",
        "wetherspoon-menu-prices",
      ),
    ).toBe(false);
    expect(
      isHarvestableChainMenuUrl(
        "https://www.nicholsonspubs.co.uk/restaurants/london/the-crown/drinks",
        "mitchells-butlers-menu-prices",
      ),
    ).toBe(true);
  });
});

describe("the run report separates empty, skipped and failed", () => {
  const reporter = createHarvestReporter({ mode: "cron", startedAt: "2026-08-09T05:00:00.000Z" });

  reporter.record({
    sourceId: "a",
    label: "A",
    url: "https://a.example/",
    kind: "chain-deals",
    firstParty: true,
    status: "harvested",
    statedItems: 5,
    rowsEmitted: 0,
    drops: countDrops(["no-stated-window", "no-stated-window", "no-stated-day"]),
  });
  reporter.record({
    sourceId: "b",
    label: "B",
    url: "https://b.example/",
    kind: "chain-deals",
    firstParty: true,
    status: "empty",
    statedItems: 0,
    rowsEmitted: 0,
    drops: [],
    evidence: "Page was read and stated no deal day.",
  });
  reporter.record({
    sourceId: "c",
    label: "C",
    url: "https://c.example/",
    kind: "venue-events",
    firstParty: false,
    status: "skipped",
    statedItems: 0,
    rowsEmitted: 0,
    drops: [],
    skipReason: "robots-disallowed",
    evidence: "robots.txt disallows the rendering crawler.",
  });
  reporter.record({
    sourceId: "d",
    label: "D",
    url: "https://d.example/",
    kind: "chain-deals",
    firstParty: true,
    status: "failed",
    statedItems: 0,
    rowsEmitted: 0,
    drops: [],
    failure: { reason: "http-error", detail: "Firecrawl returned 503.", status: 503 },
  });

  const report = reporter.finish({
    finishedAt: "2026-08-09T05:01:00.000Z",
    budget: { limit: 12, spent: 4, remaining: 8 },
  });

  it("counts each outcome as its own thing", () => {
    expect(report.totals).toEqual({
      harvested: 1,
      empty: 1,
      skipped: 1,
      failed: 1,
      statedItems: 5,
      rowsEmitted: 0,
    });
  });

  it("spells out every shortfall with its own reason", () => {
    const lines = harvestShortfallLines(report);
    expect(lines).toHaveLength(3);
    expect(lines.some((line) => line.startsWith("empty b:"))).toBe(true);
    expect(lines.some((line) => line.startsWith("skipped c (robots-disallowed):"))).toBe(true);
    expect(lines.some((line) => line.startsWith("failed d (http-error):"))).toBe(true);
  });
});

describe("Stonegate public menu permission", () => {
  const source = "stonegate-menu-prices";
  it.each([
    "https://www.craftunionpubs.com/grapes-inn-falmouth",
    "https://www.greatukpubs.co.uk/the-english-lounge-manchester/food-and-drink",
    "https://www.slugandlettuce.co.uk/bars/soho/menus",
    "https://www.crafted-social.co.uk/bobbin-aberdeen/menus",
    "https://walkaboutbars.co.uk/leeds",
  ])("admits %s for prices without extending unrelated permissions", url => {
    expect(isHarvestableChainMenuUrl(url, source)).toBe(true);
    expect(isHarvestableDrinkUpdateUrl(url)).toBe(true);
    expect(isHarvestableOperatorUrl(url)).toBe(false);
    expect(isHarvestableChainMenuUrl(url, "youngs-menu-prices", [new URL(url).hostname])).toBe(false);
    expect(harvestRedirectLanding("https://www.arnosarms.co.uk/", url).outcome).toBe("refused");
    expect(hasRecordedHarvestPermission(url)).toBe(false);
  });

  it.each([
    "https://www.greatukpubs.co.uk/whats-on",
    "https://www.slugandlettuce.co.uk/soho/booking",
    "https://staff.craftunionpubs.com/grapes-inn-falmouth",
    "https://www.craftunionpubs.com/grapes-inn-falmouth?user=1",
    "https://www.craftunionpubs.com/account",
    "https://www.craftunionpubs.com/api/menu",
    "https://www.craftunionpubs.com:8443/grapes-inn-falmouth",
    "https://user@www.craftunionpubs.com/grapes-inn-falmouth",
    "http://www.craftunionpubs.com/grapes-inn-falmouth",
    "https://www.stonegategroup.co.uk/pubs/the-feathers",
  ])("keeps %s outside public menu permission", url => {
    expect(isHarvestableChainMenuUrl(url, source)).toBe(false);
    expect(isHarvestableDrinkUpdateUrl(url)).toBe(false);
  });

  it("rejects an unregistered branded host even if a caller passes it as an associated venue", () => {
    expect(isHarvestableChainMenuUrl("https://another.example/menu", source, ["another.example"])).toBe(false);
  });
});
