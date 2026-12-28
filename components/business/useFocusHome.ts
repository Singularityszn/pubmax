import { useCallback } from "react";

/**
 * A step often takes away the control that was pressed: a form closes, an
 * order changes state. Focus would fall to the page body, and a keyboard or a
 * screen reader would start again from the top. Inside the element that takes
 * this `ref`, focus goes to the nearest `[data-home]` that held the control,
 * which is the line or the order the step was about.
 */
export function useFocusHome(): (root: HTMLElement | null) => (() => void) | undefined {
  return useCallback((root: HTMLElement | null) => {
    if (!root) return undefined;
    let last: { control: Element; home: HTMLElement | null } | null = null;
    const onFocus = (event: FocusEvent) => {
      const control = event.target as Element;
      last = { control, home: control.closest<HTMLElement>("[data-home]") };
    };
    const watcher = new MutationObserver(() => {
      if (!last || last.control.isConnected) return;
      const { home } = last;
      last = null;
      if (document.activeElement === document.body && home?.isConnected) home.focus({ preventScroll: true });
    });
    root.addEventListener("focusin", onFocus);
    watcher.observe(root, { childList: true, subtree: true });
    return () => {
      root.removeEventListener("focusin", onFocus);
      watcher.disconnect();
    };
  }, []);
}
