import type { LondonVenue } from "@/lib/londonVenueShards";

type LondonMenuPlace = LondonVenue & { kind: "cafe" | "club" };

// Coordinates and street addresses come from OpenStreetMap contributors (ODbL).
// Alzo, An Other Cup, Espress-Mo and Old Station Yard use operator details where the
// pin omits the street or gives another frontage or postcode.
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
  { id: "venue-osm-w1188659927", name: "215 Hackney", kind: "cafe",
    address: "215, Stoke Newington High Street, London", lat: 51.5633, lng: -0.07341 },
  { id: "venue-osm-n9935461681", name: "Alzo Cafe", kind: "cafe",
    address: "28 Friern Barnet Road, London, N11 1NA", lat: 51.61582, lng: -0.14313 },
  { id: "venue-osm-n5221515321", name: "An Other Cup", kind: "cafe",
    address: "The Maqam Centre, Wrentham Avenue, London NW10 3HJ", lat: 51.53749, lng: -0.21611 },
  { id: "venue-osm-n6326689591", name: "Avobar", kind: "cafe",
    address: "60, Chiltern Street, London, W1U 7RB", lat: 51.51955, lng: -0.15503 },
  { id: "venue-osm-n13198653729", name: "Barnaby & Boo's", kind: "cafe",
    address: "54, High Street, New Malden, KT3 4EZ", lat: 51.40185, lng: -0.25604 },
  { id: "venue-osm-n9338919147", name: "Bartons", kind: "cafe",
    address: "25, Dockhead, London, SE1 2BS", lat: 51.5003, lng: -0.07248 },
  { id: "venue-osm-n9656727010", name: "Boba & Co", kind: "cafe",
    address: "90, Plumstead High Street, London", lat: 51.48741, lng: 0.09209 },
  { id: "venue-osm-w70609398", name: "Bread and Bean", kind: "cafe",
    address: "37;37A, Junction Road, London, N19 5QU", lat: 51.56437, lng: -0.1349 },
  { id: "venue-osm-n4776491865", name: "Chapter 72", kind: "cafe",
    address: "72, Bermondsey Street, London, SE1 3UD", lat: 51.50142, lng: -0.08227 },
  { id: "venue-osm-w620319785", name: "Deer Cafe", kind: "cafe",
    address: "54, Coombe Road, Kingston upon Thames, KT2 7AF", lat: 51.41237, lng: -0.28702 },
  { id: "venue-osm-n5460589021", name: "El Ganso Cafe", kind: "cafe",
    address: "59-61, Broadway Market, London, E8 4PH", lat: 51.53718, lng: -0.06148 },
  { id: "venue-osm-w999815154", name: "Espress-Mo", kind: "cafe",
    address: "79-81 Hammersmith Road, London, W14 8UZ", lat: 51.49502, lng: -0.21116 },
  { id: "venue-osm-w474491361", name: "Ethical Bean Company", kind: "cafe",
    address: "41, Dace Road, London, E3 2NG", lat: 51.53779, lng: -0.02397 },
  { id: "venue-osm-w203599009", name: "George's Cafe Brockley", kind: "cafe",
    address: "199, Brockley Road, London, SE4 2RS", lat: 51.46377, lng: -0.0359 },
  { id: "venue-osm-w1067868573", name: "La Mela", kind: "cafe",
    address: "25-27, Marsh Hill, London, E9 5QA", lat: 51.54967, lng: -0.0366 },
  { id: "venue-osm-n12798084428", name: "Lavelle", kind: "cafe",
    address: "38, Rathbone Place, London", lat: 51.5174, lng: -0.13405 },
  { id: "venue-osm-n14052521019", name: "Love Walk Cafe", kind: "cafe",
    address: "12, Jerdan Place, London, SW6 1BH", lat: 51.48067, lng: -0.1986 },
  { id: "venue-osm-n8910681359", name: "Luka Caffe", kind: "cafe",
    address: "1, High Street, London, N8 7PS", lat: 51.5877, lng: -0.11906 },
  { id: "venue-osm-n14169958615", name: "Matt's", kind: "cafe",
    address: "773, Fulham Road, London, SW6 5HA", lat: 51.47649, lng: -0.20394 },
  { id: "venue-osm-n4437531398", name: "Nar Cafe", kind: "cafe",
    address: "Goodchild Road, London, N4 2LZ", lat: 51.57122, lng: -0.08994 },
  { id: "venue-osm-w372598757", name: "No 60 Brasserie", kind: "cafe",
    address: "60, Newington Green, London, N16 9PX", lat: 51.55122, lng: -0.08623 },
  { id: "venue-osm-n13652455081", name: "Rendez - Vous", kind: "cafe",
    address: "94, High Street, Beckenham, BR3 1ED", lat: 51.40799, lng: -0.02549 },
  { id: "venue-osm-n4661382850", name: "Shepperton Café Bar", kind: "cafe",
    address: "Halliford Road, Upper Halliford/Shepperton, TW17 8SG", lat: 51.39922, lng: -0.42939 },
  { id: "venue-osm-n14014754401", name: "Suzette Garden", kind: "cafe",
    address: "5, Seaforth Place, London, SW1E 6AB", lat: 51.49756, lng: -0.1367 },
  { id: "venue-osm-n3573166721", name: "Tarla Cafe & Grill", kind: "cafe",
    address: "11, New Parade, Ashford, TW15 2UF", lat: 51.4346, lng: -0.46586 },
  { id: "venue-osm-n5803989853", name: "The Old Station Yard Cafe", kind: "cafe",
    address: "186 Wood Street, London, E17 3NA", lat: 51.58613, lng: -0.00282 },
  { id: "venue-osm-n8082069829", name: "Toconoco", kind: "cafe",
    address: "28, Hertford Road, London", lat: 51.53838, lng: -0.07821 },
  { id: "venue-osm-n12690740601", name: "Tokyo Bagel", kind: "cafe",
    address: "101B, Lower Marsh, London, SE1 7AB", lat: 51.50123, lng: -0.11216 },
  { id: "venue-osm-w132681393", name: "Toto Lounge", kind: "cafe",
    address: "520, Green Lanes, London, N4 1DR", lat: 51.57697, lng: -0.09828 },
  { id: "venue-osm-n12110401801", name: "Vintage Cafe", kind: "cafe",
    address: "17, Cheshire Street, London, E2 6EL", lat: 51.52359, lng: -0.07062 },
];

export function londonMenuPlace(id: string) {
  return menus.find((place) => place.id === id);
}

export function menuNameWords(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

const index = menus.map((place) => ({ place, label: menuNameWords(place.name) }));

export function isExactMenuName(place: { name: string }, input: string) {
  const label = menuNameWords(place.name);
  const term = menuNameWords(input);
  return term === label || term === label.replace(/^the /, "");
}

export function londonMenuMatches(input: string) {
  const term = menuNameWords(input);
  if (term.length < 4 || term === "cafe" || term === "coffee" || term === "club") return [];
  return index.filter(({ label }) => label.startsWith(term) || label.replace(/^the /, "").startsWith(term))
    .slice(0, 3).map(({ place }) => place);
}
