import "server-only";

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
