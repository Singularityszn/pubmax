"use client";

import { usePathname } from "next/navigation";
import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";

import { AuthContext, useAuth } from "@/components/auth/authContext";
import { PLAN_STREAM_PENDING_ID, useDeferredFirstChange } from "@/components/plan/useDeferredFirstChange";
import { loadPlanComposer } from "@/components/plan/loadPlanComposer";
import { PlanOpening, PlanPaintedHold } from "@/components/plan/PlanPubReturn";
import { useClientReady } from "@/lib/useClientReady";

/** Settles once the page has loaded, or at the reader's first touch, key or focus. */
function composerWanted(): Promise<void> {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const listening = new AbortController();
    const want = () => { listening.abort(); resolve(); };
    // Not in the capture phase, where every image and stylesheet reports its own load.
    window.addEventListener("load", want, { signal: listening.signal });
    for (const type of ["pointerdown", "keydown", "focusin"]) {
      window.addEventListener(type, want, { capture: true, signal: listening.signal });
    }
  });
}

// `next/dynamic` would preload this code with the document. `React.lazy` does not,
// and it leaves the styles out too, so app/plan/page.tsx imports them.
const Composer = lazy(async () => {
  if (typeof window !== "undefined") await composerWanted();
  return loadPlanComposer();
});

/** The document paints this just before the form it carries, so a clean visit sees no opening line there. */
function ComposerWait() {
  return useClientReady() ? <PlanOpening /> : (
    <>
      <span id={PLAN_STREAM_PENDING_ID} hidden />
      <PlanPaintedHold />
    </>
  );
}

// Keep the streamed subtree stable without delaying account changes elsewhere.
function PlanStream({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname();
  const published = useDeferredFirstChange(auth, pathname);
  return <AuthContext.Provider value={published}>{children}</AuthContext.Provider>;
}

export default function PlanComposerEntry(props: ComponentProps<typeof Composer>) {
  return (
    <PlanStream>
      <Suspense fallback={<ComposerWait />}>
        <Composer {...props} />
      </Suspense>
    </PlanStream>
  );
}
