import "server-only";
import { beerForPrice } from "@/lib/beers";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { formatPence } from "@/lib/formatGbp";
import {
  comparisonCatalogueServing,
  comparePubOrders,
  currentComparisonPrices,
  type PubComparisonEvidence,
  type PubComparisonVenueInput,
} from "@/lib/pubComparison";
import { comparisonMenus } from "@/lib/pubComparison.server";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { menuAnswer, menuLocation } from "./menuMatching";
import type { MenuSearch } from "./menuDiscovery";
import { spendLimit, splitCost } from "./nightOrder";
import type { AskToolContext } from "./toolContract";
import type { AskCard } from "./types";

type Order = Extract<MenuSearch, { kind: "order" }>;
type Evening = Extract<MenuSearch, { kind: "evening" }>;
type Choice = { total: number; card: AskCard };

function matches(row: PubComparisonEvidence, line: Order["lines"][number]) {
  if (!row.eligible) return false;
  const serving = comparisonCatalogueServing(row)?.toLowerCase().replace(/\s+/g, "");
  if (!serving) return false;
  const requested = line.serving?.replace(/\s+/g, "");
  if (
    requested &&
    !(requested.startsWith("half")
      ? serving.startsWith("half")
      : requested === "pint"
        ? serving === "pint"
        : serving.startsWith(requested) || serving.endsWith(requested))
  )
    return false;
  if (line.soft) return row.category === "soft-drink" && line.soft.test(row.drinkLabel);
  if (line.beer)
    return row.category === "beer" && beerForPrice(row.drinkLabel)?.id === line.beer.id && (requested || serving === "pint");
  return (
    row.category === "alcohol-free" &&
    /\b(?:0\.0|alcohol[ -]free)\b/i.test(row.drinkLabel) &&
    (line.name === "guinness 0.0"
      ? /guinness/i.test(row.drinkLabel)
      : /beer|lager|stout|guinness|peroni|heineken/i.test(row.drinkLabel))
  );
}

function quote(venue: PubComparisonVenueInput, request: Order, limit: number | null): Choice | null {
  const choices = currentComparisonPrices(venue.evidence);
  const order = request.lines.flatMap((line) => {
    const item = choices.find((row) => matches(row, line));
    if (!item) return [];
    return [
      {
        category: item.category,
        drinkLabel: item.drinkLabel,
        serving: comparisonCatalogueServing(item)!,
        quantity: line.quantity,
      },
    ];
  });
  if (order.length !== request.lines.length) return null;
  const result = comparePubOrders({ venueIds: [venue.id], order }, [venue]).venues[0]!;
  const total = result.totalPence;
  if (total === null || (limit !== null && total > limit)) return null;
  const single = order.length === 1 && order[0]!.quantity === 1;
  const lines = result.items.map(
    ({ requested: r, evidence }) =>
      `${r.quantity} × ${r.drinkLabel} (${r.serving}) at ${formatPence(evidence!.pricePence!)}`,
  );
  const note = single
    ? `${order[0]!.drinkLabel} · ${order[0]!.serving}`
    : [`${formatPence(total)} total`, ...lines].join(" · ");
  const first = result.items[0]!.evidence!;
  return {
    total,
    card: {
      key: venue.id,
      venueId: venue.id,
      title: venue.name,
      place: venue.borough,
      price: single ? total / 100 : null,
      note,
      provenance: { kind: "published-menu", label: first.publisher ?? venue.name, url: first.sourceUrl! },
    },
  };
}

