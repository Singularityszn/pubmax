"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { dropPlanCopy } from "@/lib/planDeviceCopy";
import { safeLocalStorage } from "@/lib/safeStorage";

/** The server says that there is no plan at this address, so this device keeps no copy of it. */
export default function DropPlanCopy(): null {
  const planId = /^\/plan\/([^/]+)/.exec(usePathname() ?? "")?.[1];
  useEffect(() => {
    if (planId) dropPlanCopy(safeLocalStorage(), planId);
  }, [planId]);
  return null;
}
