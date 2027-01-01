import { ICON_SIZE } from "@/lib/iconScale";
import { Plus, Search } from "lucide-react";
import { useId, useState } from "react";

import { usePlanPubSearch } from "@/components/plan/usePlanPubSearch";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { Button } from "@/components/ui/button";
import { isSearchablePlanQuery, searchPlanVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";

export default function PlanOwnCrawlSearch({
  pubs,
  selected,
  lastStop,
  indexStatus,
  onRetry,
  onPick,
  replacing,
  starting = false,
  onCancel,
}: {
  pubs: readonly PlanVenueOption[];
  selected: ReadonlySet<string>;
  lastStop?: PlanVenueOption;
  indexStatus: "reading" | "read" | "failed";
  onRetry: () => void;
  onPick: (pub: PlanVenueOption) => void;
  replacing?: string;
  /** The search picks the first pub of a new plan. */
  starting?: boolean;
  onCancel?: () => void;
}) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const local = searchPlanVenueOptions(pubs, query, selected, lastStop);
  const cityStop = [...selected].find((id) => !isNationalBaseVenueId(id));
  // "York" also matches London's Duke of York. Until a stop settles the city, the town's own pubs follow.
  const wide = usePlanPubSearch((!local.length || !cityStop) && indexStatus === "read" && isSearchablePlanQuery(query) ? query : "");
  const elsewhere = wide.pubs.filter(({ id, town }) =>
    !selected.has(id) && (!cityStop || isNationalBaseVenueId(id) || cityIdFromVenueId(cityStop) === cityIdFromVenueId(id))
    && (!local.length || (town && !local.some((pub) => pub.id === id))));
  const matches = [...local, ...elsewhere];
  const listingFailed = indexStatus === "failed";

  return (
    <section className="planOwnCrawl__search" aria-label={replacing ? `Replace ${replacing}` : starting ? "Pubs" : "Add pubs"}>
      <label htmlFor={inputId}>{replacing ? "Find another pub" : "Find a pub"}</label>
      <div className="planOwnCrawl__searchField">
        <Search size={ICON_SIZE.inline} aria-hidden="true" />
        <input
          id={inputId}
          type="search"
          autoComplete="off"
          maxLength={120}
          placeholder="Pub name or area"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
        />
      </div>
      {onCancel ? <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button> : null}
      {listingFailed || (wide.failed && !local.length) ? (
        <div role="alert">
          <p>Couldn&rsquo;t load pubs.</p>
          <Button type="button" variant="secondary" onClick={listingFailed ? onRetry : wide.retry}>Try again</Button>
        </div>
      ) : isSearchablePlanQuery(query) ? (
        <p className="planOwnCrawl__searchStatus" role="status">
          {indexStatus === "reading" || (wide.loading && !local.length) ? "Loading pubs…" : matches.length === 0 ? "No pubs found." : null}
        </p>
      ) : null}
      {matches.length > 0 ? (
        <ul className="planOwnCrawl__matches" aria-label="Pub search results">
          {matches.map((pub) => (
            <li key={pub.id}>
              <button
                type="button"
                aria-label={replacing ? `Swap to ${pub.name}` : starting ? `Start at ${pub.name}` : `Add ${pub.name}`}
                aria-describedby={pub.address || pub.locality || pub.borough ? `plan-pub-address-${pub.id}` : undefined}
                onClick={() => { onPick(pub); setQuery(""); }}
              >
                <span>
                  <strong>{pub.name}</strong>
                  <small id={`plan-pub-address-${pub.id}`}>{pub.address ?? pub.locality ?? pub.borough}</small>
                </span>
                {starting ? null : <Plus size={ICON_SIZE.inline} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
