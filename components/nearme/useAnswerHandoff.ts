import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

/**
 * "Clear filters" and "Try again" leave the page with the answer they replace.
 * When a pressed one goes and takes focus with it, focus moves to the sheet's
 * own section, and one status line that never unmounts says the new headline.
 */
export function useAnswerHandoff(generation: number, headline: string) {
  const sectionRef = useRef<HTMLElement>(null);
  const pressedRef = useRef<HTMLElement | null>(null);
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!pressedRef.current || pressedRef.current.isConnected) return;
    pressedRef.current = null;
    if (document.activeElement === document.body) sectionRef.current?.focus({ preventScroll: true });
  });
  const press = useCallback((event: MouseEvent<HTMLElement>, act: () => void) => {
    pressedRef.current = event.currentTarget;
    setPressedAt(generation);
    act();
  }, [generation]);
  return { sectionRef, press, announcement: pressedAt !== null && generation > pressedAt ? headline : "" };
}
