import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { offerReviewEndsAt } from "@/lib/operatorOffers";
import offers from "@/data/craft_union_offers.json";

const branches = new Map(Object.entries(offers.branches));
type Branch = (typeof offers.branches)[keyof typeof offers.branches];
type Variant = (typeof offers.variants)[number];

function Deal({ item, slug }: { item: Variant; slug: string }) {
  const url = `https://www.craftunionpubs.com/pubs/${slug}/offers/${item.pattern}`;
  return <>
    <strong className="pubOfferTitle">{item.title}</strong>
    <p className="pubOfferTerms">{item.terms}</p>
    <div className="pubOfferActions">
      <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Check offer for ${item.title}`}>Check offer</a>
    </div>
  </>;
}

// These cards have no confirmed day or time. They never enter the schedule,
// calendar or ordinary pint prices, even if a link contains an offer time.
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
  const [first, ...more] = branch.offers.flatMap((index) => offers.variants[index] ?? []);
  if (!first) return null;
  return <section className="pubOfferBlock" aria-label="Drink deals">
    <h3>Drink deals</h3>
    <p className="pubOfferNote">{offers.notice}</p>
    <Deal item={first} slug={branch.slug} />
    <details>
      <summary>{more.length ? `${more.length} more ${more.length === 1 ? "deal" : "deals"} and terms` : "Offer terms"}</summary>
      {more.map((item) => <div className="pubOfferDay" key={item.pattern}>
        <Deal item={item} slug={branch.slug} />
      </div>)}
      <p className="pubOfferTerms">{offers.terms}</p>
      <div className="pubOfferActions">
        <a href={offers.termsSource} target="_blank" rel="noopener noreferrer">Full terms</a>
      </div>
    </details>
  </section>;
}

export function UntimedBranchDeals({ venueId }: { venueId: string }) {
  const branch = branches.get(venueId);
  return branch ? <BranchDeals key={venueId} branch={branch} /> : null;
}
