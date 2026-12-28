import { expect, it } from "vitest";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addSiteHarvestRows, siteHarvestContext } from "../scripts/build_uk_price_bundle.mjs";

const bar = {
  name: "Dirty Martini", osmId: "way/56396184", kind: "bar",
  lat: 52.4803379, lng: -1.9006996,
  website: "https://www.dirtymartini.co.uk/bars/birmingham",
};
const facts = {
  venueId: "venue-uk-w56396184", name: bar.name, osmId: bar.osmId, lat: bar.lat, lng: bar.lng,
  sourceUrl: bar.website + "/menus/drinks-menu", host: "dirtymartini.co.uk", observedAt: "2026-12-26T04:02:02.617Z",
  category: "cocktail", drinkLabel: "Pornstar Martini", priceGbp: 13, servingSize: "Not stated",
};

function publish(venue = bar, row = facts, pubs: Record<string, unknown>[] = [], owners = new Map<string, string>()) {
  const base = [{ ref: "w56396184", name: bar.name, lat: bar.lat, lng: bar.lng }];
  const rows: UkPriceBundleRow[] = [];
  const report = { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 };
  addSiteHarvestRows([row], {
    ...siteHarvestContext([row], base, owners, pubs, [venue]),
    push: (price) => rows.push(price), report,
  });
  return { rows, report };
}

it("matches the drinks menu below the Birmingham bar's own branch URL", () => {
  const { rows, report } = publish();
  expect(rows).toMatchObject([{ venueId: facts.venueId, sourceUrl: facts.sourceUrl, priceGbp: 13 }]);
  expect(report.droppedOtherBranch).toBe(0);
  expect(publish({ ...bar, website: bar.website + "/" }).rows).toHaveLength(1);
});

it("matches a Slug & Lettuce menu to the same mapped branch after the bars path was added", () => {
  const website = "https://www.slugandlettuce.co.uk/manchester-piccadilly";
  const piccadilly = { ...bar, website, name: "Slug & Lettuce" };
  const sourceUrl = "https://www.slugandlettuce.co.uk/bars/manchester-piccadilly/menus";
  const row = { ...facts, name: piccadilly.name, sourceUrl, host: "slugandlettuce.co.uk" };
  for (const mapped of [website, website + "/", website.replace("/manchester", "/bars/manchester")]) {
    expect(publish({ ...piccadilly, website: mapped }, row).rows).toMatchObject([{ sourceUrl }]);
  }
  expect(publish({ ...piccadilly, lat: 52.3 }, row).rows).toEqual([]);
  expect(publish(piccadilly, { ...row, venueId: "venue-uk-w56396185" }).rows).toEqual([]);
  expect(publish(piccadilly, { ...row, name: "Former tenant" }).rows).toEqual([]);
  expect(publish({ ...piccadilly, website: "https://example.org/manchester-piccadilly" }, row).rows).toEqual([]);
  const neighbour = { ...piccadilly, name: "Slug & Lettuce Manchester" };
  expect(publish(neighbour, {
    ...row, name: neighbour.name, sourceUrl: sourceUrl.replace("piccadilly", "deansgate"),
  }).rows).toEqual([]);
});

it("accepts a Slug & Lettuce pub only when both maps identify the same branch", () => {
  const website = "https://www.slugandlettuce.co.uk/cornerhouse-nottingham";
  const pub = { ...bar, kind: "pub", name: "Slug and Lettuce", website };
  const sourceUrl = "https://www.slugandlettuce.co.uk/bars/cornerhouse-nottingham/menus";
  const row = { ...facts, name: pub.name, host: "slugandlettuce.co.uk", sourceUrl };
  const sibling = website.replace("cornerhouse", "market-square");
  expect(publish(pub, row, [pub]).rows).toMatchObject([{ sourceUrl }]);
  expect(publish(pub, row, [{ ...pub, website: sibling }]).rows).toEqual([]);
  expect(publish(pub, row, [{ ...pub, lat: 51 }]).rows).toEqual([]);
  expect(publish(pub, { ...row, sourceUrl: sourceUrl.replace("cornerhouse", "market-square") }, [pub]).rows).toEqual([]);
});

