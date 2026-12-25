import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import {
  createCreditBudget,
  discoveredSiteFor,
  harvestPubBatch,
  permittedTavilySite,
  siteLinksFromPage,
  tavilyOutcomeNeedsRetry,
  type SnapshotPub,
} from "../scripts/harvest/uk-prices/tavilyLane.mjs";
import { buildQueue, persistTavilyRows } from "../scripts/harvest/uk-prices/tavily.mjs";
import { permittedPubSite } from "../scripts/harvest/uk-prices/pubSites.mjs";
import { fakeDeps, first, HOME, MENU, PUB, SITE, target, UNPRICED_MENU } from "./helpers/tavilyLaneFixtures";

describe("the Tavily price lane", () => {
  it("reads every drink a pub's own drinks page states, as listed rows with their page", async () => {
    const deps = fakeDeps({
      "https://thefeathers.co.uk/": HOME,
      "https://thefeathers.co.uk/drinks": MENU,
    });
    const budget = createCreditBudget(10);
    const outcome = await first([target()], deps, budget);

    expect(outcome.outcome).toBe("priced");
    expect(new Set(outcome.rows.map((row: { category: string }) => row.category))).toEqual(
      new Set(["beer", "wine", "soft-drink"]),
    );
    for (const row of outcome.rows) {
      expect(row.url).toBe("https://thefeathers.co.uk/drinks");
      expect(row.renderer).toBe("tavily");
    }
    expect(outcome.rows.map((row) => row.drinkLabel)).toContain("Guinness, pint");
    expect(budget.spent).toBeCloseTo(0.4);
  });

  it("asks robots before Tavily, and a refusal reads nothing", async () => {
    const deps = fakeDeps(
      { "https://thefeathers.co.uk/": HOME },
      {
        robots: vi.fn(async () => ({
          allowed: false,
          reason: "robots-disallowed",
          robots: "rules-file",
          evidence: "Disallow: /",
        })),
      },
    );
    const outcome = await first([target()], deps, createCreditBudget(10));

    expect(outcome.outcome).toBe("robots-disallowed");
    expect(outcome.refusals).toEqual([
      expect.objectContaining({ url: "https://thefeathers.co.uk/", reason: "robots-disallowed" }),
    ]);
    expect(deps.extract).not.toHaveBeenCalled();
  });

  it("never sends a refused estate host to Tavily", async () => {
    const refused: SnapshotPub = { ...PUB, website: "https://www.stonegategroup.co.uk/pubs/the-feathers" };
    const deps = fakeDeps({});
    const outcome = await first([target(refused)], deps, createCreditBudget(10));

    expect(outcome.outcome).toBe("policy-refused-host");
    expect(deps.robots).not.toHaveBeenCalled();
    expect(deps.extract).not.toHaveBeenCalled();
  });

  it("does not let an estate page price a pub it does not name", async () => {
    const deps = fakeDeps({
      "https://thefeathers.co.uk/": HOME,
      "https://thefeathers.co.uk/drinks": MENU,
    });
    const outcome = await first([target(PUB, { pubsOnHost: 4 })], deps, createCreditBudget(10));

    expect(outcome.outcome).toBe("estate-page-names-no-pub");
    expect(outcome.rows).toEqual([]);
  });
});

