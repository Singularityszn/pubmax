import VenueImage from "@/components/media/VenueImage";
import PlanCoverArtwork from "@/components/plan/PlanCoverArtwork";
import { usePlanCover } from "@/components/plan/usePlanCover";
import type { PlanState } from "@/lib/plan";
import { inviteCostPerHead, inviteDetails } from "@/lib/planInviteDetails";

export default function SavedPlanHeading({ state, when }: { state: PlanState; when: string | null }) {
  const { stops } = inviteDetails(state, []);
  const first = stops[0];
  const cover = usePlanCover(first?.venueId ?? null);
  const cost = inviteCostPerHead(state, stops);
  return (
    <header className="savedPlanHeading">
      <div className="savedPlanHeading__cover">
        {first && cover?.imageUrl ? (
          <VenueImage sources={[{ url: cover.imageUrl, provenance: "chain" }]} alt={first.venueName}
            fill frame="cover" fit="cover" sizes="(max-width: 600px) 100vw, 560px" credit="label"
            unavailableFallback={<PlanCoverArtwork />} />
        ) : <PlanCoverArtwork />}
      </div>
      <strong tabIndex={-1}>{state.plan.title}</strong>
      <p>{[when, cost].filter(Boolean).join(" · ")}</p>
    </header>
  );
}
