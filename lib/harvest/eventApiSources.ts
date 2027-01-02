import type { HarvestSource } from "./sourceRegistry";

/** The keyed event APIs the daily What's-On refresh reads. */
export const eventApiSources: readonly HarvestSource[] = [
  {
    id: "ticketmaster-discovery",
    label: "Ticketmaster",
    url: "https://app.ticketmaster.com/discovery/v2/events.json",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException: "Public event facts from the keyed Discovery API: title, start, venue name, address and point, genre, lowest price and image link, with a link to the event's own Ticketmaster page.",
    access: {
      allowed: true,
      evidence: "The keyed Discovery API, which Ticketmaster offers to developers. Captain decision, 16 Dec 2026: every listings source in use is approved. Terms NOT read live.",
      checkedOn: "2026-12-16",
    },
    notes: "Read by lib/events/ticketmasterUk.server.ts on every What's-On cron run and by lib/events/ticketmaster.ts at request time. The key is a query parameter, so a redirect is refused and never followed.",
  },
  {
    id: "football-data-fixtures",
    label: "football-data.org",
    url: "https://api.football-data.org/v4/",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException: "Fixture dates, times, status and team names only. A fixture does not confirm a pub screening.",
    access: {
      allowed: true,
      evidence: "The keyed football-data.org v4 API, which its publisher offers to developers, shown with the credit it asks for. Captain decision, 16 Dec 2026: every listings source in use is approved. Terms NOT read live.",
      checkedOn: "2026-12-16",
    },
    notes: "Read by lib/sport/liveFixtures.ts on every What's-On cron run. The key travels in a header, so a redirect is refused and never followed.",
  },
];