describe("rendering through TinyFish", () => {
  it.each(["pending", "seed", "html", "markdown", "rendered", "site-search", "discovery", "start", "binding"])(
    "does not read a saved refusal admitted through %s", async (via) => {
      const refused = via === "start" || via === "binding" ? SITE : new URL("/wine-list", SITE).href;
      const decorated = `${refused}?modal=booking`;
      const refusals = [{ url: decorated, reason: "blocked-by-challenge" }];
      const pub = { ...PUB, website: via === "discovery" || via === "binding" ? null : SITE };
      const answer = async () => ({ results: [{ url: refused, title: "", content: "" }], credits: 1 });
      const deps = fakeDeps({ [SITE]: via === "markdown" ? `[Wine](${refused})` : "Welcome", [refused]: MENU }, {
        search: answer,
        siteSearch: via === "site-search" ? answer : undefined,
        siteLinks: async () => ({ menu: via === "html" ? [refused] : [], contact: [] }),
        render: async (url: string) => ({ markdown: UNPRICED_MENU, links: via === "rendered" ? [refused] : [], finalUrl: url }),
      });
      const outcome = await first([target(pub, {
        refusals,
        pendingUrls: via === "pending" ? [refused] : [],
        seedUrls: via === "seed" ? [refused] : [],
        ...(via === "binding" ? { siteUrl: SITE, discovered: true, bindingUrl: refused } : {}),
      })], deps, createCreditBudget(10));

      expect(deps.extract.mock.calls.flatMap(([urls]) => urls)).not.toContain(refused);
      expect(outcome.pendingUrls).not.toContain(refused);
      expect(outcome.refusals).toContainEqual(refusals[0]);
      expect(outcome.rows).toEqual([]);
    },
  );
});

describe("finding a pub's site with Tavily search", () => {
  const unlisted: SnapshotPub = { ...PUB, website: null };

  it.each([
    "x.com", "pub.x.com", "twitter.com", "pub.twitter.com",
    "facebook.com", "instagram.com", "tripadvisor.co.uk", "yelp.com",
    "google.co.uk", "linktr.ee", "pub.wixsite.com", "whatpub.com",
  ])("refuses the third-party domain %s", (host) => {
    const site = `https://${host}/drinks`;
    expect(permittedPubSite(site)).toBeNull();
    expect(permittedTavilySite(site)).toBe(false);
  });

  it("refuses a directory, a chain estate and another pub's site, however well they state the address", () => {
    const results = [
      { url: "https://www.tripadvisor.co.uk/feathers", title: "", content: "SE1 9AA" },
      { url: "https://www.localpubguide-se1.co.uk/the-feathers", title: "", content: "SE1 9AA" },
      { url: "https://www.jdwetherspoon.com/pubs/the-feathers", title: "", content: "SE1 9AA" },
      { url: "https://feathersbar.co.uk/", title: "", content: "SE1 9AA" },
    ];
    const found = discoveredSiteFor(unlisted, results, {
      stateOwner: (host: string) => (host === "feathersbar.co.uk" ? "node/99" : null),
    });

    expect(found).toMatchObject({ refusal: "no-site-found" });
  });

  it("prices a found site only when a page on it states the pub's postcode", async () => {
    const search = vi.fn(async () => ({
      results: [{ url: "https://feathers-se1.co.uk/", title: "The Feathers", content: "" }],
      credits: 1,
    }));
    const unbound = fakeDeps(
      {
        "https://feathers-se1.co.uk/": HOME.replace("/contact", "/visit"),
        "https://feathers-se1.co.uk/drinks": MENU,
        "https://feathers-se1.co.uk/visit": "Find us at 1 Other Road, LS1 1AA",
      },
      { search },
    );
    const namesake = await first([target(unlisted)], unbound, createCreditBudget(10));
    expect(namesake.outcome).toBe("site-unbound");
    expect(namesake.rows).toEqual([]);

    const bound = fakeDeps(
      {
        "https://feathers-se1.co.uk/": HOME,
        "https://feathers-se1.co.uk/drinks": MENU,
        "https://feathers-se1.co.uk/contact": "The Feathers, 12 Union Street, London SE1 9AA",
      },
      { search },
    );
    const own = await first([target(unlisted)], bound, createCreditBudget(10));
    expect(own.outcome).toBe("priced");
    expect(own.discovered).toBe(true);
    expect(own.searches).toBe(1);
  });
});

