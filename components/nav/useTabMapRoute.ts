"use client";

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

import { navPathMatches } from "@/components/nav/navigationModel";
import { subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { subscribeDeviceAccountSession, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { readLiveTabRoute } from "@/lib/liveTabRoute";

export { readLiveTabRoute as readTabMapRoute };

function subscribe(onChange: () => void): () => void {
  const detach = [subscribeDeviceAccountSession, subscribeDeviceIdentity, subscribeProviderIdentityRevision].map((on) => on(onChange));
  return () => detach.forEach((stop) => stop());
}

/** The route that Explore brings back from another page. The open map answers for its own route. */
export function useTabMapRoute(): Route | null {
  const onMap = navPathMatches(usePathname() ?? "", ["/map"]);
  const route = useSyncExternalStore(subscribe, readLiveTabRoute, () => null);
  return onMap ? null : route;
}
