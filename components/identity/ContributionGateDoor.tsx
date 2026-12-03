"use client";

// The contribution gate as a DOOR, asked where the list would have been.
//
// `ContributionGateDialog` is the answer to an ACTION that was refused: a
// person pressed save and was told no. A list is different. Opening your own
// profile reads Wanted, Diary and the nudge settings, and an account that has
// not claimed a handle has nothing to hold yet. Those reads answer the gate as
// data (`lib/contributionReadRefusal.server.ts`). The surface puts this door in
// the list's place: one sentence and the way through.

import Link from "next/link";

import EmptyState from "@/components/ui/empty-state";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import type { ContributionDoorStatus } from "@/lib/contributionGateStatus";

type ContributionGateDoorProps = {
  status: ContributionDoorStatus;
  /** What the person is being asked to do, as a verb phrase: "keep a list of pubs to try". */
  subject: string;
};

export default function ContributionGateDoor({
  subject,
}: ContributionGateDoorProps): React.JSX.Element {
  return (
    <div className="contributionGateDoor" role="status">
      <EmptyState
        title={`Choose a handle to ${subject}.`}
        action={<Link href={HANDLE_CLAIM_NEXT}>Choose a handle</Link>}
      />
    </div>
  );
}
