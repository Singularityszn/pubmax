import type { Venue } from "@/lib/venues";
import { positiveFeatureObservation } from "@/lib/venueFeatureEvidence";
import { usablePlacesObservation } from "@/lib/placesEnrichment";

export type DogEvidence = Pick<Venue, "siteFacts" | "osmFacts" | "placesContent" | "filterHints">;

const labels = {
  welcome: "Dogs welcome",
  leashed: "Dogs on a lead",
  outside: "Dogs outside only",
  no: "No pet dogs",
  unknown: "Dog policy unknown",
};

export function dogPolicy(venue: DogEvidence, now = Date.now()) {
  const site = venue.siteFacts;
  const stated = site?.dogs && Date.parse(site.readOn) <= now ? site.dogs.policy : undefined;
  const facts = venue.osmFacts;
  const osm = facts && Date.parse(facts.readOn) <= now ? facts.dog : undefined;
  const hint = venue.filterHints?.dogsWelcome;
  const places = venue.placesContent?.allowsDogs;
  const allowed = usablePlacesObservation(places, new Date(now)) ? places.value : undefined;
  const confirmed = stated === "welcome" || osm === "yes" || osm === "leashed" ||
    positiveFeatureObservation(hint, "dogsWelcome", now);
  const refused = stated === "not-allowed" || osm === "no" || allowed === false;
  // A negative map hint also covers outdoor-only pubs. It cannot establish a ban.
  const conflict = ((confirmed || allowed === true) && (refused || osm === "outside" || hint?.[0] === false))
    || (refused && osm === "outside");
  const policy = conflict ? "unknown" : refused ? "no" : osm === "outside" ? "outside"
    : osm === "leashed" ? "leashed" : confirmed || allowed ? "welcome" : "unknown";
  return {
    label: labels[policy],
    matches: confirmed && !conflict,
    credit: allowed !== undefined && !conflict && !confirmed && !stated && !osm ? "Google Places" : null,
  };
}
