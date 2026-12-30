import { Amenity } from "@/components/map/venueInspectorBits";
import { PLACES_PRICE_LABELS, placesOpeningHours, usablePlacesObservation } from "@/lib/placesEnrichment";
import { siteHoursShown } from "@/lib/venueSiteFacts";
import type { Venue } from "@/lib/venues";
import "./venuePlacesDetails.css";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const AMENITY_FIELDS = [
  ["outdoorSeating", "Outdoor seating"], ["servesBeer", "Beer"], ["servesWine", "Wine"],
  ["servesCocktails", "Cocktails"], ["goodForGroups", "Room for groups"], ["liveMusic", "Live music"],
  ["goodForWatchingSports", "Live sport"], ["allowsDogs", "Dogs allowed"], ["servesBreakfast", "Breakfast"],
  ["servesBrunch", "Brunch"], ["servesLunch", "Lunch"], ["servesDinner", "Dinner"],
  ["servesVegetarianFood", "Vegetarian food"], ["menuForChildren", "Children's menu"], ["reservable", "Bookings"],
  ["restroom", "Toilets"],
] as const;
const OPTION_GROUPS = [
  ["accessibilityOptions", "Google Places accessibility", {
    wheelchairAccessibleEntrance: "Step-free entry", wheelchairAccessibleRestroom: "Accessible toilet",
    wheelchairAccessibleParking: "Accessible parking", wheelchairAccessibleSeating: "Accessible seating",
  }],
  ["paymentOptions", "Google Places payment", {
    acceptsCreditCards: "Credit cards", acceptsDebitCards: "Debit cards", acceptsNfc: "Contactless", acceptsCashOnly: "Cash only",
  }],
] as const;
const COPIED_FIELDS = [["formattedAddress", "address"], ["websiteUri", "website"]] as const;

/** Copied hours, address and website at any age, each credited to Google Places. Stale hours give way to the pub site's (siteHoursShown). Venues without Google Places content render nothing. */
export default function VenuePlacesDetails({ venue, websiteLink = false, dogInHeader = false }: { venue: Venue; websiteLink?: boolean; dogInHeader?: boolean }) {
  const record = venue.placesContent;
  if (!record) return null;
  const now = new Date();
  const hours = siteHoursShown(venue, now) ? undefined : placesOpeningHours(record, now);
  const websiteHref = websiteLink && venue.website ? venue.website : null;
  const copied = COPIED_FIELDS.flatMap(([field, label]) => {
    const observation = record[field];
    return usablePlacesObservation(observation, now) ? [label] : [];
  });
  const rating = usablePlacesObservation(record.rating, now) ? record.rating : null;
  const count = usablePlacesObservation(record.userRatingCount, now) ? record.userRatingCount : null;
  const price = usablePlacesObservation(record.priceLevel, now) ? record.priceLevel : null;
  const summary = usablePlacesObservation(record.editorialSummary, now) ? record.editorialSummary : null;
  const amenities = AMENITY_FIELDS.flatMap(([field, label]) => {
    if (field === "allowsDogs" && dogInHeader) return [];
    const observation = record[field];
    return usablePlacesObservation(observation, now) ? [{ label, ...observation }] : [];
  });
  const options = OPTION_GROUPS.flatMap(([field, name, labels]) => {
    const observation = record[field];
    if (!usablePlacesObservation<Partial<Record<string, boolean>>>(observation, now)) return [];
    const shown = Object.entries(labels).flatMap(([key, label]) => observation.value[key] === true ? [label] : []);
    return shown.length ? [{ field, name, labels: shown }] : [];
  });
  if (![hours, websiteHref, rating, count, price, summary].some(Boolean) && !copied.length && !amenities.length && !options.length) return null;
  const list = copied.length > 1 ? `${copied.slice(0, -1).join(", ")} and ${copied.at(-1)}` : copied[0];
  return (
    <div className="venuePlacesDetails">
      {rating ? <p>Google rating: {rating.value.toFixed(1)} / 5{count?.observedAt === rating.observedAt ? ` · ${count.value.toLocaleString("en-GB")} ratings` : ""}
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </p> : null}
      {count && count.observedAt !== rating?.observedAt ? <p>{count.value.toLocaleString("en-GB")} ratings
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </p> : null}
      {price ? <p>Price level: {PLACES_PRICE_LABELS[price.value]}
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </p> : null}
      {summary ? <p>{summary.value.text}
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </p> : null}
      {amenities.length ? <div>
        <div className="amenityRow" aria-label="Google Places amenities">
          {amenities.map(({ label, value }) =>
            <Amenity key={label} label={label} status={value ? "known-true" : "known-false"} />)}
        </div>
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </div> : null}
      {options.map(({ field, name, labels }) => <div key={field}>
        <div className="accessibilityChips" aria-label={name}>
          {labels.map((label) => <span className="accessibilityChip" key={label}>{label}</span>)}
        </div>
        <small className="venuePlacesDetailsCredit">Google Places</small>
      </div>)}
      {websiteHref ? <div className="venuePlacesDetailsLinks">
        <a href={websiteHref} target="_blank" rel="noopener noreferrer">Pub website</a>
      </div> : null}
      {copied[0] && list ? <small className="venuePlacesDetailsCredit">
        {list.charAt(0).toUpperCase()}{list.slice(1)}: Google Places
      </small> : null}
      {hours ? <details>
        <summary>Opening hours</summary>
        <dl>{[1, 2, 3, 4, 5, 6, 0].map((day) => <div key={day}>
          <dt>{DAYS[day]}</dt>
          <dd>{hours[day]?.length ? hours[day]!.map((window) => `${window.opens} to ${window.closes}`).join(", ") : "Closed"}</dd>
        </div>)}</dl>
        <small>Google Places</small>
      </details> : null}
    </div>
  );
}
