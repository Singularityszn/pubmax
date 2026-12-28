// The pint share card, and the price that a "Share this pint" button gives
// (P2-C). Both must be the price on the pub's pin, so they read the real packs.

import { globSync, readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupVenueDetail } = vi.hoisted(() => ({ lookupVenueDetail: vi.fn() }));
vi.mock("@/lib/venueDetailIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueDetailIndex")>();
  lookupVenueDetail.mockImplementation(actual.lookupVenueDetail);
  return { ...actual, lookupVenueDetail };
});

import * as cards from "@/lib/shareCard";
import { GET as nearPriceTrust } from "@/app/api/near-price-trust/route";
import { GET as pintCard } from "@/app/api/pint-card/route";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrust";
import { addPintDrop, __resetPintDrops } from "@/lib/pintDrops";
import { pintShareMetadata } from "@/lib/pintShare";
import { readPintCard } from "@/lib/pintShare.server";
import * as pintDropPrices from "@/lib/publicPintDropPrices.server";
import { searchPubPages } from "@/lib/searchPubPages.server";
import { confirmedPubClosure } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";

const BOHEMIA = "venue-1f5ygjb";
const UNPRICED = "venue-1jybl1w";

function pins(): SlimVenue[] {
  return ["public/data/venues_slim.json", ...globSync("public/data/cities/*/venues_slim.json")].flatMap((pack) => {
    const body = JSON.parse(readFileSync(pack, "utf8")) as SlimVenue[] | { rows: SlimVenue[] };
    return Array.isArray(body) ? body : body.rows;
  });
}

async function routeAnswers(ids: string[]): Promise<NearPriceTrustItem[]> {
  const batches = Array.from({ length: Math.ceil(ids.length / 5) }, (_, at) => ids.slice(at * 5, at * 5 + 5));
  const bodies = await Promise.all(batches.map(async (batch, index) => {
    const query = batch.map((id) => `venueId=${id}`).join("&");
    // This catalogue check covers every city. Each reader sees one group of nearby pubs.
    const response = await nearPriceTrust(new Request(`http://localhost/api/near-price-trust?${query}`, {
      headers: { "x-real-ip": `2001:db8:${index.toString(16)}::1` },
    }));
    expect(response.status).toBe(200);
    return response.json();
  }));
  return bodies.flatMap((body) => body.results);
}

beforeEach(() => __resetPintDrops());

describe("every pin with a price", () => {
  const priced = pins().filter((pin) => typeof pin.cheapestPrice === "number");
  // A bar or a restaurant can show the price of a cocktail, a half or a meal.
  const pints = priced.filter((pin) => !pin.anchorLabel);

  it("gives the Near button its own price, publisher and day", async () => {
    const answers = new Map((await routeAnswers(pints.map((pin) => pin.id))).map((answer) => [answer.venueId, answer]));
    const wrong = pints.filter((pin) => {
      const answer = answers.get(pin.id);
      return answer?.price !== pin.cheapestPrice || !answer.publisher || !answer.observedAt;
    });
    expect(pints.length).toBeGreaterThan(1000);
    expect(wrong.map((pin) => pin.id)).toEqual([]);
  });

  it("gives the shared picture its own price", async () => {
    const wrong: string[] = [];
    for (const pin of pints) {
      if (confirmedPubClosure(pin.id)) continue;
      const card = await readPintCard(pin.id);
      if (card.priceGbp !== pin.cheapestPrice) wrong.push(`${pin.id} ${card.priceGbp}`);
    }
    expect(wrong).toEqual([]);
  });

  it("gives no pint button to a price that is not a pint", async () => {
    const anchors = priced.filter((pin) => pin.anchorLabel);
    expect(anchors.length).toBeGreaterThan(0);
    expect(await routeAnswers(anchors.map((pin) => pin.id))).toEqual([]);
  });
});

