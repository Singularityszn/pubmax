import type { HarvestSource } from "./sourceRegistry";

/** Open-data APIs for stations, lines and place names that a builder reads into a committed pack. */
export const transportSources: readonly HarvestSource[] = [
  {
    id: "osm-crawl-streets",
    label: "OpenStreetMap contributors via the Overpass API",
    url: "https://overpass-api.de/api/interpreter",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "OSM streets and paths only: their shape and who may walk them, around the crawls we publish. Publish under ODbL with attribution. Never a pub, a price or an opening time.",
    access: {
      allowed: true,
      evidence:
        "Read live on 31 Dec 2026: the Overpass API manual (dev.overpass-api.de/overpass-doc/en/preface/commons.html) opens the public server to queries and asks each user to stay under about 10,000 requests and 1 GB a day. The data is OpenStreetMap's under ODbL. The host's robots.txt disallows /api/ for crawlers. These are queries sent by hand to the documented API, so the licence and the manual govern them.",
      checkedOn: "2026-12-31",
    },
    notes: "Read by scripts/build_curated_walk_legs.ts into data/curated-walks/legs.json: at most one query for each published crawl, one after another, sent by hand. The map and /credits show the attribution.",
  },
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
  {
    id: "osm-overpass-train-lines",
    label: "OpenStreetMap contributors via the Overpass API",
    url: "https://overpass-api.de/api/interpreter",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "OSM route relations only: the name, point and order of the stops on a named train line. Publish under ODbL with attribution. Never a time, a pub or a price.",
    access: {
      allowed: true,
      evidence:
        "Read live on 31 Dec 2026: the Overpass API manual (dev.overpass-api.de/overpass-doc/en/preface/commons.html) opens the public server to queries and asks each user to stay under about 10,000 requests and 1 GB a day. The data is OpenStreetMap's under ODbL. The host's robots.txt disallows /api/ for crawlers. This is one query sent by hand to the documented API, so the licence and the manual govern it.",
      checkedOn: "2026-12-31",
    },
    notes: "Read by scripts/build_line_crawls.mjs into data/line_crawls.json: one query a run, sent by hand. The line pages and /credits show the attribution.",
  },
  {
    id: "osm-overpass-place-nodes",
    label: "OpenStreetMap place names via the Overpass API",
    url: "https://overpass-api.de/api/interpreter",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "OSM place nodes only: the name, point, kind and population of a city, town, village or suburb. Publish under ODbL with attribution. Never a pub, a price or a time.",
    access: {
      allowed: true,
      evidence:
        "Read live on 31 Dec 2026: openstreetmap.org/copyright licenses the data under ODbL, free to copy, distribute, transmit and adapt with credit, and a changed copy may be shared only under the same licence. The Overpass API manual (dev.overpass-api.de/overpass-doc/en/preface/commons.html) asks each user to stay under about 10,000 requests and 1 GB a day. The host's robots.txt disallows /api/ for crawlers (a first read without our user agent answered 406, a second with it answered 200). A run is six queries sent by hand to the documented API, so the licence and the manual govern it.",
      checkedOn: "2026-12-31",
    },
    notes:
      "Read by scripts/fetch_uk_place_nodes.mjs into data/osm/uk/uk_place_nodes.json: one query for each of six bands of latitude, 8 seconds apart, sent by hand. The permission covers this host only, so the script never uses the shared client's mirrors. /credits shows the attribution.",
  },
  {
    id: "osm-overpass-hotels",
    label: "OpenStreetMap hotels via the Overpass API",
    url: "https://overpass-api.de/api/interpreter",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "OSM hotels, hostels, motels and guest houses only: the name, point, and town, street or postcode. Publish under ODbL with attribution. Never a pub, a price, a rating or a contact detail.",
    access: {
      allowed: true,
      evidence:
        "Read live on 2 Jan 2027: openstreetmap.org/copyright says the data is free to copy, distribute, transmit and adapt with credit, under ODbL. The Overpass API manual (dev.overpass-api.de/overpass-doc/en/preface/commons.html) expects at most about 10,000 requests a day from one user. The host's robots.txt disallows /api/ for crawlers. A run is six queries sent by hand to the documented API, so the licence and the manual govern it.",
      checkedOn: "2027-01-02",
    },
    notes:
      "Read by scripts/fetch_uk_hotels.mjs into data/osm/uk/uk_hotels.json: one query for each of six bands of latitude, 8 seconds apart, sent by hand. The permission covers this host only, so the script never uses the shared client's mirrors. /credits shows the attribution.",
  },
];
