import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { categoryColor } from "@/lib/categoryColors";

import { priceBand, priceBandAreaForVenue, type PriceBandPlace } from "@/lib/priceBand";
import { isPintDrinkServing } from "@/lib/drinkMeasure";
import { beerPintServing } from "@/lib/beerPintServing";

import { formatPrice } from "@/lib/venues";
import type { PriceCurrency } from "@/lib/formatGbp";
import PriceBadge from "@/components/PriceBadge";
import { venueMenuNote } from "@/lib/menuTerms";
import {
  formatAbv,
  groupDrinksByCategory,
  isDemoDrinkProvenance,
  type Drink,
  type DrinkCategory,
} from "@/lib/drinks";

import { DrinkGlyph } from "./DrinkGlyph";
import DrinkRowMain from "./DrinkRowMain";
import type { VenueKind } from "@/lib/venueKinds";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import ComparisonEntry from "@/components/tools/ComparisonEntry";

import "./drinkMenu.css";

// The one-line descriptor under a drink name: producer, style, abv, region —
// only the parts that exist (never a fabricated blank). Serving size trails.
function drinkMeta(drink: Drink): string {
  const parts: string[] = [];
  if (drink.producer) parts.push(drink.producer);
  if (drink.style) parts.push(drink.style);
  if (drink.region) parts.push(drink.region);
  const abv = formatAbv(drink.abv);
  if (abv) parts.push(abv);
  return parts.join(" · ");
}

function DrinkRow({ drink, venueId, venueName, place, canCompare, currency = "GBP" }: { drink: Drink; venueId?: string; venueName?: string; place?: PriceBandPlace; canCompare: boolean; currency?: PriceCurrency }) {
  const meta = drinkMeta(drink);
  const comparable = !drink.provenance.menuOnly && !isDemoDrinkProvenance(drink.provenance);
  const pint = drink.provenance.lane === "drink-price-update"
    ? beerPintServing(drink.category, drink.servingSize, drink.name)
    : drink.category === "beer" && isPintDrinkServing(drink.name, drink.servingSize);
  return (
    <li className="drinkRow">
      {/* The drink itself, its community score and the detail a drinker opens
          by tapping it (E3). Stateful, so it is the menu's one client island
          and this file stays server-composable. */}
      <DrinkRowMain drink={drink} meta={meta} venueId={venueId} venueName={comparable ? venueName : undefined} />
      <div className="drinkRowSide">
        <PriceBadge
          variant="neutral"
          className="drinkPrice"
          band={pint && !drink.provenance.menuOnly ? priceBand(drink.priceGbp, priceBandAreaForVenue(venueId, place)) : null}
        >
          {formatPrice(drink.priceGbp, currency)}
        </PriceBadge>
        {isDemoDrinkProvenance(drink.provenance) ? <span className="drinkProvChip demo">Demo</span> : null}
        {canCompare && venueId && comparable ? <ComparisonEntry className="drinkComparisonEntry"
          seed={{ venueId, category: drink.category, drinkLabel: drink.name, ...(drink.servingSize ? { serving: drink.servingSize } : {}) }} /> : null}
      </div>
    </li>
  );
}

function CategorySection({
  category,
  label,
  drinks,
  venueId,
  venueName,
  place,
  canCompare,
  currency = "GBP",
}: {
  category: DrinkCategory;
  label: string;
  drinks: Drink[];
  venueId?: string;
  venueName?: string;
  place?: PriceBandPlace;
  canCompare: boolean;
  currency?: PriceCurrency;
}) {
  // Theme-aware category token (var(--cat-*), E5) — resolves to the right
  // light/dark/Legacy value via the cascade, so the menu's section colour tracks
  // the theme instead of freezing the light-mode hex. drinkMenu.css owns HOW the
  // accent is used (rule, dot, tint, header wash); this only supplies the value.
  const accent = categoryColor(category);
  return (
    <section
      className="drinkCategory"
      style={{ ["--cat-accent" as string]: accent }}
      aria-labelledby={`drink-cat-${category}`}
    >
      <h4 className="drinkCategoryTitle" id={`drink-cat-${category}`}>
        {/* Colour-driven category glyph — the family's mark leading its section,
            richer than the bare dot. Decorative: the visible label carries the
            meaning (never colour/icon alone). */}
        <span className="drinkCategoryGlyph" aria-hidden="true">
          <DrinkGlyph category={category} size={20} inheritColor />
        </span>
        {label}
      </h4>
      <ul className="drinkList">
        {drinks.map((drink) => (
          <DrinkRow key={drinkMenuKey(drink)} drink={drink} venueId={venueId} venueName={venueName} place={place} canCompare={canCompare} currency={currency} />
        ))}
      </ul>
    </section>
  );
}

export type DrinkMenuProps = {
  drinks: Drink[];
  /** Venue name, for the honest empty-state copy. */
  venueName?: string;
  /** Venue id (E3): recorded alongside drink ratings when known. Optional —
      a drink's rating key is its own stable id, so ratings work without it. */
  venueId?: string;
  /** Where the pub stands, which a pub of the UK layer needs for its price colours. */
  place?: PriceBandPlace;
  venueKind?: VenueKind;
  /** When set, only this category's section is shown (Menu hub drill-in). */
  categoryFilter?: DrinkCategory;
  /** Optional back control for the Menu hub → deep-dive flow. */
  onBack?: () => void;
  backLabel?: string;
  currency?: PriceCurrency;
};

export default function DrinkMenu({
  drinks,
  venueName,
  venueKind,
  venueId,
  place,
  categoryFilter,
  onBack,
  backLabel = "Menus",
  currency = "GBP",
}: DrinkMenuProps) {
  const menuNote = venueMenuNote(venueId);
  const canCompare = !!venueName && isPublicRankablePub({ id: venueId, name: venueName, kind: venueKind });
  const groups = groupDrinksByCategory(drinks).filter((group) =>
    categoryFilter ? group.category === categoryFilter : true,
  );

  if (groups.length === 0) {
    return (
      <div className="drinkMenu drinkMenuEmpty" role="status">
        {onBack ? (
          <button type="button" className="drinkMenuBack" onClick={onBack}>
            ← {backLabel}
          </button>
        ) : null}
        <p className="drinkMenuEmptyTitle">No menu on record yet</p>
        <p className="drinkMenuEmptyBody">
          We have no drinks beyond the pint list for {venueName || "this pub"} yet.
        </p>
      </div>
    );
  }

  return (
    <div className="drinkMenu">
      {onBack ? (
        <button type="button" className="drinkMenuBack" onClick={onBack}>
          ← {backLabel}
        </button>
      ) : null}
      {menuNote && <p className="drinkMenuNotice">{menuNote}</p>}
      {groups.map((group) => (
        <CategorySection
          key={group.category}
          category={group.category}
          label={group.label}
          drinks={group.drinks}
          canCompare={canCompare}
          venueId={venueId}
          venueName={venueName}
          place={place}
          currency={currency}
        />
      ))}

    </div>
  );
}
