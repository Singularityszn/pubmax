"use client";

import type { Route } from "next";
import Link from "next/link";
import { repeatNightPath } from "@/lib/repeatNight";
import GroupNightHistory from "@/components/plan/GroupNightHistory";
import Screen from "@/components/ui/screen";
import { useCompletedMemberPlan } from "@/components/plan/useMemberPlanForShare";
import { CompletedPlanNextLink } from "./PlanDetailTools";

const ENDING_LABEL: Record<"food" | "get_home" | "keep_going", string> = {
  food: "found food after",
  get_home: "headed home",
  keep_going: "kept it going",
};

/** Only the crew's own read may say how the night ended or point at its recap. */
export default function CompletedPlanHead({ title, stopCount }: { title: string; stopCount: number }) {
  const member = useCompletedMemberPlan();
  const pubs = `${stopCount} ${stopCount === 1 ? "pub" : "pubs"} on the plan`;
  const ending = member?.state.ending ? ENDING_LABEL[member.state.ending] : null;
  return (
    <>
      <Screen
        as="section"
        className="planDetailScreen"
        kicker="That was the night"
        title={title}
        titleId="plan-title"
        lede={member ? (
          <>
            {pubs}
            {ending ? `, and you ${ending}` : ""}. Your private recap is ready. We share nothing until you approve it.
          </>
        ) : `${pubs}. The recap is private to the crew.`}
        primary={member
          ? <Link prefetch={false} href={`/plan/${member.state.plan.id}/recap`}>Open your recap</Link>
          : <Link prefetch={false} href="/plan">Plan your own night</Link>}
        secondary={member?.role === "host" && member.state.stops.length > 1
          ? <Link<string> prefetch={false} href={repeatNightPath(member.state.plan.id) as Route}>Repeat these stops</Link>
          : member ? <CompletedPlanNextLink /> : undefined}
      />
      {member?.role === "host" && <GroupNightHistory planId={member.state.plan.id} />}
    </>
  );
}
