const MEMBERS_CLUB_NAME = /\b(?:social|working men['’]?s|members['’]?|cricket(?: & sports)?|golf|conservative|labour) club$/i;
const MEMBER_CLUB_IDS = new Set([
  "node/1946864088", // https://camra.org.uk/pubs/heartlands-club-birmingham-121575
  "venue-bhm-9ix5to", // https://hallgreenhgclub.com/about
  "venue-bhm-8b93dn",
]);

export function isBirminghamMembersClub(pub) {
  return pub.kind === "club" || MEMBERS_CLUB_NAME.test(String(pub.name ?? "").trim())
    || MEMBER_CLUB_IDS.has(pub.osmId)
    || MEMBER_CLUB_IDS.has(pub.id);
}

export function birminghamMemberClubOsmIds(pubs) {
  return new Set(pubs.filter(isBirminghamMembersClub).map((pub) => pub.osmId));
}
