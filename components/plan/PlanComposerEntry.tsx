"use client";

import { lazy, Suspense, type ComponentProps } from "react";

import { PlanOpening } from "@/components/plan/PlanPubReturn";

const Composer = lazy(() => import("./PlanComposer"));

export default function PlanComposerEntry(props: ComponentProps<typeof Composer>) {
  return (
    <Suspense fallback={<PlanOpening />}>
      <Composer {...props} />
    </Suspense>
  );
}
