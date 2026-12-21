import { useCallback, useLayoutEffect, useRef, type MouseEvent } from "react";

/**
 * A button that asks again often leaves the page with the answer it replaces.
 * When a pressed one goes and takes focus with it, focus moves to `targetRef`.
 */
export function useFocusHandoff<Target extends HTMLElement>() {
  const targetRef = useRef<Target>(null);
  const pressedRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!pressedRef.current || pressedRef.current.isConnected) return;
    pressedRef.current = null;
    if (document.activeElement === document.body) targetRef.current?.focus({ preventScroll: true });
  });
  const press = useCallback((event: MouseEvent<HTMLElement>, act: () => void) => {
    pressedRef.current = event.currentTarget;
    act();
  }, []);
  return { targetRef, press };
}
