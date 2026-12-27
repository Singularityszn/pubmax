import { describe, expect, it } from "vitest";

import { drinkField } from "@/lib/businessPrices";
import { iePriceRow } from "@/lib/iePriceRow";
import { columnPriceLabel } from "@/lib/menuServingLabel";
import { pintDisplayName } from "@/lib/pubPintRows";
import { pubPint, withPubSentRows } from "@/lib/pubSentPrices.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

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
});
