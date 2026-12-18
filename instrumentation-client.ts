import { analyticsCollectionAllowed } from "@/lib/analytics";
import { initializePosthog } from "@/lib/posthogClient";

import { observeMapEntryVisibility } from "@/lib/mapEntryTiming";

observeMapEntryVisibility();
initializePosthog(analyticsCollectionAllowed());

export { startMapEntryTransition as onRouterTransitionStart } from "@/lib/mapEntryTiming";
