"use client";

// A direct launch into another route uses up the entry decision, so Home works later.

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

import { consumeDeepLinkBootEntry } from "@/lib/sessionEntry";

export default function EntryBootStamp(): null {
  const pathname = usePathname();
  const stamped = useRef(false);

  useEffect(() => {
    if (stamped.current) return;
    stamped.current = true;
    consumeDeepLinkBootEntry(pathname ?? "/");
  }, [pathname]);

  return null;
}
