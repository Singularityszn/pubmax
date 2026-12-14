import Link from "next/link";
import type { Ref } from "react";

import type { CityId } from "@/lib/cities";
import type { AreaSuggestion } from "@/lib/mapSearchSuggest";
import "./londonMapGuides.css";

type Props = {
  cityId: CityId;
  query?: string;
  includeLocalResults?: boolean;
  station?: AreaSuggestion["stationGuide"];
  nearbyLink?: Ref<HTMLAnchorElement>;
};

export default function LondonMapGuides({ cityId, query, includeLocalResults = true, station, nearbyLink }: Props) {
  if (cityId !== "london" || !includeLocalResults) return null;
  if (nearbyLink) {
    return <nav className="londonMapGuides" aria-label="Nearby pubs">
      <p>London pubs near you</p>
      <div>
        <Link ref={nearbyLink} prefetch={false} href="/near">Find my pint</Link>
        <Link prefetch={false} href="/stations">Browse by station</Link>
      </div>
    </nav>;
  }
  if (query) {
    return station ? <nav className="londonMapGuides" aria-label="Station guide">
      <Link prefetch={false} href={`/stations/${station.slug}`}>Pubs near {station.name}</Link>
    </nav> : null;
  }
  return (
    <nav className="londonMapGuides" aria-label="London pint price guides">
      <p>London pint price guides</p>
      <div>
        <Link prefetch={false} href="/area/piccadilly-soho">Soho</Link>
        <Link prefetch={false} href="/stations/liverpool-street">Liverpool Street</Link>
        <Link prefetch={false} href="/drink/guinness">Guinness</Link>
        <Link prefetch={false} href="/stations">Stations</Link>
      </div>
    </nav>
  );
}
