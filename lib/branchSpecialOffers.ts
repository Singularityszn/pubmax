import chain from "@/data/winter_chain_offers.json";
import independent from "@/data/independent_pub_offers.json";
import craftUnion from "@/data/craft_union_offers.json";

type SpecialOfferBranch = {
  name: string;
  address: string;
  source: string;
  checkedAt: string;
  offers: { title: string; terms: string }[];
};

// Only the participating weekly branches advertise these untimed deals.
// A pub with just the alcohol-free pair must never inherit the other offers.
export const specialOfferEntries: [string, SpecialOfferBranch][] = [
  ...Object.entries(independent.branches),
  ...chain.weekly.map(({ venueId, name, address, source, checkedAt }): [string, SpecialOfferBranch] => [
    venueId, { name, address, source, checkedAt, offers: chain.bottleAndSpiritOffers },
  ]),
];

export const untimedDealVenueIds = [...Object.keys(craftUnion.branches), ...specialOfferEntries.map(([id]) => id)];

export const specialOfferNotice = independent.notice;
