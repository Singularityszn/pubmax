import { expect, it } from "vitest";
import { EARLIER_PAGE_SIZE, type EarlierPage } from "@/lib/earlierMenu";
import { earlierPage } from "@/lib/earlierMenu.server";
import { earlierEditions } from "@/lib/earlierOperatorMenus.server";
import earlierDates from "@/data/earlier_menu_dates.json";

const revery = "venue-uk-n11309104133";
const veraison = "venue-uk-n12572476255";
const windsor = "venue-uk-n11203543194";

it("keeps the original dates and sends only the PDF dates and notes for new menus", () => {
  for (const [id, days] of Object.entries(earlierDates)) {
    expect(earlierEditions(id)).toEqual(days.map(date => ({ date })));
  }
  expect(earlierEditions(revery)).toEqual([{ date: "2026-06-09", pdfNote: expect.stringContaining("13%") }]);
  expect(earlierEditions(veraison)).toEqual([{ date: "2026-01-07", pdfNote: expect.stringContaining("£14 corkage") }]);
  expect(earlierEditions(windsor)).toEqual([{ date: "2026-03-18", pdfNote: expect.stringContaining("mixers") }]);
  expect(earlierEditions("constructor")).toBeUndefined();
  expect(earlierEditions("venue-osm-n11309104133")).toBe(earlierEditions(revery));
  expect(earlierEditions("venue-osm-n12572476255")).toBe(earlierEditions(veraison));
  expect(earlierEditions("venue-osm-n11203543194")).toBeUndefined();
});

function read(id: string, date: string, extra = ""): EarlierPage {
  const result = earlierPage(id, new URLSearchParams("menu=" + date + extra));
  if (typeof result === "string") throw new Error("Earlier menu " + id + " is " + result);
  return result;
}

it.each([
  [revery, "2026-06-09", 326],
  [veraison, "2026-01-07", 53],
  [windsor, "2026-03-18", 129],
] as const)("pages through the old drinks once at %s with no source data or new price observations", (id, date, total) => {
  const items = [];
  const last = Math.ceil(total / EARLIER_PAGE_SIZE);
  for (let page = 1; page <= last; ++page) {
    const result = read(id, date, "&page=" + page);
    expect(result).toMatchObject({ date, total, view: "drinks", hasOffers: id === windsor, hasChanges: false });
    expect(result.items.length).toBeLessThanOrEqual(20);
    for (const item of result.items) {
      expect(Object.keys(item).sort()).toEqual(["measure", "name", "pence"]);
      expect("pence" in item && Number.isSafeInteger(item.pence) && item.pence > 0).toBe(true);
    }
    items.push(...result.items);
  }
  expect(items).toHaveLength(total);
  expect(new Set(items.map(item => JSON.stringify([item.name, item.measure]))).size).toBe(total);
  expect(read(id, date, "&page=" + (last + 1)).items).toEqual([]);
  expect(read(id, date, "&view=changes").items).toEqual([]);
  expect(earlierPage(id, new URLSearchParams("menu=2026-12-31"))).toBe("missing");
  expect(earlierPage(id, new URLSearchParams("menu=" + date + "&limit=999"))).toBe("invalid");
});

it("retains three Hibiki measures but omits the repeated 50 ml listing", () => {
  const page = read(revery, "2026-06-09", "&q=21+hibiki");
  expect(page.items.map(item => [item.measure, "pence" in item && item.pence])).toEqual([
    ["50 ml", 15000], ["25 ml", 7500], ["15 ml", 4500],
  ]);
  expect(read(revery, "2026-06-09", "&q=menabrea+zero").items).toMatchObject([
    { measure: "Pint (assumed)", pence: 700 },
  ]);
  expect(read(revery, "2026-06-09", "&q=Krug+1998").items).toMatchObject([{ measure: "Bottle", pence: 450000 }]);
  expect(read(revery, "2026-06-09", "&q=matcha+latte").total).toBe(0);
  expect(read(revery, "2026-06-09", "&q=sauternes+2020").total).toBe(1);
});

it("keeps the Veraison glass and carafe distinct without adding corkage to either", () => {
  expect(read(veraison, "2026-01-07", "&q=Keermont").items).toMatchObject([
    { measure: "125 ml glass", pence: 1150 }, { measure: "375 ml carafe", pence: 3450 },
  ]);
  expect(read(veraison, "2026-01-07", "&view=offers").total).toBe(0);
  expect(earlierPage(veraison, new URLSearchParams("menu=2026-03-18"))).toBe("missing");
});

it("shows a Windsor upgrade and shot bundle only under past offers", () => {
  const day = "2026-03-18";
  expect(read(windsor, day, "&q=double+up").total).toBe(0);
  expect(read(windsor, day, "&q=jager+bomb").items).toMatchObject([{ measure: "Shot", pence: 580 }]);
  const offers = read(windsor, day, "&view=offers");
  expect(offers.items).toMatchObject([
    { name: "Double up any spirit", offer: "+£3.50", measure: expect.stringContaining("separately") },
    { name: "Three shots", offer: "3 for £10", measure: expect.stringContaining("together") },
  ]);
  for (const item of offers.items) expect(Object.keys(item).sort()).toEqual(["measure", "name", "offer"]);
  expect(read(windsor, day, "&view=offers&q=jager").total).toBe(0);
  expect(read(windsor, day, "&q=nirvana").items).toMatchObject([
    { measure: "Bottle", pence: 500 }, { measure: "Bottle", pence: 500 },
  ]);
});