describe("rendering a page Tavily read empty", () => {
  it.each(["unconfigured", "exhausted", "failed"])("retains static prices and retries when rendering is %s", async (mode) => {
    const wineUrl = "https://thefeathers.co.uk/wine-list";
    const beerUrl = "https://thefeathers.co.uk/drinks";
    const pages = {
      [SITE]: "[Beer](/drinks) [Wine](/wine-list)",
      [beerUrl]: MENU.replace("## Wine\n- House Merlot 175ml £7.50", "- Peroni, pint £6.50"),
      [wineUrl]: "Loading wine...",
    };
    const deps = fakeDeps(pages, {
      render: mode === "unconfigured" ? null : async () => { throw new Error("renderer unavailable"); },
      renderBudget: { take: () => mode !== "exhausted" },
    });
    const partial = await first([target()], deps, createCreditBudget(10));
    expect(partial.outcome).toBe("partial");
    expect(partial.rows).toHaveLength(5);
    expect(partial.rows).toContainEqual(expect.objectContaining({ category: "beer", priceGbp: 6.40, url: beerUrl }));
    expect(partial.rows.some((row) => row.category === "wine")).toBe(false);
    expect(partial.pages).toHaveLength(3);
    expect(tavilyOutcomeNeedsRetry(partial.outcome)).toBe(true);

    const complete = await first([target()], fakeDeps(pages, {
      render: async (url: string) => ({ markdown: MENU, links: [], finalUrl: url }),
    }), createCreditBudget(10));
    expect(complete.outcome).toBe("priced");
    expect(complete.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: "beer", priceGbp: 6.40, url: beerUrl }),
      expect.objectContaining({ category: "wine", priceGbp: 7.50, url: wineUrl, renderer: "browserbase" }),
    ]));
    expect(complete.rows).toHaveLength(6);
    expect(tavilyOutcomeNeedsRetry(complete.outcome)).toBe(false);
  });

  it.each(["robots-disallowed", "policy-refused-host", "refused-by-site", "blocked-by-challenge", "redirect-refused"])(
    "records a definitive menu refusal without retrying it: %s", async (reason) => {
      const menuUrl = new URL("/drinks", SITE).href;
      const deps = fakeDeps({ [SITE]: HOME }, {
        siteLinks: async (url: string) => url === menuUrl ? { menu: [], contact: [], refusal: reason } : { menu: [], contact: [] },
        render: async (url: string) => ({ markdown: UNPRICED_MENU, links: [], finalUrl: url }),
      });
      const outcome = await first([target()], deps, createCreditBudget(10));
      expect(outcome.outcome).toBe(reason);
      expect(outcome.pendingUrls).toEqual([]);
      expect(outcome.completedUrls).not.toContain(menuUrl);
      expect(tavilyOutcomeNeedsRetry(outcome.outcome)).toBe(false);
      expect(outcome.refusals).toContainEqual({ url: menuUrl, reason });
    },
  );
});

