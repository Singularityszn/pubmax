"use client";

import { startTransition, useEffect, useState } from "react";
import { safeSessionStorage } from "@/lib/safeStorage";

export default function InviteMeetingChange({ planId, venueId, startTime }: {
  planId: string;
  venueId: string;
  startTime: string;
}) {
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const storage = safeSessionStorage();
    if (!storage) return;
    const key = `pubmax:invite-meeting:v1:${planId}`;
    try {
      const previous = storage.getItem(key);
      const current = JSON.stringify([venueId, startTime]);
      if (previous === current) return;
      storage.setItem(key, current);
      if (previous === null) return;
      const earlier: unknown = JSON.parse(previous);
      if (!Array.isArray(earlier) || earlier.length !== 2
        || typeof earlier[0] !== "string" || typeof earlier[1] !== "string") return;
      startTransition(() => setNotice(earlier[0] !== venueId
        ? earlier[1] !== startTime
          ? "The meeting point and time changed."
          : "The meeting point changed."
        : "The meeting time changed."));
    } catch {
      // Guests can still read the current directions when storage is unavailable.
    }
  }, [planId, venueId, startTime]);

  return notice ? <p className="invite__softNote" role="status">{notice}</p> : null;
}
