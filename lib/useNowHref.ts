"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { DESTINATION_INTENT_EVENT, destinationIntentSearch, readDestinationIntent } from "@/lib/destinationIntent";

function snapshot(): string {
  const slug = new URLSearchParams(window.location.search).get("to");
  if (slug) return `?${new URLSearchParams({ to: slug })}`;
  const mapArea = readMapChosenArea();
  if (mapArea) return mapArea.kind === "night-area" ? `?${new URLSearchParams({ to: mapArea.slug })}` : "";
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
  const search = useSyncExternalStore(subscribe, snapshot, () => "");
  return (pathname?.startsWith("/map") ? `/tonight${search}` : "/tonight") as Route;
}
