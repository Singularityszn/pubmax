"use client";

import { TabButton } from "@/components/ui/tab-button";
import { useTrailingEdgeFade } from "@/lib/useTrailingEdgeFade";
import type { TabKey } from "@/lib/venueInspectorTabs";

export default function VenueSectionTabs({
  tabs, tab, tabRefs, onTabStripScroll, selectTab, onTabKeyDown, prefix = "",
}: {
  tabs: { key: TabKey; label: string }[];
  tab: TabKey;
  prefix?: string;
  tabRefs?: React.MutableRefObject<Record<TabKey, HTMLButtonElement | null>>;
  onTabStripScroll?: () => void;
  selectTab?: (key: TabKey) => void;
  onTabKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>, current: TabKey) => void;
}) {
  const { ref, faded } = useTrailingEdgeFade<HTMLDivElement>();
  return (
    <div ref={ref} className="venueTabs" role="tablist" aria-label="Venue detail sections"
      onScroll={onTabStripScroll} data-trailing-fade={faded ? "on" : "off"} data-sheet-lead>
      {tabs.map(({ key, label }) => (
        <TabButton
          key={key}
          variant="venue"
          selected={tab === key}
          id={`${prefix}venueTab-${key}`}
          aria-controls={`${prefix}venuePanel-${key}`}
          aria-label={label}
          className={tab === key ? "venueTab active" : "venueTab"}
          ref={(el) => { if (tabRefs) tabRefs.current[key] = el; }}
          onClick={() => selectTab?.(key)}
          onKeyDown={(event) => onTabKeyDown?.(event, key)}
          suppressHydrationWarning={!!prefix}
        >
          {label}
        </TabButton>
      ))}
    </div>
  );
}
