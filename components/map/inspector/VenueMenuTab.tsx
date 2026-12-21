import { useEffect, useMemo, useRef, useState } from "react";

import { formatPrice, type Venue } from "@/lib/venues";
import { venueBundlePrices } from "@/lib/venuePriceLane";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { headlineDrink } from "@/lib/headlineDrink";
import PriceBadge from "@/components/PriceBadge";
import { isPublicRankablePub, venueKindNoun } from "@/lib/venueKindFilters";
import ComparisonEntry from "@/components/tools/ComparisonEntry";
import { lazyPanel } from "@/components/map/lazyPanel";
import DrinkMenu from "@/components/drinks/DrinkMenu";
import FoodMenu from "@/components/food/FoodMenu";
import MenuCategoryGrid from "@/components/drinks/MenuCategoryGrid";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import type { VenueDetailStatus } from "@/lib/pubMap";
import VenueActionStrip from "@/components/map/VenueActionStrip";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { venueFoodMenuForInspector } from "@/lib/venueFoodMenu";
import { venuePriceUpdatesOf } from "@/lib/venuePriceUpdates";
import { menuHubTiles } from "@/lib/menuHub";
import type { DrinkCategory } from "@/lib/drinks";
import type { TabKey } from "@/lib/venueInspectorTabs";
import type { PintDrop } from "@/lib/pintDropShared";
import { pintDropDrinksForMenu } from "@/lib/pintDropDrinks";

// Keep the basket's quote-check code in its own chunk so menu content can
// render before the basket loads.
const MenuBasket = lazyPanel(
  () => import("@/components/food/MenuBasket"),
  "The basket did not open. Check your signal.",
);

/** The Menu tab prints menu and website links, never a booking CTA. */
const BOOKING_ONLY_ON_OVERVIEW = ["book"] as const;
const NO_PINT_DROPS: readonly PintDrop[] = [];

function listedMenuPint(venue: Venue) {
  const listed = venueBundlePrices(venue).listed;
  const drinkLabel = headlineDrink(listed?.drinkLabel);
  if (!listed || !drinkLabel || !isPintServingField(listed.servingSize)
    || !listedBeerPintRow({ category: "beer", drinkLabel, servingSize: listed.servingSize })) return null;
  return (
    <>
      <p className="menuHubEmptyTitle">
        {drinkLabel} · Pint{" "}
        <PriceBadge variant="neutral">{formatPrice(listed.priceGbp)}</PriceBadge>
      </p>
      {isPublicRankablePub(venue) ? <div><ComparisonEntry className="drinkComparisonEntry" seed={{ venueId: venue.id, category: "beer", drinkLabel, serving: "pint" }} /></div> : null}
    </>
  );
}

