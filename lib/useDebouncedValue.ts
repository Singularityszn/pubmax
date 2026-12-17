import { useEffect, useState } from "react";

/** Return the first ready value immediately. Debounce later changes, including empty results. */
export function useDebouncedValue<T>(value: T, delayMs: number, ready = true): T {
  const [settled, setSettled] = useState(() => ready ? { value } : null);
  if (!settled && ready) setSettled({ value });

  useEffect(() => {
    if (!settled || Object.is(settled.value, value)) return;
    const timer = setTimeout(() => setSettled({ value }), Math.max(0, delayMs));
    return () => clearTimeout(timer);
  }, [delayMs, settled, value]);
  return settled ? settled.value : value;
}
