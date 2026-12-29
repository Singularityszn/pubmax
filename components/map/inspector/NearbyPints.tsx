"use client";

import { useEffect, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeftRight, ChevronDown } from "lucide-react";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import PendingLink from "@/components/nav/PendingLink";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { formatPence } from "@/lib/formatGbp";
import { comparisonBeerName } from "@/lib/beers";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import {
  comparisonDrinkKey, comparisonEvidenceEligible, PUB_COMPARISON_MAX_QUANTITY,
  type NearbyPubComparisonResult,
} from "@/lib/pubComparison";
import type { PubPintRow } from "@/lib/pubPintRows";
import { usePubComparisonCatalogue } from "@/lib/usePubComparisonCatalogue";
import { useIsSample } from "@/components/ui/sample-skeleton-context";
import SampleSkeleton from "@/components/ui/sample-skeleton";
import "./nearbyPints.css";

type Match = { id: string; name: string; address: string; pence: number | null };

async function comparePint(venueId: string, drinkLabel: string, signal: AbortSignal): Promise<Match[]> {
  const line = { drinkLabel, category: "beer" as const, serving: "pint", quantity: 1 };
  const nearby = { request: { venueIds: [venueId], order: [line] }, excludedVenueIds: [], sort: "distance" };
  const response = await fetch("/api/pub-comparison", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ nearby }), signal, cache: "no-store",
  });
  const body = await response.json();
  if (!response.ok) throw new Error(errorMessageFrom(body, "Could not find nearby pints."));
  const { origin, venues } = body as NearbyPubComparisonResult;
  const matches = [origin, ...venues].flatMap((venue) => {
    const item = venue.items[0];
    const row = item?.evidence;
    if (item?.status !== "matched" || !row?.serving || !comparisonEvidenceEligible(row)
      || comparisonDrinkKey({ ...row, serving: row.serving }) !== comparisonDrinkKey(line)) return [];
    return [{ id: venue.id, name: venue.name, address: venue.address || venue.borough, pence: row.pricePence }];
  });
  return matches[0]?.id === venueId ? matches : [];
}

