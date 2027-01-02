// scripts/whatson/musicRefresh.mjs
//
// Pure generator for the What's-On MUSIC vertical (last of
// the four verticals). No fetching here: every function is a plain transform
// over a small, hand-curated, hand-verified residency list, so the whole
// module unit-tests offline. The server cron (lib/whatsOnRefresh.server.ts)
// calls it and stores the rows.
//
// GOVERNANCE — first-party, individually-verified residency nights ONLY:
//   Every entry in MUSIC_RESIDENCIES below is a weekly recurring live-music
//   night published on the PUB'S OWN website (never a listings/ticketing
//   aggregator — DesignMyNight, Songkick, Eventbrite etc. were used only to
//   discover candidate venues, then every candidate was re-verified against
//   the venue's own site before being included; several candidates found via
//   aggregators were DROPPED below precisely because the pub's own site
//   either didn't confirm a specific day/time or couldn't be reached — see
//   DROPPED CANDIDATES). No venue attribute in the existing datasets
//   (pint_prices_app_dataset.json's `live_music` field) carries any value —
//   every row it every pub is an empty string — so there is no first-party
//   structured signal to cross-reference the way sportFixtures.mjs does; this
//   vertical is entirely hand-seeded instead.
//
// SCOPE — explicitly accepts thin coverage over invented
// coverage ("a dozen verified venues beats 200 invented"). Two verification
// passes (2026-07-12) across well-known London live-music pubs produced the
// six venues below — each with an unambiguous weekly day + start time on its
// own site. Weekly-only for now: the row contract would also support one-off
// dated gig rows, but no first-party dated-gig source verified this pass was
// clean enough to justify expanding the generator, so this stays weekly-only.
//
// DROPPED CANDIDATES (investigated on their OWN sites, not included):
//   The Gladstone Arms (thegladpub.co.uk) — "gigs every Tuesday and Sunday"
//     confirmed, no start time stated. The Old Blue Last (theoldbluelast.com)
//     — "EVERY SUNDAY" jazz confirmed, no time. The Grafton NW5 — acoustic
//     night is "every other Thursday" (biweekly, not weekly). The Betsey
//     Trotwood (thebetsey.com) — alternate-Thursday folk (biweekly). Duke of
//     Kendal (thedukeofkendal.co.uk + dukeofkendal.co.uk) — 404/403 on every
//     path tried; could not re-verify secondary-source claims. TAM Elephant &
//     Castle (tam.tv) — only a stale dated 2023 event page. The Blues Kitchen
//     (theblueskitchen.com) — "live music until late every night" but no
//     per-night start time published. Dublin Castle (thedublincastle.com) —
//     page served no readable schedule; dated one-off gigs only. Green Note
//     (greennote.co.uk) — dated one-off gigs only, no fixed weekly night.
//     Half Moon Putney (halfmoon.co.uk) — "New Moon Monday" named on the
//     homepage but its own ticket listings show it as bank-holiday specials,
//     not a fixed weekly slot; no weekly day+time stated. Bull's Head Barnes
//     (thebullshead.com) — site unreachable (connection refused) at both
//     verification attempts. Ain't Nothin' But SUNDAY afternoon jam — day
//     confirmed on the venue's own site, but no Sunday start time found
//     (only the Monday jam's 8pm is published), so only Monday is included.
//   606 Club — skipped: a members/supper jazz club, not a pub.
//
// RECURRENCE MODEL — same technique as the deals vertical: each row is "the
// next occurrence" of a weekly residency slot, computed DST-aware in
// Europe/London via nextWeeklyOccurrence (imported from quizParsers.mjs — same
// module the quiz + deals verticals already share). No endsAt: unlike a
// Wetherspoons deal day (a fixed 11:30-23:00 window stated by the chain),
// none of these residencies' own pages state how long the set runs — omitted
// rather than guessed.
//
// VENUE MATCHING (W6): each seed entry carries the venue's own published
// street address + postcode (hand-verified, same first-party standard as
// the residency slots themselves), passed into resolveVenueId so its
// conservative fallback (normalized-name match confirmed by postcode
// district or <=75m proximity) can fire. A residency may also name its
// `venueId` outright when our record of the pub gives the same street number
// and postcode. The Ivy House is the only one (checked 2027-01-02). Skehan's,
// Ain't Nothin' But and Troubadour are not in our pub data, and our Spice of
// Life record states no street or postcode, so those rows ship without a pub.

import { nextWeeklyOccurrence } from "./quizParsers.mjs";
import { resolveVenueId } from "./resolveVenueId.mjs";

