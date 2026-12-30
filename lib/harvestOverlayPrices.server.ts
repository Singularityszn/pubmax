import "server-only";

import { heldPubPrices, withPubSentRows, type SentPrice } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { selectIrishMenuRows } from "@/lib/iePriceRow";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isIrelandBaseId, isUkBaseId } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import { BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu, drinkFromPriceUpdate, withEarlierCanScores } from "@/lib/drinkPriceUpdates";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { newestMenuBeerPrices } from "@/lib/newestBeerPrice";

/** The rows we list for a pub: a map pin's own, and those of the venue and reviewed menu it is joined to. */
export async function listedPubRows(venueId: string) {
  const isIreland = isIrelandBaseId(venueId);
  const [source, lookup] = await Promise.all([
    isIreland ? iePriceBundleReader() : ukPriceBundleReader(),
    isUkBaseId(venueId) ? lookupUkBasePub(venueId) : null,
  ]);
  const direct = source.rowsFor(venueId);
  const pub = lookup?.status === "ready" ? lookup.pub : null;
  const rows = pub
    ? ukBasePriceRows({ ...pub, sourceName: pub.unnamed ? "" : pub.sourceName ?? pub.name }, source.rowsFor)
    : direct;
  return { status: lookup?.status === "unavailable" ? "unavailable" as const : source.status, direct, rows, pub };
}

export async function readHarvestOverlayPrices(venueId: string, approved?: readonly SentPrice[]) {
  const isBase = isUkBaseId(venueId);
  const { status, direct, rows: listed, pub } = await listedPubRows(venueId);
  const rows = pub ? withPubSentRows(pub, listed, approved ?? await heldPubPrices(venueId)) : listed;
  const listedPrice = isBase
    ? currentBaseListedPint(rows)
    : runtimeBundlePricesForCategory(direct, BUNDLE_DEFAULT_CATEGORY).listed;
  const drinkMenu = isBase ? basePubMenu(venueId, rows) : [];
  // The selected price can be valid even when its publisher has no displayable menu.
  const sheetPrice = listedPrice?.assumedPint ? { ...listedPrice, servingSize: "Pint (assumed)" } : listedPrice;
  return {
    listedPriceStatus: status,
    ...(sheetPrice ? { listedPrice: sheetPrice } : {}),
    ...(drinkMenu.length ? { drinkMenu } : {}),
  };
}

// A second selection could discard the evidence that two beers were sold together.
export function menuFromSelectedRows(venueId: string, selected: readonly UkPriceBundleRow[], now = Date.now()) {
  const updates = venueDisplayMenuUpdates(selected, now);
  const menu = applyDrinkPriceUpdatesToMenu(venueId, [], updates, updates.map((update) => update.venueKey));
  return withEarlierCanScores(venueId, newestMenuBeerPrices(menu, now));
}

export function basePubMenu(venueId: string, rows: readonly UkPriceBundleRow[]) {
  const now = Date.now();
  const { selected, earlier } = selectIrishMenuRows(rows, now);
  const menu = menuFromSelectedRows(venueId, selected, now);
  if (!earlier.size && !selected.some((row) => row.pintRatingCopies?.length)) return menu;

  // Do not pool votes. A visitor can still read a published score under its
  // old name. Only the selected drink has a price and accepts a new vote.
  const visible = new Set(menu.map((drink) => drink.id));
  const servings = new Map(menu.map((drink) => [drinkMenuKey(drink), drink]));
  for (const winner of selected) {
    const alternatives = earlier.get(winner) ?? [];
    if (!alternatives.length && !winner.pintRatingCopies?.length) continue;
    const [current] = venueDisplayMenuUpdates([winner], now);
    if (!current || current.venueKey !== venueId) continue;
    const drink = servings.get(drinkMenuKey(drinkFromPriceUpdate(current)));
    if (!drink) continue;
    const refs = new Map<string, { id: string; name: string }>();
    for (const row of [winner, ...alternatives]) {
      for (const ref of row.pintRatingCopies ?? []) {
        if (!visible.has(ref.id) && row.venueId === venueId) refs.set(ref.id, ref);
      }
    }
    for (const update of venueDisplayMenuUpdates(alternatives, now)) {
      const { id, name } = drinkFromPriceUpdate(update);
      if (!visible.has(id) && update.venueKey === venueId) refs.set(id, { id, name });
    }
    if (refs.size) drink.previousRatings = Array.from(refs.values());
  }
  return menu;
}
