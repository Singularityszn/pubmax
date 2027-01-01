import type { Metadata } from "next";
import AskForInvite from "@/components/plan/AskForInvite";

import DropPlanCopy from "@/components/plan/DropPlanCopy";
import SiteNav from "@/components/nav/SiteNav";

import "../plan.css";

export const metadata: Metadata = {
  title: "Plan",
  robots: { index: false, follow: false },
};

export default function PlanNotFound(): React.JSX.Element {
  return (
    <main id="main" className="planPage planPage--composer">
      <DropPlanCopy />
      <SiteNav />
      <section className="planInviteUnavailable">
        <h1>This link may have expired.</h1>
        <AskForInvite />
      </section>
    </main>
  );
}
