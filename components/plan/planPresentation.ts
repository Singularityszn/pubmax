import type { PlanState } from "@/lib/plan";

function startLabel(startTime: string): string {
  const parsed = Date.parse(startTime);
  if (!Number.isFinite(parsed)) return "Time to be confirmed";
  return new Date(parsed).toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function planViewModel(state: PlanState) {
  return {
    title: state.plan.title,
    startLabel: startLabel(state.plan.startTime),
    stops: state.stops.slice().sort((a, b) => a.position - b.position),
    crew: state.crew.slice().sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)),
  };
}