function Pair({ matches, quantity }: { matches: Match[]; quantity: number }) {
  const sample = useIsSample();
  const [otherId, setOtherId] = useState(matches[1]?.id);
  const first = matches[0];
  const other = matches.find((pub) => pub.id === otherId);
  if (!first || !other) return <p role="status">We couldn’t match this pint nearby. Try another pint.</p>;
  const difference = other.pence === null || first.pence === null ? null : (other.pence - first.pence) * quantity;
  const pubs = [first, other];
  const saving = Math.abs(difference ?? 0);
  const cheaper = (difference ?? 0) > 0 ? first : other;
  const ids = pubs.map((pub) => pub.id).join(",");
  return <div className="nearbyPints__result">
    {matches.length > 2 ? <label>Compare with
      <select value={otherId} onChange={(event) => setOtherId(event.target.value)}>
        {matches.slice(1).map((venue) => (
          <option key={venue.id} value={venue.id}>{venue.name}
            {matches.some((pub) => pub.id !== venue.id && pub.name === venue.name) ? ` · ${venue.address}` : ""}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" size={16} />
    </label> : null}
    <ul>{pubs.map((venue) => (
      <li key={venue.id}>
        <div><strong>{venue.name}</strong><small>{venue.address}</small></div>
        <div>{venue.pence === null ? <PriceBadge>Price</PriceBadge> : <PintPriceBadge venueId={venue.id} priceGbp={venue.pence / 100} />}
          {quantity > 1 ? <small>{venue.pence === null ? "Round" : formatPence(venue.pence * quantity)} total</small> : null}
        </div>
      </li>
    ))}</ul>
    <p role="status">{difference === null ? "Checking nearby listings" : difference === 0 ? "Same price at both pubs." :
      `${saving < 100 ? saving + "p" : formatPence(saving)} less at ${first.name === other.name ? cheaper.address : cheaper.name} for ${quantity} ${quantity === 1 ? "pint" : "pints"}.`}</p>
    {sample ? <Button type="button" variant="secondary" disabled>Start a vote</Button> : <Button asChild variant="secondary">
      <PendingLink href={`/plan?shortlist=1&comparison=${encodeURIComponent(ids)}`}>Start a vote</PendingLink>
    </Button>}
    <small>Only the two pubs go into the vote.</small>
  </div>;
}

const SAMPLE_ROWS = [1, 2, 3].map((index) => ({
  id: "sample-" + index, name: "Example pub", address: "Example street, London", pence: null,
}));

type ComparisonState = { attempt: number } & (
  | { status: "loading" }
  | { status: "ready"; matches: Match[] }
  | { status: "failed"; error: string }
);

function PintResults({ venueId, name, quantity }: { venueId: string; name: string; quantity: number }) {
  const [state, setState] = useState<ComparisonState>({ status: "loading", attempt: 0 });
  const { attempt } = state;
  useEffect(() => {
    const controller = new AbortController();
    void comparePint(venueId, name, controller.signal).then((rows) => {
      if (controller.signal.aborted) return;
      setState({ status: "ready", matches: rows, attempt });
      trackEvent(rows.length > 1 ? "pub_comparison_ready" : "pub_comparison_incomplete");
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setState({
        status: "failed", attempt, error: offlineOrMessage(cause instanceof Error ? cause.message : "Could not compare pints."),
      });
    });
    return () => controller.abort();
  }, [venueId, name, attempt]);
  if (state.status === "failed") return <div role="alert"><p>{state.error}</p><Button type="button" variant="secondary"
    onClick={() => setState({ status: "loading", attempt: attempt + 1 })}>Try again</Button></div>;
  if (state.status === "ready") return <Pair matches={state.matches} quantity={quantity} />;
  return <SampleSkeleton label="Checking nearby listings">
    <Pair matches={SAMPLE_ROWS} quantity={quantity} />
  </SampleSkeleton>;
}

type PintChoice = { venueId: string; preferred?: string };

function pintKey(drinkLabel: string) {
  return comparisonDrinkKey({ category: "beer", serving: "pint", drinkLabel });
}

function ListedPints({ venueId, preferred }: PintChoice) {
  const { catalogue, error, retry } = usePubComparisonCatalogue(venueId);
  if (error) return <div role="alert"><p>{error}</p>
    <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
  </div>;
  if (!catalogue) return <p role="status">Checking the drinks list…</p>;
  const names = catalogue.drinks.filter(({ category, serving, drinkLabel, key }) =>
    key === pintKey(drinkLabel)
    && listedBeerPintRow({ category, servingSize: serving, drinkLabel })).map((row) => row.drinkLabel);
  const pub = catalogue.venues[0];
  if (!pub || !names.length) return <p role="status">{catalogue.coverage === "partial"
    ? "Some prices could not be checked." : "No named pints listed here yet."}</p>;
  return <BeerChoices venueId={pub.id} names={names} preferred={preferred} />;
}

function BeerChoices({ venueId, names, preferred }: PintChoice & { names: string[] }) {
  const [quantity, setQuantity] = useState(1);
  const [choice, setChoice] = useState<string | null>(null);
  const options = new Map(names.map((name) => [pintKey(name), name]));
  const name = choice ?? (preferred && options.get(pintKey(preferred)));
  const selected = name && names.includes(name) ? name : "";
  return (
    <>
      <div className="nearbyPints__choices">
        <label>Beer
          <select value={selected} onChange={(event) => setChoice(event.target.value)}>
            <option value="">Choose a beer</option>
            {Array.from(options, ([key, label]) => <option key={key} value={label}>{comparisonBeerName(label)}</option>)}
          </select>
          <ChevronDown aria-hidden="true" size={16} />
        </label>
        <label>Pints
          <select value={quantity} onChange={(event) => setQuantity(Number(event.target.value))}>
            {Array.from({ length: PUB_COMPARISON_MAX_QUANTITY }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
          <ChevronDown aria-hidden="true" size={16} />
        </label>
      </div>
      {selected ? <PintResults key={selected} venueId={venueId} name={selected} quantity={quantity} /> : null}
    </>
  );
}

export default function NearbyPints({ venueId, rows, preferred }: PintChoice & { rows: PubPintRow[] | null }) {
  const [visited, setVisited] = useState(false);
  const choices = rows?.filter((row) => row.receipt.publisher && namedComparisonDrinkKey(row.name)
    && listedBeerPintRow({ category: "beer", servingSize: "pint", drinkLabel: row.name }));
  if (!preferred && choices?.length === 0) return null;
  // A named price can come from a menu update outside the pin's local rows.
  const hasSelection = !preferred || choices?.some((row) => pintKey(row.name) === pintKey(preferred));
  return <details className="nearbyPints" onToggle={(event) => {
    if (event.currentTarget.open && !visited) {
      setVisited(true);
      trackEvent("pub_comparison_viewed");
    }
  }}>
    <summary><ArrowLeftRight size={ICON_SIZE.inline} aria-hidden="true" />Compare nearby pints</summary>
    {visited ? <section aria-label="Nearby pint comparison">
      {choices && hasSelection
        ? <BeerChoices venueId={venueId} preferred={preferred} names={choices.map((row) => row.name)} />
        : <ListedPints venueId={venueId} preferred={preferred} />}
    </section> : null}
  </details>;
}
