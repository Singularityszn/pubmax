import { useCallback, useEffect, useRef, useState } from "react";

type SearchKeyboardOptions<T> = {
  query: string;
  querySettled: boolean;
  searchIndexLoading: boolean;
  items: readonly T[];
  activate: (entry: T | undefined) => void;
  mode: "toolbar" | "overlay";
  setToolbarFocused: (focused: boolean) => void;
  onClose?: () => void;
};

export function useMapSearchKeyboard<T>({
  query, querySettled, searchIndexLoading, items, activate, mode, setToolbarFocused, onClose,
}: SearchKeyboardOptions<T>) {
  const [activeIndex, setActiveIndex] = useState(-1);
  // Keyboard events can arrive before React commits the previous highlight.
  // Keep the event-time value synchronous so ArrowDown then Enter activates
  // the row a keyboard user just chose, not the first stale render-time row.
  const activeIndexRef = useRef(-1);
  const pendingEnter = useRef<string | null>(null);
  const chooseActiveIndex = useCallback((next: number) => {
    pendingEnter.current = null;
    activeIndexRef.current = next;
    setActiveIndex(next);
  }, []);
  // The list underneath can shrink between renders (fewer matches); clamp the
  // highlight to what still exists so aria-activedescendant never dangles.
  const safeActive = activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1;

  const cancelPendingEnter = useCallback(() => { pendingEnter.current = null; }, []);

  // A fast Enter can arrive while React still shows the previous query's rows.
  useEffect(() => {
    if (pendingEnter.current === null) return;
    if (pendingEnter.current === query && (!querySettled || searchIndexLoading)) return;
    const submit = pendingEnter.current === query;
    pendingEnter.current = null;
    if (submit && items.length > 0) activate(items[0]);
  }, [activate, items, query, querySettled, searchIndexLoading]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      const eventActive =
        activeIndexRef.current >= 0 && activeIndexRef.current < items.length
          ? activeIndexRef.current
          : -1;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && mode === "toolbar") {
        setToolbarFocused(true);
      }
      if (event.key === "ArrowDown" && querySettled && items.length > 0) {
        event.preventDefault();
        chooseActiveIndex((eventActive + 1) % items.length);
        return;
      }
      if (event.key === "ArrowUp" && querySettled && items.length > 0) {
        event.preventDefault();
        chooseActiveIndex(eventActive <= 0 ? items.length - 1 : eventActive - 1);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        // Explicit choices stay usable while the full index is loading.
        if (!querySettled || (searchIndexLoading && eventActive < 0)) {
          pendingEnter.current = query.trim() ? query : null;
          return;
        }
        if (items.length > 0) {
          activate(eventActive >= 0 ? items[eventActive] : items[0]);
          return;
        }
        // Zero-result miss: keep the panel + empty state open and leave focus
        // on the combobox. Do not fire onSubmitQuery (that path flies/clears
        // and would hide the honest "nothing matching" message).
        return;
      }
      if (event.key === "Escape") {
        // Always preventDefault: type=search natively clears the value on Escape,
        // which would re-fire changeQuery, re-open the toolbar panel, and flash
        // the empty-query "nearby areas" prompt instead of a clean dismiss.
        event.preventDefault();
        event.stopPropagation();
        chooseActiveIndex(-1);
        if (mode === "toolbar") {
          setToolbarFocused(false);
          return;
        }
        onClose?.();
        window.requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('.mapTopSearchTrigger')?.focus();
        });
      }
    },
    [activate, chooseActiveIndex, items, mode, onClose, query, querySettled, searchIndexLoading, setToolbarFocused],
  );

  return { chooseActiveIndex, safeActive, handleKeyDown, cancelPendingEnter };
}
