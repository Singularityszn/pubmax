import type { Route } from "next";

import { NIGHT_PATCHES } from "@/lib/nightPatches";

/** The nearby page, on the area a person chose before they were asked to join. */
export function nearReturnTo(patchId: string | null): Route {
  return patchId ? `/near?patch=${patchId}` : "/near";
}

/** Only the bare page or a known area. Any other query is refused. */
export function safeNearReturnTo(raw: string | null | undefined): Route | null {
  return [null, ...NIGHT_PATCHES.map(({ id }) => id)].map(nearReturnTo).find((href) => href === raw) ?? null;
}
