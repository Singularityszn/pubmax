import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

export const OFFLINE_AREA_CACHE = "pubmax-offline-areas-v1";

export async function savedAreaSlugs() {
  if (!("caches" in window) || !("serviceWorker" in navigator)) return null;
  if (!(await caches.has(OFFLINE_AREA_CACHE))) return [];
  const entries = await (await caches.open(OFFLINE_AREA_CACHE)).keys();
  return entries.flatMap(({ url }) => {
    const slug = new URL(url).searchParams.get("area");
    return slug && isNightAreaSlug(slug) ? [slug] : [];
  });
}
