import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { londonDayKey } from "@/lib/londonHour";

export function discoveredCuratedCrawls(crawls: readonly CuratedCrawl[], now = new Date()): CuratedCrawl[] {
  const day = Number.isFinite(now.getTime()) ? londonDayKey(now).slice(5) : "";
  const active = crawls.filter(({ promotion }) => {
    if (!promotion) return true;
    if (!day) return false;
    return promotion.from <= promotion.through
      ? day >= promotion.from && day <= promotion.through
      : day >= promotion.from || day <= promotion.through;
  });
  return [...active.filter((crawl) => crawl.promotion), ...active.filter((crawl) => !crawl.promotion)];
}
