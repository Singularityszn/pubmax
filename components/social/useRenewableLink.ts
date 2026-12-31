"use client";
import { useCallback, useEffect, useRef } from "react";

/**
 * A share can finish long after it began. The answer is true only while the link
 * it shared is still the live one, so a late share never undoes a revoke.
 */
export function useRenewableLink(token: string | null, busy: boolean): (shared: string | null) => boolean {
  const live = useRef<string | null>(null);
  useEffect(() => {
    live.current = busy ? null : token;
    return () => { live.current = null; };
  }, [busy, token]);
  return useCallback((shared) => shared !== null && live.current === shared, []);
}
