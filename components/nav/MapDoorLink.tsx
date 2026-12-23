"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

import { mapDoorWithRoute, stayOnMapRoute, useHeldMapRoute } from "@/lib/mapRouteDoor";

/** An in-app link that only says "open the map" or "log a pint". It keeps the route the reader made. */
export default function MapDoorLink({ door = "/map", ...props }: Omit<ComponentProps<"a">, "href"> & {
  door?: "/map" | "/map?log=1";
}): React.JSX.Element {
  const route = useHeldMapRoute();
  return (
    <Link<string>
      {...props}
      prefetch={false}
      href={mapDoorWithRoute(door, route)}
      onNavigate={(event) => { if (door === "/map" && stayOnMapRoute()) event.preventDefault(); }}
    />
  );
}
