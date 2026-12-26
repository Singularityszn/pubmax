/**
 * Run `tick` every `intervalMs` while the page is visible. A tick that falls due
 * while the page is hidden is held, and runs once when the page comes back.
 *
 * It never runs at start, so a caller that already fetched on mount does not
 * fetch twice. A hidden map tab used to poll the database every 30 seconds for
 * a page nobody was looking at.
 *
 * The returned stop takes `{ keepHeld: true }` when the caller hands over to
 * another source of updates (a live channel that has just joined). The interval
 * stops, but a tick already held still runs once when the page comes back,
 * because the new source only reports changes from now on. A later plain stop
 * drops that held tick too. Stop answers whether it kept a held tick.
 */
export type StopVisibleInterval = (options?: { keepHeld?: boolean }) => boolean;

export function visibleInterval(tick: () => void, intervalMs: number): StopVisibleInterval {
  if (typeof document === "undefined") {
    const id = setInterval(tick, intervalMs);
    return () => {
      clearInterval(id);
      return false;
    };
  }
  let held = false;
  let stopped = false;
  const id = setInterval(() => {
    if (document.visibilityState === "hidden") {
      held = true;
      return;
    }
    tick();
  }, intervalMs);
  const visibility = () => {
    if (document.visibilityState === "hidden" || !held) return;
    held = false;
    if (stopped) document.removeEventListener("visibilitychange", visibility);
    tick();
  };
  document.addEventListener("visibilitychange", visibility);
  return (options) => {
    clearInterval(id);
    stopped = true;
    if (options?.keepHeld && held) return true;
    held = false;
    document.removeEventListener("visibilitychange", visibility);
    return false;
  };
}

/**
 * Poll visible pages only and refresh once when a hidden page returns. A window
 * focus refreshes too, unless the last refresh was under a quarter interval ago.
 *
 * A caller that starts with an answer still good for `goodForMs` skips the first
 * refresh. It runs when that time is over, and the interval counts from there.
 */
export function subscribeVisiblePolling(
  refresh: () => void,
  intervalMs: number,
  onHidden: () => void,
  goodForMs = 0,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastRefreshAt = Number.NEGATIVE_INFINITY;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const run = () => {
    lastRefreshAt = Date.now();
    refresh();
  };
  const tick = () => {
    if (document.visibilityState !== "hidden") run();
  };
  const schedule = (delayMs: number) => {
    timer = setTimeout(() => {
      schedule(intervalMs);
      tick();
    }, delayMs);
  };
  const focus = () => {
    if (Date.now() - lastRefreshAt >= intervalMs / 4) tick();
  };
  const visibility = () => {
    stop();
    if (document.visibilityState === "hidden") {
      onHidden();
      return;
    }
    run();
    schedule(intervalMs);
  };
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("focus", focus);
  if (goodForMs > 0 && document.visibilityState !== "hidden") schedule(goodForMs);
  else visibility();
  return () => {
    stop();
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("focus", focus);
    onHidden();
  };
}
