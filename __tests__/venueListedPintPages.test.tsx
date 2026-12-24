/** @vitest-environment jsdom */

import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/pubs/PubMapClickScript", () => ({ default: () => null }));
vi.mock("server-only", () => ({}));
const reader = vi.hoisted(() => ({ userAgent: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": reader.userAgent }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
const plan = vi.hoisted(() => ({ stops: [] as Array<{ venueId: string; venueName: string; position: number }> }));
vi.mock("@/lib/planStore", () => ({
  readMemoryPlanShortlist: () => null,
  resolvePlanIdByInviteToken: async () => ({ ok: true, planId: "plan-pint-receipt" }),
  planStateResult: async () => ({
    ok: true,
    plan: {
      plan: { title: "A night out", startTime: "2026-10-21T19:00:00.000Z" },
      crew: [{ name: "host" }], context: null, stops: plan.stops,
    },
  }),
}));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: null, canEdit: false }) }));
vi.mock("@/lib/planInviteRsvpStore", () => ({
  rsvpStore: () => ({ summarize: async () => ({ counts: { going: 0, maybe: 0 }, guests: [] }) }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({
  default: ({ children, pubs }: { children: (directionsBelow: boolean) => React.ReactNode; pubs: React.ReactNode }) => [children(false), pubs],
}));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import LedgerPage from "@/app/pubs/[id]/page";
import PubPage, { generateMetadata as pubMetadata } from "@/app/pubs/[id]/page";
import InvitePage, { generateMetadata as inviteMetadata } from "@/app/invite/[token]/page";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import * as bundle from "@/lib/ukPriceBundle.server";
import * as venueDetails from "@/lib/venueDetailIndex";
import { venueListedPint } from "@/lib/venueListedPint";
import { bundledReadDay } from "@/__tests__/helpers/pintDatasetClock";
import * as drops from "@/lib/publicPintDropPrices.server";
import { __resetCommunityPrices, submitCommunityPrice } from "@/lib/communityPriceStore";
import { addPintDrop, __resetPintDrops, type PintDrop } from "@/lib/pintDrops";
import { omitClosedCuratedVenues, isVerifiedClosedPub } from "@/lib/verifiedClosedPubs";

describe("the pint price on a pub page is the price on the map", () => {
  const PRICED = "venue-19vregq";
  const ESTIMATED = "venue-1jybl1w";

  /** The heading once the logged prices have loaded, and the share description. */
  async function pubPage(id: string, userAgent = "") {
    reader.userAgent = userAgent;
    const props = { params: Promise.resolve({ id }) };
    const { prelude } = await prerenderToNodeStream(await PubPage(props));
    const root = document.createElement("div");
    let html = "";
    for await (const chunk of prelude) html += chunk;
    root.innerHTML = html;
    // The streamed answer comes after the stored price it takes the place of.
    const headings = Array.from(root.querySelectorAll(".pubPage__price"));
    const heading = headings.at(-1);
    const buttons = Array.from(root.querySelectorAll("button"));
    const heldLines = heading?.querySelectorAll<HTMLElement>("[data-room] [data-line]") ?? [];
    return {
      heading: heading?.textContent ?? null,
      prices: headings.map((each) => each.querySelector(".priceBadge")?.textContent),
      searches: buttons.some((button) => button.textContent === "Find cheaper nearby"),
      saving: Array.from(root.querySelectorAll(".pubPage__nearby strong")).at(-1)?.textContent ?? null,
      heldLines: Array.from(heldLines, ({ dataset }) => dataset.line).join(""),
      schema: root.querySelector('script[type="application/ld+json"]')?.textContent,
      description: (await pubMetadata(props)).description,
    };
  }

  function oneDrinkerLogs(venueId: string, id = "a", confirmation?: PintDrop["confirmation"]) {
    addPintDrop({
      id, venueId, handle: `drinker-${id}`, drink: "Lager", priceGbp: 5.55, passedDownNote: "", era: "",
      provenance: "contributor", status: "visible", visibility: "public",
      createdAt: new Date(Date.now() - 60_000).toISOString(), confirmation,
    });
  }

  function twoDrinkersLog(venueId: string) {
    const confirmedAt = new Date(Date.now() - 60_000).toISOString();
    for (const id of ["a", "b"]) {
      oneDrinkerLogs(venueId, id, { confirmationId: "pair", confirmedAt, basis: "second_reporter", confirmingDropId: "b" });
    }
  }

  it("shows a newer price that two drinkers logged, and a robot reads that price alone", async () => {
    const before = await pubPage(PRICED);
    expect(before.heading).toContain("£4.19");
    expect(before.description).toContain("Listed pint £4.19");
    expect((await pubPage(PRICED, "Googlebot/2.1")).schema).toContain('"price":"4.19"');
    twoDrinkersLog(PRICED);
    try {
      const after = await pubPage(PRICED);
      expect(after.heading).toBe("£5.55Pint price");
      expect(before.heading).toBe(`£4.19${after.heldLines}`);
      expect(after.prices).toEqual(["£4.19", "£5.55"]);
      // The title and description of a person come at once, from the stored price.
      expect(after.description).toBe(before.description);
      const robot = await pubPage(PRICED, "Googlebot/2.1");
      expect(robot.prices).toEqual(["£5.55"]);
      expect(robot.description).not.toContain("£");
      expect(robot.schema).toContain("BarOrPub");
      expect(robot.schema).not.toMatch(/price|offer/i);
    } finally {
      __resetPintDrops();
    }
  });

  it("keeps the estimate when one drinker logs a price that nobody confirmed", async () => {
    const before = await pubPage(ESTIMATED);
    oneDrinkerLogs(ESTIMATED);
    try {
      expect((await pubPage(ESTIMATED)).heading).toBe(before.heading);
    } finally {
      __resetPintDrops();
    }
  });

  it("shows a signed-in drinker's report at a national pub that has only an estimate", async () => {
    const national = "venue-uk-w391770995";
    expect((await pubPage(national)).heading).toMatch(/^£\d+\.\d\dPint price$/);
    await submitCommunityPrice({ venueId: national, drinkCategory: "beer", priceGbp: 4.31, actor: "profile:account-a" });
    try {
      expect((await pubPage(national)).heading).toContain("£4.31");
    } finally {
      __resetCommunityPrices();
    }
  });

  it("shows an estimate as the price, and keeps it out of the structured data", async () => {
    const page = await pubPage(ESTIMATED);
    expect(page.heading).toMatch(/^£\d+\.\d\dPint price$/);
    expect(page.schema).toContain("BarOrPub");
    expect(page.schema).not.toMatch(/price|offer|£/i);
    expect(page.description).not.toContain("£");
  });

  it("names a cheaper pub nearby beside a logged price, not beside an estimate, and never gives a second answer", async () => {
    expect(await pubPage(ESTIMATED)).toMatchObject({ saving: null, searches: false });
    twoDrinkersLog(ESTIMATED);
    try {
      const page = await pubPage(ESTIMATED);
      expect(page).toMatchObject({ heading: "£5.55Pint price", searches: false });
      expect(page.saving).toMatch(/^(?:\d\dp|£\d+\.\d\d) cheaper · $/);
    } finally {
      __resetPintDrops();
    }
  });

  it("keeps the price it holds when the logged prices do not load", async () => {
    const read = vi.spyOn(drops, "heldPricedDropsByVenue").mockRejectedValue(new Error("store down"));
    try {
      expect((await pubPage(PRICED)).heading).toContain("£4.19");
      expect((await pubPage(ESTIMATED)).heading).toMatch(/^£\d+\.\d\dPint price$/);
    } finally {
      read.mockRestore();
    }
  });
});

describe("pint receipts on venue pages", () => {
  it("does not call the published pint cheapest when a lower pint is displayed", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-19vregq" }) }));
    expect(root.textContent).toContain("£4.19");
    expect(root.textContent).toContain("£2.90");
    expect(root.querySelector(".pubPage__answer")?.textContent).not.toContain("Cheapest pint");
  });
  it("shows a pint once across serving labels and keeps other sizes and prices", async () => {
    const id = "venue-9x822c";
    const drink = {
      venueId: id, name: "Bunch of Grapes", category: "beer", drinkLabel: "Asahi", priceGbp: 8.2,
      lane: "site-harvest", standing: "listed", publisher: "bunchofgrapesborough.co.uk",
      sourceUrl: "https://www.bunchofgrapesborough.co.uk/foodanddrink",
      observedAt: "2026-12-05T17:40:00.000Z", basis: null, sampleSize: null,
    } as const;
    const read = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({
      status: "ready",
      rows: [
        { ...drink, servingSize: "Pint" },
        { ...drink, observedAt: "2026-10-17T14:09:04.148Z" },
        { ...drink, servingSize: "pint" },
        { ...drink, servingSize: "330ml" },
        { ...drink, servingSize: "Pint", priceGbp: 8.1 },
      ],
    });
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
      const rows = Array.from(root.querySelectorAll(".pubPage__pints li"), (item) => item.textContent);
      expect(rows).toEqual(["AsahiPint£8.20", "Asahi330ml£8.20", "AsahiPint£8.10"]);
    } finally {
      read.mockRestore();
    }
  });
  it("shows The Lexington’s unrecorded Amstel serving as a pint", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-1137z1c" }) }));
    const row = Array.from(root.querySelectorAll(".pubPage__pints li")).find((item) => item.textContent?.includes("Amstel"));
    expect(row?.textContent).toContain("pint");
    expect(row?.textContent).toContain("£6.00");
  });
  it("keeps only the later full pint at The Albion and retains its half and other beers", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-1qge8u" }) }));
    const rows = Array.from(root.querySelectorAll(".pubPage__pints li"), (item) => item.textContent?.toLowerCase());
    expect(rows.filter((name) => name?.startsWith("amstel")).sort()).toEqual(["amstelhalf£3.20", "amstelpint£6.20"]);
    expect(rows).toContain("landlordpint£6.70");
    expect(rows).not.toContain("landlord£5.50");
    expect(rows).not.toContain("heineken£6.50");
    expect(rows).not.toContain("tribute£5.50");
    expect(rows).not.toContain("birra moretti£6.50");
    expect(rows).toContain("inchpint£6.20");
    expect(rows).not.toContain("inch cider£5.40");
    expect(rows).toContain("lagunitas ipa£7.00");
  });

  it("shows the identical Best Bitter price at Small Beer only once", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-19mn6ss" }) }));
    const rows = Array.from(root.querySelectorAll(".pubPage__pints li"), (item) => item.textContent);
    expect(rows.filter((row) => row?.startsWith("Best Bitter, 4.5%, Almasty (Newcastle)")))
      .toEqual(["Best Bitter, 4.5%, Almasty (Newcastle)pint£5.50"]);
    expect(root.querySelector("h2#pub-pints-title")).toBeNull();
    expect(root.querySelector(".pubPage__drinks > ul#pub-pints-title")?.textContent).toContain("Best Bitter");
  });

  it("keeps the recorded pint when the menu only has a different pour, name or earlier price", async () => {
    const id = "venue-1qge8u";
    const { rows } = await bundle.ukPriceBundleRowsFor(id);
    const lager = rows.find((row) => row.drinkLabel === "AMSTEL" && row.servingSize === "pint");
    if (!lager) throw new Error("Missing Albion pint");
    const source = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({
      status: "ready",
      rows: [
        { ...lager, servingSize: "half" },
        { ...lager, servingSize: "330ml" },
        { ...lager, servingSize: "unknown" },
        { ...lager, drinkLabel: "Amstel Unfiltered" },
        { ...lager, observedAt: "2026-11-08" },
      ],
    });
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
      expect(root.querySelector('section[aria-labelledby="pub-pints-title"]')?.textContent).toContain("Amstel£5.50");
    } finally {
      source.mockRestore();
    }
  });

  it("shows the updated branch price once, keeps half pints, and groups the full menu by drink", async () => {
    const id = "venue-o98nz5";
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
    expect(root.querySelectorAll("h2#pub-drinks-title, h2#pub-pints-title")).toHaveLength(1);
    const pints = root.querySelectorAll("#pub-pints-title");
    expect(pints).toHaveLength(1);
    expect(pints[0]?.matches('.pubPage__drinks > ul[aria-label="Pint prices"]')).toBe(true);
    expect(pints[0]?.querySelector("li")?.textContent).toBe("Bud LightPint£1.99");
    expect(root.querySelector("[data-price-day]")?.textContent).toBe("19 Nov");
    expect(root.querySelector(".pubPage__answer")?.textContent).toContain("£1.99");
    const rows = Array.from(root.querySelectorAll(".pubPage__pints li"), (item) => item.textContent);
    expect(rows.filter((row) => row?.includes("Bud Light"))).toEqual(["Bud LightPint£1.99", "Bud LightHalf pint£1.00"]);
    expect(rows).toHaveLength(378);
    expect(root.querySelector(".pubPage__drinks > ul li:first-child")?.textContent).toBe("Bud LightPint£1.99");
    expect(root.querySelector(".pubPage__drinks details summary")?.textContent).toContain("More beer");
    expect(root.textContent).not.toContain("No drink prices here yet.");
  });

  it("keeps an older different beer alongside the menu without reviving its superseded price", async () => {
    const id = "venue-o98nz5";
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") throw new Error("Missing London baseline");
    const example = read.venue.prices[0]!;
    const detail = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValue({
      status: "found", venue: {
        ...read.venue,
        prices: [example, { ...example, pint_name: "Original house pale", price_gbp: 4.89 }],
      },
    });
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
      expect(root.querySelectorAll("h2#pub-drinks-title, h2#pub-pints-title")).toHaveLength(1);
      const menu = root.querySelector(".pubPage__drinks");
      expect(menu?.textContent).toContain("Original house pale");
      expect(menu?.textContent).toContain("£4.89");
      expect(menu?.textContent).not.toContain("Bud Light£2.43");
    } finally {
      detail.mockRestore();
    }
  });

  it("retains one dated, independently listed pint section when no branch menu is available", async () => {
    const id = "venue-o98nz5";
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") throw new Error("J.J. Moon's record is unavailable");
    const listedPint = venueListedPint(read.venue);
    if (!listedPint?.observedOn) throw new Error("J.J. Moon's pint date is unavailable");

    const root = document.createElement("div");
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [] });
    try {
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
    } finally {
      prices.mockRestore();
    }
    expect(root.querySelector("#pub-pints-title")).not.toBeNull();
    expect(root.querySelector(".pubPage__answer")?.textContent).toContain("£2.43");
    const date = new Date(`${listedPint.observedOn}T12:00:00Z`).toLocaleDateString("en-GB", {
      timeZone: "Europe/London", day: "numeric", month: "short",
    });
    const priceSections = ["pub-drinks-title", "pub-pints-title"]
      .filter((headingId) => root.querySelector(`#${headingId}`));

    expect(priceSections).toHaveLength(1);
    expect(root.textContent).not.toContain("No drink prices here yet.");
    expect(root.querySelector("[data-price-day]")?.textContent).toBe(date);
  });

  it("renders the Blackfriar's dated historical price in the initial pub page", async () => {
    const page = await PubPage({ params: Promise.resolve({ id: "venue-eltcmh" }) });
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(page);
    expect(root.querySelector("#ledger")?.textContent).toContain("£3.60 in July 2013");
    expect(root.querySelector(".pubPage__answer")?.textContent).not.toContain("£3.60");
  });

  it("shows a famous venue's sourced story on its pub page", async () => {
    const read = await lookupVenueDetail("venue-1kpe609");
    if (read.status !== "found") throw new Error("The French House record is unavailable");
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-1kpe609" }) }));
    const story = root.querySelector('section[aria-labelledby="pub-story-title"]');
    expect(story?.textContent).toContain(read.venue.description);
    expect(story?.querySelector(`a[href="${read.venue.storySourceUrl}"]`)).not.toBeNull();
  });
  it("leaves the closed Railway Hotel out of nearby pubs at The Three Wishes", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-togjfc" }) }));
    const recommendations = root.querySelectorAll(".pubPage__nearby a");
    expect(root.querySelector("h1")?.textContent).toContain("Three Wishes");
    const hrefs = Array.from(recommendations, (link) => link.getAttribute("href"));
    expect(hrefs).not.toContain("/pubs/venue-1ye0ic4");
    expect(hrefs).toContain("/borough/barnet");
  });

  it("marks the Kentish Drovers closed and excludes both map identities", async () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-1fabngq" }) }));
    expect(root.textContent).toContain("Permanently closed");
    expect(root.textContent).not.toContain("Cheapest pint");
    expect(root.querySelector('a[href*="sel=venue-1fabngq"]')).toBeNull();
    expect(omitClosedCuratedVenues([{ id: "venue-1fabngq" }])).toEqual([]);
    expect(isVerifiedClosedPub("venue-uk-w65382138")).toBe(true);
  });
  it("shows Small Beer's newest listed pint without attribution in both summaries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-19mn6ss" }) }));
      for (const summary of [root.querySelector(".pubPage__price"), root.querySelector("#ledger")]) {
        expect(summary?.querySelector(".priceBadge")?.textContent).toBe("£6.50");
        expect(summary?.querySelector('a[href*="cheapestpint.uk"]')).toBeNull();
        expect(summary?.textContent).not.toContain("source read");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers the same branch menu and directions advertised in the search result", async () => {
    const params = Promise.resolve({ id: "venue-dmtau6" });
    const read = await lookupVenueDetail("venue-dmtau6");
    if (read.status !== "found") throw new Error("Missing Goat Tavern");
    const metadata = await pubMetadata({ params });
    expect(metadata.title).toMatch(/Goat Tavern.*W8 5NP.*Menu & pint prices/);
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params }));
    expect(root.querySelector("[data-primary-action] a")?.getAttribute("href")).toBe("/map?sel=venue-dmtau6");
    expect(root.querySelectorAll('a[data-pub-action="menu"]')).toHaveLength(1);
    expect(root.querySelector('.pubPage__answer a[data-pub-action="menu"]')?.getAttribute("href")).toBe(read.venue.menuUrl);
    const directions = root.querySelector<HTMLAnchorElement>('.pubPage__answer a[data-pub-action="directions"]');
    expect(directions?.textContent).toBe("Directions");
    expect(new URL(directions!.href).searchParams.get("destination")).toBe(
      `${read.venue.latitude},${read.venue.longitude}`,
    );
    expect(root.querySelectorAll('a[href*="contribute=price"]')).toHaveLength(1);
    expect(root.querySelector('.pubPage__answer a[href*="contribute=price"]')?.textContent).toBe("Log what you paid");
    expect(root.querySelectorAll('a[href*="via=pub"]')).toHaveLength(1);
  });

  it("distinguishes identically named pubs in one borough by their recorded postcodes", async () => {
    const read = await lookupVenueDetail("venue-19mn6ss");
    if (read.status !== "found") throw new Error("The Small Beer record is unavailable");
    const lookup = vi.spyOn(venueDetails, "lookupVenueDetail");
    try {
      for (const postcode of ["E3 5SN", "E14 7LW"]) {
        lookup.mockResolvedValueOnce({
          status: "found",
          venue: { ...read.venue, name: "The Crown", locality: "London", primaryBorough: "Tower Hamlets", address: postcode },
        });
        const metadata = await pubMetadata({ params: Promise.resolve({ id: read.venue.id }) });
        expect(metadata.title).toBe(`The Crown, Tower Hamlets ${postcode} | Pint prices`);
        expect(metadata.description).toContain("Listed pint £6.50 on");
      }
    } finally {
      lookup.mockRestore();
    }
  });

  it("names drinks from this venue's listed menu without promising a pint or an unpriced drink", async () => {
    const id = "venue-7v3bma";
    const params = Promise.resolve({ id });
    const row = {
      venueId: id, name: "Lush", category: "coffee", priceGbp: 3,
      lane: "site-harvest", standing: "listed", publisher: "example.com",
      sourceUrl: "https://example.com/menu", servingSize: "Cup",
      observedAt: "2026-12-05T17:40:00.000Z", basis: null, sampleSize: null,
    } as const;
    const read = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [
      { ...row, drinkLabel: "Flat white", standing: "estimate" },
      { ...row, drinkLabel: "Cappuccino", sourceUrl: null },
      { ...row, drinkLabel: "Espresso Martini" },
      { ...row, category: "other", drinkLabel: "Long Island Iced Tea" },
      { ...row, drinkLabel: "Latte" },
      { ...row, category: "other", drinkLabel: "Breakfast tea" },
      { ...row, category: "soft-drink", drinkLabel: "Lemonade", servingSize: "330ml" },
    ] });
    try {
      const metadata = await pubMetadata({ params });
      expect(metadata.title).toContain("Drink prices");
      expect(metadata.description).toMatch(/Latte.*Breakfast tea.*Lemonade/);
      expect(metadata.description).not.toMatch(/flat white|martini|long island|cappuccino|pint/i);
      read.mockResolvedValue({ status: "unavailable", rows: [] });
      const unavailable = await pubMetadata({ params });
      expect(unavailable.title).toContain("Bar");
      expect(unavailable.description).not.toMatch(/latte|lemonade|tea|price|pint/i);
    } finally {
      read.mockRestore();
    }
  });

  it.each(["", "https://example.com/small-beer.jpg"])("identifies the canonical venue in share metadata with image '%s'", async (imageUrl) => {
    const read = await lookupVenueDetail("venue-19mn6ss");
    if (read.status !== "found") throw new Error("The Small Beer record is unavailable");
    const lookup = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValueOnce({
      status: "found", venue: { ...read.venue, imageUrl },
    });
    try {
      const metadata = await pubMetadata({ params: Promise.resolve({ id: "merged-small-beer" }) });
      const images = imageUrl ? [{ url: imageUrl, alt: "Small Beer" }]
        : [{ url: "/api/pint-card?v=3&venue=venue-19mn6ss", width: 1200, height: 630, alt: "Small Beer" }];
      expect(metadata.alternates?.canonical).toBe("/pubs/venue-19mn6ss");
      expect(metadata.openGraph).toMatchObject({
        title: "Small Beer · PUBMAXX",
        description: expect.stringContaining("Small Beer"),
        url: "/pubs/venue-19mn6ss",
        images,
      });
      expect(metadata.twitter).toMatchObject({
        title: "Small Beer · PUBMAXX",
        description: expect.stringContaining("Small Beer"),
        images,
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("keeps the venue, price record, tab and board on the indexable pub page", async () => {
    const props = { params: Promise.resolve({ id: "venue-16pnwmm" }) };
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage(props));
    const metadata = await pubMetadata(props);
    expect(metadata.alternates?.canonical).toBe("/pubs/venue-16pnwmm");
    expect(metadata.robots).not.toEqual(expect.objectContaining({ index: false }));
    expect(root.querySelector("#ledger")?.textContent).toContain("Price record");
    expect(root.querySelector("#tab")?.textContent).toContain("The Bar Tab");
    expect(root.querySelector("#board")).not.toBeNull();
    const schema = JSON.parse(root.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(schema.url).toBe("https://pubmaxxing.com/pubs/venue-16pnwmm");
  });
  it("shows Small Beer's newest listed pint without attribution in the Ledger price record", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await LedgerPage({ params: Promise.resolve({ id: "venue-19mn6ss" }) }));
      const priceRecord = root.querySelector('section[aria-labelledby="ledgerPriceHeading"]');
      expect(priceRecord?.querySelector(".priceBadge")?.textContent).toBe("£6.50");
      expect(priceRecord?.querySelector('a[href*="cheapestpint.uk"]')).toBeNull();
      expect(priceRecord?.querySelector("time")).toBeNull();
      expect(priceRecord?.textContent).not.toContain("source read");
      expect(priceRecord?.textContent).not.toContain("Public pint report");
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    { name: "pub", page: PubPage },
  ])("keeps the Savoy cocktail out of the $name pint prices", async ({ page }) => {
    const id = "bar-american-bar-savoy";
    const read = await lookupVenueDetail(id);
    expect(read.status).toBe("found");
    if (read.status !== "found") throw new Error("The Savoy record is unavailable");
    expect(read.venue).toMatchObject({
      cheapestPrice: 25, cheapestPint: "", prices: [],
      anchorLabel: "Welcome to The Savoy",
    });
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await page({ params: Promise.resolve({ id }) }));
    expect(root.querySelector("h1")?.textContent).toBe("American Bar at The Savoy");
    expect(root.textContent).not.toContain("£25.00");
    expect(root.textContent).not.toContain("Cheapest listed pint");
    expect(root.textContent).not.toContain("cheapest pint");
    expect(root.textContent).not.toContain("Publisher not recorded");
    expect(venueListedPint(read.venue)).toBeNull();
  });

  it.each([
    { name: "pub", page: PubPage },
  ])("keeps the real Prospect pint and its receipt on the $name page", async ({ page }) => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await page({ params: Promise.resolve({ id: "venue-16pnwmm" }) }));
    expect(root.querySelector("h1")?.textContent).toBe("Prospect of Whitby");
    expect(root.textContent).toContain("£5.00");
    expect(root.textContent).toContain("Prospect Ale");
    const read = bundledReadDay("app_price_002417");
    expect(root.textContent).not.toContain(`Listed by Pint Prices, source read ${read.words}.`);
    expect(root.querySelector(`section[aria-labelledby="pub-pints-title"] time[datetime="${read.iso}"]`)).toBeNull();
    expect(root.querySelector(`.pubPage__price [data-price-day][datetime="${read.iso}"]`)).not.toBeNull();
    expect(root.querySelector('a[href="https://www.pint-prices.com/pub/57%20Wapping%20Wall,%20E1W%203SH/Prospect%20of%20Whitby"]')).toBeNull();
  });

  it("requires a named pint row carrying the displayed figure", () => {
    expect(venueListedPint({
      cheapestPrice: 5, cheapestPint: "", prices: [],
    })).toBeNull();
    expect(venueListedPint({
      cheapestPrice: 5, cheapestPint: "Ale", prices: [{
        app_price_id: "other-price", pint_name: "Ale", price_gbp: 6,
        pub_url: "https://example.com/menu", scraped_at_values: "2026-10-01T12:00:00Z",
      }],
    })).toBeNull();
  });

  it.each([
    { name: "Ale", price: 6 },
    { name: "Another Ale", price: 5 },
  ])("does not borrow another pint row's publisher or date: $name $price", ({ name, price }) => {
    expect(venueListedPint({
      cheapestPrice: 5, cheapestPint: "Ale", prices: [
        { app_price_id: "pint", pint_name: "Ale", price_gbp: 5 },
        {
          app_price_id: "other-price", pint_name: name, price_gbp: price,
          pub_url: "https://example.com/menu", scraped_at_values: "2026-10-01T12:00:00Z",
        },
      ],
    })).toEqual({ priceGbp: 5, pintName: "Ale", publisher: null, observedOn: null });
  });

  it("keeps unknown provenance on a displayed minimum instead of borrowing a dearer row's receipt", async () => {
    const id = "venue-16pnwmm";
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") throw new Error("The Prospect record is unavailable");
    const pint = read.venue.prices.find((row) => row.pint_name === "Prospect Ale");
    if (!pint) throw new Error("The Prospect pint row is unavailable");
    const lookup = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValueOnce({
      status: "found",
      venue: {
        ...read.venue, prices: [
          { ...pint, pub_url: "", scraped_at_values: "", has_individual_pub_page_row: true, data_quality_notes: "" },
          // The same pour read only off the borough map: one price per beer keeps the cheaper row's own page.
          { ...pint, app_price_id: "dearer-pint", price_gbp: 6, scraped_at_values: "", has_individual_pub_page_row: false, data_quality_notes: "not_found_on_individual_pub_page_extract" },
        ],
      },
    });
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
      const prices = root.querySelector('section[aria-labelledby="pub-pints-title"]');
      expect(prices?.textContent).toContain("£5.00");
      expect(prices?.textContent).not.toContain("Publisher not recorded. Read date unavailable.");
      expect(prices?.textContent).not.toContain("Pint Prices");
      expect(prices?.querySelector("time")).toBeNull();
    } finally {
      lookup.mockRestore();
    }
  });

  const unrecorded = { pub_url: "", scraped_at_values: "" };
  it.each([
    { name: "one shared receipt", others: [{}], receipts: ["Listed by Pint Prices"] },
    {
      name: "a receipt on each row when no two agree",
      others: [unrecorded],
      receipts: ["Listed by Pint Prices", "Publisher not recorded. Read date unavailable."],
    },
    {
      name: "the shared receipt once and the odd row's own",
      others: [{}, unrecorded],
      receipts: ["Listed by Pint Prices", "Publisher not recorded. Read date unavailable."],
    },
  ])("prints $name under the pub's pint prices", async ({ others, receipts }) => {
    const id = "venue-16pnwmm";
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") throw new Error("The Prospect record is unavailable");
    const pint = read.venue.prices.find((row) => row.pint_name === "Prospect Ale");
    if (!pint) throw new Error("The Prospect pint row is unavailable");
    const lookup = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValueOnce({
      status: "found",
      venue: {
        ...read.venue, prices: [
          pint,
          ...others.map((other, index) => ({
            ...pint, ...other, app_price_id: `cider-${index}`,
            pint_name: index ? `CIDER ${index}` : "HENRY WESTON'S VINTAGE CIDER", price_gbp: 6 + index,
          })),
        ],
      },
    });
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
      const prices = root.querySelector('section[aria-labelledby="pub-pints-title"]');
      const printed = [...(prices?.querySelectorAll(".listedPriceSource") ?? [])].map((line) => line.textContent ?? "");
      expect(printed).toHaveLength(0);
      for (const receipt of receipts) expect(prices?.textContent).not.toContain(receipt);
      expect(prices?.querySelectorAll(".priceBadge")).toHaveLength(others.length + 1);
      expect(prices?.textContent).toContain("Henry Weston's Vintage Cider");
    } finally {
      lookup.mockRestore();
    }
  });

  it.each([
    { venueId: "bar-american-bar-savoy", venueName: "American Bar at The Savoy", price: null },
    { venueId: "venue-16pnwmm", venueName: "Prospect of Whitby", price: "£5.00" },
  ])("shows the meeting pub and any grounded pint price in invite metadata: $venueName", async ({ venueId, venueName, price }) => {
    plan.stops = [{ venueId, venueName, position: 0 }];
    const props = { params: Promise.resolve({ token: "pint-receipt" }) };
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    const metadata = await inviteMetadata(props);
    expect(root.textContent).toContain(venueName);
    expect(metadata.openGraph?.title).toBe(venueName);
    expect(JSON.stringify(metadata)).not.toContain(venueId);
    expect(JSON.stringify(metadata)).not.toContain("Pint Prices");
    if (price) {
      expect(root.textContent).toContain(`1 pub, ${price} for a pint`);
      expect(metadata.openGraph?.description).toContain(`${price} a head`);
      expect(root.textContent).not.toContain(`Listed by Pint Prices, source read ${bundledReadDay("app_price_002417").words}.`);
    } else {
      expect(root.textContent).not.toContain("£25.00");
      expect(root.textContent).not.toContain("per pint");
      expect(metadata.openGraph?.description).not.toContain("£");
    }
  });
});

