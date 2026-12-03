import type { VenueKind } from "@/lib/venues";
import { isPubVenueKind } from "@/lib/venueKindFilters";

export type CompactVenueAnchor = {
  label: string;
  sourceUrl: string;
};

type VenueAnchorInput = {
  kind?: VenueKind;
  anchorLabel?: string;
  anchorObservedAt?: string;
  anchorSourceUrl?: string;
};

function hasObservedDate(iso: string | undefined): boolean {
  return Boolean(iso) && !Number.isNaN(new Date(iso as string).getTime());
}

export function anchorSourceLabel(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function compactVenueAnchor(
  venue: VenueAnchorInput,
): CompactVenueAnchor | null {
  if (isPubVenueKind(venue.kind)) return null;
  const label = venue.anchorLabel?.trim() ?? "";
  const sourceUrl = venue.anchorSourceUrl?.trim() ?? "";
  if (!label || !hasObservedDate(venue.anchorObservedAt) || !anchorSourceLabel(sourceUrl)) return null;
  return { label, sourceUrl };
}
