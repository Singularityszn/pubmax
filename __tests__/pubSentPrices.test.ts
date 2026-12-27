import { describe, expect, it } from "vitest";

import { drinkField } from "@/lib/businessPrices";
import { iePriceRow } from "@/lib/iePriceRow";
import { columnPriceLabel } from "@/lib/menuServingLabel";
import { pintDisplayName } from "@/lib/pubPintRows";
import { pubPint, withPubSentRows } from "@/lib/pubSentPrices.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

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

  it("replaces one of two amounts on a menu line in its own position", () => {
    const columns = [1, 2].map((priceColumn): UkPriceBundleRow => ({ ...listed("Guinness", "unknown"), priceColumn, menuOnly: true }));
    const [, second] = columns;
    const sent = approved(second!, columnPriceLabel(2));
    const out = withPubSentRows(pub, columns, sent);

    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ drinkLabel: "Guinness", priceColumn: 2, menuOnly: true, priceGbp: 6.5 });
    expect(pubPint(sent, null, columns)).toBeNull();
  });

  it("still sets the pint when the pub reprices a listed pint", () => {
    const pint = listed("Guinness", "pint");
    expect(pubPint(approved(pint), null, [pint])).toMatchObject({ name: "Guinness", priceGbp: 6.5 });
  });
});