describe("readPintCard", () => {
  it("draws the newer price that two drinkers logged", async () => {
    expect((await readPintCard(BOHEMIA)).priceGbp).not.toBe(5.55);
    const at = new Date(Date.now() - 60_000).toISOString();
    for (const id of ["a", "b"]) {
      addPintDrop({
        id, venueId: BOHEMIA, handle: `drinker-${id}`, drink: "Lager", priceGbp: 5.55, passedDownNote: "", era: "",
        provenance: "contributor", status: "visible", visibility: "public", createdAt: at,
        confirmation: { confirmationId: "pair", confirmedAt: at, basis: "second_reporter", confirmingDropId: "b" },
      });
    }
    expect(await readPintCard(BOHEMIA)).toMatchObject({ venue: { name: "The Bohemia" }, priceGbp: 5.55 });
  });

  it("keeps the pub and draws no figure when its price is an estimate", async () => {
    expect(await readPintCard(UNPRICED)).toMatchObject({ venue: { name: "The King and Queen" }, priceGbp: null });
  });

  it("draws a UK pub outside the map cities with its town and listed pint", async () => {
    const page = [...(await searchPubPages()).values()].find((row) => row.pint && !row.borough)!;
    const card = await readPintCard(page.id);
    expect(card.venue).toEqual({ id: page.id, name: page.name, area: page.town });
    expect(card.priceGbp).toBe(page.pint!.priceGbp);
  });

  it("follows an old UK id to the pub that it names now", async () => {
    expect(await readPintCard("venue-uk-n269255191")).toEqual(await readPintCard("venue-sy8k64"));
    expect((await readPintCard("venue-sy8k64")).venue).not.toBeNull();
  });

  it("answers nothing for an unknown or malformed id, and reports an unreadable one", async () => {
    const nothing = { venue: null, priceGbp: null, failed: false };
    expect(await readPintCard("venue-gone")).toEqual(nothing);
    expect(await readPintCard("../../etc")).toEqual(nothing);
    lookupVenueDetail.mockRejectedValueOnce(new Error("disk"));
    expect(await readPintCard(BOHEMIA)).toEqual({ ...nothing, failed: true });
  });
});

describe("pintShareMetadata", () => {
  it("previews the pub's own card and reads nothing to say so", () => {
    lookupVenueDetail.mockClear();
    const metadata = pintShareMetadata("venue-crosse-keys");
    expect(lookupVenueDetail).not.toHaveBeenCalled();
    expect(metadata.openGraph).toMatchObject({
      url: "/map?sel=venue-crosse-keys&card=pint",
      images: [{ url: "/api/pint-card?v=3&venue=venue-crosse-keys", width: 1200, height: 630 }],
    });
    // The words carry no figure: the card is the one place the pint is drawn.
    expect(JSON.stringify(metadata)).not.toMatch(/£\d/);
  });
});

describe("GET /api/pint-card", () => {
  const KEPT = "public, max-age=0, s-maxage=3600, stale-while-revalidate=3600";

  async function picture(query: string, ip: string, cacheControl = KEPT) {
    const response = await pintCard(new Request(`http://localhost/api/pint-card?${query}`, { headers: { "x-forwarded-for": ip } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe(cacheControl);
    return Buffer.from(await response.arrayBuffer());
  }

  it("draws the pub's price and ignores any price in the query", async () => {
    const draw = vi.spyOn(cards, "shareCard");
    const card = await picture(`venue=${BOHEMIA}`, "198.51.100.70");
    expect(card.byteLength).toBeGreaterThan(0);
    expect(card.equals(await picture(`venue=${BOHEMIA}&price=0.50`, "198.51.100.71"))).toBe(true);
    expect(draw).toHaveBeenCalledTimes(1);
    draw.mockRestore();
  });

  it("draws the plain poster for an unknown pub or no id, never an error", async () => {
    const poster = await picture("", "198.51.100.72");
    expect(poster.equals(await picture("venue=venue-gone", "198.51.100.73"))).toBe(true);
  });

  it("keeps no card from a failed read, and still draws the listed price when the logs fail", async () => {
    const listed = await picture(`venue=${BOHEMIA}`, "198.51.100.74");
    vi.spyOn(pintDropPrices, "heldPricedDropsByVenue").mockRejectedValueOnce(new Error("Read failed"));
    expect(listed.equals(await picture(`venue=${BOHEMIA}`, "198.51.100.75", "no-store"))).toBe(true);

    const poster = await picture("", "198.51.100.76");
    lookupVenueDetail.mockResolvedValueOnce({ status: "unavailable" });
    expect(poster.equals(await picture(`venue=${BOHEMIA}`, "198.51.100.77", "no-store"))).toBe(true);
  });
});
