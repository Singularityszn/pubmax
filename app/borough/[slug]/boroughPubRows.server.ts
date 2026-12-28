import "server-only";

import { guidePintShare, GUIDE_SHARE_LIMIT } from "@/lib/guidePintShare";
import { displayDrinkName } from "@/components/listing/displayCase";
import { getListedBuilding } from "@/lib/heritageListings";
import { mapSearchPostcode } from "@/lib/mapSearchIndex";
import { venueDetailAddress } from "@/lib/venueDetailIndex";
import { selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { beerPintServing } from "@/lib/beerPintServing";
import { priceBand, priceBandAreaForVenue, type PriceBand } from "@/lib/priceBand";
import { venuePriceEvidence, type VenuePriceEvidence } from "@/lib/venuePriceEvidence";
import { venueBundlePrices, venuePriceLane, venueSourcedPrice } from "@/lib/venuePriceLane";
import { formatPrice, type Venue } from "@/lib/venues";

export type BoroughPubListRow = {
  share?: ReturnType<typeof guidePintShare>;
  id: string;
  name: string;
  pintLabel: string | null;
  price: { label: string; variant: "baseline" | "current"; band: PriceBand | null } | null;
  evidence: Pick<VenuePriceEvidence, "drinkLabel" | "servingSize" | "publisher" | "sourceKind" | "observedOn"> | null;
};

export async function boroughDirectoryEntry(pub: Venue) {
  const address = (await venueDetailAddress(pub.id))?.trim() || pub.address?.trim();
  const listing = address && mapSearchPostcode(address) ? null : await getListedBuilding(pub.id);
  return { id: pub.id, name: pub.name, address, grade: listing?.grade };
}

export function boroughPubRowData(pub: Venue, index?: number): BoroughPubListRow {
  // Only an absent lane means "No price". This bundled read has no Pint Drops.
  const lane = venuePriceLane(
    pub,
    pub.latestContributorPrice,
    venueSourcedPrice(pub),
    venueBundlePrices(pub),
  );
  const figure = lane === null ? null : lane.lane === "contributor"
    ? lane.contributorPrice
    : lane.lane === "listed"
      ? lane.listed.priceGbp
      : lane.lane === "provisional"
        ? lane.provisionalPrice
        : lane.lane === "estimate"
          ? lane.estimate.priceGbp
          : pub.cheapestPrice;
  const serving = selectedComparableVenuePint(pub, null, true) ?? pub;
  const listedServing = lane?.lane === "listed" && (lane.listed.servingSize != null || lane.listed.drinkLabel != null)
    ? lane.listed : null;
  const pintServing = listedServing
    ? beerPintServing("beer", listedServing.servingSize, listedServing.drinkLabel, true)
    : isComparablePintServing({
      measure: "measure" in serving ? serving.measure : undefined,
      cheapestPint: "cheapestPint" in serving ? serving.cheapestPint : undefined,
    });
  const band = lane?.lane === "anchor" || !pintServing
    ? null : priceBand(figure, priceBandAreaForVenue(pub.id));
  const evidence = typeof figure === "number" ? venuePriceEvidence(pub, figure, true) : null;
  const listed = lane?.lane === "listed" || lane?.lane === "sourced" ||
    (lane?.lane === "baseline" && (pub.bundlePint || lane.standing === "listed" || lane.listedIndex));
  return {
    id: pub.id,
    name: pub.name,
    share: index !== undefined && index < GUIDE_SHARE_LIMIT && pintServing && listed
      ? guidePintShare(pub, evidence) : undefined,
    pintLabel: !evidence && pub.cheapestPint ? displayDrinkName(pub.cheapestPint) : null,
    price: lane === null ? null : {
      label: formatPrice(figure),
      variant: lane.lane === "baseline" ? "baseline" : "current",
      band,
    },
    evidence: evidence ? {
      drinkLabel: evidence.drinkLabel,
      servingSize: evidence.servingSize,
      publisher: evidence.publisher,
      sourceKind: evidence.sourceKind,
      observedOn: evidence.observedOn,
    } : null,
  };
}
