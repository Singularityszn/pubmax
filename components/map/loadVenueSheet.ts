export const loadVenueControls = () => import("./VenueInspector");
export const loadVenueOverview = () => import("./inspector/VenueOverviewTab");

// Story and Overview can arrive in either order. Neither tab can supply
// dependencies for the other's visit notes.
export const loadVisitReports = () => import("@/components/visits/VisitReportPanel");

// Request both parts together. A phone can use the controls while the details arrive.
export function loadVenueSheet() {
  const controls = loadVenueControls();
  void loadVenueOverview().catch(() => {});
  return controls;
}
