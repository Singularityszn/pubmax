// A branch can move to a new map object without changing its offer.
// Bind only the reviewed source and location. Keep its dates, terms and address.
// The Little Beech menu and building both give 158 Halesowen Street and
// beechtreeinn.co.uk. This offer match does not transfer any other history.
type OfferPin = { venueId: string; name: string; lat: number; lng: number };
const reviewed = new Map<string, { source: string; pin: OfferPin }>([
  ["venue-uk-n14073585201", {
    source: "https://www.flaminggrillpubs.co.uk/pubs/merseyside/hare-and-hounds/deals/great-pints",
    pin: { venueId: "venue-uk-w1595575677", name: "HARE & HOUNDS", lat: 53.39907, lng: -2.82139 },
  }],
  ["venue-uk-n282935131", {
    source: "https://www.buildersarmsknutsford.co.uk/",
    pin: { venueId: "venue-uk-w1592324512", name: "Builders Arms", lat: 53.30202, lng: -2.36578 },
  }],
  ["venue-uk-n338352853", {
    source: "https://beechtreeinn.co.uk/",
    pin: { venueId: "venue-uk-w579339626", name: "The Little Beech", lat: 52.47492, lng: -2.0404 },
  }],
  ["venue-uk-n498917270", {
    source: "https://pubwatchuk.co.uk/north-west/venue/rural-west-midlands--the-swan-chequers--n498917270",
    pin: { venueId: "venue-uk-w772675248", name: "The Swan & Chequers", lat: 53.14459, lng: -2.36405 },
  }],
  ["venue-uk-n631941701", {
    source: "https://www.tafarnyfelinpub.co.uk/",
    pin: { venueId: "venue-uk-w1365720134", name: "Tafarn-y-Felin", lat: 51.70389, lng: -4.13688 },
  }],
  ["venue-uk-n768553214", {
    source: "https://www.royaloakexminster.com/drink/",
    pin: { venueId: "venue-uk-w992548299", name: "The Royal Oak", lat: 50.67549, lng: -3.48996 },
  }],
  ["venue-uk-n795218446", {
    source: "https://gatehousetyldesley.co.uk/wp-content/uploads/sites/123/2026/10/Gatehouse-Drinks-OCT26-FINAL.pdf",
    pin: { venueId: "venue-uk-w1571562710", name: "The Gatehouse", lat: 53.51389, lng: -2.45128 },
  }],
  ["venue-uk-w89719962", {
    source: "https://www.therisingse1.com/",
    pin: { venueId: "venue-uk-n14307698829", name: "The Rising", lat: 51.49472, lng: -0.09304 },
  }],
  ["venue-uk-n334369944", {
    source: "https://starinshoreditch.co.uk/food-drinks/",
    pin: { venueId: "venue-uk-n334369944", name: "The Star in Shoreditch", lat: 51.52657, lng: -0.08418 },
  }],
  ["venue-uk-n349175366", {
    source: "https://www.durhamoxshrewley.co.uk/food-drink/",
    pin: { venueId: "venue-uk-n349175366", name: "The Durham Ox", lat: 52.30142, lng: -1.69067 },
  }],
  ["venue-uk-n6095245686", {
    source: "https://www.thewhitakersarms.co.uk/offers",
    pin: { venueId: "venue-uk-n6095245686", name: "The Whitakers Arms", lat: 53.76198, lng: -2.35111 },
  }],
  ["venue-uk-n1578450537", {
    source: "https://www.albertvaultsholyhead.co.uk/offers",
    pin: { venueId: "venue-uk-n1578450537", name: "Albert Vaults", lat: 53.31242, lng: -4.63287 },
  }],
  ["venue-uk-n3649489849", {
    source: "https://pubwatchuk.co.uk/scotland/venue/edinburgh--ryan-s-bar--n3649489849",
    pin: { venueId: "venue-uk-n3649489849", name: "Ryan's of Edinburgh", lat: 55.95041, lng: -3.2083 },
  }],
  ["venue-uk-w1213682898", {
    source: "https://www.thelionatickleton.co.uk/",
    pin: { venueId: "venue-uk-w1213682898", name: "The Lion at Ickleton", lat: 52.0718, lng: 0.17675 },
  }],
  ["venue-uk-w97685952", {
    source: "https://theroyalsutton.co.uk/food-drink/",
    pin: { venueId: "venue-uk-w97685952", name: "The Royal", lat: 52.56646, lng: -1.82356 },
  }],
]);

// Former premises, or no confirmed successor. Keep the original evidence
// so another venue at that address cannot inherit the offer.
const withdrawn = new Map([
  ["venue-uk-n1673581980", "https://www.franklynsbar.co.uk/offersandtablepackages"],
  ["venue-uk-w135794570", "https://www.redadmiralruncorn.co.uk/"],
  ["venue-uk-w193375861", "https://pubwatchuk.co.uk/london/venue/london--sports-bar-grill--w193375861"],
  ["venue-uk-n4516764294", "https://pubwatchuk.co.uk/north-east/venue/newcastle--revolucion-de-cuba--n4516764294"],
]);

/** Null withholds a former offer. Undefined keeps an unaffected source. */
export function reviewedOfferLocation(venueId: string, source: string): OfferPin | null | undefined {
  if (withdrawn.get(venueId) === source) return null;
  const review = reviewed.get(venueId);
  if (!review) return undefined;
  if (review.source === source) return review.pin;
  return review.pin.venueId === venueId ? undefined : null;
}
