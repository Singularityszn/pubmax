/** @vitest-environment jsdom */

import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/pubs/PubMapClickScript", () => ({ default: () => null }));
const reader = vi.hoisted(() => ({ userAgent: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": reader.userAgent }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
const plan = vi.hoisted(() => ({ coverId: null as string | null, stops: [] as Array<{ venueId: string; venueName: string; position: number }> }));
vi.mock("@/lib/planStore", () => ({
  readMemoryPlanShortlist: () => null,
  resolvePlanIdByInviteToken: async () => ({ ok: true, planId: "plan-pint-receipt" }),
  planStateResult: async () => ({
    ok: true,
    plan: {
      plan: { id: "plan-pint-receipt", title: "A night out", startTime: "2026-10-21T19:00:00.000Z" },
      crew: [{ name: "host" }], context: null, stops: plan.stops,
    },
  }),
}));
vi.mock("@/lib/planCoverStore", () => ({ readPlanCover: async () => ({ ok: true, available: true, coverId: plan.coverId, canEdit: false }) }));
vi.mock("@/lib/planInviteRsvpStore", () => ({
  rsvpStore: () => ({ summarize: async () => ({ counts: { going: 0, maybe: 0 }, guests: [] }) }),
}));
vi.mock("@/components/plan/PlanInviteRsvp", () => ({
  default: ({ children, pubs }: { children: (directionsBelow: boolean) => React.ReactNode; pubs: React.ReactNode }) => [children(false), pubs],
}));
vi.mock("@/components/plan/InvitePageView", () => ({ default: () => null }));

import PubPage, { generateMetadata as pubMetadata } from "@/app/pubs/[id]/page";
import InvitePage, { generateMetadata as inviteMetadata } from "@/app/invite/[token]/page";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import * as liveClock from "@/lib/useLiveClock";
import * as bundle from "@/lib/ukPriceBundle.server";
import * as ireland from "@/lib/iePriceBundle.server";
import * as pubPrices from "@/lib/pubSentPrices.server";
import * as search from "@/lib/searchPubPages.server";
import * as ukBase from "@/lib/ukBaseIndex";
import * as venueAliases from "@/lib/venueAliases";
import { basePintDayReader, basePintDisplayDay, canDisplayListedPintDay } from "@/lib/ukBasePintDay.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkBaseShard } from "@/lib/ukBasePubs";
import { stableVenueIdFromKey, venueCoordsGroupingKey } from "@/lib/venues";
import * as venueDetails from "@/lib/venueDetailIndex";
import { venueListedPint } from "@/lib/venueListedPint";
import { bundledReadDay } from "@/__tests__/helpers/pintDatasetClock";
import * as drops from "@/lib/publicPintDropPrices.server";
import { __resetCommunityPrices, submitCommunityPrice } from "@/lib/communityPriceStore";
import { addPintDrop, __resetPintDrops, type PintDrop } from "@/lib/pintDrops";

it("shows an untimed offer on a pub page without a weekly schedule or a calendar slot", async () => {
  const clock = vi.spyOn(liveClock, "useLiveClock").mockReturnValue(new Date("2026-12-29T17:03:00Z"));
  try {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id: "venue-lds-4hm7zo" }) }));
    const deals = root.querySelector('section[aria-label="Drink deals"]');
    expect(deals).not.toBeNull();
    expect(deals?.textContent).toContain("Two bottled lagers for £7");
    expect(deals?.textContent).not.toMatch(/on now|add to calendar/i);
  } finally {
    clock.mockRestore();
  }
});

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
      text: root.textContent,
      heading: heading?.textContent ?? null,
      menu: Array.from(root.querySelectorAll(".pubPage__drinks li"), (item) => ({
        name: item.querySelector("div > span")?.textContent, price: item.lastElementChild?.textContent,
      })),
      prices: headings.map((each) => each.querySelector(".priceBadge")?.textContent),
      searches: buttons.some((button) => button.textContent === "Find cheaper nearby"),
      saving: Array.from(root.querySelectorAll('[data-pub-action="cheaper"], .pubPage__nearby strong')).at(-1)?.textContent ?? null,
      heldLines: Array.from(heldLines, ({ dataset }) => dataset.line).join(""),
      schema: root.querySelector('script[type="application/ld+json"]')?.textContent,
      ...await pubMetadata(props).then(({ title, description }) => ({ title, description })),
    };
  }

  it("keeps a curated pint in the heading and search result without a directory read day", async () => {
    const view = await pubPage("venue-10j13wn", "Googlebot/2.1");
    expect(view.heading).toMatch(/^£7\.70Pint(?: price)?Guinness$/);
    expect(view.title).toContain("£7.70");
    expect(view.description).toContain("Pint £7.70.");
    expect(view.text).not.toContain("1 December 2026");
    expect(view.menu).toContainEqual({ name: "Guinness", price: "£7.70" });
    const dated = await pubPage(PRICED, "Googlebot/2.1");
    expect(dated.heading).toContain("11 Nov");
    expect(dated.description).toContain("Pint £4.19 on 11 November 2026.");
  });

  it.each(["", "Googlebot/2.1"])("separates a recorded price date from a directory read for %s", async (userAgent) => {
    const forbes = await pubPage("venue-uk-w684542220", userAgent);
    expect(forbes.heading).toBe("£5.66Pint price");
    expect(forbes.heldLines).not.toMatch(/Dec|guinndex/i);
    expect(forbes.menu).toContainEqual({ name: "Guinness", price: "£5.66" });
    for (const [id, amount, day] of [
      ["venue-uk-w326328749", "£7.90", "30 Dec"],
      ["venue-uk-n3389807022", "£7.80", "5 Apr"],
    ] as const) {
      const view = await pubPage(id, userAgent);
      expect(view.heading).toContain(amount + "Pint price" + day);
      expect(view.menu).toContainEqual({ name: "Guinness", price: amount });
    }
    const other = await pubPage("venue-uk-w365149560", userAgent);
    expect(other.heading).toMatch(/^£1\.99Pint price27 Dec/);
  });

  it("shows the recorded price day in the indexable Ferry Inn description", async () => {
    const id = "venue-uk-n3389807022";
    const pages = vi.spyOn(search, "searchPubPages").mockResolvedValue(new Map([[id, {
      id, name: "Ferry Inn", address: "Salcombe", town: "Salcombe", nearby: [],
      pint: { priceGbp: 7.8, pintName: "Guinness", observedOn: "2026-04-05" },
    }]]));
    try {
      const view = await pubPage(id, "Googlebot/2.1");
      expect(view.heading).toMatch(/^£7\.80Pint price5 Apr/);
      expect(view.description).toContain("Pint £7.80 on 5 April 2026.");
      expect(view.text).toContain("Guinness (Pint) was listed at £7.80 on 5 April 2026.");
    } finally {
      pages.mockRestore();
    }
  });

  it("keeps the reported menu day at The Plume after its map ID changed", async () => {
    const view = await pubPage("venue-uk-n13165266307");
    expect(view.text).toContain("Guinness (Pint) was listed at £6.60 on 11 April 2026.");
  });

  it("keeps the report date when a verified join moves the listing to the curated pub", async () => {
    const pin = "venue-uk-n3389807022", id = "venue-ferry";
    const read = await lookupVenueDetail("venue-10j13wn");
    if (read.status !== "found") throw new Error("Missing curated record");
    const { rows } = await bundle.ukPriceBundleRowsFor(pin);
    const moved = rows.map(row => ({ ...row, venueId: id }));
    const aliases = await venueAliases.loadVenueAliasResolver({ joined: false });
    const detail = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValue({
      status: "found", venue: { ...read.venue, id, name: "Ferry Inn", prices: [], cheapestPint: "", cheapestPrice: 0 },
    });
    const fixture = vi.spyOn(venueAliases, "loadVenueAliasResolver").mockImplementation(async options =>
      options?.joined === false ? aliases : { ...aliases, canonical: key => key === pin ? id : key });
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: moved });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T12:00:00Z"));
    try {
      const view = await pubPage(id, "Googlebot/2.1");
      expect(view.heading).toMatch(/^£7\.80Pint(?: price)?Guinness5 Apr$/);
      expect(view.description).toContain("£7.80 on 5 April 2026.");
      expect(view.text).toContain("Guinness (Pint) was listed at £7.80 on 5 April 2026.");
      fixture.mockResolvedValue(aliases);
      const unrelated = await pubPage(id, "Googlebot/2.1");
      expect(unrelated.text).not.toContain("5 Apr");
    } finally {
      vi.useRealTimers();
      prices.mockRestore();
      detail.mockRestore();
      fixture.mockRestore();
    }
  });

  it("resolves a recorded listing that the builder moved to a verified national alias", async () => {
    const source = "venue-uk-n3389807022";
    const id = "venue-uk-n8700123004";
    const original = await ukBase.lookupUkBasePub(source);
    if (original.status !== "ready") throw new Error("Missing Ferry Inn");
    const pub = { ...original.pub, id };
    const { rows } = await bundle.ukPriceBundleRowsFor(source);
    const moved = rows.map(row => ({ ...row, venueId: id }));
    const joined = { ...original.pub, curatedVenueId: "venue-ferry" };
    const owners = new Map([["venue-ferry", rows.map(row => ({ ...row, venueId: "venue-ferry" }))]]);
    expect(basePintDayReader(joined, owners)(7.8, "2026-04-05")).toBe("2026-04-05");
    expect(basePintDayReader({ ...joined, id }, owners)(7.8, "2026-04-05")).toBeNull();
    const aliases = await venueAliases.loadVenueAliasResolver({ joined: false });
    const fixture = vi.spyOn(venueAliases, "loadVenueAliasResolver").mockResolvedValue({
      ...aliases, canonical: key => key === source ? id : key,
    });
    const lookup = vi.spyOn(ukBase, "lookupUkBasePub").mockResolvedValue({ status: "ready", pub });
    const curated = vi.spyOn(venueDetails, "lookupVenueDetail").mockResolvedValue({ status: "missing" });
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: moved });
    const map = vi.spyOn(bundle, "ukPriceBundleRowsByVenue").mockResolvedValue({ status: "ready", byVenue: new Map([[id, moved]]) });
    const pages = vi.spyOn(search, "searchPubPages").mockResolvedValue(new Map([[id, {
      id, name: "Ferry Inn", address: "Salcombe", town: "Salcombe", nearby: [],
      pint: { priceGbp: 7.8, pintName: "Guinness", observedOn: "2026-04-05" },
    }]]));
    try {
      const view = await pubPage(id, "Googlebot/2.1");
      expect(view.heading).toContain("£7.80Pint price5 Apr");
      expect(view.description).toContain("Pint £7.80 on 5 April 2026.");
      expect(fixture).toHaveBeenCalledWith({ joined: false });
      lookup.mockResolvedValue({ status: "ready", pub: { ...joined, id } });
      const pinned = await pubPage(id, "Googlebot/2.1");
      expect(pinned.heading).toContain("£7.80Pint price5 Apr");
      expect(pinned.description).toContain("Pint £7.80 on 5 April 2026.");
      map.mockResolvedValue({ status: "ready", byVenue: owners });
      const owned = await pubPage(id, "Googlebot/2.1");
      expect(owned.heading).toContain("£7.80Pint price5 Apr");
      expect(owned.description).toContain("Pint £7.80 on 5 April 2026.");
      fixture.mockResolvedValue(aliases);
      const unrelated = await pubPage(id, "Googlebot/2.1");
      expect(unrelated.heading).toBe("£7.80Pint price");
      expect(unrelated.description).toContain("Pint £7.80.");
    } finally {
      pages.mockRestore();
      map.mockRestore();
      prices.mockRestore();
      lookup.mockRestore();
      curated.mockRestore();
      fixture.mockRestore();
    }
  });

  it("keeps the original price date when a joined pin still owns its own row", async () => {
    const source = "venue-uk-n3389807022";
    const original = await ukBase.lookupUkBasePub(source);
    if (original.status !== "ready") throw new Error("Missing Ferry Inn");
    const { rows } = await bundle.ukPriceBundleRowsFor(source);
    const pin = { ...original.pub, curatedVenueId: "venue-ferry" };
    const direct = new Map([[source, rows]]);
    expect(basePintDayReader(pin, direct)(7.8, "2026-04-05")).toBe("2026-04-05");
    const ownerRows = rows.map(row => ({ ...row, venueId: pin.curatedVenueId }));
    const both = new Map([[source, rows], [pin.curatedVenueId, ownerRows]]);
    expect(basePintDayReader(pin, both)(7.8, "2026-04-05")).toBe("2026-04-05");
    const unsupported = ownerRows.map(row => ({ ...row, observedAt: "2026-04-05T18:15:00Z" }));
    both.set(pin.curatedVenueId, unsupported);
    expect(basePintDayReader(pin, both)(7.8, "2026-04-05")).toBeNull();
  });

  it("accepts a dated Guinndex pint only when the exact recorded price supports every tied date", async () => {
    const { rows } = await bundle.ukPriceBundleRowsFor("venue-uk-n3389807022");
    const pint = rows.find(row => row.publisher === "Guinndex");
    if (!pint) throw new Error("Missing Ferry Inn Guinness");
    const date = "2026-04-05";
    const at = (items: typeof rows, price = 7.8) => basePintDisplayDay(items, price, date);
    const other = { ...pint, publisher: "PubWatch UK", drinkLabel: "Lager", sourceUrl: "https://pubwatchuk.co.uk/venue/ferry" };
    const unsupported = { ...pint, observedAt: "2026-04-05T18:10:06.000Z" };
    expect(at([pint])).toBe(date);
    expect(at([pint, other])).toBe(date);
    expect(at([other, pint])).toBe(date);
    const selected = currentBaseListedPint([other]);
    if (!selected) throw new Error("Missing control price");
    expect(canDisplayListedPintDay(pint.venueId, selected, [other, pint])).toBe(true);
    expect(canDisplayListedPintDay(pint.venueId, selected, [other, unsupported])).toBe(false);
    expect(canDisplayListedPintDay(pint.venueId, selected, [other, { ...unsupported, menuOnly: true }])).toBe(true);
    expect(at([pint, unsupported])).toBeNull();
    expect(at([unsupported, pint])).toBeNull();
    expect(at([{ ...pint, venueId: "venue-uk-w684542220" }])).toBeNull();
    expect(at([{ ...pint, sourceUrl: "https://guinndex.co.uk/pub/forbes-bar-dungannon" }])).toBeNull();
    expect(at([{ ...pint, priceGbp: 7.81 }], 7.81)).toBeNull();
    expect(at([{ ...pint, drinkLabel: "Lager" }])).toBeNull();
    expect(at([{ ...pint, servingSize: "Half pint" }])).toBeNull();
    expect(at([{ ...pint, menuOnly: true }])).toBeNull();
    expect(at([pint, { ...unsupported, priceGbp: 8.1 }])).toBe(date);
    expect(at([pint, { ...unsupported, observedAt: "2026-04-06" }])).toBe(date);
    expect(at([pint, { ...unsupported, menuOnly: true }])).toBe(date);
  });

  it("keeps the Irish shard date when the euro menu is unavailable", async () => {
    const prices = vi.spyOn(ireland, "iePriceBundleRowsFor").mockResolvedValue({ status: "unavailable", rows: [] });
    try {
      const view = await pubPage("venue-ie-n920226331", "Googlebot/2.1");
      expect(prices).toHaveBeenCalledWith("venue-ie-n920226331");
      expect(view.heading).toMatch(/^€7\.20Pint price29 Dec/);
    } finally {
      prices.mockRestore();
    }
  });

  it.each(["ready", "empty", "unavailable", "estimate only", "unrelated", "newer lager"] as const)("keeps the price sentence when menu evidence is %s", async (status) => {
    const id = "venue-uk-w684542220";
    const { rows } = await bundle.ukPriceBundleRowsFor(id);
    const stout = rows.find((row) => row.publisher === "Guinndex");
    if (!stout) throw new Error("Missing Forbes Bar Guinness");
    const estimates = (await bundle.ukPriceBundleRowsFor(ESTIMATED)).rows.filter((row) => row.lane === "estimate");
    expect(estimates.length).toBeGreaterThan(0);
    const lager = { ...stout, publisher: "PubWatch UK", sourceUrl: "https://pubwatchuk.co.uk/venue/forbes",
      drinkLabel: "Lager", priceGbp: 6.5, observedAt: "2026-12-31T18:11:00.000Z" };
    const pages = vi.spyOn(search, "searchPubPages").mockResolvedValue(new Map([[id, {
      id, name: "Forbes Bar", address: "Dungannon", town: "Dungannon", nearby: [],
      pint: { priceGbp: 5.66, pintName: "Guinness", observedOn: "2026-12-31" },
    }]]));
    const state = status === "unavailable" || status === "empty" ? status : "ready";
    const items = status === "estimate only" ? estimates.map((row) => ({ ...row, venueId: id })) :
      status === "unrelated" ? [lager] : status === "newer lager" ? [stout, lager] : status === "ready" ? rows : [];
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: state, rows: items });
    const map = vi.spyOn(bundle, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: state, byVenue: new Map(items.length ? [[id, items]] : []),
    });
    try {
      const view = await pubPage(id, "Googlebot/2.1");
      expect(view.heading).toBe("£5.66Pint price");
      expect(view.description).toContain("Pint £5.66.");
      expect(view.description).not.toMatch(/guinndex|31 Dec/i);
      if (status === "estimate only") expect(view.menu).toHaveLength(0);
      if (status === "ready" || status === "newer lager") expect(view.menu).toContainEqual({ name: "Guinness", price: "£5.66" });
      if (status === "newer lager") expect(view.menu).toContainEqual({ name: "Lager", price: "£6.50" });
    } finally {
      prices.mockRestore();
      map.mockRestore();
      pages.mockRestore();
    }
  });

  it.each([
    ["Guinness, pint", 5.66, ""],
    ["Guinness, pint", 5.66, "Googlebot/2.1"],
    ["Guinness, pint", 6.2, ""],
    ["Guinness, pint", 6.2, "Googlebot/2.1"],
    ["Lager, pint", 6.5, ""],
    ["Lager, pint", 6.5, "Googlebot/2.1"],
  ] as const)("keeps the map source separate from a later %s correction at %s for %s", async (field, priceGbp, userAgent) => {
    const sent = vi.spyOn(pubPrices, "heldPubPrices").mockResolvedValue([
      { field, priceGbp, approvedAt: "2026-12-31T18:12:00.000Z" },
    ]);
    try {
      const view = await pubPage("venue-uk-w684542220", userAgent);
      expect(sent).toHaveBeenCalledWith("venue-uk-w684542220");
      expect(view.heading).toBe("£5.66Pint price");
      const corrected = { name: field.split(",")[0], price: `£${priceGbp.toFixed(2)}` };
      const expected = field === "Guinness, pint" ? [corrected] : [corrected, { name: "Guinness", price: "£5.66" }];
      expect(view.menu).toHaveLength(expected.length);
      expect(view.menu).toEqual(expect.arrayContaining(expected));
    } finally {
      sent.mockRestore();
    }
  });

  it("checks the map's review key even when the menu has no alias for it", async () => {
    const id = "venue-uk-w166109853";
    const key = stableVenueIdFromKey(venueCoordsGroupingKey("Tailors", "4, Cambray Place", 51.89906, -2.07321));
    const stout = (await bundle.ukPriceBundleRowsFor(id)).rows.find((row) => row.publisher === "Guinndex");
    if (!stout) throw new Error("Missing Tailors Guinness");
    const reviewed = { ...stout, venueId: key, lane: "drink-price-update" as const };
    const lager = { ...stout, publisher: "PubWatch UK", sourceUrl: "https://pubwatchuk.co.uk/venue/tailors",
      drinkLabel: "Lager", observedAt: "2026-12-30T01:00:00.000Z" };
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [lager] });
    const map = vi.spyOn(bundle, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map<string, (typeof lager | typeof reviewed)[]>([[id, [lager]], [key, [reviewed]]]),
    });
    try {
      const view = await pubPage(id, "Googlebot/2.1");
      expect(view.menu).toContainEqual({ name: "Lager", price: "£7.05" });
      expect(view.heading).toBe("£7.05Pint price");
      map.mockResolvedValue({ status: "ready", byVenue: new Map([[id, [lager]]]) });
      expect((await pubPage(id)).heading).toMatch(/^£7\.05Pint price30 Dec/);
    } finally {
      map.mockRestore();
      prices.mockRestore();
    }
  });

  it("uses the original Watergates address for price lookup and the corrected door number for visitors", async () => {
    const address = "17, Watergate Street, Chester, CH1 2LB";
    const [pub] = parseUkBaseShard({ pubs: [["n5581329427", "Watergates Bar", address, 53.19013, -2.89235, "", "bar"]] });
    if (!pub) throw new Error("Missing Watergates");
    expect(pub.address).toBe("11-15 Watergate Street, Chester, CH1 2LB");
    const key = stableVenueIdFromKey(venueCoordsGroupingKey(pub.name, address, pub.lat, pub.lng));
    const { rows } = await bundle.ukPriceBundleRowsFor("venue-uk-w684542220");
    const pint = rows.find((row) => row.publisher === "Guinndex");
    if (!pint) throw new Error("Missing Guinness fixture");
    const earlier = { ...pint, name: pub.name, venueId: key, lane: "drink-price-update" as const };
    const lager = { ...pint, name: pub.name, venueId: pub.id, publisher: "PubWatch UK", drinkLabel: "Lager",
      sourceUrl: "https://pubwatchuk.co.uk/venue/watergates" };
    const tie = new Map<string, typeof rows>([[pub.id, [lager]], [key, [earlier]]]);
    const day = "2026-12-31";
    expect(basePintDayReader(pub, tie)(5.66, day)).toBeNull();
    const onlyReview = new Map([[key, [{ ...lager, lane: earlier.lane, venueId: key }]]]);
    expect(basePintDayReader(pub, onlyReview)(5.66, day)).toBe(day);
  });

  it("does not hide a different amount, date or source at the same pub", async () => {
    const { rows } = await bundle.ukPriceBundleRowsFor("venue-uk-w684542220");
    const pint = rows.find((r) => r.publisher === "Guinndex");
    if (!pint) throw new Error("The Dungannon listing is missing");
    const day = "2026-12-31";
    expect(basePintDisplayDay([pint], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([pint], 5.8, day)).toBeNull();
    expect(basePintDisplayDay([pint], 5.66, "2026-12-30")).toBeNull();
    const other = { ...pint, publisher: "PubWatch UK", drinkLabel: "Lager", sourceUrl: "https://pubwatchuk.co.uk/venue/forbes" };
    const guest = { ...other, guestAleVenueId: other.venueId };
    expect(currentBaseListedPint([guest])?.priceGbp).toBe(5.66);
    expect(basePintDisplayDay([guest], 5.66, day)).toBe(day);
    expect(basePintDisplayDay([{ ...pint, publisher: "Guinndex UK" }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([{ ...pint, publisher: null }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([{ ...other, publisher: " Guinndex " }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([{ ...other, priceGbp: 5.661 }], 5.66, day)).toBe(day);
    expect(basePintDisplayDay([other, { ...pint, priceGbp: 5.661 }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([pint, { ...other, priceGbp: 5.8 }], 5.8, day)).toBe(day);
    const previous = { ...other, observedAt: "2026-12-30T17:00:00.000Z" };
    expect(basePintDisplayDay([pint, previous], 5.66, "2026-12-30")).toBe("2026-12-30");
    expect(basePintDisplayDay([{ ...other, servingSize: "Half pint" }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([{ ...other, menuOnly: true }], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([other, pint], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([pint, other], 5.66, day)).toBeNull();
    expect(basePintDisplayDay([other, { ...pint, servingSize: "Half pint" }], 5.66, day)).toBe(day);
    expect(basePintDisplayDay([other, { ...pint, menuOnly: true }], 5.66, day)).toBe(day);
    expect(basePintDisplayDay([pint, other], 5.66, null)).toBeNull();
  });

  it("shows the reviewed club pages without a pub claim or a pint card", async () => {
    for (const [id, city] of [
      ["venue-uk-n6979189202", "Brighton"], ["venue-uk-n1528989426", "Brighton"], ["venue-uk-n2993795433", "London"],
    ] as const) {
      const details = await pubPage(id, "Googlebot/2.1");
      expect(details).toMatchObject({ heading: null, prices: [], searches: false, schema: undefined });
      expect(details.description).toContain(city);
      const metadata = await pubMetadata({ params: Promise.resolve({ id }) });
      expect(metadata.openGraph?.images).toBeUndefined();
    }
  });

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
    expect(before.description).toContain("Pint £4.19");
    expect(before.title).toContain("| £4.19 pint");
    expect((await pubPage(PRICED, "Googlebot/2.1")).schema).toContain('"price":"4.19"');
    twoDrinkersLog(PRICED);
    try {
      const after = await pubPage(PRICED);
      expect(after.heading).toBe("£5.55Pint price");
      expect(before.heading).toBe(`£4.19${after.heldLines}`);
      expect(after.prices).toEqual(["£4.19", "£5.55"]);
      expect(after.title).toContain("| Pint prices");
      expect(after.description).not.toContain("£");
      const robot = await pubPage(PRICED, "Googlebot/2.1");
      expect(robot.prices).toEqual(["£5.55"]);
      expect(robot.title).toBe(after.title);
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
    expect(page.title).not.toContain("£");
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

  it("keeps one dated pint section across New Year when no branch menu is available", async () => {
    const id = "venue-o98nz5";
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") throw new Error("J.J. Moon's record is unavailable");
    const listedPint = venueListedPint(read.venue);
    if (!listedPint?.observedOn) throw new Error("J.J. Moon's pint date is unavailable");

    const observed = new Date(`${listedPint.observedOn}T12:00:00Z`);
    const year = observed.getUTCFullYear();
    const day = observed.toLocaleDateString("en-GB", {
      timeZone: "Europe/London", day: "numeric", month: "short",
    });
    const root = document.createElement("div");
    const prices = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [] });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const [now, label] of [
        [new Date(year, 11, 31, 12), day],
        [new Date(year + 1, 0, 1, 12), `${day} ${year}`],
      ] as const) {
        vi.setSystemTime(now);
        root.innerHTML = renderToStaticMarkup(await PubPage({ params: Promise.resolve({ id }) }));
        expect(root.querySelector("#pub-pints-title")).not.toBeNull();
        expect(root.querySelectorAll("#pub-drinks-title, #pub-pints-title")).toHaveLength(1);
        expect(root.querySelector(".pubPage__answer")?.textContent).toContain("£2.43");
        expect(root.textContent).not.toContain("No regular drink prices yet.");
        const stamp = root.querySelector("[data-price-day]");
        expect(stamp?.getAttribute("datetime")).toBe(listedPint.observedOn);
        expect(stamp?.textContent).toBe(label);
      }
    } finally {
      vi.useRealTimers();
      prices.mockRestore();
    }
  });

  it("renders the Blackfriar's dated historical price in the initial pub page", async () => {
    const page = await PubPage({ params: Promise.resolve({ id: "venue-eltcmh" }) });
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(page);
    expect(root.querySelector("#ledger")?.textContent).toContain("£3.60 in July 2013");
    expect(root.querySelector(".pubPage__answer")?.textContent).not.toContain("£3.60");
  });
  it("shows Small Beer's newest pint without attribution in both summaries", async () => {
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
    expect(root.textContent).not.toContain("Cheapest pint");
    expect(root.textContent).not.toContain("cheapest pint");
    expect(root.textContent).not.toContain("Publisher not recorded");
    expect(venueListedPint(read.venue)).toBeNull();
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

  it("keeps the host cover ahead of the meeting pub’s own photo", async () => {
    plan.stops = [{ venueId: "venue-eltcmh", venueName: "The Blackfriar", position: 0 }];
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(await InvitePage(props));
    expect(root.querySelector('.invite__picture [data-photo-key="landing:the-black-friar"]')).not.toBeNull();
    expect(root.querySelector(".invite__picture .placePhotoCredit")?.textContent).toContain("CC BY");
    plan.coverId = "host-cover";
    try {
      root.innerHTML = renderToStaticMarkup(await InvitePage(props));
      expect(root.querySelector(".invite__picture img")?.getAttribute("src")).toBe("/api/plans/plan-pint-receipt/cover?invite=pint-receipt");
      expect(root.querySelector(".invite__picture .placePhotoCredit")).toBeNull();
    } finally {
      plan.coverId = null;
    }
  });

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
    expect(root.querySelector(".invite__start")?.textContent).toContain("E1W");
    expect(root.querySelector(".invite__stops")?.textContent).toContain(read.venue.address);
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