// `checkedOn` is the day a person last read the slot's day and start time on the
// page. It dates every row, and `isPastDated` (lib/whatsOn.ts) hides a programme
// nobody has read for 30 days. Change it only after reading the page again.
//
// Skehan's own "What's On" / "Live Music" pages: a full
// weekly programme with day + start time stated for every slot below (Friday
// alternates Karaoke/Rock'n'Roll, ambiguous, so it is NOT included).
export const SKEHANS_SOURCE = {
  label: "Skehan's — Live Music",
  url: "https://skehans.com/whats-on/",
  checkedOn: "2027-01-02",
};

// The Ivy House's own "What's On" page: "Jazz + Roasts
// Sundays" — a recurring Sunday-afternoon jazz session with roast dinners,
// 4pm start, free entry. Each coming Sunday is listed there at 16:00.
export const IVY_HOUSE_SOURCE = {
  label: "The Ivy House — What's On",
  url: "https://www.ivyhousenunhead.com/whats-on",
  checkedOn: "2027-01-02",
};

// The Spice of Life's own events page: two explicitly
// weekly residencies — "DOVE JONES CONNECTION BLUES & JAZZ JAM PARTY … Every
// Monday Doors at 7pm" and "Jazz Notes Jazz Jam … Every Sunday Doors at 1pm".
export const SPICE_OF_LIFE_SOURCE = {
  label: "The Spice of Life — Events",
  url: "https://www.spiceoflifesoho.com/events/",
  checkedOn: "2027-01-02",
};

// Ain't Nothin' But's own site: "Our jams are held on
// Sunday afternoons and Monday nights" (aintnothinbut.co.uk), with the Monday
// Blues Jam's own listing on the venue's What's On page stating 8pm-1am.
// The Sunday jam carries no published start time, so only Monday is emitted.
// On 2027-01-02 the page named the Monday jam with no start time, so the older
// check date stands.
export const AINT_NOTHIN_BUT_SOURCE = {
  label: "Ain't Nothin' But — What's On",
  url: "https://www.aintnothinbut.co.uk/whatson",
  checkedOn: "2026-07-12",
};

// The Troubadour's own Sunday Jazz page: a longstanding
// weekly Jazz Sundays residency directed by Sebastiaan de Krom; doors/table
// reservations 7:30pm, artists play 8pm-10:30pm. On 2027-01-02 the page gave
// only the doors time, so the older check date stands.
export const TROUBADOUR_SOURCE = {
  label: "Troubadour — Sunday Jazz",
  url: "https://www.troubadourlondon.com/sunday-jazz",
  checkedOn: "2026-07-12",
};

