import type { Metadata } from "next";
import Link from "next/link";

import DropPlanCopy from "@/components/plan/DropPlanCopy";
import EmptyState from "@/components/ui/empty-state";
import SiteNav from "@/components/nav/SiteNav";

import "../plan.css";

// Branded not-found for /plan/[id] — rendered when the page calls notFound() on
// a plan that's unknown OR expired. This is a SHARED-LINK surface (someone was
// sent this link), so a bare white Next 404 reads as broken. Same honest
// empty-state pattern as the crawls/rounds surfaces: a short line, a grounded
// explainer, and one route on — start your own night.

export const metadata: Metadata = {
  title: "Plan",
  robots: { index: false, follow: false },
};

export default function PlanNotFound(): React.JSX.Element {
  return (
    <main id="main" className="planPage planPage--composer">
      <DropPlanCopy />
      {/* Standard site navigation — a shared plan link is many people's first
          screen; it must route onward, not dead-end on a wordmark. SiteNav
          carries the brand, so the masthead keeps just the context line. */}
      <SiteNav />
      <header className="planPage__masthead">
        <span>Plan</span>
      </header>

      <EmptyState
        title="Plan not found"
        pageHeading
        action={<Link prefetch={false} href="/plan">Plan a night</Link>}
      >
        The link may have expired. Ask whoever sent it for a new one.
      </EmptyState>
    </main>
  );
}