describe("permission and acquisition boundaries", () => {
  it.each([
    "https://www.tripadvisor.co.uk/Restaurant_Review-feathers",
    "https://whatpub.com/pubs/1/feathers",
    "https://camra.org.uk/pubs/feathers",
    "https://sub.untappd.com/feathers",
    "https://www.tripadvisor.com./feathers",
  ])("refuses the stated third-party website %s before any read", async (website) => {
    const siteLinks = vi.fn(async () => ({ menu: [], contact: [] }));
    const deps = fakeDeps({ [website]: MENU }, { siteLinks });
    const outcome = await first([target({ ...PUB, website })], deps, createCreditBudget(10));
    expect(outcome.outcome).toBe("policy-refused-host");
    expect(outcome.rows).toEqual([]);
    expect(siteLinks).not.toHaveBeenCalled();
    expect(deps.extract).not.toHaveBeenCalled();
  });

  it.each(["https://thefeathers.co.uk/private/menu", "https://thefeathers.co.uk/Drinks", "https://elsewhere.co.uk/drinks"])(
    "refuses a rendered landing at %s", async (finalUrl) => {
      const deps = fakeDeps({
        "https://thefeathers.co.uk/": HOME,
        "https://thefeathers.co.uk/drinks": "Loading menu...",
      }, { render: async () => ({ markdown: MENU, links: [], finalUrl }) });
      const outcome = await first([target()], deps, createCreditBudget(10));
      expect(outcome.rows).toEqual([]);
      expect(outcome.refusals).toContainEqual(expect.objectContaining({ reason: "redirect-refused", url: finalUrl }));
    },
  );

  it("accepts www and trailing-slash landings only after checking their robots rules", async () => {
    const finalUrl = "https://www.thefeathers.co.uk/drinks/";
    const deps = fakeDeps({ "https://thefeathers.co.uk/": HOME }, {
      extract: async (urls: string[]) => ({
        pages: urls.map((url) => ({ url: url.endsWith("/drinks") ? finalUrl : url, markdown: url.endsWith("/drinks") ? MENU : HOME })),
        failed: [], credits: 0,
      }),
    });
    const outcome = await first([target()], deps, createCreditBudget(10));
    expect(outcome.outcome).toBe("priced");
    expect(outcome.rows.every((row) => row.url === finalUrl)).toBe(true);
    expect(deps.robots).toHaveBeenCalledWith(finalUrl);

    const denied = fakeDeps({}, {
      ...deps,
      robots: async (url: string) => ({ allowed: url !== finalUrl, reason: "robots-disallowed" }),
    });
    const refused = await first([target()], denied, createCreditBudget(10));
    expect(refused.rows).toEqual([]);
    expect(refused.refusals).toContainEqual(expect.objectContaining({ reason: "robots-disallowed", url: finalUrl }));
  });

  it.each([
    { ok: false, status: 403, body: "", finalUrl: SITE },
    { ok: false, status: 0, body: "", finalUrl: SITE, reason: "robots-disallowed" },
    { ok: true, status: 200, body: "Just a moment... cf-browser-verification challenge-platform", finalUrl: SITE },
  ])("preserves a direct acquisition refusal", async (page) => {
    const render = vi.fn(async (url: string) => ({ markdown: MENU, links: [], finalUrl: url }));
    const deps = fakeDeps({ [SITE]: MENU }, { siteLinks: async () => siteLinksFromPage(page), render });
    const outcome = await first([target()], deps, createCreditBudget(10));
    expect(outcome.rows).toEqual([]);
    expect(outcome.refusals).toHaveLength(1);
    expect(deps.extract).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });
});

describe("capacity, ownership and attribution", () => {
  it.each([
    { credits: 1, priced: 5 },
    { credits: 0.3, priced: 1 },
    { credits: 0, priced: 0 },
  ])("reads $priced of twenty stated sites with $credits credits", async ({ credits, priced }) => {
    const sites = Array.from({ length: 20 }, (_, index) => `https://feathers${index}.co.uk/`);
    const targets = sites.map((website, index) => target({
      ...PUB, osmId: `node/${index + 1}`, website,
    }));
    const pages = Object.fromEntries(sites.map((site) => [site, MENU]));
    const budget = createCreditBudget(credits);
    const outcomes = await harvestPubBatch(targets, fakeDeps(pages), budget);

    expect(outcomes).toHaveLength(20);
    expect(outcomes.slice(0, priced).every((outcome) => outcome.outcome === "priced" && outcome.rows.length === 5)).toBe(true);
    expect(outcomes.slice(priced).every((outcome) => outcome.outcome === "budget-spent" && outcome.pagesRead === 0)).toBe(true);
    expect(budget.spent).toBeCloseTo(priced * 0.2);

    const remaining = targets.filter((_, index) => outcomes[index]?.outcome === "budget-spent");
    const resumed = await harvestPubBatch(remaining, fakeDeps(pages), createCreditBudget(1));
    expect(resumed.filter((outcome) => outcome.outcome === "priced")).toHaveLength(5);
  });

  it("does not let an unbound namesake reserve the correct pub's host in the same batch", async () => {
    const claims = new Map<string, string>();
    const wrong = { ...PUB, website: null, osmId: "node/2", postcode: "LS1 1AA", address: "1, Other Road, LS1 1AA" };
    const right = { ...PUB, website: null };
    const deps = fakeDeps({
      "https://thefeathers.co.uk/": `${HOME}\nSE1 9AA`,
      "https://thefeathers.co.uk/drinks": MENU,
    }, {
      search: async () => ({ results: [{ url: PUB.website, title: "", content: "" }], credits: 1 }),
      claimedBy: (host: string) => claims.get(host) ?? null,
      claim: (host: string, osmId: string) => { claims.set(host, osmId); },
    });
    const outcomes = await harvestPubBatch([target(wrong), target(right)], deps, createCreditBudget(10));
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(["site-unbound", "priced"]);
    expect(claims.get("thefeathers.co.uk")).toBe(PUB.osmId);
    expect(outcomes.map((outcome) => outcome.addressBound)).toEqual([false, true]);
  });

  it("keeps this pub's prices when an unowned estate page has cheaper copies", async () => {
    const own = "https://thefeathers.co.uk/pubs/the-feathers/drinks";
    const other = "https://thefeathers.co.uk/drinks";
    const deps = fakeDeps({
      [SITE]: `[Our drinks](${own}) [Estate drinks](${other})`,
      [own]: MENU,
      [other]: MENU.replace("£6.20", "£5.20").replace("£6.40", "£5.40").replace("£7.50", "£5.50").replace("£3.20", "£2.20").replace("£2.90", "£1.90"),
    });
    const outcome = await first([target(PUB, { pubsOnHost: 4 })], deps, createCreditBudget(10));
    expect(outcome.outcome).toBe("priced");
    expect(outcome.rows.every((row) => row.url === own)).toBe(true);
    expect(outcome.rows.map((row) => row.priceGbp).sort((a, b) => a - b)).toEqual([2.90, 3.20, 6.20, 6.40, 7.50]);
  });
});