describe("where to meet on the invite", () => {
  const props = { params: Promise.resolve({ token: "pint-receipt" }) };

  it("names the first stop, its address and a way there before the guest answers", async () => {
    const read = await lookupVenueDetail("venue-16pnwmm");
    if (read.status !== "found") throw new Error("The Prospect record is unavailable");
    plan.stops = [
      { venueId: "bar-american-bar-savoy", venueName: "American Bar at The Savoy", position: 1 },
      { venueId: "venue-16pnwmm", venueName: "Prospect of Whitby", position: 0 },
    ];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    const meet = root.querySelector(".invite__meet");
    expect(meet?.textContent).toContain("Prospect of Whitby");
    expect(read.venue.address).not.toBe("");
    expect(meet?.textContent).toContain(read.venue.address);
    const directions = meet?.querySelector<HTMLAnchorElement>("a.invite__meetDirections");
    const href = new URL(directions!.href);
    expect(href.origin + href.pathname).toBe("https://www.google.com/maps/dir/");
    const [lat, lng] = href.searchParams.get("destination")!.split(",").map(Number);
    expect(Math.abs(lat! - read.venue.latitude)).toBeLessThan(0.001);
    expect(Math.abs(lng! - read.venue.longitude)).toBeLessThan(0.001);
    // The link sends the guest's position nowhere.
    expect(href.searchParams.has("origin")).toBe(false);
    const mapLink = meet?.querySelector<HTMLAnchorElement>("a.invite__meetMap");
    expect(mapLink?.getAttribute("href")).toContain("sel=venue-16pnwmm");
  });

  it("prints no address and no directions for a first stop it cannot place", async () => {
    plan.stops = [{ venueId: "venue-not-in-the-index", venueName: "The Unplaced Arms", position: 0 }];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    const meet = root.querySelector(".invite__meet");
    expect(meet?.textContent).toContain("The Unplaced Arms");
    expect(meet?.querySelector("a")).toBeNull();
    expect(meet?.querySelector(".invite__meetAddress")).toBeNull();
  });
});