// Every entry MUST already be a currently-published, unambiguous weekly
// residency on the venue's own site — never a guessed day/time or a
// biweekly/alternating slot (see DROPPED CANDIDATES above). Add/remove/
// re-check on the periodic refresh.
export const MUSIC_RESIDENCIES = [
  {
    id: "skehans-monday-jam",
    placeName: "Skehan's",
    address: "1 Kitto Road, Telegraph Hill, London",
    postcode: "SE14 5TW",
    dayName: "Monday",
    startTime: "20:30",
    title: "Monday Jam Sessions",
    detail:
      "An inclusive jam session open to all patrons — bring your own instrument and join in, or just come to listen.",
    source: SKEHANS_SOURCE,
  },
  {
    id: "skehans-tuesday-trad",
    placeName: "Skehan's",
    address: "1 Kitto Road, Telegraph Hill, London",
    postcode: "SE14 5TW",
    dayName: "Tuesday",
    startTime: "19:00",
    title: "Irish/English Trad Session",
    detail: "Traditional Irish and English music session, alternating performers every Tuesday.",
    source: SKEHANS_SOURCE,
  },
  {
    id: "skehans-wednesday-jam",
    placeName: "Skehan's",
    address: "1 Kitto Road, Telegraph Hill, London",
    postcode: "SE14 5TW",
    dayName: "Wednesday",
    startTime: "20:00",
    title: "South London Jam",
    detail: "An eclectic mix of musicians getting together for a live jam.",
    source: SKEHANS_SOURCE,
  },
  {
    id: "skehans-saturday-gig",
    placeName: "Skehan's",
    address: "1 Kitto Road, Telegraph Hill, London",
    postcode: "SE14 5TW",
    dayName: "Saturday",
    startTime: "21:00",
    title: "The Big Saturday Night Gig",
    detail: "Live music from Skehan's regular roster of musicians, into the night.",
    source: SKEHANS_SOURCE,
  },
  {
    id: "skehans-sunday-folk",
    placeName: "Skehan's",
    address: "1 Kitto Road, Telegraph Hill, London",
    postcode: "SE14 5TW",
    dayName: "Sunday",
    startTime: "19:00",
    title: "Sunday Night Folk Sessions",
    detail: "Live folk music session.",
    source: SKEHANS_SOURCE,
  },
  {
    id: "ivyhouse-sunday-jazz",
    placeName: "The Ivy House",
    // Our record of this pub gives 40 Stuart Rd, SE15 3BE, the address its own site states.
    venueId: "venue-p62pv7",
    address: "40 Stuart Road, Nunhead, London",
    postcode: "SE15 3BE",
    dayName: "Sunday",
    startTime: "16:00",
    firstDate: "2027-01-10",
    title: "Jazz + Roasts Sundays",
    detail:
      "Live jazz band on the community pub's stage, paired with Sunday roasts. Free entry; booking recommended for food.",
    source: IVY_HOUSE_SOURCE,
  },
  {
    id: "spiceoflife-monday-jam",
    placeName: "The Spice of Life",
    address: "6 Moor Street, Cambridge Circus, London",
    postcode: "W1D 5NA",
    dayName: "Monday",
    startTime: "19:00",
    title: "Dove Jones Connection Blues & Jazz Jam Party",
    detail:
      "Weekly blues and jazz jam residency on the Spice of Life stage. Doors 7pm, per the venue's own events page.",
    source: SPICE_OF_LIFE_SOURCE,
  },
  {
    id: "spiceoflife-sunday-jazzjam",
    placeName: "The Spice of Life",
    address: "6 Moor Street, Cambridge Circus, London",
    postcode: "W1D 5NA",
    dayName: "Sunday",
    startTime: "13:00",
    title: "Jazz Notes Jazz Jam",
    detail:
      "Weekly Sunday-afternoon jazz jam — instrumentalists and singers welcome to join on the day. Doors 1pm, per the venue's own events page.",
    source: SPICE_OF_LIFE_SOURCE,
  },
  {
    id: "aintnothinbut-monday-bluesjam",
    placeName: "Ain't Nothin' But",
    address: "20 Kingly Street, Soho, London",
    postcode: "W1B 5PZ",
    dayName: "Monday",
    startTime: "20:00",
    title: "Monday Night Blues Jam",
    detail:
      "The Soho blues bar's famous Monday night Blues Jam, 8pm-1am — bring your instrument and sign up on the night.",
    source: AINT_NOTHIN_BUT_SOURCE,
  },
  {
    id: "troubadour-sunday-jazz",
    placeName: "Troubadour",
    address: "263-267 Old Brompton Road, Earls Court, London",
    postcode: "SW5 9JA",
    dayName: "Sunday",
    startTime: "20:00",
    title: "Jazz Sundays",
    detail:
      "Longstanding weekly jazz residency directed by Sebastiaan de Krom. Doors and table reservations 7:30pm; artists play 8pm-10:30pm. Booking recommended.",
    source: TROUBADOUR_SOURCE,
  },
];

// ---------------------------------------------------------------------------
// Row building (pure)
// ---------------------------------------------------------------------------

// Build weekly music-residency rows (B1 row contract, confidence:"listed" — a
// first-party published programme, not a per-night confirmation that this
// exact lineup plays this exact week). A residency whose weekly slot cannot
// be resolved (malformed day/time) is dropped, never guessed.
export function buildMusicResidencyRows({ residencies, from, venueIndex = null }) {
  const rows = [];
  for (const res of residencies ?? []) {
    const first = `${res?.firstDate}T00:00:00.000Z`;
    const startsAt = nextWeeklyOccurrence(res?.dayName, res?.startTime, res?.firstDate && first > from ? first : from);
    if (!startsAt) continue;
    if (typeof res.placeName !== "string" || res.placeName.length === 0) continue;
    if (typeof res.id !== "string" || res.id.length === 0) continue;
    // Validate title and detail at row build time (B1 contract requires both;
    // empty title would pass here but get silently dropped later by isValidWhatsOnRow,
    // so catch it now and count it toward the abort guard).
    if (typeof res.title !== "string" || res.title.length === 0) continue;
    if (typeof res.detail !== "string" || res.detail.length === 0) continue;

    const { checkedOn, ...source } = res.source;
    const row = {
      id: `music-${res.id}`,
      placeName: res.placeName,
      kind: "music",
      startsAt,
      title: res.title,
      detail: res.detail,
      source,
      observedAt: `${checkedOn}T00:00:00.000Z`,
      confidence: "listed",
    };
    if (res.venueId) row.venueId = res.venueId;
    else if (venueIndex) {
      const resolved = resolveVenueId(
        { name: res.placeName, address: res.address, postcode: res.postcode },
        venueIndex,
      );
      if (resolved) row.venueId = resolved;
    }
    rows.push(row);
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  return rows;
}
