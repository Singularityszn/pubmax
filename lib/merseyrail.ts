import "server-only";

import { createStaticLastRide } from "@/lib/staticLastRide";
import seed from "@/public/data/cities/liverpool/merseyrail_stations.json";

/** Liverpool Merseyrail "Last Train". No live Merseytravel feed. */
export const merseyrail = createStaticLastRide({
  provider: "merseyrail",
  modeLabel: "train",
  provenance:
    "Typical Merseyrail last service (static). Not a live Merseytravel feed. Check boards before you leave.",
  lineColour: "#FECB00",
  fallbackLineName: "Merseyrail",
  unknownStationName: "Nearest Merseyrail stop",
  noStationsError: "No Merseyrail stops in our map for this area. Check before you head out.",
  stations: seed.stations,
  // Last trains vary by line and terminus. These clocks are early-side on purpose.
  typicalLast: {
    "mon-thu": { hour: 23, minute: 50 },
    fri: { hour: 24, minute: 35 },
    sat: { hour: 24, minute: 50 },
    sun: { hour: 23, minute: 20 },
  },
  // Merseyrail finishes early on New Year's Eve.
  daysOffTimetable: ["12-31"],
});
