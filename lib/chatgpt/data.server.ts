import "server-only";
import { beerPintServing } from "@/lib/beerPintServing";
import { searchComparisonPubs } from "@/lib/comparisonPubs.server";
import { nearby, resolvePubs } from "./places.server";
import { listedMenu } from "./drinks.server";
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
import { NightArchitectError } from "./error";

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

export async function publicPubDetails(id: string, includeHistory: boolean, view: "pints" | "menu" = "pints"): Promise<PublicPub | null> {
  return (await publicPubsById([id], includeHistory, view))[0] ?? null;
}

export async function publicPubsById(ids: string[], includeHistory: boolean, view: "pints" | "menu" = "pints") {
  const found = await resolvePubs(ids);
  const pubs = new Map(found.map((pub) => [pub.id, pub]));
  const reports = view === "pints" && found.length ? await reportedPintEvidence([...pubs.keys()], Date.now()) : null;
  return Promise.all(ids.map((id) => {
    const pub = pubs.get(id);
    return pub ? readPublicPub(pub, includeHistory, view, reports) : null;
  }));
}

async function readPublicPub(
  matched: Venue, includeHistory: boolean, view: "pints" | "menu",
  reports: Awaited<ReturnType<typeof reportedPintEvidence>> | null,
): Promise<PublicPub> {
  const id = matched.id;
  const detail = isNationalBaseVenueId(id) ? null : await lookupVenueDetail(id);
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
  const menu = view === "menu" && updates && bundle.status !== "unavailable"
    ? listedMenu(matched, updates.drink, bundle.rows) : [];
  return {
    id: pub.id, name: pub.name.slice(0, 160),
    area: pub.primaryBorough,
    latitude: pub.latitude, longitude: pub.longitude,
    href: `https://pubmaxxing.com/pubs/${encodeURIComponent(pub.id)}`,
    prices: menu.length ? menu.map(price => ({ ...price, status: "recorded", publisher: null })) : prices.slice(0, 3),
    history,
    priceReads: { bundle: bundle.status, updates: updates === null ? "unavailable" : "ready" },
  };
}

export async function searchPublicPubs(query: string, limit: number): Promise<PublicPub[]> {
  const placed = async (inferPlace: boolean) => {
    try {
      return (await nearby({place:query}, inferPlace)).map(p => p.pub.id);
    } catch (error) {
      if (!(error instanceof NightArchitectError)) throw error;
      return [];
    }
  };
  let ids = await placed(false);
  if (!ids.length) ids = (await searchComparisonPubs(query,limit * 2)).map(p => p.id);
  if (!ids.length) ids = await placed(true);
  const pubs = await publicPubsById(ids.slice(0, limit * 2), false);
  return pubs.filter((pub): pub is PublicPub => pub !== null).slice(0,limit);
}
