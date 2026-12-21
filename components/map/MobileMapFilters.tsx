"use client";

import type { ComponentProps } from "react";
import MobilePriceChoices from "@/components/map/MobilePriceChoices";
import VenueFeatureFilters from "@/components/map/VenueFeatureFilters";
import { setMapPriceBandChoice } from "@/lib/mapPriceBandFilter";

type Props = ComponentProps<typeof MobilePriceChoices> & {
  venueFeatures: ComponentProps<typeof VenueFeatureFilters>;
};

export default function MobileMapFilters({ venueFeatures, children, onClearFilters, ...props }: Props) {
  function clearAll() {
    setMapPriceBandChoice("all");
    onClearFilters?.();
  }
  return (
    <MobilePriceChoices {...props} onClearFilters={onClearFilters && clearAll}>
      <VenueFeatureFilters {...venueFeatures} />
      {children}
    </MobilePriceChoices>
  );
}
