"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { serviceDayEnd } from "@/lib/tflDailyTimetable";

// Background tabs can sleep through 04:00. Check again before reusing their times.
export function useTrainServiceDay(onExpiry: () => void): number {
  const [end, setEnd] = useState(() => serviceDayEnd(new Date()));
  const expire = useEffectEvent(onExpiry);

  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const remaining = end - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(refresh, remaining);
        return;
      }
      setEnd(serviceDayEnd(new Date()));
      expire();
    };
    timer = window.setTimeout(refresh, Math.max(0, end - Date.now()));
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [end]);

  return end;
}
