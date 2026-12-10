"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { DESTINATION_INTENT_EVENT, destinationIntentSearch, readDestinationIntent } from "@/lib/destinationIntent";
import { DEFAULT_CITY_ID, parseCityId } from "@/lib/cities";

function snapshot(pathname: string): string {
  const slug = new URLSearchParams(window.location.search).get("to");
  if (slug) return `?${new URLSearchParams({ to: slug })}`;
  const mapArea = readMapChosenArea();
  if (mapArea?.kind === "near-me") return "";
  if (mapArea?.kind === "night-area") return `?${new URLSearchParams({ to: mapArea.slug })}`;
  const routeCity = mapArea?.kind === "city"
    ? mapArea.cityId
    : pathname.startsWith("/map/") ? parseCityId(pathname.split("/")[2]) : null;
  if (routeCity && routeCity !== DEFAULT_CITY_ID) return `?${new URLSearchParams({ city: routeCity })}`;
  if (mapArea) return "";
  return destinationIntentSearch("", readDestinationIntent());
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
