import { cruz, legacyLounge, musicHall } from "@/lib/ukBaseClubs";
import { legacyBooths } from "@/lib/clubNightOffers";
import { cruzAppOffers } from "@/lib/northernClubOffers";
import { musicHallDeals } from "@/lib/brightonClubOffers";
import chain from "@/data/winter_chain_offers.json";
import independent from "@/data/independent_pub_offers.json";
import { reviewedOfferLocation } from "@/lib/reviewedOfferLocations";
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
const branchEntries: [string, SpecialOfferBranch][] = [
  ...Object.entries(independent.branches),
  ...chain.weekly.map(({ venueId, name, address, source, checkedAt }): [string, SpecialOfferBranch] => [
    venueId, { name, address, source, checkedAt, offers: chain.bottleAndSpiritOffers },
  ]),
];

const specialOfferEntries = branchEntries.flatMap<[string, SpecialOfferBranch]>(([id, branch]) => {
  const location = reviewedOfferLocation(id, branch.source);
  if (location === null) return [];
  return [[location?.venueId ?? id, branch]];
});

export const untimedDealVenueIds = [musicHall.id, cruz.id, legacyLounge.id, ...Object.keys(craftUnion.branches), ...specialOfferEntries.map(([id]) => id)];

export type UntimedDeal = { title: string; terms: string; url?: string };

// One branch's untimed deals, resolved to what its card shows.
// A chain card carries the operator's shared terms. An independent card links its own source.
export type UntimedBranchOffers = {
  checkedAt: string;
  notice: string;
  venueName?: string;
  deals: UntimedDeal[];
  chainTerms?: { text: string; source: string };
  source?: string;
};

const chainBranches = new Map(Object.entries(craftUnion.branches));
const independentBranches = new Map(specialOfferEntries);

export function untimedBranchOffers(venueId: string): UntimedBranchOffers | undefined {
  if (venueId === musicHall.id) return musicHallDeals;
  if (venueId === cruz.id) return cruzAppOffers;
  if (venueId === legacyLounge.id) return legacyBooths;
  const branch = chainBranches.get(venueId);
  if (branch) {
    return {
      checkedAt: branch.checkedAt,
      notice: craftUnion.notice,
      deals: branch.offers.flatMap((index) => {
        const item = craftUnion.variants[index];
        if (!item) return [];
        const url = `https://www.craftunionpubs.com/pubs/${branch.slug}/offers/${item.pattern}`;
        return [{ title: item.title, terms: item.terms, url }];
      }),
      chainTerms: { text: craftUnion.terms, source: craftUnion.termsSource },
    };
  }
  const own = independentBranches.get(venueId);
  return own && { checkedAt: own.checkedAt, notice: independent.notice, deals: own.offers, source: own.source };
}
