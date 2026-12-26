import type { Route } from "next";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { offerDays, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { londonBoroughAt } from "@/lib/londonBasePubs.server";

// Some published offers have no ordinary pint listing. Use the branch coordinates,
// never a name match or the ranked list of regular prices, to place the deal.
const branches = publishedOffers
  .filter((pub) => pub.town === "London" && pub.windows.some((window) => window.pintDeal))
  .map((pub) => ({ pub, borough: londonBoroughAt(pub.lat, pub.lng) }));

const dayLabel = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London",
});

export default function BoroughPintDeals({ name, now }: { name: string; now: number }) {
  const days = offerDays(now);
  // Use the same dated windows as Tonight. Keep one visit per pub, in time order.
  const deals = branches.flatMap(({ pub, borough }) => {
    if (borough !== name) return [];
    return days.flatMap((date) => offerSlots(pub, date, now))
      .filter((slot) => slot.pintDeal)
      .sort((a, b) => a.startsAt - b.startsAt).slice(0, 1);
  }).sort((a, b) => a.startsAt - b.startsAt).slice(0, 3);
  if (!deals.length) return null;

  return (
    <section className="boroughSection" aria-labelledby="boroughPintDealsHeading">
      <h2 id="boroughPintDealsHeading" className="listingSectionTitle">Pint deals in {name}</h2>
      <p className="listingSectionDek">These offers only apply at the listed times. We exclude them from regular pint prices.</p>
      <RowList className="boroughRows listingRead">
        {deals.map(({ pub, title, terms, source, date, startsAt, start, end }) => (
          <RowListItem
            key={pub.venueId}
            className="boroughRow"
            title={pub.name}
            href={`/tonight?view=offers&offerArea=${encodeURIComponent(pub.area)}&offerDay=${date}#pub-offers-title` as Route}
            prefetch={false}
            meta={`${dayLabel.format(startsAt)} · ${start} to ${end}`}
            detail={<><strong>{title}</strong>. {terms} <a href={source} className="listingLink" rel="noopener noreferrer">Check offer at {pub.name}</a></>}
          />
        ))}
      </RowList>
    </section>
  );
}
