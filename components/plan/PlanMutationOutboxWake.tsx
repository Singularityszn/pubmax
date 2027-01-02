"use client";

// On every page, so it stays tiny: it asks whether this device has a check-in
// to send or a night under way, and only then loads the queue that sends it
// (PlanMutationOutboxHost). The queue decides whose check-in it is.

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType } from "react";

import { PLAN_MUTATION_OUTBOX_EVENT, PLAN_MUTATION_OUTBOX_KEY } from "@/lib/planHeldCheckIns";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";
import { ACTIVE_PLAN_KEY } from "@/lib/savedPlanKeys";

const TRY_AGAIN_MS = 30_000;

export default function PlanMutationOutboxWake() {
  const pathname = usePathname();
  const [Queue, setQueue] = useState<ComponentType | null>(null);
  const check = useRef<() => void>(undefined);

  useEffect(() => {
    if (Queue) return;
    let stopped = false;
    let loading = false;
    let tapped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      const local = safeLocalStorage();
      const needed = tapped || [PLAN_MUTATION_OUTBOX_KEY, ACTIVE_PLAN_KEY].some((key) => safeStorageGet(local, key));
      if (loading || !needed) return;
      loading = true;
      clearTimeout(retry);
      import("@/components/plan/PlanMutationOutboxHost").then(
        (queue) => { if (!stopped) setQueue(() => queue.default); },
        () => {
          // No signal, often. The row stays in storage, and the next sign of life tries again.
          loading = false;
          if (!stopped) retry = setTimeout(wake, TRY_AGAIN_MS);
        },
      );
    };
    // A browser that stores nothing holds the tap in the page, so the tap itself is the sign.
    const onTap = () => {
      tapped = true;
      wake();
    };
    check.current = wake;
    wake();
    window.addEventListener(PLAN_MUTATION_OUTBOX_EVENT, onTap);
    window.addEventListener("storage", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      check.current = undefined;
      clearTimeout(retry);
      window.removeEventListener(PLAN_MUTATION_OUTBOX_EVENT, onTap);
      window.removeEventListener("storage", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [Queue]);

  useEffect(() => check.current?.(), [pathname]);

  return Queue && <Queue />;
}
