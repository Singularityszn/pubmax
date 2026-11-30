/** @vitest-environment jsdom */

import { promises as fs } from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(),
  analyticsCollectionAllowed: () => false,
}));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import HistoricDetailPage from "@/app/historic/[slug]/page";
import HistoricPubDetail from "@/app/historic/[slug]/HistoricPubDetail";
import * as historic from "@/lib/historic";
import type { HistoricPub } from "@/lib/historic";
import { historicRecord, recordTextContainedIn } from "@/lib/historicFilter";
import type { LegacyPintPrice } from "@/lib/drinks";
import { venueListedPint } from "@/lib/venueListedPint";
import { getPricedVenues, resetVenuePriceIndexForTests } from "@/lib/venuePriceIndex";
import { resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";
import type { VenuePrice } from "@/lib/venues";

const HOOK =
  "The Prospect of Whitby is a Grade II* listed pub on Wapping Wall in the East End, reputed to be one of the oldest riverside taverns in London, dating from around 1520.";
const REF = "https://en.wikipedia.org/wiki/Prospect_of_Whitby";

const PROSPECT: HistoricPub = {
  venueId: "venue-16pnwmm",
  name: "Prospect of Whitby",
  slug: "prospect-of-whitby",
  borough: "Tower Hamlets",
  lat: 51.5071,
  lng: -0.0511255,
  hook: HOOK,
  facts: [
    { source: "seed", fact: "Riverside Wapping pub usually dated to 1520.", sourceRef: REF },
    { source: "wikipedia", fact: HOOK, sourceRef: REF },
    {
      source: "wikidata",
      fact: "historic public house on the banks of the Thames at Wapping, London",
      sourceRef: REF,
    },
  ],
  era: "1520",
  dateLabel: "Founded 1520",
  listed: "II*",
  sourced: true,
};

describe("the record says each thing once", () => {
  it("leaves out the intro and a fact the intro already says", () => {
    const record = historicRecord(PROSPECT);
    expect(record.facts.map((fact) => fact.source)).toEqual(["wikidata"]);
    // The intro's own source is still named, by the fact that IS the intro.
    expect(record.introSource?.source).toBe("wikipedia");
  });

  it("keeps the fuller of two facts where one contains the other, in record order", () => {
    const record = historicRecord({
      hook: "",
      facts: [
        { source: "wikidata", fact: "pub in Hammersmith, London" },
        { source: "seed", fact: "A riverside pub on Upper Mall in Hammersmith, London, by the Thames." },
        { source: "osm", fact: "Serves real ale since 1740." },
      ],
    });
    expect(record.facts.map((fact) => fact.source)).toEqual(["seed", "osm"]);
    expect(record.introSource).toBeNull();
  });

  it("measures containment on normalised words, not on punctuation or case", () => {
    expect(recordTextContainedIn("PUB on Fleet Street.", "A pub on Fleet Street, London")).toBe(true);
    expect(recordTextContainedIn("Serves real ale since 1740.", "pub in Hammersmith, London")).toBe(false);
  });

  it("renders one intro source line instead of the repeated lead", () => {
    const html = renderToStaticMarkup(createElement(HistoricPubDetail, { pub: PROSPECT }));
    expect(html).toContain("The lead above is cited from");
    expect(html).toContain(`href="${REF}"`);
    // The hook is the lede once, never again as a record entry.
    expect(html.split("oldest riverside taverns").length - 1).toBe(1);
    expect(html).not.toContain("usually dated to 1520");
  });
});

describe("the historic meetup pilot", () => {
  async function renderHistoricPage(slug: string) {
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(
      await HistoricDetailPage({ params: Promise.resolve({ slug }) }),
    );
    return view;
  }

  async function renderHistoricFixture(
    pub: Pick<HistoricPub, "slug" | "name" | "venueId" | "venueStatus">,
  ) {
    const loadPubs = vi.spyOn(historic, "loadHistoricPubs").mockResolvedValue([{
      ...pub,
      borough: null,
      lat: null,
      lng: null,
      hook: "",
      facts: [],
      era: null,
      listed: null,
      sourced: true,
    }]);
    try {
      return await renderHistoricPage(pub.slug);
    } finally {
      loadPubs.mockRestore();
    }
  }

  it("shows the bundled Robey story and a separate meetup link", async () => {
    const slug = "the-sir-george-robey";
    const records: HistoricPub[] = JSON.parse(await fs.readFile("public/data/historic_pubs.json", "utf8"));
    const robey = records.find((record) => record.slug === slug);
    if (!robey?.hook.trim()) throw new Error("The bundled Robey record is missing its story");
    const references = robey.facts.flatMap((fact) => fact.sourceRef ? [fact.sourceRef] : []);

    const view = await renderHistoricPage(slug);
    expect(view.querySelector('section[aria-labelledby="hdHeading"] > header')?.textContent?.toLowerCase()).toContain(robey.hook.toLowerCase());
    const story = view.querySelector('section[aria-labelledby="hdStoryHeading"]');
    const citations = Array.from(story?.querySelectorAll("a[href]") ?? [], (link) => link.getAttribute("href"));
    expect(citations.some((href) => href !== null && references.includes(href))).toBe(true);

    const meetup = view.querySelector('section[aria-labelledby="hdMeetupHeading"]');
    const destination = meetup?.querySelector('a[href^="/pubs/"]')?.getAttribute("href");
    expect(destination).toMatch(/^\/pubs\/[^/?#]+$/);
    const venue = (await getPricedVenues()).find(
      (pub) => `/pubs/${encodeURIComponent(pub.id)}` === destination,
    );
    expect(venue?.address).toMatch(/\b284 Seven Sisters (?:Rd|Road)\b/i);
    expect(destination).not.toBe(`/pubs/${robey.venueId}`);
    expect(meetup?.textContent?.toLowerCase()).not.toContain(robey.hook.toLowerCase());
  });

  it.each([
    { scenario: "an eligible price", price: 6 },
    { scenario: "an out-of-band price", price: 1 },
    { scenario: "no price", price: null },
    { scenario: "an aliased venue with a corrected name", price: 6, aliased: true },
    { scenario: "a corrected Robey venue ID", price: 6, correctedRobey: true },
  ])("keeps the dated meetup link with $scenario", async ({ price, aliased, correctedRobey }) => {
    const datasetPath = "public/data/pint_prices_app_dataset.json";
    const aliasPath = "public/data/venue_id_aliases.json";
    const originalId = "venue-1v7nb7p";
    const expectedId = aliased ? "venue-160ccl1" : originalId;
    const readFile = fs.readFile.bind(fs);
    const current: VenuePrice = {
      app_price_id: "black-stock-current",
      pub_name: aliased ? "Black Stock Pub" : "The Black Stock",
      pint_name: "Amstel",
      price_gbp: price,
      price_text: "",
      address: "284 Seven Sisters Rd, Finsbury Park, London N4 2HY",
      latitude: 51.5645,
      longitude: -0.104425,
      primary_borough: "Islington",
      boroughs_visible: "Islington",
      boroughs_raw_embedded_non_anomaly: "",
      boroughs_raw_embedded_site_anomaly: "",
      rank_visible_borough: "",
      estimated_average_price_text: "",
      pub_url: "https://www.pint-prices.com/pub/Black%20Stock",
      constructed_pub_url: "",
      borough_urls: "",
      phone_number: "",
      email: "",
      website: "",
      booking_link: "",
      image_url: "",
      description: "",
      comment: "",
      food: "",
      cocktails: "",
      beer_garden: "",
      live_sports: "",
      live_music: "",
      pub_quiz: "",
      darts: "",
      pool: "",
      happy_hour: "",
      karaoke: "",
      cool: "",
      source_datasets: "individual_pub_page",
      source_row_count: 1,
      has_visible_borough_row: false,
      has_raw_embedded_map_row: false,
      has_individual_pub_page_row: true,
      is_clean_canonical_app_row: true,
      data_quality_notes: "",
      price_superseded: null,
      scraped_at_values: "2025-02-03T12:00:00Z",
    };
    const superseded: VenuePrice = {
      ...current,
      app_price_id: "black-stock-former-operator",
      scraped_at_values: "2025-02-04T12:00:00Z",
      price_superseded: {
        reason: "operator_change",
        operator: "Former operator",
        left_on: "2025-02-02",
        evidence: "The former operator left before the current listing.",
        evidence_urls: ["https://example.com/operator-change"],
        recorded_on: "2025-02-05",
      },
    };
    const readSpy = vi.spyOn(fs, "readFile").mockImplementation(async (file, ...args) => {
      if (String(file).endsWith(datasetPath)) {
        return JSON.stringify([current, superseded]);
      }
      if (file === aliasPath) {
        return JSON.stringify({ aliases: aliased ? { [originalId]: expectedId } : {} });
      }
      return readFile(file, ...(args as [BufferEncoding]));
    });
    setVenueAliasesPathForTests(aliasPath);
    resetVenuePriceIndexForTests();
    let view: HTMLElement;
    try {
      view = await renderHistoricFixture({
        slug: "the-sir-george-robey",
        name: "The Sir George Robey",
        venueId: correctedRobey ? "venue-corrected-robey" : "venue-kgju04",
        venueStatus: "demolished",
      });
    } finally {
      readSpy.mockRestore();
      resetVenueAliasesForTests();
      resetVenuePriceIndexForTests();
    }
    expect(view.querySelector('a[href="/map"], a[href^="/map?"]')).toBeNull();

    const meetup = view.querySelector('section[aria-labelledby="hdMeetupHeading"]');
    const link = meetup?.querySelector(`a[href="/pubs/${expectedId}"]`);
    expect(link?.textContent).toBe(current.pub_name);
    expect(meetup?.textContent).toContain("Pint Prices");
    expect(meetup?.textContent).toContain("3 February 2025");
    expect(meetup?.textContent).not.toContain("4 February 2025");
    expect(meetup?.textContent).not.toMatch(
      /[£$€]|\b(?:GBP|pence|pounds?)\b|\d\s*(?:p|m|km|mi|ft|yd|met(?:re|er)s?|kilomet(?:re|er)s?|miles?|feet|foot|yards?|minutes?|mins?)\b/i,
    );
  });

  it("keeps the general map link for a non-pilot pub without a venue ID", async () => {
    const view = await renderHistoricFixture({
      slug: "the-colony-room",
      name: "The Colony Room",
      venueId: null,
      venueStatus: "closed",
    });
    expect(view.querySelector('a[href="/map"]')).not.toBeNull();
  });

  it.each([
    { slug: "the-colony-room", name: "The Colony Room", venueId: "venue-test-colony-room" },
    { slug: "the-black-cap", name: "The Black Cap", venueId: "venue-test-black-cap" },
  ])("keeps Map, Plan and Pint Drop links on $name", async (pub) => {
    const { venueId } = pub;
    const view = await renderHistoricFixture({ ...pub, venueStatus: "closed" });
    expect(view.querySelector(`a[href="/map?sel=${venueId}"]`)).not.toBeNull();
    expect(view.querySelector(`a[href="/map?mode=build&pubs=${venueId}"]`)).not.toBeNull();
    expect(view.querySelector(`a[href="/map?sel=${venueId}&log=1"]`)).not.toBeNull();
    expect(view.querySelector('section[aria-labelledby="hdMeetupHeading"]')).toBeNull();
  });
});

function row(over: Partial<LegacyPintPrice>): LegacyPintPrice {
  return {
    app_price_id: "p1",
    pub_name: "Prospect of Whitby",
    pint_name: "Prospect Ale",
    price_gbp: 5,
    pub_url: "https://www.pint-prices.com/pub/57%20Wapping%20Wall,%20E1W%203SH/Prospect%20of%20Whitby",
    scraped_at_values: "2026-10-02T11:48:33+00:00",
    ...over,
  } as LegacyPintPrice;
}

describe("a historic pub leads with the pint the app lists for it", () => {
  it("reads the cheapest figure, its drink, publisher and day off the venue's own rows", () => {
    const listed = venueListedPint({
      cheapestPrice: 5,
      cheapestPint: "Prospect Ale",
      prices: [row({}), row({ app_price_id: "p2", pint_name: "Guinness", price_gbp: 6.35 })],
    });
    expect(listed).toEqual({
      priceGbp: 5,
      pintName: "Prospect Ale",
      publisher: {
        label: "Pint Prices",
        url: "https://www.pint-prices.com/pub/57%20Wapping%20Wall,%20E1W%203SH/Prospect%20of%20Whitby",
      },
      observedOn: "2026-10-02",
    });
  });

  it("holds no listed pint for a venue with no figure", () => {
    expect(venueListedPint({ cheapestPrice: null, cheapestPint: "", prices: [] })).toBeNull();
  });

  it("prints the price, the drink, the publisher and the collected day", () => {
    const html = renderToStaticMarkup(
      createElement(HistoricPubDetail, {
        pub: PROSPECT,
        listedPint: venueListedPint({ cheapestPrice: 5, cheapestPint: "Prospect Ale", prices: [row({})] }),
      }),
    );
    expect(html).toContain("£5.00");
    expect(html).toContain("Prospect Ale");
    expect(html).toMatch(/Listed by <a [^>]*>Pint Prices<\/a>, collected 2 October 2026\./);
  });

  it("says so in words, with the way to log one, when no price is held", () => {
    const html = renderToStaticMarkup(
      createElement(HistoricPubDetail, { pub: PROSPECT, listedPint: null }),
    );
    expect(html).toContain("No price logged here yet.");
    expect(html).toContain("Log what you paid");
    expect(html).toContain("/map?sel=venue-16pnwmm&amp;log=1");
  });
});

describe("the provenance footer names no source the record does not use", () => {
  it("credits the record's own sources, not a blanket Wikipedia and Wikidata claim", () => {
    const pub: HistoricPub = {
      ...PROSPECT,
      hook: "",
      facts: [
        { source: "osm", fact: "Serves real ale since 1740." },
        { source: "nhle", fact: "Grade II listed public house on the riverside." },
      ],
    };
    const html = renderToStaticMarkup(createElement(HistoricPubDetail, { pub }));
    const footer = /<footer class="hdProvenance">([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? "";
    expect(footer).toContain('href="/credits"');
    expect(footer).not.toMatch(/Wikipedia|Wikidata/);
    expect(html).toContain("From OpenStreetMap");
    expect(html).toContain("From Historic England");
  });
});
