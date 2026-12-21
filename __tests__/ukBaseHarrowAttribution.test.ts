import { expect, it } from "vitest";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addSiteHarvestRows, siteHarvestContext } from "../scripts/build_uk_price_bundle.mjs";
import { mergeOsmTwins } from "../scripts/lib/ukBaseOsmTwins.mjs";

const website = "https://www.vintageinn.co.uk/restaurants/south-east/theharrowwarlingham";
const node = { osmId: "node/90322956", name: "The Harrow", lat: 51.3195125, lng: -0.0429315, website };
const way = {
  osmId: "way/1253959956", name: "The Harrow Inn", lat: 51.3194989, lng: -0.0428963,
  address: "309, Farleigh Road, Warlingham, CR6 9EL", locality: "Warlingham", postcode: "CR6 9EL",
};
const price = {
  ...way, venueId: "venue-uk-w1253959956", host: "vintageinn.co.uk", sourceUrl: website,
  category: "beer", drinkLabel: "ASAHI SUPER DRY", servingSize: "Pint", priceGbp: 6.9, observedAt: "2026-12-05",
};

function build(pin = node, building = way) {
  const { rows, twins } = mergeOsmTwins([
    ["n90322956", pin.name, "", pin.lat, pin.lng, ""],
    ["w1253959956", building.name, building.address, building.lat, building.lng, ""],
  ]);
  const pubs = rows.map(([ref, name, , lat, lng]) => ({
    ref: String(ref), name: String(name), lat: Number(lat), lng: Number(lng),
  }));
  const prices = [price, { ...price, sourceUrl: website.replace("warlingham", "maidstone") }];
  const pushed: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 };
  addSiteHarvestRows(prices, {
    ...siteHarvestContext(prices, pubs, new Map(), [pin, building]),
    push: (row) => pushed.push(row), report,
  });
  return { rows, twins, pushed, report };
}

it("retains the reviewed Warlingham node, the building address and only the node's exact branch price", () => {
  const { rows, twins, pushed, report } = build();
  expect(rows).toEqual([["n90322956", node.name, way.address, node.lat, node.lng, ""]]);
  expect(twins.get("w1253959956")).toBe("n90322956");
  expect(pushed).toEqual([expect.objectContaining({
    venueId: "venue-uk-n90322956", sourceUrl: website, priceGbp: 6.9, servingSize: "Pint",
  })]);
  expect(report.droppedOtherBranch).toBe(1);
});

it("does not borrow a website from a renamed, distant or unrelated pin", () => {
  for (const pin of [{ ...node, name: "Another pub" }, { ...node, lat: node.lat + 0.0003 }]) {
    expect(build(pin).rows).toHaveLength(2);
    expect(build(pin).pushed).toEqual([]);
  }
  expect(build({ ...node, website: website + "/menu" }).pushed).toEqual([]);
});
