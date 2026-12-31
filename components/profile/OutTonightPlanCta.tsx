"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useFriendAvailability } from "@/components/profile/useFriendAvailability";

const PlanSheet = dynamic(() => import("./FriendPlanSheet"));

type Props = { viewer: string; first?: string; checkInId: string };

export default function OutTonightPlanCta({ viewer, first, checkInId }: Props) {
  const [open, setOpen] = useState(false);
  const { board, failed, retry } = useFriendAvailability(open ? viewer : null, "out");
  const active = board?.status === "out" && (first ? board.friends.find(row => row.handle === first) : board.mine);
  const stale = board && (!active || active.id !== checkInId);
  return (
    <div className="beaconPlanCta">
      <Button type="button" variant="secondary" shape="pill" onClick={() => open ? retry() : setOpen(true)}>
        {first ? "Plan tonight" : "Plan with friends"}
      </Button>
      {failed || stale ? <p role="status">{stale ? "This check-in has changed." : "Couldn’t check who’s out. Try again."}</p> : null}
      {open && board && !stale && <PlanSheet viewer={viewer} board={board} first={first}
        onClose={() => setOpen(false)} onStale={retry} />}
    </div>
  );
}