describe("detected PDF transport and resumable discovery", () => {
  it("checks restored seeds against the host, robots and menu-page cap", async () => {
    const denied = "https://thefeathers.co.uk/drinks/private";
    const menuUrl = "https://thefeathers.co.uk/drinks/menu";
    const wineUrl = "https://thefeathers.co.uk/wine-list";
    const overflow = "https://thefeathers.co.uk/cocktails";
    const foreign = "https://other-pub.co.uk/drinks";
    const deps = fakeDeps({ [menuUrl]: `${MENU}\nSE1 9AA`, [wineUrl]: MENU }, {
      robots: async (url: string) => ({ allowed: url !== denied, reason: "robots-disallowed" }),
    });
    const outcome = await first([target({ ...PUB, website: null }, {
      siteUrl: SITE, discovered: true, seedUrls: [foreign, denied, menuUrl, wineUrl, overflow],
    })], deps, createCreditBudget(10));

    expect(outcome.outcome).toBe("partial");
    expect(outcome.seedUrls).toEqual([denied, menuUrl, wineUrl, overflow]);
    expect(outcome.pendingUrls).not.toContain(denied);
    expect(outcome.refusals).toContainEqual({ url: denied, reason: "robots-disallowed", evidence: "" });
    const extracted = deps.extract.mock.calls.flatMap(([urls]) => urls);
    expect(extracted).toContain(menuUrl);
    expect(extracted).toContain(wineUrl);
    expect(extracted).not.toContain(denied);
    expect(extracted).not.toContain(foreign);
    expect(extracted).not.toContain(overflow);
    expect(outcome.pendingUrls).toContain(overflow);
  });

  it("requires the address on a discovered menu when its homepage fails", async () => {
    const menuUrl = "https://thefeathers.co.uk/drinks";
    const deps = fakeDeps({ [menuUrl]: MENU }, {
      search: async () => ({ results: [{ url: menuUrl, title: "", content: "" }], credits: 1 }),
    });
    const outcome = await first([target({ ...PUB, website: null })], deps, createCreditBudget(10));

    expect(outcome.outcome).toBe("site-unbound");
    expect(outcome.addressBound).toBe(false);
    expect(outcome.pagesRead).toBe(1);
    expect(outcome.rows).toEqual([]);
  });

  it("never falls back to flattened extraction when a detected PDF has no text", async () => {
    const deps = fakeDeps({ [SITE]: MENU }, {
      siteLinks: async (url: string) => siteLinksFromPage({ ok: true, pdf: true, body: "", finalUrl: url }),
      readPdf: async () => ({ error: "pdf has no text layer" }),
    });
    const outcome = await first([target()], deps, createCreditBudget(10));
    expect(outcome.rows).toEqual([]);
    expect(deps.extract).not.toHaveBeenCalled();
  });
});

