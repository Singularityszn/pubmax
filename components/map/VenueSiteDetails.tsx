import { usablePlacesObservation } from "@/lib/placesEnrichment";
import { siteHoursShown } from "@/lib/venueSiteFacts";
import type { Venue } from "@/lib/venues";
import "./venuePlacesDetails.css";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Dog policy and opening hours the pub's own website states. Google Places answers first: a fact it
 * already holds is not repeated here, and siteHoursShown decides which source
 * owns the hours. A day the site does not state reads as not stated, never as
 * closed.
 */
export default function VenueSiteDetails({ venue }: { venue: Venue }) {
  const facts = venue.siteFacts;
  if (!facts) return null;
  const now = new Date();
  const dogs = facts.dogs && !usablePlacesObservation(venue.placesContent?.allowsDogs, now) ? facts.dogs : null;
  const hours = siteHoursShown(venue, now);
  if (!dogs && !hours) return null;
  return (
    <div className="venuePlacesDetails">
      {dogs ? <div>
        <div className="amenityRow" aria-label="Pub website dog policy">
          <span className={dogs.policy === "welcome" ? "amenity" : "amenity amenity--absent"} title={dogs.evidence}>
            {dogs.policy === "welcome" ? "Dogs welcome" : "No dogs"}
          </span>
        </div>
      </div> : null}
      {hours ? <details>
        <summary>Opening hours</summary>
        <dl>{[1, 2, 3, 4, 5, 6, 0].map((day) => {
          const windows = hours[day];
          return <div key={day}>
            <dt>{DAYS[day]}</dt>
            <dd>{windows === undefined ? "Not stated" : windows.length ? windows.map((window) => `${window.opens} to ${window.closes}`).join(", ") : "Closed"}</dd>
          </div>;
        })}</dl>
      </details> : null}
    </div>
  );
}
