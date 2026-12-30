import "server-only";
import { beerPintServing } from "@/lib/beerPintServing";
import { searchComparisonPubs } from "@/lib/comparisonPubs.server";
import { londonBoroughAt } from "@/lib/londonBasePubs.server";
import { enabledCityContainingPoint } from "@/lib/cities";
import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { locate, londonMenus, nearby, nearbyFrom, resolvePubs } from "./places.server";
import { byName, drinkConstraint, drinkSearchTerms, drinkSubject, identity, listedMenu, namedMenuPrices, searchOffers } from "./drinks.server";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { reportedPintEvidence } from "@/lib/reportedPintEvidence.server";
import type { Venue } from "@/lib/venues";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { bundlePricesForCategory } from "@/lib/ukPriceBundle";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { retrieveHeritageWithStatus } from "@/lib/heritage";
import { sanitizeHeritageFacts } from "@/lib/heritageFacts";
import type { PublicPub } from "./server";
import { listingId, menuUnavailable } from "./listing.server";
import { PRICE_EXAMPLE_LIMIT } from "./priceExamples";
import { NightArchitectError } from "./error";

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

type PubView = "pints" | "menu" | "listed-menu" | Parameters<typeof namedMenuPrices>[1];

export async function namedBranches(name: string, place: string, origin: Awaited<ReturnType<typeof locate>>,
  found: Awaited<ReturnType<typeof searchComparisonPubs>> = []) {
  const candidates = (origin.borough || origin.city?.id === "london"
    ? await londonMenus(origin, true) : await nearbyFrom(origin)).map(p => p.pub);
  if (origin.city?.id === "london") {
    candidates.unshift(...(await nearbyFrom(origin)).map(p => p.pub));
  }
  const local = byName(name, candidates);
  if (local.length) return [...new Map(local.map(pub => [pub.id, pub])).values()];

  // Keep hits from the full address query. A national name search can truncate
  // common names before it reaches the right branch.
  const namesakes = await searchComparisonPubs(name.replace(/^the /i, ""), 10);
  const ids = new Set(byName(name, [...found, ...namesakes]).map(pub => pub.id));
  if (!ids.size) return null;
  const city = enabledCityContainingPoint(origin.lat, origin.lng);
  if (!city) return [];
  const district = normaliseUkPlaceQuery(place.replace(/,\s*(?:UK|United Kingdom)$/i, "").replace(/,\s*(?:Greater )?London$/i, ""));
  return (await resolvePubs([...ids])).filter(pub => {
    if (origin.borough) return londonBoroughAt(pub.latitude, pub.longitude) === origin.borough;
    if (enabledCityContainingPoint(pub.latitude, pub.longitude)?.id !== city.id) return false;
    if (origin.city) return true;
    // A district can extend beyond its station catchment.
    const localities = [pub.locality ?? "", ...pub.address.split(",").slice(1, -1)];
    return localities.some(value => {
      const area = normaliseUkPlaceQuery(value);
      return area === district || area.startsWith(district + " ");
    });
  });
}

export async function searchMcpPubs(query: string, limit: number) {
  const found = await searchComparisonPubs(query, limit);
  const { comparison, maxPriceGbp, exactPrice } = drinkSearchTerms(query);
  const text = comparison.replace(/, ?(?:UK|United Kingdom)$/i, "");
  const branch = /^(.+)(?: in |, ?)([^,]+, ?(?:Greater )?London)$/i.exec(text)
    ?? /^(.+)(?: in |, ?)(.+)$/i.exec(text);
  if (!branch || byName(text, found).length) return { found };
  // A pub's name can contain the whole location, as in "The Salisbury in Salisbury".
  let origin;
  try {
    origin = await locate({ place: branch[2] }, false);
  } catch (error) {
    if (!(error instanceof NightArchitectError)) throw error;
    return { found };
  }
  // "Howl at The Moon" is a venue. Only split a question from a pub after checking the full name.
  const whole = await namedBranches(branch[1]!, branch[2]!, origin, found);
  const item = whole ? null : /^(.+?) at (.+)$/i.exec(branch[1]!);
  const branches = whole ?? (item ? await namedBranches(item[2]!, branch[2]!, origin, found) : null);
  if (!branches) return { found };
  const matches = branches.slice(0, limit);
  const drink = item ? drinkSubject(item[1]!).replace(/^(?:menu|prices?)$/i, "") : "";
  const view: PubView = drink ? { drink, maxPriceGbp, exactPrice } : item ? "menu" : "pints";
  if (drink || maxPriceGbp !== undefined) {
    if (!drink) return { found: [], qualified: true };
    const cards = await publicPubsById(matches.map(pub => pub.id), false, view);
    const venues = cards.filter((pub): pub is PublicPub => !!pub &&
      (pub.prices.length > 0 || (maxPriceGbp === undefined && menuUnavailable(pub))));
    if (!venues.length && maxPriceGbp === undefined && !drinkConstraint(drink, query)) {
      // A question about the pub still merits its link. Keep the empty price selection.
      return { found: matches, venues: cards.filter((pub): pub is PublicPub => !!pub), qualified: true };
    }
    return { found: venues, venues, qualified: true };
  }
  return { found: matches, view, qualified: true };
}

