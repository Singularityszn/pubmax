import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { withLoggedPints } from "@/lib/loggedPints";
import { readLoggedPints } from "@/lib/loggedPints.server";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";

/** London's pubs at the prices the map shows, for a prerendered page. When the logs cannot be read, the listed prices stay. */
export async function loadLondonPintPool(): Promise<{ venues: SlimVenue[]; digest: string }> {
  const raw = await readFile(join(process.cwd(), "public", "data", "venues_slim.json"), "utf8");
  const payload = JSON.parse(raw) as { d?: string };
  const listed = omitClosedCuratedVenues((rowsFromSlimPayload(payload) ?? []) as SlimVenue[]);
  return { venues: withLoggedPints(listed, await readLoggedPints().catch(() => [])), digest: payload.d ?? "" };
}
