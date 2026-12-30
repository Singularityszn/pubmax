import type { Metadata } from "next";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import RestaurantDrinks from "@/components/map/RestaurantDrinks";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import { menuKindLabel } from "@/lib/menuPlaces";
import type { MenuPlace } from "@/lib/ukMenuLocations";
import { ukMenuExtras, ukMenuNotices } from "@/lib/ukMenuNotices";
import { venueDirectionsUrl } from "@/lib/venueJourney";

export function placeMenuMetadata(place: MenuPlace): Metadata {
  const title = `${place.name} drinks menu`;
  const description = place.kind === "club"
    ? "See the club tariff and serving sizes. Check access and prices with the club."
    : `Find drinks, prices and serving sizes from this ${menuKindLabel(place.kind).toLowerCase()}’s menu.`;
  const canonical = "/pubs/" + place.id;
  return {
    title, description, alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary", title, description },
    robots: { index: false, follow: true },
  };
}

export default function PlaceMenuPage({ place }: { place: MenuPlace }) {
  const extras = ukMenuExtras.get(place.id);
  const notice = place.kind === "club" ? "Check entry and which prices apply to you with the club before you visit."
    : ukMenuNotices.get(place.id) ?? (place.kind === "hotel_lounge" ? "Check visitor access and service times with the hotel before you go." : null);
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      <div className="pubPage__inner">
        <Screen
          kicker={menuKindLabel(place.kind)}
          title={place.name}
          titleId="place-menu-name"
          lede={place.address || undefined}
          answer={notice ? <p>{notice}</p> : undefined}
          primary={<a href={venueDirectionsUrl(place, null, { mode: "walking" })}
            target="_blank" rel="noopener noreferrer">Directions</a>}
          primaryShape="pill"
        />
        {extras && (
          <section className="pubPage__section" aria-labelledby="menu-extras">
            <h2 id="menu-extras">Deals and extras</h2>
            <ul className="pubPage__pints">
              {extras.items.map(({ label, detail, amount }) => (
                <li key={label}>
                  <div><span>{label}</span><small className="pubPage__note">{detail}</small></div>
                  <strong>{amount}</strong>
                </li>
              ))}
            </ul>
            <p className="pubPage__note">
              {extras.terms} Menu read <time dateTime={extras.read}>
                {new Date(extras.read).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
              </time>.
            </p>
          </section>
        )}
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
