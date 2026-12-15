export const OSM_PUB_FACTS_TRACING_INCLUDE = "./data/osm/facts/london_pub_facts.json";

// The national pub index and London facts refresh at different times.
// These OSM objects were replaced between the October and December 2026
// reads. Each pair has the same name, one successor and less than 20 m
// between points. Keep the actual source object when an older key is used.
const REDRAWN_PUBS = [
  ["node/50453906", "way/1569612319"], // The Duke of Cambridge
  ["node/50453784", "way/1569612316"], // The White Hart Inn
  ["way/775813753", "node/14321457957"], // The Rose
  ["way/89719962", "node/14307698829"], // The Rising
  ["node/255959341", "way/1350756618"], // The Bollo
  ["way/151789101", "way/1587081747"], // The Devonshire Arms
  ["node/306966699", "way/553743745"], // The Royal Sovereign
  ["node/672835711", "way/1569527469"], // The Alfred Herring
  ["node/61947415", "way/1567411513"], // The Hop Poles
];

export function addRedrawnPubKeys(byOsmId) {
  for (const [former, current] of REDRAWN_PUBS) {
    const facts = byOsmId.get(current);
    if (facts && !byOsmId.has(former)) byOsmId.set(former, facts);
  }
}
