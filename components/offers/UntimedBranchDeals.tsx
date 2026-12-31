import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { offerReviewEndsAt } from "@/lib/operatorOffers";
import type { UntimedBranchOffers, UntimedDeal } from "@/lib/branchSpecialOffers";

function MultiBuy({ title, choices }: { title: string; choices: readonly string[] }) {
  return <details className="pubOfferChoices">
    <summary>{title} · {choices.length} {choices.length === 1 ? "choice" : "choices"}</summary>
    <ul>{choices.map(choice => <li key={choice}>{choice}</li>)}</ul>
  </details>;
}

function Deal({ item }: { item: UntimedDeal }) {
  return <>
    <strong className="pubOfferTitle">{item.title}</strong>
    <p className="pubOfferTerms">{item.terms}</p>
    {item.url && <div className="pubOfferActions">
      <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Check offer for ${item.title}`}>Check offer</a>
    </div>}
  </>;
}

// A fixture, membership or qualifying purchase is not a calendar slot.
// These offers never enter the schedule, calendar or ordinary pint prices.
// The caller looks the branch up, so this file carries no offer dataset to the browser.
export function UntimedBranchDeals({ branch }: { branch: UntimedBranchOffers }) {
  const clock = useLiveClock(60_000);
  // A second menu must not extend a discount checked on a different page.
  const base = clock?.getTime() ?? 0;
  const reviews = branch.deals.flatMap((item) => {
    const date = item.checkedAt ?? branch.checkedAt;
    const checked = Date.parse(date);
    // A seasonal menu can end before the normal review deadline.
    const reviewEnd = offerReviewEndsAt(checked);
    const expires = item.endsAt === undefined ? reviewEnd : Math.min(reviewEnd, Date.parse(item.endsAt));
    const end = new Date(expires);
    if (!Number.isFinite(end.getTime())) return [];
    return [{ item, checked, expires, startsAt: base < checked ? date : undefined, endsAt: end.toISOString() }];
  });
  const now = useListingBoundaryClock(reviews, base);
  if (!clock) return null;
  const visible = reviews.filter(({ checked, expires }) => checked <= now && now < expires).map(({ item }) => item);
  // Keep each link with its terms when one pub advertises offers on different pages.
  const separateLinks = visible.some((item) => item.url);
  const source = branch.source;
  const [first, ...more] = separateLinks && source
    ? visible.map((item) => ({ ...item, url: item.url ?? source }))
    : visible;
  if (!first) return null;

  const chain = branch.chainTerms;
  const heading = chain ? "Drink deals" : "Special offers";
  const count = `${more.length} more ${more.length === 1 ? "deal" : "deals"}`;
  if (branch.venueName || first.choices) return <section className="pubOfferBlock" aria-label={heading}>
    <h3>{heading}</h3>
    <p className="pubOfferNote">{branch.notice}</p>
    {[first, ...more].map(item => item.choices
      ? <MultiBuy key={item.title} title={item.title} choices={item.choices} />
      : <div className="pubOfferDay" key={item.title}><Deal item={item} /></div>)}
    <div className="pubOfferActions">
      <a href={branch.source} target="_blank" rel="noopener noreferrer">
        {branch.venueName ? `Check offers with ${branch.venueName}` : "Check the offer list"}
      </a>
    </div>
  </section>;
  return <section className="pubOfferBlock" aria-label={heading}>
    <h3>{heading}</h3>
    <p className="pubOfferNote">{branch.notice}</p>
    <Deal item={first} />
    {(chain || more.length > 0) && <details>
      <summary>{more.length ? count + (chain ? " and terms" : "") : "Offer terms"}</summary>
      {more.map((item) => <div className="pubOfferDay" key={item.title}>
        <Deal item={item} />
      </div>)}
      {chain && <>
        <p className="pubOfferTerms">{chain.text}</p>
        <div className="pubOfferActions">
          <a href={chain.source} target="_blank" rel="noopener noreferrer">Full terms</a>
        </div>
      </>}
    </details>}
    {!chain && !separateLinks && <div className="pubOfferActions">
      <a href={branch.source} target="_blank" rel="noopener noreferrer">{more.length ? "Check these offers" : "Check this offer"}</a>
    </div>}
  </section>;
}
