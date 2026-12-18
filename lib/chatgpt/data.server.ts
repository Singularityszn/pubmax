import "server-only";
import { beerPintServing } from "@/lib/beerPintServing";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { bundlePricesForCategory } from "@/lib/ukPriceBundle";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { retrieveHeritageWithStatus } from "@/lib/heritage";
import { nightAreaForMapQuery } from "@/lib/nightAreas";
import { haversineKm } from "@/lib/haversine";
import { sanitizeHeritageFacts } from "@/lib/heritageFacts";
import { NightArchitectError, type PublicPub } from "@/lib/chatgpt/server";

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

export async function publicPubDetails(id: string, includeHistory: boolean): Promise<PublicPub | null> {
  const index = await loadConciergeVenues("london");
  if (!index.length) throw new NightArchitectError("Pub records could not be read. Try again shortly.", true);
  if (!index.some((pub) => pub.id === id)) return null;
  const detail = await lookupVenueDetail(id);
  if (detail.status === "unavailable") throw new NightArchitectError("Pub records could not be read. Try again shortly.", true);
  if (detail.status !== "found") return null;
  const pub = detail.venue;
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
  return {
    id: pub.id, name: pub.name.slice(0, 160), area: pub.primaryBorough,
    latitude: pub.latitude, longitude: pub.longitude,
    href: `https://pubmaxxing.com/pubs/${encodeURIComponent(pub.id)}`,
    prices: prices.slice(0, 3), history,
    priceReads: { bundle: bundle.status, updates: updates === null ? "unavailable" : "ready" },
  };
}

export async function searchPublicPubs(query: string, limit: number): Promise<PublicPub[]> {
  const index = await loadConciergeVenues("london");
  if (!index.length) throw new NightArchitectError("Pub records could not be read. Try again shortly.", true);
  const normalized = query.trim().toLocaleLowerCase("en-GB");
  const district = nightAreaForMapQuery("london", query);
  const candidates = index.filter((pub) => pub.name.toLocaleLowerCase("en-GB").includes(normalized)
    || pub.area.toLocaleLowerCase("en-GB").includes(normalized)
    || (district && haversineKm([pub.lng, pub.lat], [district.centre.lng, district.centre.lat]) <= district.radiusKm))
    .sort((left, right) => district
      ? haversineKm([left.lng, left.lat], [district.centre.lng, district.centre.lat]) - haversineKm([right.lng, right.lat], [district.centre.lng, district.centre.lat])
      : left.name.localeCompare(right.name, "en-GB"));
  // Inspect a bounded extra set so a retired record does not consume a result slot.
  const pubs = await Promise.all(candidates.slice(0, limit * 2).map((pub) => publicPubDetails(pub.id, false)));
  return pubs.filter((pub): pub is PublicPub => pub !== null).slice(0, limit);
}
