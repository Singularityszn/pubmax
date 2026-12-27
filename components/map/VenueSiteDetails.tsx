import { siteHoursShown } from "@/lib/venueSiteFacts";
import type { Venue } from "@/lib/venues";
import "./venuePlacesDetails.css";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function VenueSiteDetails({ venue }: { venue: Venue }) {
  const hours = siteHoursShown(venue, new Date());
  if (!hours) return null;
  return (
    <div className="venuePlacesDetails">
      <details>
        <summary>Opening hours</summary>
        <dl>{[1, 2, 3, 4, 5, 6, 0].map((day) => {
          const windows = hours[day];
          return <div key={day}>
            <dt>{DAYS[day]}</dt>
            <dd>{windows === undefined ? "Not stated" : windows.length ? windows.map((window) => `${window.opens} to ${window.closes}`).join(", ") : "Closed"}</dd>
          </div>;
        })}</dl>
      </details>
    </div>
  );
}
