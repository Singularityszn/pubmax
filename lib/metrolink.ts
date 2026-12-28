import "server-only";

import { createStaticLastRide } from "@/lib/staticLastRide";
import seed from "@/public/data/cities/manchester/metrolink_stations.json";

/** Manchester Metrolink "Last Tram". No live TfGM feed. */
export const metrolink = createStaticLastRide({
  provider: "metrolink",
  modeLabel: "tram",
  provenance:
    "Typical Metrolink last service (static), not a live TfGM feed. Check boards before you leave.",
  lineColour: "#6B2D5B",
  fallbackLineName: "Metrolink",
  unknownStationName: "Nearest tram stop",
  noStationsError: "No Metrolink stops in our map for this area. Check before you head out.",
  stations: seed.stations,
  // Last trams vary by line and terminus. These clocks are early-side on purpose.
  typicalLast: {
    "mon-thu": { hour: 23, minute: 45 },
    fri: { hour: 24, minute: 30 },
    sat: { hour: 24, minute: 45 },
    sun: { hour: 23, minute: 15 },
  },
  // TfGM publishes other last trams for New Year's Eve.
  daysOffTimetable: ["12-31"],
});
