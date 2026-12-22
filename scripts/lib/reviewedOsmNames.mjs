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

/** The name a published OSM place shows: the tag, or its reviewed correction. */
export function publishedOsmName(place) {
  const tagged = typeof place?.name === "string" ? place.name.trim() : "";
  const review = REVIEWED_NAMES.get(place?.osmId);
  return review?.tagged === tagged ? review.name : tagged;
}
