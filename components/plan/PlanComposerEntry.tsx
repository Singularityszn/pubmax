"use client";

import dynamic from "next/dynamic";

import { PlanOpening, PlanPaintedHold } from "@/components/plan/PlanPubReturn";
import { useClientReady } from "@/lib/useClientReady";

/** The document paints this just before the form it carries, so a clean visit sees no opening line there. */
function ComposerWait() {
  return useClientReady() ? <PlanOpening /> : <PlanPaintedHold />;
}

// `dynamic` puts the composer's stylesheets in the prerendered document.
// `React.lazy` would paint the form without its styles.
export default dynamic(() => import("./PlanComposer"), { loading: ComposerWait });
