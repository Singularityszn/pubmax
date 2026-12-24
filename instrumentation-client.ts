import { analyticsCollectionAllowed } from "@/lib/analytics";
import { initializePosthog } from "@/lib/posthogClient";

import { observeMapEntryVisibility, startMapEntryTransition } from "@/lib/mapEntryTiming";
import { noteNavigationStart } from "@/lib/pendingNavigation";

observeMapEntryVisibility();
initializePosthog(analyticsCollectionAllowed());

export function onRouterTransitionStart(url: string): void {
  noteNavigationStart(url);
  startMapEntryTransition(url);
}
