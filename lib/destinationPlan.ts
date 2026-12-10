import type { Route } from "next";
import { destinationIntentSearch, type DestinationIntent } from "@/lib/destinationIntent";

/** Share only the area slug. Near-me coordinates never enter a Plan URL. */
export function destinationPlanHref(destination: DestinationIntent | null): Route {
  return `/plan${destinationIntentSearch("", destination)}` as Route;
}