export async function publicPubDetails(id: string, includeHistory: boolean, request: PubView = "pints"): Promise<PublicPub | null> {
  return (await publicPubsById([id], includeHistory, request))[0] ?? null;
}

export async function publicPubsById(ids: string[], includeHistory: boolean, request: PubView = "pints") {
  const found = await resolvePubs(ids);
  const pubs = new Map(found.map((pub) => [pub.id, pub]));
  const reports = request === "pints" && found.length ? await reportedPintEvidence([...pubs.keys()], Date.now()) : null;
  return Promise.all(ids.map((id) => {
    const pub = pubs.get(id);
    return pub ? readPublicPub(pub, includeHistory, request, reports) : null;
  }));
}

async function readPublicPub(
  matched: Venue, includeHistory: boolean, request: PubView,
  reports: Awaited<ReturnType<typeof reportedPintEvidence>> | null,
): Promise<PublicPub> {
  const id = matched.id;
  // Named searches use the resolved branch and its menu. Pub details can be unavailable independently.
  const detail = typeof request === "object" || isNationalBaseVenueId(id) ? null : await lookupVenueDetail(id);
  if (detail?.status === "unavailable") throw new NightArchitectError("Pub records could not be read. Try again shortly.", true);
  const pub = detail?.status === "found" ? detail.venue : matched;
  const [bundle, updates] = await Promise.all([
    ukPriceBundleRowsFor(id),
    venuePriceUpdatesFor(venueMenuLookupKeys(pub)),
  ]);
  const prices: PublicPub["prices"] = venueMenuForInspector(pub, updates?.drink ?? [])
    .filter((drink) => beerPintServing(drink.category, drink.servingSize, drink.name)
      && !isDemoDrinkProvenance(drink.provenance) && Number.isFinite(drink.priceGbp) && drink.priceGbp > 0)
    .map((drink) => ({
      drink: drink.name.slice(0, 160), measure: drink.servingSize ?? null, priceGbp: drink.priceGbp,
      observedAt: drink.provenance.observedAt ?? null, status: "recorded",
      publisher: drink.provenance.source === "app-dataset" ? null
        : { label: drink.provenance.source.slice(0, 160), url: httpsUrl(drink.provenance.sourceUrl) },
    }));
  const { estimate } = bundlePricesForCategory(bundle.rows, "beer");
  const listed = currentBaseListedPint(bundle.rows);
  if (listed && !prices.some((price) => price.drink === (listed.drinkLabel || "Pint").slice(0, 160)
    && price.priceGbp === listed.priceGbp && price.observedAt === listed.observedAt
    && price.publisher?.url === httpsUrl(listed.sourceUrl))) {
    prices.push({
      drink: (listed.drinkLabel || "Pint").slice(0, 160), measure: listed.servingSize ?? null, priceGbp: listed.priceGbp,
      observedAt: listed.observedAt, status: "recorded",
      publisher: { label: (listed.publisher || "Published menu").slice(0, 160), url: httpsUrl(listed.sourceUrl) },
    });
  }
  if (!prices.length && estimate) prices.push({
    drink: "Pint", priceGbp: estimate.priceGbp, observedAt: null, computedAt: estimate.computedAt,
    status: "estimate", publisher: null,
    basis: estimate.basis.startsWith("regional_baseline:") ? "Typical prices in the region" : "Modelled from available price records",
  });
  prices.sort((left, right) => (Date.parse(right.observedAt ?? "") || 0) - (Date.parse(left.observedAt ?? "") || 0)
    || left.priceGbp - right.priceGbp);
  const report = reports?.(pub);
  if (report?.pence && report.source) {
    prices.unshift({
      drink: "Pint", category: "beer", measure: "pint", priceGbp: report.pence / 100,
      observedAt: report.source.observedAt, status: "recorded",
      publisher: { label: report.source.label, url: report.source.url },
    });
  }
  let history: PublicPub["history"] = [];
  if (includeHistory) {
    try {
      const read = await retrieveHeritageWithStatus({ venueId: id, venueName: pub.name });
      history = sanitizeHeritageFacts(read.facts).flatMap((fact) => {
        const sourceRef = httpsUrl(fact.sourceRef);
        return sourceRef ? [{ fact: fact.fact.slice(0, 1000), sourceRef, ...(fact.observedAt ? { observedAt: fact.observedAt } : {}) }] : [];
      }).slice(0, 6);
    } catch { /* An unavailable story must retain the pub and its price evidence. */ }
  }
  const filtered = typeof request === "object";
  const view = filtered ? "menu" : request;
  const readable = updates !== null && bundle.status !== "unavailable";
  const menu = view !== "pints" && readable ? listedMenu(matched, updates.drink, bundle.rows) : [];
  const menuPrices = filtered ? namedMenuPrices(menu, request).slice(0, PRICE_EXAMPLE_LIMIT) : menu;
  const showPints = view === "pints" || (request === "menu" && !menuPrices.length);
  return {
    id: pub.id, name: pub.name.slice(0, 160),
    area: isNationalBaseVenueId(id)
      ? londonBoroughAt(pub.latitude, pub.longitude) ?? pub.primaryBorough : pub.primaryBorough,
    latitude: pub.latitude, longitude: pub.longitude,
    href: `https://pubmaxxing.com/pubs/${encodeURIComponent(pub.id)}`,
    prices: showPints ? prices.slice(0, PRICE_EXAMPLE_LIMIT) : menuPrices.map(price => ({
      ...price, ...(filtered && { listingId: listingId(pub.id, price) }), status: "recorded", publisher: null,
    })),
    history,
    priceReads: { bundle: bundle.status, updates: updates === null ? "unavailable" : "ready" },
  };
}

