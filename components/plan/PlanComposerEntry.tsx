"use client";

import { lazy, Suspense, type ComponentProps } from "react";

import { PlanOpening } from "@/components/plan/PlanPubReturn";
import { hasStoredBrowserSession } from "@/lib/authClient";
import { safeLocalStorage } from "@/lib/safeStorage";

const loadComposer = () => import("./PlanComposer");
const Composer = lazy(loadComposer);

// Start the download during session recovery. Only PlanAccountGate can open the editor.
if (typeof window !== "undefined" && hasStoredBrowserSession(safeLocalStorage())) {
  void loadComposer().catch(() => {});
}

export default function PlanComposerEntry(props: ComponentProps<typeof Composer>) {
  return (
    <Suspense fallback={<PlanOpening />}>
      <Composer {...props} />
    </Suspense>
  );
}
