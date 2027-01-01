import type { CrawlOfflineGap } from "@/components/plan/useCrawlOfflinePack";
import { Button } from "@/components/ui/button";

/** Says before the night which part of the crawl will not open without signal. Counts only: a stop can be a mystery. */
export default function CrawlOfflineNote({ gap }: { gap: CrawlOfflineGap | null }) {
  if (!gap) return null;
  const { missed, total, dataSaver, retry } = gap;
  const stops = missed === 0 ? "This plan is"
    : missed === total ? "The stops on this plan are"
    : `${missed} of ${total} stops ${missed === 1 ? "is" : "are"}`;
  const it = missed === 0 || (missed === 1 && total > 1);
  return (
    <div className="nightCrawl__offline" role="status">
      <p>
        {dataSaver ? "Data saver is on. " : ""}{stops} not saved on this device, so {it ? "it" : "they"} won&apos;t open without signal.
      </p>
      {retry ? <Button type="button" variant="secondary" size="sm" onClick={retry}>Try again</Button> : null}
    </div>
  );
}