describe("durable Tavily continuation", () => {
  it.each(["stated", "discovered"])("checks current permission on a terminal recheck of a %s site", async (via) => {
    const pub = { ...PUB, osmId: "node/999999999999", website: via === "stated" ? SITE : null };
    const previous = {
      outcome: "robots-disallowed" as const,
      siteUrl: SITE,
      discovered: via === "discovered",
      refusals: [{ url: SITE, reason: "robots-disallowed" }],
    };
    for (const allowed of [true, false]) {
      const { queue } = buildQueue([pub], {
        ledger: { pubs: { [pub.osmId]: previous } }, pubLimit: 1, hostCounts: new Map(),
      });
      const robots = vi.fn(async () => ({ allowed, reason: "robots-disallowed", robots: "rules-file", evidence: "" }));
      const deps = fakeDeps({ [SITE]: `${MENU}\nSE1 9AA` }, { robots });
      const outcome = await first(queue, deps, createCreditBudget(10));

      expect(robots).toHaveBeenCalledWith(SITE);
      if (allowed) {
        expect(outcome.outcome).toBe("priced");
        expect(outcome.rows).toHaveLength(5);
        expect(outcome.refusals).toEqual([]);
      } else {
        expect(outcome.outcome).toBe("robots-disallowed");
        expect(deps.extract).not.toHaveBeenCalled();
        expect(outcome.rows).toEqual([]);
      }
    }
  });

  it("appends observations without changing recorded history or duplicating a retry", async () => {
    const directory = mkdtempSync(path.join(process.cwd(), ".tavily-ledger-test-"));
    try {
      const files = ["local.jsonl", "published.jsonl"].map((name) => path.join(directory, name));
      const history = '{ "venueId": "venue-uk-n99", "category": "cocktail", "drinkLabel": "## Margarita", "priceGbp": 12, "observedAt": "2026-11-01" }\n';
      for (const file of files) writeFileSync(file, history);
      const beerUrl = new URL("/drinks", SITE).href;
      const wineUrl = new URL("/wine-list", SITE).href;
      const pages = { [SITE]: "[Beer](/drinks) [Wine](/wine-list)", [beerUrl]: MENU, [wineUrl]: "Loading wine..." };
      const partial = await first([target()], fakeDeps(pages), createCreditBudget(10));
      expect(partial.outcome).toBe("partial");
      expect(persistTavilyRows(files, [target()], [partial], "2026-11-21T00:00:00.000Z")).toBe(5);
      const firstBytes = files.map((file) => readFileSync(file, "utf8"));
      expect(persistTavilyRows(files, [target()], [partial], "2026-11-21T00:00:00.000Z")).toBe(0);
      expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(firstBytes);
      const retry = await first([target(PUB, JSON.parse(JSON.stringify(partial)))], fakeDeps({
        ...pages, [wineUrl]: MENU.replace("£6.40", "£6.90"),
      }), createCreditBudget(10));
      expect(retry.outcome).toBe("priced");
      persistTavilyRows(files, [target()], [retry], "2026-11-22T00:00:00.000Z");
      for (const [index, file] of files.entries()) {
        const bytes = readFileSync(file, "utf8");
        expect(bytes.startsWith(defined(firstBytes[index]))).toBe(true);
        expect(bytes.startsWith(history)).toBe(true);
        const rows = bytes.trim().split("\n").map((line) => JSON.parse(line));
        expect(rows).toHaveLength(11);
        expect(rows.filter((row) => row.drinkLabel === "Guinness, pint")).toEqual([
          expect.objectContaining({ priceGbp: 6.40, observedAt: "2026-11-21T00:00:00.000Z" }),
          expect.objectContaining({ priceGbp: 6.90, observedAt: "2026-11-22T00:00:00.000Z" }),
        ]);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
