"use client";

import { startTransition, useEffect, useState } from "react";
import { safeLocalStorage } from "@/lib/safeStorage";

type Meeting = [planId: string, venueId: string, startTime: string];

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
      const entries: Meeting[] = Array.isArray(stored)
        ? stored.filter((entry): entry is Meeting => Array.isArray(entry)
          && entry.length === 3 && entry.every((value: unknown) => typeof value === "string"))
        : [];
      const earlier = entries.find((entry) => entry[0] === planId);
      const recent = entries.filter((entry) => entry[0] !== planId);
      const timeChanged = earlier && earlier[2] !== startTime && Date.parse(earlier[2]) !== Date.parse(startTime);
      if (earlier && (earlier[1] !== venueId || timeChanged)) {
        startTransition(() => setNotice(earlier[1] !== venueId
          ? timeChanged
            ? "The meeting point and time changed."
            : "The meeting point changed."
          : "The meeting time changed."));
      }
      storage.setItem(key, JSON.stringify([...recent, [planId, venueId, startTime]]));
    } catch {
      // Guests can still read the current directions when storage is unavailable.
    }
  }, [planId, venueId, startTime]);

  return notice ? <p className="invite__softNote" role="status">{notice}</p> : null;
}
