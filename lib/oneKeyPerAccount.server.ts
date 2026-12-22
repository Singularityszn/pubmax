import "server-only";

import { log } from "@/lib/log";
import { normalizeViewerHandle } from "@/lib/pintDrops";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

type KeyedDrop = { venueId: string; handle: string; createdAt: string; authorityKey?: string };

/**
 * An authority key is made per stored venue id, so one account that logged at
 * a pub under two of its ids carries two keys and would back its own price.
 * This gives each account one key per pub: the key of its newest drop there.
 * When the accounts cannot be read, only the newest id's drops keep a key, so
 * a price can lose a backer and never gain one.
 */
export async function oneKeyPerAccount<T extends KeyedDrop>(drops: readonly T[]): Promise<T[]> {
  const aliases = await loadVenueAliasResolver();
  const byPub = Map.groupBy(
    drops.filter((drop) => drop.authorityKey).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    (drop) => aliases.canonical(drop.venueId),
  );
  const keyOf = new Map<T, string | undefined>();
  for (const [, keyed] of byPub) {
    const [newest] = keyed;
    if (!newest || keyed.every((drop) => drop.venueId === newest.venueId)) continue;
    try {
      const handles = [...new Set(keyed.map((drop) => normalizeViewerHandle(drop.handle)))];
      const accounts = new Map(await Promise.all(handles.map(async (handle) =>
        [handle, (await identityHandleStore().wornHandles(handle))?.currentHandle ?? handle] as const)));
      const keys = new Map<string, string | undefined>();
      for (const drop of keyed) {
        const account = accounts.get(normalizeViewerHandle(drop.handle))!;
        if (!keys.has(account)) keys.set(account, drop.authorityKey);
        keyOf.set(drop, keys.get(account));
      }
    } catch (error) {
      log("warn", "pint_drops.account_read_failed", { error: error instanceof Error ? error.message : String(error) });
      for (const drop of keyed) if (drop.venueId !== newest.venueId) keyOf.set(drop, undefined);
    }
  }
  return drops.map((drop) => (keyOf.has(drop) ? { ...drop, authorityKey: keyOf.get(drop) } : drop));
}
