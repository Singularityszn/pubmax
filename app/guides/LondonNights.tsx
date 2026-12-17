import type { Route } from "next";
import Link from "next/link";

import { mapSearchPostcode } from "@/lib/mapSearchIndex";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Pick = {
  id: string;
  postcode: string;
  area: string;
  reason: string;
  source: string;
  drink?: string;
};

type Occasion = {
  slug: string;
  title: string;
  advice: string;
  action: string;
  pubs: Pick[];
};

// Editorial picks checked against each operator on 17 December 2026.
// The links are evidence for the feature, never a confirmed booking or fixture.
const occasions: Occasion[] = [
  {
    slug: "after-work", title: "After-work drinks", action: "Pub website",
    advice: "Pick the station that suits the last person out of the office.",
    pubs: [
      { id: "venue-1lf3cw", postcode: "SE1 9JH", area: "Blackfriars",
        reason: "Meet by the Thames between Blackfriars station and Tate Modern.",
        source: "https://www.foundersarms.co.uk/" },
      { id: "venue-x8tw9t", postcode: "SW6 1LY", area: "Fulham Broadway",
        reason: "Walk from the Tube to North End Road for a drink in the back garden.",
        source: "https://www.cocktavern.co.uk/" },
    ],
  },
  {
    slug: "date-night", title: "Date night by the water", action: "Pub website",
    advice: "Start with a walk. Ask the pub for a quieter table if you want to talk.",
    pubs: [
      { id: "venue-1dafrop", postcode: "N1 8PZ", area: "Angel",
        reason: "Follow Regent’s Canal to this canalside pub on St Peter’s Street.",
        source: "https://www.thenarrowboatpub.com/" },
      { id: "venue-x2hh3d", postcode: "W6 9TD", area: "Hammersmith",
        reason: "Pair a Thames walk with dinner on Upper Mall.",
        source: "https://www.oldshiphammersmith.co.uk/" },
    ],
  },
  {
    slug: "group-bookings", title: "Group bookings and private rooms", action: "View spaces",
    advice: "Send the pub your date, time and headcount. Ask about deposits and minimum spend.",
    pubs: [
      { id: "venue-11lxzu", postcode: "SE10 9PD", area: "Greenwich",
        reason: "Ask about the Crows Nest for a private gathering on Ballast Quay.",
        source: "https://www.cuttysarkse10.co.uk/private-hire" },
      { id: "venue-jxen6y", postcode: "N1 9HF", area: "Angel",
        reason: "Compare rooftop drinks with a sit-down dinner on Pentonville Road.",
        source: "https://www.thecastleislington.co.uk/parties-and-events" },
    ],
  },
  {
    slug: "live-sport", title: "Live sport", action: "Check with the pub",
    advice: "Check the fixture and kick-off time with the pub before you travel.",
    pubs: [
      { id: "venue-g13t28", postcode: "SW18 1TF", area: "Wandsworth Town",
        reason: "Check the pub’s sports listings for rugby and football on Old York Road.",
        source: "https://www.almawandsworth.com/live-sports/" },
      { id: "venue-rks0cf", postcode: "SW11 1NT", area: "Clapham Junction",
        reason: "Ask which screens will show the football, rugby or cricket.",
        source: "https://www.thenorthcote.co.uk/" },
    ],
  },
  {
    slug: "alcohol-free", title: "Alcohol-free drinks", action: "Drinks menu",
    advice: "Check the label and ask which alcohol-free drinks are in stock.",
    pubs: [
      { id: "venue-6yj07d", postcode: "SW9 8AG", area: "Brixton",
        drink: "Guinness 0.0", reason: "Ferndale Road",
        source: "https://dukeofedinburghpub.com/drinks-menu/" },
      { id: "venue-1belpvq", postcode: "NW4 3UT", area: "Hendon",
        drink: "Peroni 0.0", reason: "Vivian Avenue",
        source: "https://www.thebodhranpub.com/drinks-menu" },
    ],
  },
];

async function checkedPick(pick: Pick) {
  if (isVerifiedClosedVenue(pick.id)) return null;
  const venue = await getVenueDetail(pick.id);
  if (!venue || venue.id !== pick.id || !isPubVenueKind(venue.kind) ||
      mapSearchPostcode(venue.address) !== pick.postcode) return null;
  if (pick.drink) {
    const read = await ukPriceBundleRowsFor(pick.id);
    if (read.status !== "ready" || !authoritativeBundleRows(read.rows).some((row) =>
      row.venueId === pick.id && row.category === "alcohol-free" && row.standing === "listed" &&
      row.drinkLabel === pick.drink && row.sourceUrl === pick.source,
    )) return null;
  }
  return { ...pick, name: venue.name };
}

export async function londonNights() {
  const sections = await Promise.all(occasions.map(async (occasion) => {
    const choices = await Promise.all(occasion.pubs.map(checkedPick));
    return { ...occasion, pubs: choices.filter((pub) => pub !== null) };
  }));
  return sections.filter(({ pubs }) => pubs.length);
}

export default function LondonNights({ sections }: { sections: Awaited<ReturnType<typeof londonNights>> }) {
  if (!sections.length) return null;
  return (
    <section className="guidesSection guidesNights" aria-labelledby="london-nights">
      <h2 className="guidesSectionTitle" id="london-nights">Where to meet in London</h2>
      {sections.map(({ slug, title, advice, pubs, action }) => (
        <details key={slug}>
          <summary>{title}</summary>
          <div className="guidesWalk" id={slug}>
            <p className="guidesSectionDek">{advice}</p>
            {pubs.map(({ id, area, name, source, reason, drink }) => (
              <div key={id} className="guidesNightPub">
                <h3>{name} · {area}</h3>
                <p>{drink ? `${drink} on ${reason}.` : reason}</p>
                <div className="guidesMore guidesLinks">
                  <Link prefetch={false} href={`/pubs/${encodeURIComponent(id)}` as Route} aria-label={`View pub: ${name} in ${area}`}>View pub</Link>
                  <a href={source} target="_blank" rel="noopener noreferrer" aria-label={`${action}: ${name} in ${area}`}>{action}</a>
                </div>
              </div>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
