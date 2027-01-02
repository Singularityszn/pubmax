import { startTransition, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, type PointerEvent } from "react";

// The field echoes every edit. Map filters and their matching rows can skip
// superseded edits together, even when the phone sheet closes mid-transition.
export function useMapSearchInput(query: string, apply: (query: string) => void) {
  const [inputQuery, setInputQuery] = useOptimistic(query);
  const onQueryChange = useCallback((next: string) => {
    startTransition(() => {
      setInputQuery(next);
      apply(next);
    });
  }, [apply, setInputQuery]);
  return { inputQuery, onQueryChange };
}

// A touch can span the arrival of a higher-ranked result. Keep the displayed
// groups and their click targets together through the synthetic click.
export function usePressedMapResults<T>(query: string, results: T) {
  const [press, setPress] = useState<{ query: string; results: T } | null>(null);
  useEffect(() => {
    if (!press) return;
    const release = () => setPress(null);
    let frame: number | undefined;
    const afterClick = () => { frame = requestAnimationFrame(release); };
    window.addEventListener("pointerup", afterClick);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", afterClick);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [press]);
  return {
    rows: press?.query === query ? press.results : results,
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if ((event.target as Element).closest('[role="option"]')) setPress({ query, results });
    },
  };
}

export function usePendingMapEnter() {
  const pending = useRef<string | null>(null);
  return useMemo(() => ({
    read: () => pending.current,
    write: (query: string | null) => { pending.current = query; },
  }), []);
}

type SearchKeyboardOptions<T> = {
  query: string;
  onQueryChange: (query: string) => void;
  querySettled: boolean;
  searchIndexLoading: boolean;
  items: readonly T[];
  /** Enter without an explicit highlight should still reach a pub or place. */
  defaultItem: T | undefined;
  itemKey: (item: T) => string;
  activate: (entry: T | undefined) => void;
  mode: "toolbar" | "overlay";
  setToolbarFocused: (focused: boolean) => void;
  onClose?: () => void;
  pendingEnter?: ReturnType<typeof usePendingMapEnter>;
  disabled?: boolean;
};

export function useMapSearchKeyboard<T>({
  query, onQueryChange, querySettled, searchIndexLoading, items, itemKey, activate, mode, setToolbarFocused, onClose,
  pendingEnter: sharedEnter, disabled, defaultItem,
}: SearchKeyboardOptions<T>) {
  const [active, setActive] = useState<string | null>(null);
  // Keyboard events can arrive before React commits the previous highlight.
  // Keep the event-time value synchronous so ArrowDown then Enter activates
  // the row a keyboard user just chose, not the first stale render-time row.
  const activeRef = useRef<string | null>(null);
  const localEnter = usePendingMapEnter();
  const pendingEnter = sharedEnter ?? localEnter;
  const chooseActiveIndex = useCallback((next: number) => {
    pendingEnter.write(null);
    const key = items[next] ? itemKey(items[next]) : null;
    activeRef.current = key;
    setActive(key);
  }, [itemKey, items, pendingEnter]);
  const findActive = useCallback((key: string | null) => key === null
    ? -1 : items.findIndex((item) => itemKey(item) === key), [items, itemKey]);
  const safeActive = findActive(active);

  const cancelPendingEnter = useCallback(() => { pendingEnter.write(null); }, [pendingEnter]);

  // A fast Enter can arrive while React still shows the previous query's rows.
  useEffect(() => {
    const pending = pendingEnter.read();
    if (disabled || pending === null) return;
    if (pending === query && (!querySettled || searchIndexLoading)) return;
    const submit = pending === query;
    pendingEnter.write(null);
    if (submit) activate(defaultItem);
  }, [activate, defaultItem, disabled, pendingEnter, query, querySettled, searchIndexLoading]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter" && event.currentTarget.value !== query) {
        event.preventDefault();
        const next = event.currentTarget.value;
        chooseActiveIndex(-1);
        pendingEnter.write(next.trim() ? next : null);
        onQueryChange(next);
        return;
      }
      const eventActive = findActive(activeRef.current);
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
        if (activeRef.current !== null && eventActive < 0) {
          chooseActiveIndex(-1);
          return;
        }
        // Explicit choices stay usable while the full index is loading.
        if (!querySettled || (searchIndexLoading && eventActive < 0)) {
          pendingEnter.write(query.trim() ? query : null);
          return;
        }
        // The caller can offer a nearby link without a selectable map row.
        // For a real miss, activating undefined leaves the search open.
        activate(eventActive >= 0 ? items[eventActive] : defaultItem);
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
    [activate, chooseActiveIndex, defaultItem, findActive, items, mode, onClose, onQueryChange, pendingEnter, query, querySettled, searchIndexLoading, setToolbarFocused],
  );

  return { chooseActiveIndex, safeActive, handleKeyDown, cancelPendingEnter };
}
