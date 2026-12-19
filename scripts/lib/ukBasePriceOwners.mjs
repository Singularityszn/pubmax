import { reviewedOsmTwins } from "./ukBaseOsmTwins.mjs";

export function ukBaseVenueId(osmId) {
  if (typeof osmId !== "string") return null;
  const match = /^(node|way|relation)\/(\d+)$/.exec(osmId.trim());
  return match ? `venue-uk-${match[1][0]}${match[2]}` : null;
}

export function baseRefForPrice(id) {
  return typeof id === "string" && id.startsWith("venue-uk-") ? id.slice("venue-uk-".length) : null;
}

export function addReviewedTwinOwners(owners, servedRefs, snapshotPubs, pubIdentities) {
  // The source still identifies the original building. Carry the verified
  // listing to the surviving pin only after the shard build merged this pair.
  const snapshotByRef = new Map(snapshotPubs.map((pub) => [baseRefForPrice(ukBaseVenueId(pub.osmId)), pub]));
  for (const [way, node] of reviewedOsmTwins(snapshotByRef)) {
    if (servedRefs.has(way) || !servedRefs.has(node)) continue;
    owners.set(way, owners.get(node) ?? `venue-uk-${node}`);
    const building = pubIdentities.get(snapshotByRef.get(way).osmId);
    const website = snapshotByRef.get(node).website;
    if (building && !building.website && website) building.twinWebsite = website;
  }
}