it("accepts only the mapped city owner when the branch has two venue IDs", () => {
  const website = "https://www.slugandlettuce.co.uk/o2-arena-london";
  const london = { ...bar, name: "Slug & Lettuce", website };
  const venueId = "venue-mn77vs";
  const sourceUrl = "https://www.slugandlettuce.co.uk/bars/o2-arena-london/menus";
  const row = { ...facts, venueId, name: london.name, host: "slugandlettuce.co.uk", sourceUrl };
  const owners = new Map([["w56396184", venueId]]);
  expect(publish(london, row, [], owners).rows).toMatchObject([{ venueId, sourceUrl }]);
  expect(publish(london, row).rows).toEqual([]);
  expect(publish(london, { ...row, venueId: "venue-elsewhere" }, [], owners).rows).toEqual([]);
  expect(publish(london, { ...row, lng: 0 }, [], owners).rows).toEqual([]);
  expect(publish(london, { ...row, sourceUrl: sourceUrl.replace("o2-arena", "greenwich") }, [], owners).rows).toEqual([]);
});

it("refuses sibling menus and a different host even when the venue name matches", () => {
  for (const path of ["leeds", "birmingham-east", "birmingham/other-city"]) {
    const sourceUrl = facts.sourceUrl.replace("birmingham", path);
    expect(publish(bar, { ...facts, sourceUrl }).report.droppedOtherBranch).toBe(1);
  }
  const sourceUrl = facts.sourceUrl.replace("dirtymartini.co.uk", "another.example");
  expect(publish(bar, { ...facts, sourceUrl }).rows).toEqual([]);
});

it("requires the same mapped bar and never replaces an existing pub identity", () => {
  for (const mismatch of [
    { osmId: "node/56396184" }, { website: "https://www.dirtymartini.co.uk/" },
    { name: "Former tenant" }, { kind: "restaurant" }, { lat: 52.3 },
  ]) {
    expect(publish({ ...bar, ...mismatch }).rows).toEqual([]);
  }
  expect(publish(bar, { ...facts, venueId: "venue-uk-w56396185" }).report.droppedOtherBranch).toBe(1);
  expect(publish(bar, facts, [{ ...bar, website: null, kind: "pub" }]).rows).toEqual([]);
});

it("requires the reviewed Exeter address when the bar has no mapped website", () => {
  const venue = {
    osmId: "node/10074041598", name: "The Cocktail Club", kind: "bar", website: null,
    address: "23, Gandy Street, Exeter, EX4 3LS", postcode: "EX4 3LS", lat: 50.7248175, lng: -3.5314105,
  };
  const sourceUrl = "https://www.thecocktailclub.com/bars/exeter/menus/drinks-menu";
  function read(changes: Record<string, unknown>, url = sourceUrl) {
    const row = {
      ...facts, ...venue, venueId: "venue-uk-n10074041598", host: "thecocktailclub.com", sourceUrl: url,
      observedAt: "2026-12-26T04:39:45.579Z", drinkLabel: "Aspall Suffolk Cyder", category: "other", priceGbp: 7.6,
    };
    const bars = [{ ...venue, ...changes }];
    const base = [{ ...venue, ref: "n10074041598" }];
    const rows: UkPriceBundleRow[] = [];
    addSiteHarvestRows([row], {
      ...siteHarvestContext([row], base, new Map(), [], bars),
      push: (price) => rows.push(price),
      report: { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 },
    });
    return rows;
  }
  expect(read({})).toMatchObject([{ venueId: "venue-uk-n10074041598", sourceUrl, priceGbp: 7.6 }]);
  for (const mismatch of [
    { osmId: "way/10074041598" }, { name: "New tenant" }, { postcode: "EX4 3LT" },
    { address: "24, Gandy Street, Exeter, EX4 3LS" }, { website: "https://another.example/bars/exeter" },
  ]) expect(read(mismatch)).toEqual([]);
  expect(read({}, sourceUrl.replace("exeter", "bristol"))).toEqual([]);
  expect(read({}, sourceUrl.replace("drinks-menu", "packages-menu"))).toEqual([]);
});
