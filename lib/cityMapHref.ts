import type { Route } from "next";
import { getCity, type CityId } from "@/lib/cities";

type MapPath = "/map" | `/map/${CityId}`;

// Keep the map shell independent of the story catalogues.
export function cityAwareMapPath(city: string | null | undefined, query?: URLSearchParams | string | null): Route {
  const { id } = getCity(city);
  const base: MapPath = id === "london" ? "/map" : `/map/${id}`;
  const qs = typeof query === "string" ? query.replace(/^\?/, "") : query?.toString();
  const href: MapPath | `${MapPath}?${string}` = qs ? `${base}?${qs}` : base;
  // Next checks dynamic segments with Route<T>, but callers also accept plain Route.
  return (href satisfies Route<typeof href>) as Route;
}

export function cityMapShareUrl(city: string | null | undefined): Route {
  return cityAwareMapPath(city);
}
