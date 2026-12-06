import PlanDraftConflicts from "@/components/plan/PlanDraftConflicts";
import { getNightArea } from "@/lib/nightAreas";
import { resolveNightPatch } from "@/lib/nightPatches";
import { londonServiceDateLabel, UNRESOLVED_ACCEPTED_VENUE_LABEL, type ComposerHydration } from "@/lib/planComposerHandoff";
import { nightAreaForPlanIntakePatch } from "@/lib/planIntake";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { PlanningIntentArea } from "@/lib/planningIntent";

export function acceptedPlanAreaLabel(area: Exclude<PlanningIntentArea, null>): string {
  if (area.kind === "borough") return area.name;
  const slug = nightAreaForPlanIntakePatch(area.id);
  if (slug) return getNightArea(slug).name;
  return resolveNightPatch(area.id)?.label ?? area.id;
}

/**
 * L11 accepted-context panel: a summary of the Venue, area, and date the person
 * already accepted, plus any arbitration conflicts we resolved in their favour.
 * Rendered only when the handoff is active.
 *
 * The area and the date stay editable below, and the accepted pub does not:
 * while the acceptance is held, Stop 1 IS that pub, because the grounding proof
 * is about it. So the panel says exactly that, and carries the one way out.
 * Without the release control the acceptance could not be put down for the
 * whole PlanningIntent TTL, and the panel's own sentence said otherwise.
 */
export function AcceptedContextPanel({
  handoff,
  acceptedVenueName = null,
  venues = [],
  onRelease,
  releaseDisabled = false,
  eventActions,
}: {
  handoff: ComposerHydration;
  acceptedVenueName?: string | null;
  venues?: readonly Pick<PlanVenueOption, "id" | "name">[];
  onRelease?: () => void;
  releaseDisabled?: boolean;
  eventActions?: React.ReactNode;
}) {
  // Never the raw id: it is our name for a row, and a pin promoted out of the
  // UK base layer never reaches the slim index, so the id would have stood here
  // for good. A neutral label says the same true thing and reads as English.
  const venueName = acceptedVenueName ?? handoff.routePreview?.value.stops
    .find((stop) => stop.venueId === handoff.heldVenueId)?.venueName
    ?? UNRESOLVED_ACCEPTED_VENUE_LABEL;
  const whenLabel = londonServiceDateLabel(handoff.startsAt);
  return (
    <>
      {handoff.showAcceptedSummary && (
        <section className="planComposer__accepted" aria-label="Accepted plan context">
          <span className="planPage__eyebrow">Carried over from what you accepted</span>
          <dl className="planComposer__acceptedList">
            {handoff.heldVenueId && (
              <div><dt>Venue</dt><dd>{venueName}</dd></div>
            )}
            {handoff.area && (
              <div><dt>Area</dt><dd>{acceptedPlanAreaLabel(handoff.area)}</dd></div>
            )}
            {whenLabel && (
              <div><dt>When</dt><dd>{whenLabel}</dd></div>
            )}
          </dl>
          <p className="planComposer__acceptedNote">
            You can change the area and the date below. Stop 1 stays this pub until you release it. Releasing keeps every stop.
          </p>
          {onRelease && handoff.heldVenueId ? (
            <button
              className="planComposer__acceptedRelease"
              type="button"
              onClick={onRelease}
              disabled={releaseDisabled}
            >Release this pub</button>
          ) : null}
        </section>
      )}
      <PlanDraftConflicts conflicts={handoff.conflicts} areaLabel={acceptedPlanAreaLabel} venues={venues} eventActions={eventActions} />
    </>
  );
}
