/** Wait for the viewer's own nights before showing a social suggestion. */
export function offerFriends({ status, crewError, refreshing, full, past, hasPlan, filtering }: {
  status: string; crewError: boolean; refreshing: boolean; full: boolean; past: boolean; hasPlan: boolean; filtering: boolean;
}) {
  return status === "ready" && !crewError && !refreshing && !full && !past && !hasPlan && !filtering;
}
