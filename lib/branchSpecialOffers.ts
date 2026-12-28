import { cruz, legacyLounge, musicHall } from "@/lib/ukBaseClubs";
import { legacyBooths } from "@/lib/clubNightOffers";
import { cruzAppOffers } from "@/lib/northernClubOffers";
import { musicHallDeals } from "@/lib/brightonClubOffers";
import chain from "@/data/winter_chain_offers.json";
import independent from "@/data/independent_pub_offers.json";
import { reviewedOfferLocation } from "@/lib/reviewedOfferLocations";
import craftUnion from "@/data/craft_union_offers.json";
import { branchMultiBuys, multiBuyVenueIds } from "@/lib/branchMultiBuys";

type SpecialOfferBranch = {
  name: string;
  address: string;
  source: string;
  checkedAt: string;
  offers: UntimedDeal[];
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

export const untimedDealVenueIds = [...new Set([
  musicHall.id, cruz.id, legacyLounge.id, ...Object.keys(craftUnion.branches),
  ...specialOfferEntries.map(([id]) => id), ...multiBuyVenueIds,
])];

export type UntimedDeal = { title: string; terms: string; url?: string; checkedAt?: string; endsAt?: string };

// One branch's untimed deals, resolved to what its card shows.
// A chain card carries the operator's shared terms. An independent card links its own source.
export type UntimedBranchOffers = {
  checkedAt: string;
  notice: string;
  venueName?: string;
  deals: (UntimedDeal & { choices?: string[] })[];
  chainTerms?: { text: string; source: string };
  source?: string;
};

// A new offer at a known pub must not refresh its earlier deals.
type CraftBranch = { slug: string; checkedAt: string; offers: number[]; checks?: Record<string, string> };
const chainBranches = new Map<string, CraftBranch>(Object.entries(craftUnion.branches));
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
        const checkedAt = branch.checks?.[item.pattern];
        return [{ title: item.title, terms: item.terms, url, ...(checkedAt && { checkedAt }) }];
      }),
      chainTerms: { text: craftUnion.terms, source: craftUnion.termsSource },
    };
  }
  const own = independentBranches.get(venueId);
  const bundles = branchMultiBuys(venueId);
  if (!own) return bundles;
  // The North Western also has a separate Beck’s offer on this same menu.
  if (bundles && own.source === bundles.source) {
    const offers = own.offers.map(item => ({ ...item, checkedAt: item.checkedAt ?? own.checkedAt }));
    return { ...bundles, deals: [...bundles.deals, ...offers] };
  }
  return { checkedAt: own.checkedAt, notice: independent.notice, deals: own.offers, source: own.source };
}
