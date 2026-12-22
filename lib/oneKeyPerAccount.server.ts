import "server-only";

import { log } from "@/lib/log";
import { normalizeViewerHandle } from "@/lib/pintDrops";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { requireVenueAliasResolver } from "@/lib/venueAliases";

type KeyedDrop = { venueId: string; handle: string; createdAt: string; authorityKey?: string };

/**
 * An authority key is made per stored venue id, so one account that logged at
 * a pub under two of its ids carries two keys and would back its own price.
 * This gives each account one key per pub: the key of its newest drop there.
 * When the accounts cannot be read, only the newest id's drops keep a key, so
 * a price can lose a backer and never gain one.
 */
export async function oneKeyPerAccount<T extends KeyedDrop>(drops: readonly T[]): Promise<T[]> {
  const aliases = await requireVenueAliasResolver();
  const byPub = Map.groupBy(
    drops.filter((drop) => drop.authorityKey).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    (drop) => aliases.canonical(drop.venueId),
  );
  const mixed = [...byPub.values()].filter((keyed) => new Set(keyed.map((drop) => drop.venueId)).size > 1);
  if (mixed.length === 0) return [...drops];
  // One read for all the pubs of the call, so the cost does not grow with the people.
  const handles = new Set(mixed.flat().map((drop) => normalizeViewerHandle(drop.handle)));
  const accounts = await identityHandleStore().aliasProfileIds([...handles]).catch((error: unknown) => {
    log("warn", "pint_drops.account_read_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  const keyOf = new Map<T, string | undefined>();
  for (const keyed of mixed) {
    const keys = new Map<string, string | undefined>();
    for (const drop of keyed) {
      const handle = normalizeViewerHandle(drop.handle);
      const account = accounts?.get(handle) ?? handle;
      if (!keys.has(account)) keys.set(account, drop.authorityKey);
      if (accounts) keyOf.set(drop, keys.get(account));
      else if (drop.venueId !== keyed[0]!.venueId) keyOf.set(drop, undefined);
    }
  }
  return drops.map((drop) => (keyOf.has(drop) ? { ...drop, authorityKey: keyOf.get(drop) } : drop));
}