it("names only an explicit zero from this pub’s menu and keeps the other drink prices", async () => {
  const id = "venue-9x822c";
  const params = Promise.resolve({ id });
  const row = {
    venueId: id, name: "Bunch of Grapes", category: "alcohol-free", priceGbp: 4.5,
    lane: "site-harvest", standing: "listed", publisher: "bunchofgrapesborough.co.uk",
    sourceUrl: "https://www.bunchofgrapesborough.co.uk/foodanddrink",
    servingSize: "330ml", observedAt: "2026-12-05T17:40:00.000Z", basis: null, sampleSize: null,
  } as const;
  const others = ["Pale ale 0.5%", "Beer 5.0%", "Mixed 0.0 and 4%", "Unknown"].map((drinkLabel) => ({ ...row, drinkLabel }));
  const read = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: others });
  try {
    expect((await pubMetadata({ params })).description).not.toContain("Alcohol-free");
    read.mockResolvedValue({ status: "ready", rows: [...others, { ...row, drinkLabel: "Heineken 0.0" }] });
    expect((await pubMetadata({ params })).description).toContain("Alcohol-free");
    expect((await pubMetadata({ params })).description).toContain("Heineken 0.0");
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params }));
    expect(root.querySelector(".pubPage__chips")?.textContent).toContain("Alcohol-free option");
    expect(root.querySelector(".pubPage__drinks")?.textContent).toContain("Heineken 0.0330ml£4.50");
    expect(root.querySelector(".pubPage__drinks")?.textContent).toContain("Pale ale 0.5%");
  } finally {
    read.mockRestore();
  }
});
