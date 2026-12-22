import { useEffect, useState } from "react";
import { loadedListedDrinkCoverage } from "@/lib/listedMapDrinkCoverage";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import type { CoffeePilotStatus } from "@/lib/coffeePilot";
import { mapDrinkPickOption, type MapDrinkPick } from "@/lib/drinkLanes";
import type { DrinkCoverageCount } from "@/lib/drinkCoverage";

export type MapDrinkCoverage = DrinkCoverageCount & {
  /** Loaded pubs whose pin is grey under this drink. */
  greyPubIds?: readonly string[];
  coffeePilot?: { count: number; status: CoffeePilotStatus };
};

/** What a grey-pinned pub may still list. Pins compare one serving; a menu lists more. */
const MENU_NOUN: Partial<Record<MapDrinkPick, string>> = { coffee: "other coffee drinks", "alcohol-free": "other alcohol-free drinks" };

export default function DrinkCoverage({ category, coverage }: {
  category: MapDrinkPick;
  coverage: MapDrinkCoverage;
}) {
  const [listingRead, setListingRead] = useState<{ rows: unknown; status: "loading" | "ready" | "failed" }>({ rows: null, status: "loading" });
  const menuNoun = MENU_NOUN[category];
  const hasGreyPubIds = coverage.greyPubIds !== undefined;
  useEffect(() => {
    if (!menuNoun || !hasGreyPubIds) return;
    const controller = new AbortController();
    void loadSurfaceJson<unknown>("/data/uk_prices/listed_coverage.json", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      freshForMs: 5 * 60_000,
      validate: (rows) => { loadedListedDrinkCoverage(rows, [], "coffee"); return true; },
    }, (rows) => { setListingRead({ rows, status: "ready" }); }).then((status) => {
      if (status === "failed" && !controller.signal.aborted) setListingRead({ rows: null, status: "failed" });
    });
    return () => controller.abort();
  }, [menuNoun, hasGreyPubIds]);
  const listed = listingRead.status === "ready" ? loadedListedDrinkCoverage(listingRead.rows, coverage.greyPubIds ?? [], category) : null;
  const coffeePilot = coverage.coffeePilot;
  const noun = category === "beer" ? "pint" : mapDrinkPickOption(category).noun;
  const pending = coverage.status === "idle" || coverage.status === "loading";
  return (
    <div className="drinkLanePickerNote" aria-label="Price coverage" role="status">
      {coverage.status === "degraded" ? <p>We could not read the {noun} prices just now.</p> : pending ? <p>Loading…</p> : <>
        <p><strong>{coverage.count.toLocaleString("en-GB")} of {coverage.total.toLocaleString("en-GB")} loaded pubs</strong> have coloured {noun} pins.</p>
        {coverage.status === "partial" ? <p>Some prices are still missing from this count.</p> : null}
      </>}
      {menuNoun && coverage.greyPubIds && !pending && coverage.status !== "degraded" ? (listed
        ? listed.count > 0 ? <p>{`${listed.count.toLocaleString("en-GB")} more loaded ${listed.count === 1 ? "pub lists" : "pubs list"} ${menuNoun}. Open a pub to see its menu.`}</p> : null
        : <p>{listingRead.status === "failed" ? "Listed menu coverage could not be read." : "Loading…"}</p>) : null}
      <p>This counts the pubs loaded so far, not every pub in the city.</p>
      {coffeePilot ? <p>{coffeePilot.status === "ready"
        ? `The Shoreditch coffee list also has ${coffeePilot.count} cafés with prices.`
        : coffeePilot.status === "failed" ? "The Shoreditch café prices could not be read."
          : "Loading…"}</p> : null}
    </div>
  );
}
