import "server-only";

import { openToNewPeopleStore } from "@/lib/openToNewPeopleStore.server";
import { authReadCredentialFromHeader } from "@/lib/authReadCredential.server";
import { resolveSocialAccess } from "@/lib/socialAccessServer";
import type { SocialCrewStore } from "@/lib/socialCrewStore";

export function hasCrawlDiscoveryIdentity(request: Request): boolean {
  return Boolean(request.headers.get("authorization") || authReadCredentialFromHeader(request.headers.get("cookie")));
}

export async function visibleOpenCrawls<T extends { crewId: string }>(
  request: Request, rows: T[], store: Pick<SocialCrewStore, "filterOpenCrawls">,
): Promise<T[]> {
  if (!rows.length || !hasCrawlDiscoveryIdentity(request)) return rows;
  const access = await resolveSocialAccess(request);
  if (!access.available) throw new Error("Crawl visibility unavailable");
  if (access.state !== "verified") return rows;
  const visible = await store.filterOpenCrawls(access.actor, rows.map((row) => row.crewId));
  return rows.filter((row) => visible.has(row.crewId));
}

export async function newcomerCrawlFraming<T extends { newFacesWelcome?: boolean }>(request: Request, rows: T[]): Promise<T[]> {
  let enabled = false;
  if (hasCrawlDiscoveryIdentity(request)) {
    const access = await resolveSocialAccess(request);
    if (access.available && access.state === "verified") {
      try { enabled = await openToNewPeopleStore().get(access.actor.accountId); } catch { /* Fail closed. */ }
    }
  }
  return rows.map(row => ({ ...row, newFacesWelcome: enabled && row.newFacesWelcome === true }));
}
