import DataCreditsLink from "@/components/legal/DataCreditsLink";

import "./deskDataCredit.css";

/**
 * The ODbL credit a work-spot answer owes.
 *
 * `/near` renders no map canvas, so `OSM_ATTRIBUTION` (passed to MapLibre as
 * `customAttribution`) never reaches this surface, and every desk card prints
 * OSM's own name, address, opening hours and wifi tag. The credit therefore
 * rides the answer itself, the way `UnverifiedPubSheet` and `PlaceIndexCredit`
 * already credit the rows they show.
 */
export default function DeskDataCredit({ observedAt, cafes }: { observedAt?: string | null; cafes?: boolean } = {}) {
  const stamp = typeof observedAt === "string" ? Date.parse(observedAt) : Number.NaN;
  const sourceDate = Number.isFinite(stamp)
    ? new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(stamp)
    : null;
  return (
    <p className="ndnSource">
      {cafes ? "Café" : "Work spot"} data from{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
        OpenStreetMap contributors
      </a>
      , ODbL.{sourceDate ? ` Data dated ${sourceDate}.` : ""} <DataCreditsLink />
    </p>
  );
}
