import "server-only";

import { createStaticLastRide } from "@/lib/staticLastRide";
import seed from "@/public/data/cities/glasgow/subway_stations.json";

/** Glasgow SPT Subway "Last Subway". No live SPT feed. */
export const sptSubway = createStaticLastRide({
  provider: "spt-subway",
  modeLabel: "subway",
  provenance:
    "Typical SPT Subway last service (static, ~23:00 close; Fri/Sat often similar). Not a live SPT feed. Check boards before you leave.",
  lineColour: "#E87722",
  fallbackLineName: "Subway",
  unknownStationName: "Nearest subway stop",
  noStationsError: "No Subway stops in our map for this area. Check before you head out.",
  stations: seed.stations,
  // The Subway closes around 23:00 all week. Friday and Saturday do not run
  // later as Metrolink does, and Sunday can finish a little earlier.
  typicalLast: {
    "mon-thu": { hour: 23, minute: 0 },
    fri: { hour: 23, minute: 0 },
    sat: { hour: 23, minute: 0 },
    sun: { hour: 22, minute: 45 },
  },
  // SPT publishes other hours for Hogmanay and 2 January, a holiday in Scotland.
  daysOffTimetable: ["12-31", "01-02"],
});
