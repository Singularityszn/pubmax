// OSM name tags that say what happened to a place, not what its sign says. Each
// row names the record at the same address that gives the pub's name. A row holds
// only while OSM still has the old text, so a corrected tag wins. An empty place
// also has a row in data/confirmed_pub_closures.json.
const REVIEWED_NAMES = new Map([
  // https://camra.org.uk/pubs/church-house-inn-bollington-173509
  ["node/317041775", { tagged: "Church House Inn (closed)", name: "Church House Inn" }],
  // https://camra.org.uk/pubs/kings-arms-crewe-136275
  ["way/798966948", { tagged: "The Kings Arms [closed]", name: "The Kings Arms" }],
  // https://camra.org.uk/pubs/golden-lion-ashton-hayes-137054
  ["way/373195841", { tagged: "The Golden Lion (closed - under reurbishment)", name: "The Golden Lion" }],
  // https://thanet.camra.org.uk/viewnode.php?id=185686
  ["node/29031404", { tagged: "Closed public House.", name: "The Ravensgate" }],
  // https://camra.org.uk/pubs/lion-telford-131148
  ["node/461058563", { tagged: "Derelict", name: "Lion" }],
]);

// These two menus give the trading name at the same address. A new
// operator, address or corrected OSM name takes precedence.
const BAR_SPELLINGS = new Map([
  ["node/4513906045", {
    tagged: "Cup & Caric", name: "Cup & Craic", website: "https://www.irishtavernncl.co.uk/",
    address: "25, Collingwood Street, Newcastle upon Tyne, NE1 1JE",
  }],
  ["node/9604226192", {
    tagged: "Frederico", name: "Federico", website: "https://www.federicowinebar.com/",
    address: "50, Pall Mall, Manchester, M2 1AQ",
  }],
]);

// OSM gives no name tag at these exact points. A change to the point,
// address or supporting tag restores the usual unnamed pin.
// https://gatehousetyldesley.co.uk/ confirms the former point on Cherington Drive.
// Wetherspoon branch 7615 says W1D 7EJ. OSM says W1D 7EP. The street
// number, opening date, branch URL and operator agree. Keep OSM's postcode.
const HALL = "https://www.jdwetherspoon.com/pubs/the-piccadilly-hall-london/";
const BROOK = "https://www.brookgreenhotel.co.uk/";
const BEAR = "https://thebearspaw.co.uk/";
const ROSTREVOR = "https://therostrevorinn.com/folk-club/gatehouse/";
const SHOEBURY = "https://angelinnpub.co.uk/contact-us/";
const UNNAMED_REVIEWS = new Map([
  // The pub gives Parsons Corner, SS3 8UD. The FSA register identifies the same
  // inn on North Shoebury Road within 7 m (https://ratings.food.gov.uk/business/512846).
  ["way/1534692609", {
    source: SHOEBURY, name: "The Angel Inn", address: null,
    lat: 51.5448921, lng: 0.7782707,
  }],
  // The inn places Crawfords Bar at 33-35 Bridge Street. Both County Down
  // records are within 10 m of this building. INF at 37 is a different way.
  ["way/849476803", {
    source: ROSTREVOR, name: "The Rostrevor Inn", address: null,
    lat: 54.1004879, lng: -6.197252,
  }],
  // Young's hotel at 170 is distinct from Smith's Cocktail Bar downstairs.
  ["way/148755881", {
    source: BROOK, name: "Brook Green Hotel", address: "170, Shepherds Bush Road, London, W6 7PB",
    lat: 51.4973241, lng: -0.2230041,
  }],
  // The operator's menu gives School Lane, Warmingham, CW11 3QN. Chester has a different pub.
  ["way/1442617439", {
    source: BEAR, name: "The Bear’s Paw", address: "School Lane, CW11 3QN",
    lat: 53.1465778, lng: -2.4374293,
  }],
  ["node/14372547775", {
    source: HALL, name: "Piccadilly Hall", address: "30, Shaftesbury Avenue, W1D 7EP",
    lat: 51.5110272, lng: -0.1334668,
  }],
  ["way/1571562710", {
    source: "The Gatehouse", name: "The Gatehouse", address: "Cherington Drive, Tyldesley, M29 8WE",
    lat: 53.513888, lng: -2.4512778,
  }],
]);

function reviewedAt(place) {
  const review = UNNAMED_REVIEWS.get(place?.osmId);
  return review && place.amenity === "pub" && place.address === review.address &&
    place.lat === review.lat && place.lng === review.lng ? review : null;
}

/** Retain only the public evidence checked for reviewed locations. */
export function unnamedPubEvidence(place, tags) {
  const review = reviewedAt(place);
  if (!review || tags.disused === "yes" || tags.abandoned === "yes" || tags.closed === "yes" || tags.end_date) return null;
  if (tags["contact:website"] && tags["contact:website"] !== review.source) return null;
  if (review.source === ROSTREVOR || review.source === SHOEBURY) {
    // There was no address tag. Recheck this match if the building gains new tags.
    return tags.amenity === "pub" && tags.building === "yes" && Object.keys(tags).length === 2 ? review.source : null;
  }
  if (review.source === BROOK) {
    return tags.building === "hotel" && tags.brand === "Young's" && tags.operator === "Youngs" &&
      (!tags.website || tags.website === BROOK) ? BROOK : null;
  }
  if (review.source === BEAR) {
    return tags.website === BEAR && tags["addr:housename"] === "Bear's Paw Hotel" &&
      tags.building === "yes" && !tags.brand && !tags.operator ? BEAR : null;
  }
  if (review.source === HALL) {
    return tags.website === HALL && tags.brand === "Wetherspoon" && tags.start_date === "2026-11-17" ? HALL : null;
  }
  return tags["addr:housename"] === review.source ? review.source : null;
}

/** The name a published OSM place shows: the tag, or its reviewed correction. */
export function publishedOsmName(place) {
  const tagged = typeof place?.name === "string" ? place.name.trim() : "";
  if (!tagged && place?.nameEvidence) {
    const verified = reviewedAt(place);
    if (verified?.source === place.nameEvidence) return verified.name;
  }
  const bar = BAR_SPELLINGS.get(place?.osmId);
  if (bar && place.amenity === "bar" && bar.tagged === tagged &&
    bar.address === place.address && bar.website === place.website) return bar.name;
  const review = REVIEWED_NAMES.get(place?.osmId);
  return review?.tagged === tagged ? review.name : tagged;
}
