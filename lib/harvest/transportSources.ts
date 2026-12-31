import type { HarvestSource } from "./sourceRegistry";

/** Transport bodies whose open-data API a builder reads into a committed pack. */
export const transportSources: readonly HarvestSource[] = [
  {
    id: "tfl-unified-api",
    label: "Transport for London - Unified API",
    url: "https://api.tfl.gov.uk/",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "TfL publishes its own stations and lines. Take a station's id, name, point, serving lines and the order of stops on a line only. Never a time: last trains, departures and line status are read live for each request.",
    access: {
      allowed: true,
      evidence:
        "Read live on 29 Dec 2026: TfL's Transport Data Service terms (tfl.gov.uk/corporate/terms-and-conditions/transport-data-service) license the feeds on Open Government Licence v2.0 terms with TfL's amendments. They permit copying, adapting and commercial use. They require the statements 'Powered by TfL Open Data' and 'Contains OS data © Crown copyright and database rights 2016' and 'Geomni UK Map data © and database rights [2019]', and at most 500 calls a minute for each feed. The live last-train reads already use this API. Selected on 29 Dec 2026 for the station pack.",
      checkedOn: "2026-12-29",
    },
    notes:
      "Read by scripts/build_tfl_rail_stations.mjs into data/tfl_rail_stations.json: about 490 reads a run (the line list, each line's stations, and one station search at each station's point), 2.5 seconds apart. lib/dataCredits.ts carries the three attribution statements, and /credits shows them.",
  },
];
