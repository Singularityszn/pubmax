import DataCreditsLink from "@/components/legal/DataCreditsLink";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import type { brunchBarAfterMiss } from "@/lib/irishMenuExtras.server";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { IrishMenuExtras } from "./IrishMenuExtras";

type BrunchBar = NonNullable<Awaited<ReturnType<typeof brunchBarAfterMiss>>>;

export default function BrunchPage({ bar }: { bar: BrunchBar }) {
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      <div className="pubPage__inner">
        <Screen
          kicker="Dublin brunch" title={bar.name} titleId="brunch-name" lede={bar.address}
          primary={<a href={venueDirectionsUrl(bar, null, { mode: "walking" })} target="_blank" rel="noopener noreferrer">Directions</a>}
          primaryShape="pill"
        />
        <IrishMenuExtras id={bar.id} />
        <p className="pubPage__note">
          Location from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap contributors
          </a>, ODbL. <DataCreditsLink className="pubPage__more" />
        </p>
      </div>
    </main>
  );
}
