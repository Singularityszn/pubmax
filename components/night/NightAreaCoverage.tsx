import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { getCity, type CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { ICON_SIZE } from "@/lib/iconScale";
import { isNightAreaRouteReady, nightAreasByCity, type NightArea } from "@/lib/nightAreas";

function AreaLink({ area, now }: { area: NightArea; now: Date }) {
  const ready = isNightAreaRouteReady(area, now);
  return (
    <li>
      <Link<string>
        prefetch={false}
        className="nightAreaCoverage__action"
        href={ready ? "/plan" : cityAwareMapPath(area.cityId, new URLSearchParams({ q: area.name }))}
        aria-label={ready ? undefined : `Show pubs in ${area.name} on the map`}
      >
        <strong>{area.name}</strong>
        {ready ? <span>Open planner</span> : <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />}
      </Link>
    </li>
  );
}

export default function NightAreaCoverage({ preferredCity }: { preferredCity: CityId }) {
  const now = new Date();
  const cities = nightAreasByCity().sort((a, b) =>
    Number(b.cityId === preferredCity) - Number(a.cityId === preferredCity)
  );

  return (
    <section className="nightAreaCoverage" aria-labelledby="night-area-coverage-title">
      <header className="nightAreaCoverage__head">
        <h2 id="night-area-coverage-title">Pubs by area</h2>
        <Link prefetch={false} className="nightAreaCoverage__plannerLink" href="/plan">
          Open planner
        </Link>
      </header>
      {cities.map(({ cityId, areas }) => (
        <details key={cityId} className="nightAreaCoverage__details">
          <summary>{getCity(cityId).displayName}</summary>
          <ul className="nightAreaCoverage__list">
            {areas.sort((a, b) => a.name.localeCompare(b.name, "en-GB")).map((area) => (
              <AreaLink key={area.slug} area={area} now={now} />
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}
