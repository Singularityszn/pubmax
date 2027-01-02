import type { WeeklyOpeningHours } from "@/lib/busyness";
import { placesOpeningHours } from "@/lib/placesEnrichment";
import { placesRecordForVenue } from "@/lib/placesEnrichment.server";
import { siteHoursShown } from "@/lib/venueSiteFacts";
import type { Venue } from "@/lib/venues";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** The hours the map sheet shows. Copied hours show at any age, and only fresh ones set open state. */
function shownHours(venue: Venue): { hours: WeeklyOpeningHours | null; google: boolean } {
  const now = new Date();
  const site = siteHoursShown(venue, now);
  const copied = site ? undefined : placesOpeningHours(venue.placesContent, now);
  return { hours: site ?? copied ?? venue.openingHours ?? null, google: !!copied };
}

export function showsOpeningHours(venue: Venue): boolean {
  const { hours } = shownHours(venue);
  return WEEK_ORDER.some((day) => hours?.[day]?.length);
}

function hoursLine(windows: WeeklyOpeningHours[number] | undefined): string {
  if (windows === undefined) return "Not stated";
  if (windows.length === 0) return "Closed";
  return windows.map((window) => `${window.opens} to ${window.closes}`).join(", ");
}

function HoursSection({ hours, google }: { hours: WeeklyOpeningHours; google: boolean }) {
  return (
    <section className="pubPage__section" aria-labelledby="pub-hours-title">
      <h2 id="pub-hours-title">Opening hours</h2>
      <dl className="pubPage__hours">
        {WEEK_ORDER.map((day) => (
          <div key={day}>
            <dt>{DAYS[day]}</dt>
            <dd>{hoursLine(hours[day])}</dd>
          </div>
        ))}
      </dl>
      {google ? <p className="pubPage__note">Google Places</p> : null}
    </section>
  );
}

export default function PubHours({ venue }: { venue: Venue }) {
  const { hours, google } = shownHours(venue);
  return hours ? <HoursSection hours={hours} google={google} /> : null;
}

export async function BasePubHours({ id }: { id: string }) {
  const hours = placesOpeningHours(await placesRecordForVenue(id));
  return hours ? <HoursSection hours={hours} google /> : null;
}
