import { pubWatchPageNamesPub } from "@/lib/harvest/pubwatch";
import { expect, it } from "vitest";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addSiteHarvestRows, osmPubIdentities, siteHarvestContext } from "../scripts/build_uk_price_bundle.mjs";
import { listingPredatesOperator } from "../scripts/lib/listingEligibility.mjs";

const carmarthen = { ref: "w1345203272", name: "Yr Hen Dderwen", lat: 51.85721, lng: -4.3052 };

it("routes a reviewed retired ref only to the same pub at its checked point", () => {
  function owner(pubs: typeof carmarthen[]) {
    const owners = new Map<string, string>();
    siteHarvestContext([], pubs, owners, []);
    return owners.get("n291562392");
  }
  expect(owner([carmarthen])).toBe("venue-uk-w1345203272");
  expect(owner([{ ...carmarthen, lat: 51.85121 }])).toBeUndefined();
  expect(owner([{ ...carmarthen, name: "Another pub" }])).toBeUndefined();
  expect(owner([{ ...carmarthen, ref: "w2" }])).toBeUndefined();
  expect(owner([carmarthen, { ...carmarthen, ref: "n291562392" }])).toBeUndefined();
});

it("keeps the Shenstone pub’s prices on its redrawn building and rejects a sibling menu", () => {
  const website = "https://www.vintageinn.co.uk/restaurants/midlands/thebullsheadshenstone";
  const pub = { ref: "w293387640", name: "The Bull's Head", lat: 52.63965, lng: -1.83506 };
  const original = {
    host: "vintageinn.co.uk", venueId: "venue-uk-w1488931714", osmId: "way/1488931714", name: pub.name,
    postcode: "WS14 0JR", lat: 52.6396028, lng: -1.8354374,
    category: "beer", drinkLabel: "ASAHI SUPER DRY", priceGbp: 6.85, servingSize: "Pint", observedAt: "2026-12-04",
  };
  const rows = [website, "https://www.vintageinn.co.uk/restaurants/south-east/theharrowwarlingham"]
    .map((sourceUrl) => ({ ...original, sourceUrl }));
  const current = { ...pub, osmId: "way/293387640", website, postcode: original.postcode, locality: "Shenstone" };
  const found: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 };
  addSiteHarvestRows(rows, {
    ...siteHarvestContext(rows, [pub], new Map(), [current]), report, push: (row) => found.push(row),
  });
  expect(found).toMatchObject([{ venueId: "venue-uk-w293387640", sourceUrl: website, priceGbp: 6.85 }]);
  expect(report.droppedOtherBranch).toBe(1);
});

it.each([
  ["https://pubwatchuk.co.uk/south-east/venue/rural-south-east--the-beech-house--n14066949802", "2026-10-19"],
  ["https://pubwatchuk.co.uk/london/venue/london--dean-s-bar--n311877348", "2026-08-05"],
  ["https://guinndex.co.uk/pub/leather-and-lace-bar-and-grill-bridgwater", "2026-04-12"],
  ["https://guinndex.co.uk/pub/the-grey-friar-jd-wetherspoon-preston", "2026-04-05"],
  ["https://guinndex.co.uk/pub/yates-sheffield-sheffield", "2026-12-17"],
])("keeps the previous business’s price off its replacement at %s", (link, observedAt) => {
  const url = new URL(link);
  expect(listingPredatesOperator({ observedAt }, url, undefined)).toBe(true);
  expect(listingPredatesOperator({ observedAt }, new URL(link + "-sibling"), undefined)).toBe(false);
});

it("preserves the checked White Hart identity for its listed prices when both snapshots replace the old node", () => {
  const pub = { ref: "w1101674639", name: "The White Hart", lat: 51.82957, lng: -0.21509 };
  const current = {
    osmId: "way/1101674639", name: pub.name, lat: 51.829572, lng: -0.2150929,
    postcode: "AL6 9EN", address: "2, Prospect Place, Welwyn, AL6 9EN",
  };
  const owners = new Map<string, string>();
  siteHarvestContext([], [pub], owners, [current]);
  const old = "node/616722826";
  expect(osmPubIdentities([current], owners).get(old)).toMatchObject({ name: pub.name, postcode: current.postcode });
  expect(osmPubIdentities([current], new Map()).has(old)).toBe(false);
  expect(osmPubIdentities([{ ...current, lat: 51.81 }], owners).has(old)).toBe(false);
  expect(osmPubIdentities([{ ...current, name: "Another pub" }], owners).has(old)).toBe(false);
  const other = { ...current, osmId: old, name: "A different bar" };
  expect(osmPubIdentities([current, other], owners).get(old)?.name).toBe(other.name);
});

it("keeps a pub at its matching city pin if the drinks snapshot drops the old building", () => {
  const id = "venue-bhm-1mr0dun";
  const old = "way/63940499";
  const owners = new Map([["w63940499", id]]);
  const pin = { id, name: "The Village", lat: 52.4452416, lng: -1.889974 };
  expect(osmPubIdentities([], owners, [pin]).get(old)?.name).toBe(pin.name);
  expect(osmPubIdentities([], new Map(), [pin]).has(old)).toBe(false);
  expect(osmPubIdentities([], owners, []).has(old)).toBe(false);
  for (const change of [{ id: "other" }, { name: "An unrelated venue" }, { lat: 52.46 }, { kind: "restaurant" }]) {
    expect(osmPubIdentities([], owners, [{ ...pin, ...change }]).has(old)).toBe(false);
  }
  const current = { osmId: old, name: "Now a hotel" };
  expect(osmPubIdentities([current], owners, [pin]).get(old)?.name).toBe(current.name);
});

it("recognises the corrected Warwick name only on the original premises and website", () => {
  const path = "/west-midlands/venue/rural-warwick--wonderbar--n2621232330";
  const pub = { address: "22, Swan Street, Warwick, CV34 4BJ", website: "https://wanderbar.co.uk/" };
  expect(pubWatchPageNamesPub(path, "Wanderbar", pub)).toBe(true);
  expect(pubWatchPageNamesPub(path, "Wanderbar", { ...pub, address: "2, Swan Street" })).toBe(false);
  expect(pubWatchPageNamesPub(path, "Wanderbar", { ...pub, website: "https://example.com/" })).toBe(false);
  expect(pubWatchPageNamesPub(path + "1", "Wanderbar", pub)).toBe(false);
  expect(pubWatchPageNamesPub(path, "Wanderbar")).toBe(false);
});