export async function orderAnswer(ctx: AskToolContext, request: Order) {
  const { amount, each } = spendLimit(ctx.query);
  if (request.unclear) {
    return menuAnswer("venue_drinks", "I couldn’t match every drink in that order. Try the names and serving sizes from the menu.");
  }
  if (request.lines.length > 10 || request.lines.some((l) => l.quantity < 1 || l.quantity > 12) || each) {
    return menuAnswer("venue_drinks", "List each drink and quantity, with one budget for the whole order.");
  }
  const atPub = ctx.query.match(
    /\bat\s+((?:the )?[a-z][\w’' -]*?)(?=\s+(?:for|under|up to|near|in|on|tonight)\b|[?.!]|$)/i,
  );
  const named = atPub?.[1];
  const place = menuLocation(atPub ? { ...ctx, query: ctx.query.replace(atPub[0], "") } : ctx);
  const [venues, bundle] = await Promise.all([loadConciergeVenues(ctx.cityId), ukPriceBundleReader()]);
  if (bundle.status === "unavailable") return menuAnswer("venue_drinks", "I couldn’t check the menus just now.", [], true);
  const candidates = venues
    .filter(
      (v) =>
        !v.promoted &&
        !isNonPublicVenue(v) &&
        !ctx.excludeVenueIds?.has(v.id) &&
        (!named || v.name.toLowerCase() === named.toLowerCase()) &&
        place.matches(v, v.area, "London"),
    );
  if (named && candidates.length > 1) return menuAnswer("venue_drinks", "More than one pub has that name. Give me the area too.");
  const ids = candidates
    .filter((v) => request.lines.every((line) =>
      !line.soft || bundle.rowsFor(v.id).some((row) => row.category === "soft-drink" && line.soft!.test(row.drinkLabel ?? "")),
    ))
    .map((v) => v.id);
  const scope = named ? `at ${named}` : place.label;
  const menus = await comparisonMenus(ids);
  const cards = menus
    .map((v) => quote(v, request, amount))
    .filter((row) => row !== null)
    .sort((a, b) => a.total - b.total)
    .slice(0, 4)
    .map((r) => r.card);
  return menuAnswer(
    "venue_drinks",
    cards.length
      ? `Listed prices ${scope}. Check the serving sizes below.`
      : `I couldn’t price the full order ${scope} with confirmed serving sizes${amount === null ? "" : " within budget"}.`,
    cards,
  );
}

export async function eveningAnswer(ctx: AskToolContext, search: Evening, meals: Choice[]) {
  const { people, rounds, meal } = search;
  const { amount, each } = spendLimit(ctx.query);
  const place = menuLocation(ctx);
  if (search.unclear || (meal && search.beer)) {
    return menuAnswer("whats_on", "I couldn’t confirm every drink in those rounds. Try one named beer, or ask for a meal with a pint.");
  }
  if (!people || people > 100 || !rounds || rounds > 12) {
    return menuAnswer(
      "whats_on",
      "Give me a group size and number of pint rounds. For a mixed order, name each drink and quantity.",
    );
  }
  const candidates = meals.filter((row) => Number.isFinite(row.total) && /\bpint\b/i.test(row.card.note.split(" · ")[0]!));
  const bundle = await ukPriceBundleReader();
  const ids = meal
    ? [...new Set(candidates.map((r) => r.card.venueId))]
    : (await loadConciergeVenues(ctx.cityId))
        .filter(
          (v) =>
            !v.promoted && !isNonPublicVenue(v) && !ctx.excludeVenueIds?.has(v.id) && place.matches(v, v.area, "London"),
        )
        .filter((v) => bundle.rowsFor(v.id).some((row) => row.category === "beer" && row.standing === "listed"))
        .map((v) => v.id);
  const menus = await comparisonMenus(ids);
  const extra = rounds - (meal ? 1 : 0);
  const quotes: Choice[] = [];
  for (const v of menus) {
    const deal = candidates.filter((r) => r.card.venueId === v.id).sort((a, b) => a.total - b.total)[0];
    if (meal && !deal) continue;
    const pint = extra ? currentComparisonPrices(v.evidence.filter((r) => r.category === "beer" &&
      (!search.beer || beerForPrice(r.drinkLabel)?.id === search.beer.id)))
      .find((r) => comparisonCatalogueServing(r)?.toLowerCase() === "pint") : undefined;
    if (extra && !pint) continue;
    const unit = (deal?.total ?? 0) + extra * (pint?.pricePence ?? 0);
    const total = unit * people;
    if (amount !== null && (each ? unit : total) > amount) continue;
    const detail = extra ? `${extra} × ${pint!.drinkLabel} pint at ${formatPence(pint!.pricePence)} each` : "";
    const note = [splitCost(total, people), detail, deal?.card.note].filter(Boolean).join(" · ");
    quotes.push({
      total,
      card: {
        key: v.id,
        venueId: v.id,
        title: v.name,
        place: v.borough,
        price: null,
        note,
        provenance: deal?.card.provenance ?? { kind: "published-menu", label: v.name, url: pint!.sourceUrl! },
      },
    });
  }
  const cards = quotes
    .sort((a, b) => a.total - b.total)
    .slice(0, 4)
    .map((r) => r.card);
  const included = meal ? "The meal deal covers the first pint." : "Drinks only.";
  return menuAnswer(
    "whats_on",
    cards.length
      ? `${rounds} ${rounds === 1 ? "round" : "rounds"} ${place.label}, one pint each per round. ${included} Travel and entry aren’t included.`
      : `I couldn’t confirm the full cost ${place.label} within those limits.`,
    cards,
  );
}
