import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { offerReviewEndsAt } from "@/lib/operatorOffers";
import offers from "@/data/craft_union_offers.json";
import independent from "@/data/independent_pub_offers.json";

const branches = new Map(Object.entries(offers.branches));
const independents = new Map(Object.entries(independent.branches));

type Branch = (typeof offers.branches)[keyof typeof offers.branches]
  | (typeof independent.branches)[keyof typeof independent.branches];
type Offer = { title: string; terms: string; url?: string };

function Deal({ item }: { item: Offer }) {
  return <>
    <strong className="pubOfferTitle">{item.title}</strong>
    <p className="pubOfferTerms">{item.terms}</p>
    {item.url && <div className="pubOfferActions">
      <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Check offer for ${item.title}`}>Check offer</a>
    </div>}
  </>;
}

function branchOffers(branch: Branch): Offer[] {
  if ("source" in branch) return branch.offers;
  return branch.offers.flatMap((index) => {
    const item = offers.variants[index];
    if (!item) return [];
    const url = `https://www.craftunionpubs.com/pubs/${branch.slug}/offers/${item.pattern}`;
    return [{ title: item.title, terms: item.terms, url }];
  });
}

// A fixture, membership or qualifying purchase is not a calendar slot.
// These offers never enter the schedule, calendar or ordinary pint prices.
function BranchDeals({ branch }: { branch: Branch }) {
  const clock = useLiveClock(60_000);
  const checked = Date.parse(branch.checkedAt);
  const expires = offerReviewEndsAt(checked);
  const boundaries = Number.isFinite(expires) ? [{
    startsAt: (clock?.getTime() ?? 0) < checked ? branch.checkedAt : undefined,
    endsAt: new Date(expires).toISOString(),
  }] : [];
  const now = useListingBoundaryClock(boundaries, clock?.getTime() ?? 0);
  if (!clock || !Number.isFinite(expires) || now < checked || now >= expires) return null;
  const [first, ...more] = branchOffers(branch);
  if (!first) return null;

  const chain = "slug" in branch;
  const heading = chain ? "Drink deals" : "Special offers";
  const count = `${more.length} more ${more.length === 1 ? "deal" : "deals"}`;
  return <section className="pubOfferBlock" aria-label={heading}>
    <h3>{heading}</h3>
    <p className="pubOfferNote">{chain ? offers.notice : independent.notice}</p>
    <Deal item={first} />
    {(chain || more.length > 0) && <details>
      <summary>{more.length ? count + (chain ? " and terms" : "") : "Offer terms"}</summary>
      {more.map((item) => <div className="pubOfferDay" key={item.title}>
        <Deal item={item} />
      </div>)}
      {chain && <>
        <p className="pubOfferTerms">{offers.terms}</p>
        <div className="pubOfferActions">
          <a href={offers.termsSource} target="_blank" rel="noopener noreferrer">Full terms</a>
        </div>
      </>}
    </details>}
    {!chain && <div className="pubOfferActions">
      <a href={branch.source} target="_blank" rel="noopener noreferrer">Check {more.length ? "offers" : "offer"} with the pub</a>
    </div>}
  </section>;
}

export function UntimedBranchDeals({ venueId }: { venueId: string }) {
  const branch = branches.get(venueId) ?? independents.get(venueId);
  return branch ? <BranchDeals key={venueId} branch={branch} /> : null;
}
