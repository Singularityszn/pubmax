import "server-only";

import { resolveStoredVenue } from "@/lib/storedVenue.server";

async function venueNameFor(venueId: string): Promise<string | null> {
  try {
    return (await resolveStoredVenue(venueId))?.name ?? null;
  } catch {
    return null;
  }
}

/** One lookup per pub however many rows name it. */
export function venueNameReader(): (venueId: string) => Promise<string | null> {
  const names = new Map<string, Promise<string | null>>();
  return (venueId) => {
    let name = names.get(venueId);
    if (!name) {
      name = venueNameFor(venueId);
      names.set(venueId, name);
    }
    return name;
  };
}
