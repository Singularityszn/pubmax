import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { poundFigureFor } from "@/lib/formatGbp";
import { searchPubPages } from "@/lib/searchPubPages.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
import { isVenueDetailId, lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueAreaLabel } from "@/lib/venueDisplay";
import {
  readVenuePintDisplay, readVenuePintDisplays, slimBasePub, type PintDisplayOptions, type VenuePintDisplay,
} from "@/lib/venuePintDisplay.server";

export type PintCard = {
  /** The pub, when the id names one. */
  venue: { id: string; name: string; area: string } | null;
  /** The pint price that the map and the pub page show. Null for an estimate or no price. */
  priceGbp: number | null;
  /** A read failed, so the card can lack the pub, its town or its price. The next request must read again. */
  failed: boolean;
};

const NOTHING: PintCard = { venue: null, priceGbp: null, failed: false };
const UNREAD: PintCard = { ...NOTHING, failed: true };

/** Never throws: an unknown id and a retired pub answer nothing, and `failed` reports a failed read. */
export async function readPintCard(venueId: string): Promise<PintCard> {
  const id = venueId.trim();
  try {
    if (isNationalBaseVenueId(id)) return await readBasePintCard(id);
    if (!id || !isVenueDetailId(id)) return NOTHING;
    const read = await lookupVenueDetail(id);
    if (read.status === "unavailable") return UNREAD;
    if (read.status !== "found") return NOTHING;
    const { venue } = read;
    const pint = await shownPint((options) => readVenuePintDisplay(venue.id, options));
    return { venue: { id: venue.id, name: venue.name, area: venueAreaLabel(venue) }, ...pint };
  } catch {
    return UNREAD;
  }
}

/** A pub of the UK layer. Its record names no town, so the town comes from its search page. */
async function readBasePintCard(id: string): Promise<PintCard> {
  const alias = await lookupCanonicalVenueId(id);
  if (alias.status === "unavailable") return UNREAD;
  if (!isNationalBaseVenueId(alias.venueId)) return readPintCard(alias.venueId);
  const read = await lookupUkBasePub(alias.venueId);
  if (read.status === "unavailable") return UNREAD;
  if (read.status !== "ready" || read.pub.kind === "club") return NOTHING;
  const { pub } = read;
  if (pub.curatedVenueId) return readPintCard(pub.curatedVenueId);
  const [pint, pages] = await Promise.all([
    shownPint(async (options) => (await readVenuePintDisplays([slimBasePub(pub)], options)).get(pub.id) ?? null),
    searchPubPages().catch(() => null),
  ]);
  const page = pages?.get(pub.id);
  return {
    venue: { id: pub.id, name: pub.name, area: page?.borough ?? page?.town ?? "" },
    // The card stamps pounds. An Irish pub's euro figure stays off it.
    priceGbp: poundFigureFor(pub.id, pint.priceGbp),
    failed: pint.failed || !pages,
  };
}

/** The logged prices come from the held list. When they cannot be read, the listed price still answers. */
async function shownPint(
  read: (options: PintDisplayOptions) => Promise<VenuePintDisplay | null>,
): Promise<Pick<PintCard, "priceGbp" | "failed">> {
  let failed = false;
  const fail = () => {
    failed = true;
    return null;
  };
  const shown = await read({ heldLogs: true, onFailedRead: fail }).catch(fail);
  return { priceGbp: shown && !shown.estimated ? shown.priceGbp : null, failed };
}
