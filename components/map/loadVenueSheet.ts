export const loadVenueControls = () => import("./VenueInspector");
export const loadVenueOverview = () => import("./inspector/VenueOverviewTab");

// Request both parts together. A phone can use the controls while the details arrive.
export function loadVenueSheet() {
  const controls = loadVenueControls();
  void loadVenueOverview().catch(() => {});
  return controls;
}
