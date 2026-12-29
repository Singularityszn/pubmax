import { mkdir, writeFile } from "node:fs/promises";

// The map reads the list after its pins, to learn which pubs have a drink deal.
// A sheet then reads the one pack that holds its pub.
const { offerVenueIds, offerPacks, mapDrinkPubs } = await import("../lib/publishedOfferPacks.ts");
const packs = offerPacks();
await mkdir("public/data/offers", { recursive: true });
await Promise.all([
  writeFile("public/data/offers/timed-drinks.json", JSON.stringify(mapDrinkPubs())),
  writeFile("public/data/offer_venue_ids.json", JSON.stringify(offerVenueIds)),
  ...packs.map((pack, index) => writeFile(`public/data/offers/${index}.json`, JSON.stringify(pack))),
]);
console.log("Listed %d pubs with a drink deal in %d packs.", offerVenueIds.length, packs.length);
