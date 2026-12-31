import { describe, expect, it } from "vitest";

import { drinkField } from "@/lib/businessPrices";
import { iePriceRow } from "@/lib/iePriceRow";
import { columnPriceLabel } from "@/lib/menuServingLabel";
import { pintDisplayName } from "@/lib/pubPintRows";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { pubPint, withPubSentRows } from "@/lib/pubSentPrices.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import type { Venue, VenuePrice } from "@/lib/venues";

const pub = { id: "venue-ie-n1", name: "Knights Bar" };

function listed(drinkLabel: string, servingSize: string, extra: Record<string, unknown> = {}): UkPriceBundleRow {
  const row = iePriceRow({
    venueId: pub.id, name: pub.name, category: "beer", priceEur: 7.5, drinkLabel, servingSize,
    sourceUrl: "https://example.test/menu", observedAt: "2026-12-25", ...extra,
  });
  if (!row) throw new Error("row was not read");
  return row;
}

/** The price a pub sends for a drink it sees in Business, approved. */
function approved(row: UkPriceBundleRow, serving = row.servingSize) {
  return [{ field: drinkField(pintDisplayName(row.drinkLabel ?? ""), serving), priceGbp: 6.5, approvedAt: "2026-12-27T00:00:00.000Z" }];
}

describe("a pub's approved price for a drink we list", () => {
  const rows = [listed("Heineken", "unknown"), listed("Erdinger", "bottle"), listed("Smithwicks", "half pint"), listed("Orchard Thieves", "pint", { category: "other" })];

  it.each(rows)("keeps the drink, category and serving of $drinkLabel, and makes no pint of it", (row) => {
    const sent = approved(row);
    const out = withPubSentRows(pub, rows, sent);

    expect(out).toHaveLength(rows.length);
    expect(out[0]).toMatchObject({ drinkLabel: row.drinkLabel, category: row.category, servingSize: row.servingSize, priceGbp: 6.5 });
    expect(currentBaseListedPint(out)).toBeNull();
    expect(pubPint(sent, null, rows)).toBeNull();
  });

  it.each([true, undefined] as const)("replaces one of two amounts on a menu line and keeps the other (menu flag: %s)", (menuOnly) => {
    const columns = [1, 2].map((priceColumn): UkPriceBundleRow => ({
      venueId: "venue-uk-n1", name: "Olde Victoria", category: "beer", priceGbp: 7.5, lane: "site-harvest", standing: "listed",
      sourceUrl: "https://example.test/menu.pdf", publisher: "example.test", observedAt: "2026-12-19T18:37:47.570Z",
      servingSize: "unknown", priceColumn, drinkLabel: "Guinness", basis: null, sampleSize: null, ...(menuOnly ? { menuOnly } : {}),
    }));
    const sent = approved(columns[1]!, columnPriceLabel(2));
    const out = withPubSentRows({ id: "venue-uk-n1", name: "Olde Victoria" }, columns, sent);

    expect(venueDisplayMenuUpdates(out).map(({ priceColumn, priceGbp }) => [priceColumn, priceGbp]).sort()).toEqual([[1, 7.5], [2, 6.5]]);
    expect(currentBaseListedPint(out)).toBeNull();
    expect(pubPint(sent, null, columns)).toBeNull();
  });

  it.each(["Heineken, size not stated", "Smithwicks, half pint", "Shipyard, not stated"])(
    "makes no pint of %s once we no longer list it", (field) => {
      const sent = [{ field, priceGbp: 6.5, approvedAt: "2026-12-27T00:00:00.000Z" }];
      expect(currentBaseListedPint(withPubSentRows(pub, [], sent))).toBeNull();
      expect(pubPint(sent, null, [])).toBeNull();
    });

  it("still sets the pint when the pub reprices a listed pint or adds its own", () => {
    const pint = listed("Guinness", "pint");
    expect(pubPint(approved(pint), null, [pint])).toMatchObject({ name: "Guinness", priceGbp: 6.5 });
    expect(pubPint([{ field: "Beamish, pint", priceGbp: 6, approvedAt: "2026-12-27T00:00:00.000Z" }], null, [])).toMatchObject({ priceGbp: 6 });
  });

  it.each([
    { read: "2026-08-01", pride: 6 }, { read: "", pride: 6 }, { read: "2026-08-01", pride: 5 },
  ])("names the drink that takes over at £$pride and keeps its own reading ($read)", async ({ read, pride }) => {
    const row = (pint_name: string, price_gbp: number) => ({
      pub_name: "Example", address: "1 Example St", latitude: 51.5, longitude: -0.1,
      pint_name, price_gbp, pub_url: "https://londonpintfinder.com/pub/example", scraped_at_values: read,
    }) as VenuePrice;
    const venue = {
      id: "venue-example", name: "Example", address: "1 Example St", latitude: 51.5, longitude: -0.1, kind: "pub", cheapestPrice: 5, cheapestPint: "Guinness",
      prices: [row("Guinness", 5), row("London Pride", pride)],
    } as Venue;
    const sent = [{ field: "Guinness, pint", priceGbp: 7, approvedAt: "2026-12-30T00:00:00.000Z" }];

    const { publishedPrice } = await readPublishedPubPrice(venue, sent);
    expect(publishedPrice.publishedPint).toMatchObject({ pintName: "London Pride", priceGbp: pride, observedOn: read || null });
    // The map save still needs the day of the change, or the old price would win.
    const pint = pubPint(sent, venue, []);
    expect(pint?.at).toBe(Date.parse("2026-12-30T00:00:00.000Z"));
    // The map holds no drink, so it takes only a new price.
    expect(pint?.samePrice).toBe(pride === 5 ? true : undefined);
  });
});
