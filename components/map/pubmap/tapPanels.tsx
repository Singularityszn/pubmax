"use client";

import type { ComponentProps } from "react";
import type { MapOnboardingOverlay as OnboardingOverlay } from "@/components/map/pubmap/MapOnboardingOverlay";
import { AreaSheetWait } from "@/components/map/AreaSheetFrame";
import { floatingFailure, lazyPanel, MAP_CONTROLS_CHUNK_RELOAD_KEY as RELOAD } from "@/components/map/lazyPanel";

// Sheets and layers that load after the map is up. next/dynamic throws a failed
// load to the app's error screen, and that replaces the map.

/** Holds the phone sheet at its resting height while its body loads, so a tab does not move under a tap. */
function MoreSheetPanelReserve() {
  return <div className="mobileSheetPanelReserve" aria-hidden="true" />;
}
const reserve = <MoreSheetPanelReserve />;
const nothing = () => null;
const onboardingFailed = floatingFailure("Couldn't load this.");

export const ChooseAreaDesktopDialog = lazyPanel(() => import("@/components/map/ChooseAreaDesktopDialog"), floatingFailure("Couldn't load areas."), null, RELOAD);
export const ChooseAreaSheet = lazyPanel(() => import("@/components/map/ChooseAreaSheet"), "Couldn't load areas.", <AreaSheetWait>Loading areas…</AreaSheetWait>, RELOAD);
export const AreaSheet = lazyPanel(() => import("@/components/map/AreaSheet"), "Couldn't load nearby pubs.", <AreaSheetWait>Loading nearby pubs…</AreaSheetWait>, RELOAD);
export const MapNearMe = lazyPanel(() => import("@/components/nearme/MapNearMe"), "Couldn't load nearby pubs.", null, RELOAD);
export const NearMeSavedDrink = lazyPanel(() => import("@/components/nearme/NearMeSavedDrink"), nothing);
export const PhoneDrinkSheet = lazyPanel(() => import("@/components/map/PhoneDrinkSheet"), "Couldn't load drinks.", null, RELOAD);
export const MobileMapFilters = lazyPanel(() => import("@/components/map/MobileMapFilters"), "Couldn't load filters.", null, RELOAD);
export const MobilePriceChoices = lazyPanel(() => import("@/components/map/MobilePriceChoices"), "Couldn't load prices.", null, RELOAD);
export const MapLayersControl = lazyPanel(() => import("@/components/map/MapLayersControl"), "Couldn't load layers.", reserve, RELOAD);
export const MobileTflPanel = lazyPanel(() => import("@/components/mobile/MobileTflPanel"), "Couldn't load travel news.", null, RELOAD);
export const TonightSheet = lazyPanel(() => import("@/components/map/TonightLane"), "Couldn't load tonight.", null, RELOAD);
export const DrinkBudgetSheet = lazyPanel(() => import("@/components/map/DrinkBudgetSheet"), "Couldn't load prices.", null, RELOAD);
export const MapOnboardingOverlay = lazyPanel<ComponentProps<typeof OnboardingOverlay>>(
  () => import("@/components/map/pubmap/MapOnboardingOverlay").then((panel) => ({ default: panel.MapOnboardingOverlay })),
  (props, retry) => onboardingFailed({ onClose: props.onDismiss }, retry), null, RELOAD,
);
export const MapKey = lazyPanel(() => import("@/components/map/MapKey"), "The map key didn't load.", reserve, RELOAD);
export const MapCredits = lazyPanel(() => import("@/components/map/MapCredits"), "Map credits didn't load.", reserve, RELOAD);
export const UnverifiedPubSheet = lazyPanel(() => import("@/components/map/UnverifiedPubSheet"), "Couldn't load this pub.", null, RELOAD);
export const CoffeePilotSheet = lazyPanel(() => import("@/components/map/CoffeePilotSheet"), "Couldn't load this cafe.", null, RELOAD);
export const LondonRestaurantSheet = lazyPanel(() => import("@/components/map/LondonRestaurantSheet"), "Couldn't load this restaurant.", null, RELOAD);
export const LondonFoodPlaceSheet = lazyPanel(() => import("@/components/map/LondonFoodPlaceSheet"), "Couldn't load this place.", null, RELOAD);
// These come up by themselves, so a missing one stays away.
export const CitySuggestBanner = lazyPanel(() => import("@/components/map/CitySuggestBanner"), nothing);
export const TonightLane = lazyPanel(() => import("@/components/map/TonightLane"), nothing);
export const PersonaLensCard = lazyPanel(() => import("@/components/map/PersonaLensCard"), nothing);
