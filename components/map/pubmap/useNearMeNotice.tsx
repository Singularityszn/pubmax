import { useState, type ReactNode } from "react";

import { NearMeNotice } from "@/components/map/MapNotices";

/**
 * Tablet and desktop: why a location request failed. The open planner says it beside its own button,
 * so words that the planner has said do not come back on the map when it closes.
 */
export function useNearMeNotice({ error, planningOpen, onDismiss }: {
  error: string | null;
  planningOpen: boolean;
  onDismiss: () => void;
}): ReactNode {
  const [saidInPlanner, setSaidInPlanner] = useState<string | null>(null);
  if (saidInPlanner !== error && (planningOpen || error === null)) setSaidInPlanner(error);
  return error !== null && !planningOpen && error !== saidInPlanner ? <NearMeNotice message={error} onDismiss={onDismiss} /> : null;
}
