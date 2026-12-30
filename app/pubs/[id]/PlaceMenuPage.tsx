import type { Metadata } from "next";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import RestaurantDrinks from "@/components/map/RestaurantDrinks";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import type { LondonMenuPlace } from "@/lib/londonMenuPlaces";
import { venueDirectionsUrl } from "@/lib/venueJourney";

export function placeMenuMetadata(place: LondonMenuPlace): Metadata {
  const title = `${place.name} drinks menu`;
  const description = place.kind === "club"
    ? "See the club tariff and serving sizes. Check access and prices with the club."
    : "Find drinks, prices and serving sizes from this café’s menu.";
  const canonical = "/pubs/" + place.id;
  return {
    title, description, alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary", title, description },
    robots: { index: false, follow: true },
  };
}

export default function PlaceMenuPage({ place }: { place: LondonMenuPlace }) {
  const club = place.kind === "club";
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      <div className="pubPage__inner">
        <Screen
          kicker={club ? "Club tariff" : "Café"}
          title={place.name}
          titleId="place-menu-name"
          lede={place.address || undefined}
          answer={club ? <p>Check entry and which prices apply to you with the club before you visit.</p> : undefined}
          primary={<a href={venueDirectionsUrl(place, null, { mode: "walking" })}
            target="_blank" rel="noopener noreferrer">Directions</a>}
          primaryShape="pill"
        />
        <RestaurantDrinks key={place.id} id={place.id} standalone />
        <p className="pubPage__note">
          Location from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap contributors
          </a>, ODbL. <DataCreditsLink className="pubPage__more" />
        </p>
      </div>
    </main>
  );
}
