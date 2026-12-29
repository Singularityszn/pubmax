import { useDeferredValue, useEffect, useState } from "react";

export const PLAN_STREAM_PENDING_ID = "plan-stream-pending";

// React can defer a context change through hydration only after the streamed
// planner has moved into the page. A hidden tab may never paint a frame.
export function useDeferredFirstChange<T extends { user: unknown }>(value: T, pathname: string): T {
  const [mountedValue] = useState(value.user ? null : value);
  const [pending, setPending] = useState(() =>
    pathname === "/plan" && typeof document !== "undefined" && !document.hidden
      ? document.getElementById(PLAN_STREAM_PENDING_ID) : null,
  );
  useEffect(() => {
    if (!pending) return;
    const release = () => setPending(null);
    if (pathname !== "/plan" || document.hidden || !pending.isConnected || !pending.parentElement) {
      queueMicrotask(release);
      return;
    }
    const observer = new MutationObserver(() => {
      if (!pending.isConnected) release();
    });
    observer.observe(pending.parentElement, { childList: true });
    document.addEventListener("visibilitychange", release);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", release);
    };
  }, [pending, pathname]);

  // Only defer the first answer. A later account change must immediately
  // remove the previous person's details from the page.
  const deferred = useDeferredValue(pending && pathname === "/plan" ? mountedValue : value);
  return mountedValue && deferred === mountedValue ? mountedValue : value;
}
