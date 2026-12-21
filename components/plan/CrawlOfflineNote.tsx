import type { CrawlOfflineGap } from "@/components/plan/useCrawlOfflinePack";
import { Button } from "@/components/ui/button";

/** Says before the night which part of the crawl will not open without signal. Counts only: a stop can be a mystery. */
export default function CrawlOfflineNote({ gap }: { gap: CrawlOfflineGap | null }) {
  if (!gap) return null;
  const { missed, total, dataSaver, retry } = gap;
  const stops = missed === total
    ? "The stops on this crawl are"
    : `${missed} of ${total} stops ${missed === 1 ? "is" : "are"}`;
  return (
    <div className="nightCrawl__offline" role="status">
      <p>
        {dataSaver ? "Data saver is on. " : ""}{stops} not saved on this device, so {missed === 1 && total > 1 ? "it" : "they"} will not open without signal.
      </p>
      {retry ? <Button type="button" variant="secondary" size="sm" onClick={retry}>Try again</Button> : null}
    </div>
  );
}
