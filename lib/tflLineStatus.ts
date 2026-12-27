// TfL reports "Service Closed" for a line that has finished for the day. That is
// the ordinary end of service. A real closure arrives as "Closed", "Planned
// Closure" or "Suspended".
const NOT_A_DISRUPTION = new Set(["good service", "service closed"]);

export function isTflLineDisruption(status: string | undefined): boolean {
  const name = (status ?? "").trim().toLowerCase();
  return name !== "" && !NOT_A_DISRUPTION.has(name);
}
