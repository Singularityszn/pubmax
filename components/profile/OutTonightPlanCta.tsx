"use client";

import dynamic from "next/dynamic";

import { Button } from "@/components/ui/button";
import { useFriendAvailability, useFriendSheet } from "@/components/profile/useFriendAvailability";

const PlanSheet = dynamic(() => import("./FriendPlanSheet"), { loading: () => <p role="status">Opening…</p> });

type Props = { viewer: string; first?: string; checkInId: string };

export default function OutTonightPlanCta({ viewer, first, checkInId }: Props) {
  const { sheet, trigger, close } = useFriendSheet();
  const open = sheet === "plan";
  const { board, failed, retry, checked } = useFriendAvailability(open ? viewer : null, "out");
  const active = board?.status === "out" && (first ? board.friends.find(row => row.handle === first) : board.mine);
  const stale = checked && !failed && (!active || active.id !== checkInId);
  return (
    <div className="beaconPlanCta">
      <Button type="button" variant="secondary" shape="pill" {...trigger("plan", open ? retry : undefined)}>
        {first ? "Plan tonight" : "Plan with friends"}
      </Button>
      {open && !checked && <p role="status">Checking who’s out…</p>}
      {failed || stale ? <p role="status">{stale ? "This check-in has changed." : "Couldn’t check who’s out. Try again."}</p> : null}
      {open && board && !stale && <PlanSheet viewer={viewer} board={board} first={first}
        onClose={close} onStale={retry} />}
    </div>
  );
}
