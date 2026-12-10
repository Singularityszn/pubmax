"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { DESTINATION_INTENT_EVENT, destinationIntentSearch, readDestinationIntent } from "@/lib/destinationIntent";
import { DEFAULT_CITY_ID, parseCityId } from "@/lib/cities";
import { nightAreaCityIdForSlug } from "@/lib/nightAreaSlugs";

function citySearch(city: NonNullable<ReturnType<typeof parseCityId>>, keepLondon = false): string {
  return city === DEFAULT_CITY_ID && !keepLondon ? "" : `?${new URLSearchParams({ city })}`;
}

function snapshot(pathname: string): string {
  const routeCity = pathname === "/map" || pathname === "/map/"
    ? DEFAULT_CITY_ID
    : pathname.startsWith("/map/") ? parseCityId(pathname.split("/")[2]) : null;
  const slug = new URLSearchParams(window.location.search).get("to");
  if (slug) {
    if (!routeCity || nightAreaCityIdForSlug(slug) === routeCity) return `?${new URLSearchParams({ to: slug })}`;
    return citySearch(routeCity);
  }
  const mapArea = readMapChosenArea();
  if (mapArea?.kind === "near-me") return routeCity ? citySearch(routeCity) : "";
  if (routeCity && mapArea && mapArea.cityId !== routeCity) return citySearch(routeCity, true);
  if (mapArea?.kind === "night-area" && (!routeCity || nightAreaCityIdForSlug(mapArea.slug) === routeCity)) return `?${new URLSearchParams({ to: mapArea.slug })}`;
  if (!mapArea) {
    const intent = readDestinationIntent();
    if (intent?.kind === "area" && (!routeCity || nightAreaCityIdForSlug(intent.slug) === routeCity)) return destinationIntentSearch("", intent);
    if (routeCity) return citySearch(routeCity);
    return destinationIntentSearch("", intent);
  }
  const selectedCity = routeCity ?? (mapArea?.kind === "city" ? mapArea.cityId : null);
  if (selectedCity) return citySearch(selectedCity);
  return "";
}

function subscribe(listener: () => void) {
  const unsubscribeMapArea = subscribeMapChosenArea(listener);
  window.addEventListener(DESTINATION_INTENT_EVENT, listener);
  window.addEventListener("popstate", listener);
  window.addEventListener("storage", listener);
  window.addEventListener("pubmax:device-identity-changed", listener);
  return () => {
    unsubscribeMapArea();
    window.removeEventListener(DESTINATION_INTENT_EVENT, listener);
    window.removeEventListener("popstate", listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("pubmax:device-identity-changed", listener);
  };
}

export function useNowHref(): Route {
  const pathname = usePathname();
  const search = useSyncExternalStore(subscribe, () => snapshot(window.location.pathname), () => "");
  return (pathname?.startsWith("/map") ? `/tonight${search}` : "/tonight") as Route;
}
