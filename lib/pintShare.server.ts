import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { poundFigureFor } from "@/lib/formatGbp";
import { searchPubPages } from "@/lib/searchPubPages.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
import { isVenueDetailId, lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { readVenuePintDisplay, readVenuePintDisplays, slimBasePub, type VenuePintDisplay } from "@/lib/venuePintDisplay.server";

export type PintCard = {
  /** The pub, when the id names one. */
  venue: { id: string; name: string; area: string } | null;
  /** The pint price that the map and the pub page show. Null for an estimate or no price. */
  priceGbp: number | null;
};

const NOTHING: PintCard = { venue: null, priceGbp: null };

/** Never throws: an unknown id, a retired pub and a failed read all answer nothing. */
export async function readPintCard(venueId: string): Promise<PintCard> {
  const id = venueId.trim();
  try {
    if (isNationalBaseVenueId(id)) return await readBasePintCard(id);
    if (!id || !isVenueDetailId(id)) return NOTHING;
    const read = await lookupVenueDetail(id);
    if (read.status !== "found") return NOTHING;
    const { venue } = read;
    const priceGbp = await shownPint(venue.id).catch(() => null);
    return { venue: { id: venue.id, name: venue.name, area: venueAreaLabel(venue) }, priceGbp };
  } catch {
    return NOTHING;
  }
}

/** A pub of the UK layer. Its record names no town, so the town comes from its search page. */
async function readBasePintCard(id: string): Promise<PintCard> {
  const alias = await lookupCanonicalVenueId(id);
  if (alias.status === "unavailable") return NOTHING;
  if (!isNationalBaseVenueId(alias.venueId)) return readPintCard(alias.venueId);
  const read = await lookupUkBasePub(alias.venueId);
  if (read.status !== "ready") return NOTHING;
  const { pub } = read;
  if (pub.curatedVenueId) return readPintCard(pub.curatedVenueId);
  const [pints, pages] = await Promise.all([
    readVenuePintDisplays([slimBasePub(pub)]).catch(() => null),
    searchPubPages().catch(() => null),
  ]);
  const page = pages?.get(pub.id);
  return {
    venue: { id: pub.id, name: pub.name, area: page?.borough ?? page?.town ?? "" },
    // The card stamps pounds. An Irish pub's euro figure stays off it.
    priceGbp: poundFigureFor(pub.id, listedPrice(pints?.get(pub.id) ?? null)),
  };
}

async function shownPint(venueId: string): Promise<number | null> {
  return listedPrice(await readVenuePintDisplay(venueId));
}

function listedPrice(shown: VenuePintDisplay | null): number | null {
  return shown && !shown.estimated ? shown.priceGbp : null;
}
