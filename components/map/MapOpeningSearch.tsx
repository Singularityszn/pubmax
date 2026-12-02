import { Search, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/buttonVariants";
import "./mapOpeningSearch.css";

const SEARCH_PANEL = "map-opening-search-panel";
const buttonClass = buttonVariants({ variant: "secondary", size: "icon", className: "shrink-0 uiButton--pill" });

export default function MapOpeningSearch({ version }: { version: string }) {
  return (
    <>
      <div className="mapOpeningSearch" suppressHydrationWarning>
        <a
          href="/nearby"
          className={buttonVariants({
            variant: "secondary",
            className: "fixed start-3 top-[calc(env(safe-area-inset-top)+10px)] z-25 min-h-11 max-[640px]:inline-flex min-[641px]:hidden! [body:has(.mobileMapTopbar)_&]:hidden!",
          })}
        >
          Nearby list
        </a>
        <button
          className={`${buttonClass} mapOpeningSearchTrigger`}
          aria-label="Search London pubs"
          type="button"
          popoverTarget={SEARCH_PANEL}
        >
          <Search size={20} aria-hidden="true" />
        </button>
        <section className="mapOpeningSearchPanel" id={SEARCH_PANEL} popover="auto" role="dialog" aria-label="Search London pubs">
          <form role="search" className="mapOpeningSearchForm">
            <label className="houseSearchField flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius)] border border-[var(--color-border)] px-3 focus-within:ring-2 focus-within:ring-[var(--brass)]">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                className="min-w-0 flex-1 border-0 bg-transparent text-base outline-none"
                aria-label="Search pubs"
                placeholder="Pub name or area"
                maxLength={80}
                autoComplete="off"
                autoFocus
              />
            </label>
            <button type="button" className={buttonClass} aria-label="Close search" popoverTarget={SEARCH_PANEL} popoverTargetAction="hide">
              <X size={20} aria-hidden="true" />
            </button>
          </form>
          <p className="mapOpeningSearchStatus" role="status" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
          <ul className="mapOpeningSearchResults" aria-label="London pub results" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
        </section>
      </div>
      <script src={`/map-opening-search.js?v=${encodeURIComponent(version)}`} async fetchPriority="high" />
    </>
  );
}
