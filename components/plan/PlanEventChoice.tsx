import { Button } from "@/components/ui/button";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";

export type EventStopBlock = "already-stop" | "full" | "unknown-venue" | null;

/** Why the What's on pub can't be added as a stop, or null when it can. */
export function eventStopBlock(venueId: string | undefined, stopIds: readonly string[]): EventStopBlock {
  if (!venueId) return "unknown-venue";
  if (stopIds.includes(venueId)) return "already-stop";
  return stopIds.length >= MAX_PLAN_STOP_COUNT ? "full" : null;
}

/** The choice a What's on pub offers when it meets a Plan the drinker already has. */
export default function PlanEventChoice({ venueName, block, startsRoute, disabled, busy, onAdd, onKeep }: {
  venueName: string | undefined;
  block: EventStopBlock;
  /** The pub becomes Stop 1, so the button says so before the drinker chooses. */
  startsRoute: boolean;
  disabled: boolean;
  busy: boolean;
  onAdd: () => void;
  onKeep: () => void;
}) {
  // This line stands in for the notice's own message, so it must read beside the buttons.
  const lead = block === "already-stop"
    ? `${venueName} is already in your plan.`
    : block === "full"
      ? `Your plan is full at ${MAX_PLAN_STOP_COUNT} stops. Remove one to add ${venueName}.`
      : block === "unknown-venue"
        ? "You already have a plan. We didn't change it."
        : startsRoute
          ? `You already have a plan. Start it at ${venueName}?`
          : `You already have a plan. Add ${venueName}?`;
  return (
    <>
      <p>{lead}</p>
      {block === null ? (
        <Button type="button" variant="secondary" disabled={disabled} aria-busy={busy} onClick={onAdd}>
          {startsRoute ? `Start at ${venueName}` : `Add ${venueName}`}
        </Button>
      ) : null}
      <Button type="button" variant="secondary" disabled={disabled} aria-busy={busy} onClick={onKeep}>Don&apos;t change it</Button>
    </>
  );
}
