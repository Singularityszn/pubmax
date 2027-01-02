"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { PLAN_START_PARAM } from "@/lib/planWhen";
import { transferMapRouteToDraft, type MapGeneratedRouteResponse } from "@/lib/mapRouteTransfer";

const PLAN_HREF = "/plan?src=mobile-route-preview";

export function carryRouteToPlan(response: MapGeneratedRouteResponse | null): void {
  if (!response) return;
  try {
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    transferMapRouteToDraft(response, storage);
  } catch {
    // Fail-soft: a blocked or full store never blocks the journey. The link
    // still navigates and Plan falls back to its existing generation path.
  }
}

/**
 * L12 transfer CTA. With a captured Map Route it writes the identical Route into
 * the Plan draft the instant the link is followed, so Plan hydrates the same
 * Stops/order/anchor/proof without a second generation request. With no Route to
 * carry it is the plain navigate-and-regenerate link.
 */
export function MapRouteTransferButton({
  response,
  start,
}: {
  response: MapGeneratedRouteResponse | null;
  /** The start that the words asked for. */
  start?: string | null;
}) {
  return (
    <Button asChild size="large" variant="secondary" className="w-full">
      <Link<string> href={start ? `${PLAN_HREF}&${PLAN_START_PARAM}=${start}` : PLAN_HREF} onClick={() => carryRouteToPlan(response)}>Open in Plan</Link>
    </Button>
  );
}
