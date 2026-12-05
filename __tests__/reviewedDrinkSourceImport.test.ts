import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import receipt from "@/data/enrichment/firecrawl/london/eagle-drinks-reviewed-20261013.json";
import greeneKing from "@/data/uk_prices/greene_king_reviewed_20261201.json";
import { OFFICIAL_SITE_SOURCE_LICENCE } from "@/scripts/lib/tavilyPubEnrichment.mjs";

const NOW = Date.parse("2026-10-13T12:00:00.000Z");

type UpdateRow = { venueKey: string; drinkName: string; category?: string; itemId?: unknown; observedAt?: string; source?: { url?: string; licence?: string } };

/** A row a later nightly London pass appended, read after this snapshot. */
const laterNight = (row: UpdateRow) => Date.parse(row.observedAt ?? "") > NOW;

describe("reviewed Eagle source import", () => {
  it("publishes exactly the reviewed atoms", () => {
    const latest = JSON.parse(readFileSync("public/data/drink_price_updates/latest.json", "utf8"));
    const newRows = latest.updates.filter((row: UpdateRow) => row.venueKey === receipt.venueKey);
    const later = latest.updates.filter(laterNight);
    const snapshot = latest.updates.filter((row: UpdateRow) => !laterNight(row));

    expect(latest.updates.slice(0, snapshot.length)).toEqual(snapshot);
    const nightly = later.filter((row: UpdateRow) => !greeneKing.pages.some((page) =>
      page.observedAt === row.observedAt && page.sourceUrl === row.source?.url && page.items.some((item) => item.name === row.drinkName)));
    expect(nightly.every((row: UpdateRow) => row.source?.licence === OFFICIAL_SITE_SOURCE_LICENCE)).toBe(true);
    expect(newRows).toHaveLength(22);
    expect(new Set(newRows.map((row: { itemId: string }) => row.itemId)).size).toBe(22);
    expect(newRows.map(({ itemId, ...row }: { itemId: string }) => {
      expect(itemId).toMatch(/^drink-item-[0-9a-f]{16}$/);
      return row;
    })).toEqual(receipt.updates);
    expect(newRows.filter((row: { category: string }) => row.category === "alcohol-free")).toHaveLength(12);
    expect(newRows.filter((row: { servingSize?: string }) => row.servingSize !== undefined)).toHaveLength(4);
    expect(newRows.every((row: Record<string, unknown>) => !("abv" in row) && !("caloriesKcal" in row))).toBe(true);
    if (later.length === 0) expect(latest.generatedAt).toBe(receipt.observedAt);
    else expect(Date.parse(latest.generatedAt)).toBeGreaterThan(NOW);
    expect(latest.reviewedImports[0].sourcePdfSha256).toBe(receipt.sourcePdfSha256);
  });
});
