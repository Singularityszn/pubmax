import Link from "next/link";

import { formatPence } from "@/lib/formatGbp";
import { SPOONS_PLACES, type SpoonsBeerSummary } from "@/lib/spoonsBeerPrices";

type PricePoint = SpoonsBeerSummary["beers"][number]["cheapest"];

function whereAndTies(town: string, others: number): string {
  if (others === 0) return town;
  const ties = others === 1 ? "1\u00a0other\u00a0pub charges the same." : `${others}\u00a0other\u00a0pubs charge the same.`;
  return town ? `${town}. ${ties}` : ties;
}

function PubLink({ point: { pub, others } }: { point: PricePoint }) {
  return (
    <span className="spoonsBeerPub">
      <Link prefetch={false} href={`/pubs/${encodeURIComponent(pub.id)}`}>{pub.name}</Link>
      <span>{whereAndTies(pub.town, others)}</span>
    </span>
  );
}

function PricedPub({ point }: { point: PricePoint }) {
  return <td><b>{formatPence(point.pence)}</b><PubLink point={point} /></td>;
}

/** What a pint of each common beer costs, before the ranking by units. */
export default function SpoonsBeerPrices({ summary }: { summary: SpoonsBeerSummary }) {
  const { beers, cheapestLondon } = summary;
  return (
    <>
      <div className="spoonsBeerScroll" role="region" aria-label="Pint prices" tabIndex={0}>
        <table className="spoonsBeer spoonsBeer--pubs">
          <caption className="sr-only">Pint prices at Wetherspoons across the UK</caption>
          <thead>
            <tr>
              <th scope="col">Pint</th>
              <th scope="col">Middle price</th>
              <th scope="col">Cheapest</th>
              <th scope="col">Dearest</th>
            </tr>
          </thead>
          <tbody>
            {beers.map((beer) => (
              <tr key={beer.id}>
                <th scope="row">{beer.label}</th>
                <td><b>{formatPence(beer.middle)}</b></td>
                <PricedPub point={beer.cheapest} />
                <PricedPub point={beer.dearest} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="listingSectionTitle" id="spoons-by-place">Middle price in London and each nation</h2>
      <div className="spoonsBeerScroll" role="region" aria-labelledby="spoons-by-place" tabIndex={0}>
        <table className="spoonsBeer spoonsBeer--places">
          <thead>
            <tr>
              <th scope="col">Pint</th>
              {SPOONS_PLACES.map((place) => <th scope="col" key={place}>{place}</th>)}
            </tr>
          </thead>
          <tbody>
            {beers.map((beer) => (
              <tr key={beer.id}>
                <th scope="row">{beer.label}</th>
                {SPOONS_PLACES.map((place) => {
                  const pence = beer.places[place];
                  return <td key={place}>{pence === null ? "No price" : formatPence(pence)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cheapestLondon ? (
        <>
          <h2 className="listingSectionTitle">Cheapest Wetherspoons in London</h2>
          <div className="spoonsBeerLondon">
            <PubLink point={cheapestLondon} />
            <p>{`${formatPence(cheapestLondon.pence)} for one pint of each beer above`}</p>
          </div>
        </>
      ) : null}
    </>
  );
}
