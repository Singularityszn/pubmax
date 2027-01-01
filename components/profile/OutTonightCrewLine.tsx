"use client";

import OutTonightPlanCta from "@/components/profile/OutTonightPlanCta";
import { normalizeHandle } from "@/lib/handleNormalize";
import { tryGetNightArea } from "@/lib/nightAreas";
import { useOutTonight } from "@/components/profile/useFriendAvailability";

export default function OutTonightCrewLine({ ownerHandle, viewerHandle }: { ownerHandle: string; viewerHandle: string }) {
  const viewer = normalizeHandle(viewerHandle);
  const owner = normalizeHandle(ownerHandle);
  const { board } = useOutTonight(owner ? viewer : "");
  const row = board?.status === "out" && board.friends.find(friend => friend.handle === owner);
  if (!row) return null;
  const area = tryGetNightArea(row.areaSlug);
  return (
    <div className="beaconCrewBlock">
      <p className="beaconCrewLine">{area ? `Out tonight in ${area.name}.` : "Out tonight."}</p>
      {row.id && <OutTonightPlanCta viewer={viewer} first={owner} checkInId={row.id} />}
    </div>
  );
}
