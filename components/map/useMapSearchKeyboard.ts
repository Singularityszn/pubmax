import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function usePendingMapEnter() {
  const pending = useRef<string | null>(null);
  return useMemo(() => ({
    read: () => pending.current,
    write: (query: string | null) => { pending.current = query; },
  }), []);
}

type SearchKeyboardOptions<T> = {
  query: string;
  querySettled: boolean;
  searchIndexLoading: boolean;
  items: readonly T[];
  activate: (entry: T | undefined) => void;
  mode: "toolbar" | "overlay";
  setToolbarFocused: (focused: boolean) => void;
  onClose?: () => void;
  pendingEnter?: ReturnType<typeof usePendingMapEnter>;
  disabled?: boolean;
};

export function useMapSearchKeyboard<T>({
  query, querySettled, searchIndexLoading, items, activate, mode, setToolbarFocused, onClose,
  pendingEnter: sharedEnter, disabled,
}: SearchKeyboardOptions<T>) {
  const [activeIndex, setActiveIndex] = useState(-1);
  // Keyboard events can arrive before React commits the previous highlight.
  // Keep the event-time value synchronous so ArrowDown then Enter activates
  // the row a keyboard user just chose, not the first stale render-time row.
  const activeIndexRef = useRef(-1);
  const localEnter = usePendingMapEnter();
  const pendingEnter = sharedEnter ?? localEnter;
  const chooseActiveIndex = useCallback((next: number) => {
    pendingEnter.write(null);
    activeIndexRef.current = next;
    setActiveIndex(next);
  }, [pendingEnter]);
  // The list underneath can shrink between renders (fewer matches); clamp the
  // highlight to what still exists so aria-activedescendant never dangles.
  const safeActive = activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1;

  const cancelPendingEnter = useCallback(() => { pendingEnter.write(null); }, [pendingEnter]);

  // A fast Enter can arrive while React still shows the previous query's rows.
  useEffect(() => {
    const pending = pendingEnter.read();
    if (disabled || pending === null) return;
    if (pending === query && (!querySettled || searchIndexLoading)) return;
    const submit = pending === query;
    pendingEnter.write(null);
    if (submit) activate(items[0]);
  }, [activate, disabled, items, pendingEnter, query, querySettled, searchIndexLoading]);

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
          pendingEnter.write(query.trim() ? query : null);
          return;
        }
        // The caller can offer a nearby link without a selectable map row.
        // For a real miss, activating undefined leaves the search open.
        activate(eventActive >= 0 ? items[eventActive] : items[0]);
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
    [activate, chooseActiveIndex, items, mode, onClose, pendingEnter, query, querySettled, searchIndexLoading, setToolbarFocused],
  );

  return { chooseActiveIndex, safeActive, handleKeyDown, cancelPendingEnter };
}
