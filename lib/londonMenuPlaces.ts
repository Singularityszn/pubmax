import type { LondonVenue } from "@/lib/londonVenueShards";

export type LondonMenuPlace = LondonVenue & { kind: "cafe" | "club" };

// Reviewed locations only. Coordinates and addresses come from OpenStreetMap
// contributors (ODbL). The active London and work spot packs are checked in tests.
// No prices or pub ranking attributes travel with this list.
const menus: readonly LondonMenuPlace[] = [
  { id: "venue-osm-n6606364375", name: "8 Rocks", kind: "cafe",
    address: "238, High Road, IG10 1RB", lat: 51.64862, lng: 0.05603 },
  { id: "venue-osm-n6780805082", name: "Beans & Barley", kind: "cafe",
    address: "595-597, Green Lanes, London, N8 0RE", lat: 51.58438, lng: -0.10033 },
  { id: "venue-osm-w189046133", name: "Bloom", kind: "cafe",
    address: "70, Westow Hill, London, SE19 1SB", lat: 51.41958, lng: -0.07964 },
  { id: "venue-osm-n13950923684", name: "Bob's Your Uncle", kind: "cafe",
    address: "", lat: 51.49148, lng: 0.06916 },
  { id: "venue-osm-w1319020186", name: "Cafe 108", kind: "cafe",
    address: "108, Ardleigh Green Road, Hornchurch, RM11 2SH", lat: 51.5839, lng: 0.22088 },
  { id: "venue-osm-w290406003", name: "Cakes & Bubbles by Albert Adrià", kind: "cafe",
    address: "70, Regent Street, London, W1B 4DY", lat: 51.51007, lng: -0.13614 },
  { id: "venue-osm-n11936833921", name: "Carbon Kopi", kind: "cafe",
    address: "1, Hazlebury Road, London, SW6 2NA", lat: 51.47263, lng: -0.19144 },
  { id: "venue-osm-n7239517013", name: "Coffee Matters", kind: "cafe",
    address: "157, Bethnal Green Road, London, E2 7DG", lat: 51.52553, lng: -0.07048 },
  { id: "venue-osm-n5793290581", name: "Comptoir Café & Wine", kind: "cafe",
    address: "21-22, Weighhouse Street, London", lat: 51.51337, lng: -0.14995 },
  { id: "venue-osm-n13274221224", name: "Emath Cafe", kind: "cafe",
    address: "", lat: 51.50472, lng: -0.33447 },
  { id: "venue-osm-n10687837316", name: "Feather & Heart", kind: "cafe",
    address: "4, Brentford Lock", lat: 51.48259, lng: -0.31086 },
  { id: "venue-osm-n13620064643", name: "Finsbury Park Cafe", kind: "cafe",
    address: "Endymion Road, London, N4 2NQ", lat: 51.57005, lng: -0.10348 },
  { id: "venue-osm-w98668503", name: "Finsbury Square Garden", kind: "cafe",
    address: "", lat: 51.52094, lng: -0.08628 },
  { id: "venue-osm-n4005692200", name: "Frame Cafe & Bar", kind: "cafe",
    address: "7, Clifton Terrace, London, N4 3JP", lat: 51.56558, lng: -0.10821 },
  { id: "venue-osm-n13784492677", name: "Green & Bean", kind: "cafe",
    address: "", lat: 51.33383, lng: -0.26506 },
  { id: "venue-osm-n11099362144", name: "Kapucin", kind: "cafe",
    address: "18b, Hill Rise, Richmond, TW10 6UA", lat: 51.45791, lng: -0.30489 },
  { id: "venue-osm-n14084306844", name: "Kavilla", kind: "cafe",
    address: "", lat: 51.50042, lng: 0.02871 },
  { id: "venue-osm-n11517569970", name: "Mileto Caffè", kind: "cafe",
    address: "2, Engineers Way, Wembley, HA9 0JP", lat: 51.55832, lng: -0.27647 },
  { id: "venue-osm-n13462905166", name: "Milksha", kind: "cafe",
    address: "65, Shaftesbury Avenue, London, W1D 6LH", lat: 51.5121, lng: -0.13197 },
  { id: "venue-osm-w369231406", name: "National Liberal Club", kind: "club",
    address: "1, Whitehall Place, London, SW1A 2HD", lat: 51.50614, lng: -0.12383 },
  { id: "venue-osm-n11112726105", name: "Nessa Soho", kind: "cafe",
    address: "86, Brewer Street, London", lat: 51.51065, lng: -0.13724 },
  { id: "venue-osm-w927799904", name: "Notting Hill Coffee Project", kind: "cafe",
    address: "63, Notting Hill Gate, London", lat: 51.50885, lng: -0.19658 },
  { id: "venue-osm-n11533673446", name: "Ocean Bells", kind: "cafe",
    address: "133, High Street, Watford, WD17 2ER", lat: 51.65394, lng: -0.39327 },
  { id: "venue-osm-n638752885", name: "Old London Road cafe", kind: "cafe",
    address: "52, Old London Road, Kingston upon Thames, KT2 6QF", lat: 51.41066, lng: -0.29856 },
  { id: "venue-osm-n1538908193", name: "Ollie's Cafe", kind: "cafe",
    address: "94, Seven Sisters Road, London, N7 6AE", lat: 51.55956, lng: -0.11593 },
  { id: "venue-osm-n3447385082", name: "Phillies Cafe", kind: "cafe",
    address: "2A, Phillimore Gardens", lat: 51.49981, lng: -0.19764 },
  { id: "venue-osm-n13652636602", name: "Piccolo Cafe", kind: "cafe",
    address: "106, High Street, Beckenham, BR3 1EB", lat: 51.40778, lng: -0.02569 },
  { id: "venue-osm-n8327915828", name: "Pinnocks Coffee", kind: "cafe",
    address: "High Street, Ripley, GU23 6AF", lat: 51.29992, lng: -0.49319 },
  { id: "venue-osm-w545266977", name: "Putt-in-the-Park", kind: "cafe",
    address: "", lat: 51.47577, lng: -0.16157 },
  { id: "venue-osm-n9573404036", name: "Saffi", kind: "cafe",
    address: "63, Violet Road, London", lat: 51.51929, lng: -0.01684 },
  { id: "venue-osm-w157236283", name: "Santo Remedio", kind: "cafe",
    address: "55, Great Eastern Street, London, EC2A 3HP", lat: 51.52452, lng: -0.08089 },
  { id: "venue-osm-n339863099", name: "Sawyer & Gray", kind: "cafe",
    address: "290, St Paul's Road, London, N1 2LH", lat: 51.54627, lng: -0.10114 },
  { id: "venue-osm-w1109765987", name: "Smugglers SW", kind: "cafe",
    address: "58, Lower Richmond Road, London, SW15 1JT", lat: 51.46762, lng: -0.22008 },
  { id: "venue-osm-n7062214208", name: "TABxTAB", kind: "cafe",
    address: "14-16, Westbourne Grove, London", lat: 51.51578, lng: -0.18959 },
  { id: "venue-osm-n13575526677", name: "Tao Cafe", kind: "cafe",
    address: "2A, Ruskin Square, Croydon, CR0 2WF", lat: 51.37592, lng: -0.09465 },
  { id: "venue-osm-n1344428619", name: "The Electric Elephant Cafe & Gallery", kind: "cafe",
    address: "186a, Crampton Street, London, SE17 3AE", lat: 51.48965, lng: -0.09934 },
  { id: "venue-osm-w276191140", name: "The Tea House Theatre", kind: "cafe",
    address: "139, Vauxhall Walk, London, SE11 5HL", lat: 51.48815, lng: -0.12054 },
  { id: "venue-osm-w1086507379", name: "Urban Social Coffee", kind: "cafe",
    address: "334, Mare Street, London, E8 1HA", lat: 51.54686, lng: -0.05482 },
  { id: "venue-osm-n331880909", name: "Urban Social Coffee", kind: "cafe",
    address: "236, Upper Street, London, N1 1RU", lat: 51.54474, lng: -0.10357 },
];

export function londonMenuPlace(id: string) {
  return menus.find((place) => place.id === id);
}

function words(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

const index = menus.map((place) => ({ place, label: words(place.name) }));

export function isExactMenuName(place: LondonMenuPlace, input: string) {
  const label = words(place.name);
  const term = words(input);
  return term === label || term === label.replace(/^the /, "");
}

export function londonMenuMatches(input: string) {
  const term = words(input);
  if (term.length < 4 || term === "cafe" || term === "coffee" || term === "club") return [];
  return index.filter(({ label }) => label.startsWith(term) || label.replace(/^the /, "").startsWith(term))
    .slice(0, 3).map(({ place }) => place);
}
