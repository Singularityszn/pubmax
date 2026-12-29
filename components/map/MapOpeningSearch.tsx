import LondonMapGuides from "@/components/map/LondonMapGuides";
import PriceBadge from "@/components/PriceBadge";
import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";
import type { MapOpeningLayers } from "@/lib/mapOpeningPreview.server";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import { PINT_SEARCH_LABEL } from "@/lib/mapSearchPints";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { ICON_SIZE } from "@/lib/iconScale";
import { Search, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/buttonVariants";
import "./mapOpeningSearch.css";

const SEARCH_PANEL = "map-opening-search-panel";
const buttonClass = buttonVariants({ variant: "secondary", size: "icon", shape: "pill", className: "shrink-0" });

type Props = {
  version: string;
  summary: string | null;
  venues: MapOpeningLayers["earlyVenues"];
  priceTotals: UkPriceTotals | null;
};

export default function MapOpeningSearch({ version, summary, venues, priceTotals }: Props) {
  return (
    <>
      <div className="mapOpeningSearch">
        <button
          className={buttonVariants({ variant: "secondary", shape: "pill", className: "uiButton--start mapOpeningSearchTrigger" })}
          type="button"
          popoverTarget={SEARCH_PANEL}
          aria-label={PINT_SEARCH_LABEL}
        >
          <Search size={ICON_SIZE.inline} aria-hidden="true" />
          <span>Search<span className="mapOpeningSearchHint"> pubs, areas or drinks</span></span>
        </button>
        <section className="mapOpeningSearchPanel" id={SEARCH_PANEL} popover="auto" role="dialog" aria-label={PINT_SEARCH_LABEL}>
          {/* Enter pressed before the script arrives opens the map on that search. */}
          <form role="search" action="/map" className="mapOpeningSearchForm">
            <label className="houseSearchField flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius)] border border-[var(--color-border-input)] px-3 focus-within:ring-2 focus-within:ring-[var(--color-focus)]">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                name="q"
                required
                className="min-w-0 flex-1 border-0 bg-transparent text-base outline-none"
                aria-label={PINT_SEARCH_LABEL}
                placeholder="Pub, area or drink"
                maxLength={80}
                autoComplete="off"
                autoFocus
              />
            </label>
            <button type="button" className={buttonClass} aria-label="Close search" popoverTarget={SEARCH_PANEL} popoverTargetAction="hide">
              <X size={20} aria-hidden="true" />
            </button>
          </form>
          <div className="mapOpeningBrowse">
            <UkPriceTotalsLine totals={priceTotals} />
            {venues.length > 0 ? (
              <>
                <p>Pints in central London</p>
                <ul className="mapOpeningPints" aria-label="Pints in central London">
                  {venues.map(({ id, name, drink, figure }) => (
                    <li key={id}>
                      <a href={venueMapUrl(id)}>
                        <div>{name}<small>{drink}</small></div>
                        <PriceBadge size="compact">{figure}</PriceBadge>
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            ) : <p>Search for a pub, area or drink to see listed prices on the London map.</p>}
            <LondonMapGuides cityId="london" summary={summary} />
          </div>
          <p className="mapOpeningSearchStatus" role="status" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
          <ul className="mapOpeningSearchResults" aria-label="Search results" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
        </section>
      </div>
      <div className="mapOpeningPub" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
      <script src={`/map-opening-search.js?v=${encodeURIComponent(version)}`} async fetchPriority="high" />
    </>
  );
}
