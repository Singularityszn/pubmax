import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { menuBasketItems } from "@/lib/menuBasket";

it("keeps both Ardee stouts at €6 and the later Beamish report on the pin", async () => {
  const pub = "venue-ie-n9510761821";
  const { rows } = await iePriceBundleRowsFor(pub);
  const menu = basePubMenu(pub, rows);
  expect(menu.filter(drink => drink.name === "Guinness")).toMatchObject([{
    priceGbp: 6, servingSize: "Pint", provenance: { observedAt: "2026-05-09", source: "guinndex.ai" },
  }]);
  expect(menu.filter(drink => drink.name === "Beamish")).toMatchObject([{
    priceGbp: 6, provenance: { observedAt: "2026-05-29" },
  }]);
  expect(currentBaseListedPint(rows)).toMatchObject({ priceGbp: 6, observedAt: "2026-05-29" });
  const stouts = menu.filter(drink => drink.name === "Guinness" || drink.name === "Beamish");
  expect(new Set(menuBasketItems(pub, [], stouts).map(item => item.id)).size).toBe(2);
});

it("lists each recovered Irish pint once with its own source, amount and reported day", async () => {
  const reports = readFileSync("data/ie_prices/batches/2026-12-31-irish-archive-pints.jsonl", "utf8")
    .trim().split("\n").map(line => JSON.parse(line) as {
      venueId: string; sourceUrl: string; priceEur: number; observedAt: string; readAt: string;
    });
  expect(reports).toHaveLength(34);
  expect(new Set(reports.map(row => row.sourceUrl)).size).toBe(34);
  expect(new Set(reports.map(row => row.venueId)).size).toBe(34);
  for (const report of reports) {
    const { rows } = await iePriceBundleRowsFor(report.venueId);
    expect(report.observedAt).not.toBe(report.readAt.slice(0, 10));
    expect(rows.filter(row => row.sourceUrl === report.sourceUrl)).toHaveLength(1);
    const menu = basePubMenu(report.venueId, rows);
    expect(menu.filter(item => item.name === "Guinness")).toMatchObject([{
      priceGbp: report.priceEur, servingSize: "Pint",
      provenance: {
        source: "guinndex.ai", sourceUrl: report.sourceUrl, observedAt: report.observedAt,
        licence: "Third-party price report",
      },
    }]);
    if (report.venueId === "venue-ie-n9510761821") continue;
    expect(currentBaseListedPint(rows)).toMatchObject({
      priceGbp: report.priceEur, observedAt: report.observedAt,
      sourceUrl: report.sourceUrl, provenance: "third-party-reported",
    });
  }
});
