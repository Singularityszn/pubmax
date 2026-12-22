"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

import { navPathMatches } from "@/components/nav/navigationModel";
import { deviceAccountOwner, subscribeDeviceAccountSession, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { readTabRoute } from "@/lib/tabRoute";

export function readTabMapRoute(): Route | null {
  return readTabRoute(safeSessionStorage(), deviceAccountOwner(safeLocalStorage()));
}

function subscribe(onChange: () => void): () => void {
  const detach = [subscribeDeviceAccountSession(onChange), subscribeDeviceIdentity(onChange)];
  return () => detach.forEach((stop) => stop());
}

/** The route that Explore brings back from another page. The open map answers for its own route. */
export function useTabMapRoute(): Route | null {
  const onMap = navPathMatches(usePathname() ?? "", ["/map"]);
  const route = useSyncExternalStore(subscribe, readTabMapRoute, () => null);
  return onMap ? null : route;
}
