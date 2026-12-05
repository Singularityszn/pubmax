"use client";

import { startTransition, useEffect, useState } from "react";
import { safeLocalStorage } from "@/lib/safeStorage";

export default function InviteMeetingChange({ planId, venueId, startTime }: {
  planId: string;
  venueId: string;
  startTime: string;
}) {
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const storage = safeLocalStorage();
    if (!storage) return;
    const key = "pubmax:invite-meetings:v1";
    try {
      const stored: unknown = JSON.parse(storage.getItem(key) ?? "[]");
      const entries: string[][] = Array.isArray(stored)
        ? stored.filter((entry): entry is string[] => Array.isArray(entry)
          && entry.length === 3 && entry.every((value: unknown) => typeof value === "string"))
        : [];
      const earlier = entries.find((entry) => entry[0] === planId);
      const recent = entries.filter((entry) => entry[0] !== planId);
      if (earlier && (earlier[1] !== venueId || earlier[2] !== startTime)) {
        startTransition(() => setNotice(earlier[1] !== venueId
          ? earlier[2] !== startTime
            ? "The meeting point and time changed."
            : "The meeting point changed."
          : "The meeting time changed."));
      }
      storage.setItem(key, JSON.stringify([...recent, [planId, venueId, startTime]].slice(-100)));
    } catch {
      // Guests can still read the current directions when storage is unavailable.
    }
  }, [planId, venueId, startTime]);

  return notice ? <p className="invite__softNote" role="status">{notice}</p> : null;
}