// An empty price search is a real answer. Only an ordinary venue query may fall back to nearby pubs.
export async function searchDrinkPrices(query: string, limit: number) {
  const result = await searchOffers(query, limit);
  if (!result) return null;
  const { pubs } = result;
  const venues = await resolvePubs([...new Set(pubs.map(row => row.id))]);
  // Keep the ranking order and each selected group. A pub can win more than one group.
  return pubs.flatMap(row => {
    const { id, borough, drink, category, priceGbp, measure, observedAt, listingId, evidence, mapUrl } = row;
    const pub = venues.find(venue => venue.id === id);
    const price = { drink, category, priceGbp, measure, observedAt, listingId, evidence, mapUrl };
    return pub ? [{ pub, area: borough, price }] : [];
  });
}

export async function searchPublicPubs(query: string, limit: number): Promise<PublicPub[]> {
  const priced = await searchDrinkPrices(query, limit);
  if (priced) {
    const cards = new Map<string, PublicPub>();
    for (const { pub, area, price } of priced) {
      const card: PublicPub = cards.get(pub.id) ?? {
        id: pub.id, name: pub.name, area, latitude: pub.latitude, longitude: pub.longitude,
        href: identity(pub).url, prices: [], priceScope: "comparison", history: [],
      };
      card.prices.push({ ...price, status: "recorded", publisher: null });
      cards.set(pub.id, card);
    }
    return [...cards.values()];
  }
  const placed = async (inferPlace: boolean) => {
    try {
      return (await nearby({place:query}, inferPlace)).map(p => p.pub.id);
    } catch (error) {
      if (!(error instanceof NightArchitectError)) throw error;
      return [];
    }
  };
  let ids = await placed(false);
  let view: PubView = "pints";
  if (!ids.length) {
    const search = await searchMcpPubs(query, limit * 2);
    if (search.venues) return search.venues.slice(0, limit);
    if (search.qualified && !search.found.length) return [];
    ids = search.found.map(p => p.id);
    view = search.view ?? "pints";
  }
  if (!ids.length) ids = await placed(true);
  const pubs = await publicPubsById(ids.slice(0, limit * 2), false, view);
  return pubs.filter((pub): pub is PublicPub => pub !== null).slice(0,limit);
}
