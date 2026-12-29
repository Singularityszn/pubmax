import { ICON_SIZE } from "@/lib/iconScale";
import { X } from "lucide-react";

import "@/components/map/pubmap/bandOnboardingChip.css";
import { curatedCrawlsForBandIn } from "@/lib/curatedCrawlStoryLinks";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { StoryBand } from "@/lib/storyBands";

// G3: Place story deep-link chip. Story copy wraps in full because its closing
// conditions can qualify the route; the showBandChip/activeBand guard stays in
// PubMap.
export function BandOnboardingChip({
  band: { id, title, copy },
  crawls,
  activeCrawl,
  onWalkStory,
  onDismiss,
}: {
  band: StoryBand;
  crawls: readonly CuratedCrawl[];
  activeCrawl: CuratedCrawl | null;
  onWalkStory: (walk: CuratedCrawl) => void;
  onDismiss: () => void;
}) {
  // Some stories have no walk, and a link can open the story with its walk already on the map.
  const walk = activeCrawl?.placeStoryBandId === id ? undefined : curatedCrawlsForBandIn(id, crawls)[0];
  return (
    <div className="bandOnboardingChip" role="status" aria-live="polite">
      <div className="bandOnboardingText" role="region" aria-label={title} tabIndex={0} onKeyDown={(event) => {
        if ((event.key !== "Home" && event.key !== "End") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.currentTarget.scrollTo({ top: event.key === "Home" ? 0 : event.currentTarget.scrollHeight, behavior: "instant" });
      }}>
        <strong>{title}</strong>
        <span>{copy}</span>
      </div>
      {walk ? (
        <button type="button" onClick={() => onWalkStory(walk)}>
          Walk this story
        </button>
      ) : null}
      <button type="button" onClick={onDismiss} aria-label="Dismiss Place story intro">
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </button>
    </div>
  );
}
