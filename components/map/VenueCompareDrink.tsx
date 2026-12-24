"use client";

import { ListFilter } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DRINK_BRANDS, haystackMatchesBrand } from "@/lib/drinkBrands";
import type { Venue } from "@/lib/venues";

export type CompareDrink = { brandId: string | null; label: string };

/** The drink a pub is compared on: the beer its listed pint names, else the drink on the map. */
export function compareDrinkFor(venue: Pick<Venue, "cheapestPint">, map: { brand: CompareDrink | null; laneLabel: string; namesBeers: boolean }): CompareDrink {
  if (map.brand) return map.brand;
  const pint = map.namesBeers ? venue.cheapestPint?.trim() : "";
  const beer = pint ? DRINK_BRANDS.beer.find((brand) => haystackMatchesBrand(pint, brand)) : undefined;
  return beer ? { brandId: beer.id, label: beer.label } : { brandId: null, label: map.laneLabel.toLowerCase() };
}

/** From one pub back to the map, set to compare the same drink across pubs. */
export default function VenueCompareDrink({ drink, onCompare }: { drink: CompareDrink; onCompare: (drink: CompareDrink) => void }) {
  return (
    <Button type="button" variant="secondary" className="w-full" data-compare-drink={drink.brandId ?? "lane"} onClick={() => onCompare(drink)}>
      <ListFilter size={18} aria-hidden="true" />
      Compare {drink.label} prices
    </Button>
  );
}
