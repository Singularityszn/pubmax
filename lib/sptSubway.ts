import "server-only";

import { createStaticLastRide } from "@/lib/staticLastRide";
import seed from "@/public/data/cities/glasgow/subway_stations.json";

/** Glasgow SPT Subway "Last Subway". No live SPT feed. */
export const sptSubway = createStaticLastRide({
  provider: "spt-subway",
  modeLabel: "subway",
  provenance:
    "Last trains usually go between 23:00 and 23:15 Monday to Saturday, and before 18:00 on Sunday. These aren't live times. Check the boards before you leave.",
  lineColour: "#E87722",
  fallbackLineName: "Subway",
  unknownStationName: "Nearest subway stop",
  noStationsError: "No Subway stops in our map for this area. Check before you head out.",
  stations: seed.stations,
  // Monday to Saturday the last trains leave Govan at 23:16. On Sunday they
  // leave at 17:50, hours before any other day.
  typicalLast: {
    "mon-thu": { hour: 23, minute: 0 },
    fri: { hour: 23, minute: 0 },
    sat: { hour: 23, minute: 0 },
    sun: { hour: 17, minute: 50 },
  },
});
