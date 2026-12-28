import { expect, it } from "vitest";
import { directoryPriceRows } from "@/lib/harvest/directoryListings";
import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";

const sourceId = "pintindex-uk";
const source = "PintIndex";
const root = "https://www.pintindex.co.uk";
const path = "/pubs/93865b32-8302-46fc-bf00-95336d047e55";
const readAt = "2026-12-20T03:47:30.962Z";
const card = {
  path, venue: "Black Cat Club", product: "Red Stripe", price: "£ 6.80", serving: "Pint",
  age: "Updated 10 weeks ago", readAt, receiptSha256: "e".repeat(64),
};
const pint = {
  sourceUrl: root + path, venueId: "venue-uk-n9608416949", osmId: "node/9608416949", venueName: card.venue,
  drinkLabel: "Red Stripe", servingSize: "Pint", category: "beer", basis: "named-pint",
  currency: "GBP", priceGbp: 6.8, checkedAge: card.age, dateBasis: "earliest-week-bound",
  observedAt: "2026-10-04", readAt: "2026-12-20T00:42:14.963Z", receiptSha256: "e844b6f4996df2aec26056510b5dbc188834b15b8b92da318a17001ff6c5c4aa", card,
};

it("uses the printed PintIndex submission day even when the card warns that the price may be outdated", () => {
  const submitted = {
    path: "/pubs/cbfdaa8b-c073-4d6b-a655-f7705c232cf0", venue: "The Salisbury", product: "Guinness",
    price: "£6.40", serving: "Pint", age: "Price may be outdated", submittedAsPrinted: "Last submitted 25 Sept 2026, 21:47",
    readAt: "2026-12-28T11:22:10.580Z", receiptSha256: "fa7153e3871a24ec14d634badbcad25528a76c4bc74c99ade2451bf36324b42c",
  };
  const report = {
    ...pint, venueId: "venue-mcr-10kb2ym", osmId: "way/248794455", venueName: submitted.venue,
    sourceUrl: root + submitted.path, drinkLabel: submitted.product, priceGbp: 6.4, card: submitted,
    checkedAge: submitted.age, observedAt: "2026-09-25", dateBasis: "reported-submission-day",
    readAt: "2026-12-28T11:22:25.360Z", receiptSha256: "65607805cf02e0ff15f927c4f621149cb9e696a37cb759ff8e84f0d839126e52",
  };
  const rows = [
    report, { ...report, dateBasis: "earliest-week-bound" }, { ...report, observedAt: "2026-12-28" },
    { ...report, checkedAge: "Updated yesterday", card: { ...submitted, age: "Updated yesterday" } },
    { ...report, priceGbp: 5.4, card: { ...submitted, price: "£5.40" } },
    { ...report, drinkLabel: "Amstel", card: { ...submitted, product: "Amstel" } },
    { ...report, card: { ...submitted, receiptSha256: "e".repeat(64) } },
    { ...report, card: { ...submitted, readAt: "2026-09-24T00:00:00Z" } },
    { ...report, card: { ...submitted, submittedAsPrinted: "Last submitted 25 Sept 2026, 21:46" } },
    { ...report, card: { ...submitted, submittedAsPrinted: undefined } },
    { ...pint, card: { ...card, submittedAsPrinted: submitted.submittedAsPrinted } },
  ];
  expect(directoryPriceRows({ sourceId, source, readAt: report.readAt, rows }, sourceId)).toEqual([report]);
});

it("limits PintIndex to public listings and individual pub pages", () => {
  expect(harvestSource(sourceId)).toMatchObject({ label: source, firstParty: false, kind: "price-listing", access: { allowed: true } });
  for (const page of [path, "/pint-prices"]) expect(openDataSourceUrl(sourceId, page).href).toBe(root + page);
  for (const page of ["/prices", "/my-account", "/pubs/1", "/users/123", "/pubs/a", path + "/reviews",
    path + "?edit", path + "#reviews", "http://www.pintindex.co.uk" + path, root + ".example" + path]) {
    expect(() => openDataSourceUrl(sourceId, page)).toThrow();
  }
});

it("requires the same branch, named full pint, GBP price and conservative week from one verified card", () => {
  const rows = [
    pint, { ...pint, card: undefined }, { ...pint, card: { ...card, path: path.replace("9386", "1392") } },
    { ...pint, card: { ...card, venue: "Black Cat Lounge" } }, { ...pint, drinkLabel: "Heineken" },
    { ...pint, drinkLabel: "Beer", card: { ...card, product: "Beer" } }, { ...pint, priceGbp: 6.81 },
    { ...pint, category: "other" }, { ...pint, servingSize: "Half pint" }, { ...pint, currency: "EUR" },
    { ...pint, basis: "average" }, { ...pint, observedAt: "2026-10-11" }, { ...pint, checkedAge: "Updated 11 weeks ago" },
    { ...pint, sourceUrl: root + "/pint-prices" }, { ...pint, osmId: "way/123" }, { ...pint, dateBasis: "read" },
    { ...pint, card: { ...card, readAt: "2026-12-21" } }, { ...pint, card: { ...card, receiptSha256: "" } },
    { ...pint, receiptSha256: "missing" }, { ...pint, card: { ...card, serving: "Glass" } },
  ];
  expect(directoryPriceRows({ sourceId, source, readAt, rows }, sourceId)).toEqual([pint]);
});

it("keeps the Brown Street report off the Leeds and Liverpool Black Cat Club menus", () => {
  const rows = [
    { ...pint, venueId: "venue-uk-n761999424", osmId: "node/761999424" },
    { ...pint, venueId: "venue-uk-n5871157989", osmId: "node/5871157989" },
    { ...pint, venueId: "venue-mcr-trsz1v", osmId: "way/165386100" },
    { ...pint, receiptSha256: "b".repeat(64) },
  ];
  expect(directoryPriceRows({ sourceId, source, readAt, rows }, sourceId)).toEqual([]);
});
