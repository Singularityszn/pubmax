import Link from "next/link";
import { pubPostalCode } from "@/lib/pubPostalCode.mjs";
import { isMapPostcodeDistrict } from "@/lib/mapSearchRecovery";
import { addPubHref } from "@/lib/venueSubmissions";

function missHint(postcode: boolean, areaNames: readonly string[]): string {
  const areas = areaNames.join(" or ");
  if (postcode) {
    return areas
      ? `Try a full postcode or Eircode, or a named area such as ${areas}.`
      : "Try a full postcode, Eircode or pub name.";
  }
  return areas
    ? `Try ${areas}. Clear search to see every venue.`
    : "Clear search to see every venue.";
}

export default function MapSearchMissRecovery({ query, areaNames, onChooseArea }: {
  query: string;
  areaNames: readonly string[];
  onChooseArea: () => void;
}) {
  if (pubPostalCode(query)) {
    return <p className="mapSearchSuggestEmptyHint">No pub listed at that code. Try a pub or town name.</p>;
  }
  const postcode = isMapPostcodeDistrict(query);
  return <>
    <p className="mapSearchSuggestEmptyHint">{missHint(postcode, areaNames)}</p>
    {postcode ? areaNames.length > 0 && (
      <button type="button" className="mapSearchSuggestEmptyAdd" onClick={onChooseArea}>
        Choose a named area
      </button>
    ) : (
      <Link<string> href={addPubHref(query)} prefetch={false} className="mapSearchSuggestEmptyAdd" data-testid="map-search-add-pub">
        Know a pub we&apos;re missing? Add it
      </Link>
    )}
  </>;
}

export function MapSearchPostcodeRecovery({ query, areaNames, hasResults, stationsLoading, busy, onChooseArea }: {
  query: string;
  areaNames: readonly string[];
  hasResults: boolean;
  stationsLoading: boolean;
  busy: boolean;
  onChooseArea: () => void;
}) {
  if (stationsLoading && !hasResults) return <p className="mapSearchSuggestEmpty" role="status">Searching stations…</p>;
  if (busy || !hasResults || !isMapPostcodeDistrict(query)) return null;
  return <div className="mapSearchSuggestEmpty" role="presentation">
    <MapSearchMissRecovery query={query} areaNames={areaNames} onChooseArea={onChooseArea} />
  </div>;
}

export function MapSearchPalHandoff({ query, settled, noResults }: {
  query: string;
  settled: boolean;
  noResults: boolean;
}) {
  if (!query || query.length > 500 || !(noResults || (settled && query.split(/\s+/).length >= 4))) return null;
  return <Link prefetch={false} className="mapSearchSuggestPal" href={`/pal/chat?draft=${encodeURIComponent(query)}`}>
    Ask Pub Pal
  </Link>;
}