export default function VenueMenuTab({
  venue,
  tab,
  pintDrops = NO_PINT_DROPS,
  detailStatus = "ready",
  retryDetail,
  onAddDrink,
}: {
  venue: Venue;
  tab: TabKey;
  pintDrops?: readonly PintDrop[];
  detailStatus?: VenueDetailStatus;
  retryDetail?: () => void;
  onAddDrink?: () => void;
}) {
  // Observed price-update overlays, PER VENUE, off the detail the sheet already
  // fetched. `/api/venue/[id]` scopes both packs to this pub's own keys and
  // carries them beside `bundlePrices` (lib/venuePriceUpdates.ts).
  //
  // THE BROWSER READS THE ANSWER, NEVER THE DATASET. This tab used to fetch the
  // two national packs in full: measured cold on the audit's phone rig, opening
  // Drinks on `/map?sel=` spent 1862 KB of drink rows and 1519 KB of food rows
  // to draw a handful about one pub. A venue with no sourced row, and a venue
  // whose detail has not landed yet, both render the seed/app-dataset menu, the
  // same fail-soft the fetch had.
  // Memoised on the venue, because the reader answers a fresh pair each call and
  // the menus below are keyed on its identity.
  const { drink: drinkUpdates, food: foodUpdates } = useMemo(
    () => venuePriceUpdatesOf(venue),
    [venue],
  );

  // The Menu tab's full drink list (beer from venue.prices + seeded non-beer
  // drinks), plus public Pint Drops already loaded by the Venue sheet.
  const listedMenuDrinks = useMemo(() => venueMenuForInspector(venue, drinkUpdates), [venue, drinkUpdates]);
  const menuDrinks = useMemo(
    () => [...listedMenuDrinks, ...pintDropDrinksForMenu(pintDrops, listedMenuDrinks)],
    [listedMenuDrinks, pintDrops],
  );
  const menuFood = useMemo(
    () => venueFoodMenuForInspector(venue, foodUpdates),
    [venue, foodUpdates],
  );
  const hubTiles = useMemo(() => menuHubTiles(venue, menuDrinks), [venue, menuDrinks]);
  // Reset when the venue changes so a drinks drill-in never leaks across venues.
  type MenuView =
    | { mode: "hub" }
    | { mode: "food" }
    | { mode: "drinks"; category?: DrinkCategory };
  const { targetRef: panelRef, press } = useFocusHandoff<HTMLDivElement>();
  const menuDoorRef = useRef("all");
  const moveMenuFocusRef = useRef(false);
  const [menuView, setMenuView] = useState<MenuView>({ mode: "hub" });
  const [menuOpened, setMenuOpened] = useState(tab === "menu");
  if (tab === "menu" && !menuOpened) setMenuOpened(true);
  const [menuViewVenueId, setMenuViewVenueId] = useState(venue.id);
  if (menuViewVenueId !== venue.id) {
    setMenuViewVenueId(venue.id);
    setMenuView({ mode: "hub" });
  }
  const backToMenus = () => {
    moveMenuFocusRef.current = true;
    setMenuView({ mode: "hub" });
  };
  useEffect(() => {
    if (tab !== "menu" || !moveMenuFocusRef.current) return;
    moveMenuFocusRef.current = false;
    if (menuView.mode !== "hub") {
      panelRef.current?.querySelector<HTMLButtonElement>(".drinkMenuBack")?.focus();
    } else {
      panelRef.current?.querySelector<HTMLButtonElement>(
        `[data-menu-door="${menuDoorRef.current}"]`,
      )?.focus();
    }
  }, [menuView.mode, panelRef, tab]);

  return (
    <div ref={panelRef} tabIndex={-1}>
      {detailStatus === "unavailable" && retryDetail ? (
        <div className="menuHubFailed" role="alert">
          <ReadUnavailable
            subject={`this ${venueKindNoun(venue.kind)}'s drinks`}
            onRetry={(event) => press(event, retryDetail)}
          />
        </div>
      ) : null}
      {menuView.mode === "hub" ? (
        <>
          {/* Booking lives on Overview only (finding 2.16). */}
          <VenueActionStrip venue={venue} omitKinds={BOOKING_ONLY_ON_OVERVIEW} />
          <MenuCategoryGrid
            tiles={hubTiles}
            listedDrink={menuDrinks.length ? null : listedMenuPint(venue)}
            drinksRead={detailStatus}
            venueKind={venue.kind}
            onAddDrink={onAddDrink}
            foodCount={menuFood.length}
            onOpenFood={() => {
              menuDoorRef.current = "food";
              moveMenuFocusRef.current = true;
              setMenuView({ mode: "food" });
            }}
            onOpenDrinks={(category) => {
              menuDoorRef.current = category ?? "all";
              moveMenuFocusRef.current = true;
              setMenuView(
                category ? { mode: "drinks", category } : { mode: "drinks" },
              );
            }}
          />
        </>
      ) : menuView.mode === "food" ? (
        <FoodMenu items={menuFood} venueName={venue.name} onBack={backToMenus} />
      ) : (
        <DrinkMenu
          drinks={menuDrinks}
          venueKind={venue.kind}
          venueName={venue.name}
          venueId={venue.id}
          categoryFilter={menuView.category}
          onBack={backToMenus}
          backLabel="Menus"
        />
      )}
      {menuOpened ? (
        <MenuBasket key={venue.id} venueId={venue.id} food={menuFood} drinks={listedMenuDrinks} />
      ) : null}
    </div>
  );
}
