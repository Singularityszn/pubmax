import Link from "next/link";

import { trackEvent } from "@/lib/analytics";
import { LANDING_NIGHT_AREA, LANDING_NIGHT_HREF, type LandingNight } from "@/lib/landingNight";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./landingNight.css";

const onOpen = () => trackEvent("landing_cta_clicked", { target: "map" });

/** One real night out, drawn on a still map. Every pub and the walk open on the real one. */
export default function LandingNightMap({ night }: { night: LandingNight }) {
  const minutes = night.walks.reduce((sum, walk) => sum + walk.minutes, 0);
  return (
    <figure className="lpNight">
      <div className="lpNightPicture">
      <svg className="lpNightRoute" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {night.walks.map((walk) => <polyline key={walk.points} points={walk.points} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <ol className="lpNightPubs">
        {night.pubs.map((pub, index) => (
          <li key={pub.id} className={index % 2 ? "lpNightBelow" : undefined} style={{ left: `${pub.x}%`, top: `${pub.y}%` }}>
            <Link<string> prefetch={false} href={venueMapUrl(pub.id)} onClick={onOpen}>
              <span className="lpNightDot" aria-hidden="true">{index + 1}</span>
              <span className="lpNightName">{pub.name}</span>
            </Link>
          </li>
        ))}
      </ol>
      </div>
      <figcaption>
        <Link<string> prefetch={false} href={LANDING_NIGHT_HREF} onClick={onOpen}>
          <span aria-hidden="true">🍺</span>
          <span><span className="sr-only">Pints in </span>{LANDING_NIGHT_AREA}, {minutes} min walk</span>
        </Link>
        <a className="lpNightCredit" href="https://www.openstreetmap.org/copyright" rel="noreferrer">© OpenStreetMap</a>
      </figcaption>
    </figure>
  );
}
