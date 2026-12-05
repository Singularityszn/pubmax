"use client";

import { useEffect } from "react";

import { ownedPlanActionReturn } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

export function usePlanActionLoginReturn(user: { id: string } | null, from: string | null): void {
  const userId = user?.id ?? null;
  useEffect(() => {
    const next = userId ? ownedPlanActionReturn(safeSessionStorage(), userId, from) : null;
    if (next) window.location.replace(next);
  }, [from, userId]);
}
