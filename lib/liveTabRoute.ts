import type { Route } from "next";

import { readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { deviceAccountOwner, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { planCopyOwner } from "@/lib/planCopyOwner";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { keepTabRoute, readTabRoute } from "@/lib/tabRoute";

/**
 * Who is here now: an account, a guest (null), or not known yet (undefined). A
 * device that an account used gives no answer until the session check has ended.
 */
function liveOwner(): string | null | undefined {
  const owner = planCopyOwner();
  if (readProviderAuthState("supabase") !== "unresolved") return owner;
  return owner === null && deviceAccountOwner(safeLocalStorage()) === null ? null : undefined;
}

export function readLiveTabRoute(): Route | null {
  const owner = liveOwner();
  return owner === undefined ? null : readTabRoute(safeSessionStorage(), owner);
}

/** The route made while nobody knows who is here. It stays in memory, because storage must name its owner. */
let waiting: { href: string | null } | null = null;
let stopWaiting = () => {};

function settle(): void {
  const owner = liveOwner();
  if (!waiting || owner === undefined) return;
  keepTabRoute(safeSessionStorage(), owner, waiting.href);
  waiting = null;
  stopWaiting();
}

export function keepLiveTabRoute(href: string | null): void {
  if (!waiting) {
    const detach = [subscribeProviderIdentityRevision(settle), subscribeDeviceIdentity(settle)];
    stopWaiting = () => detach.forEach((stop) => stop());
  }
  waiting = { href };
  settle();
}
