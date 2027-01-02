"use client";

import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";

import "./lazyPanel.css";

// Keep a failed import inside its panel so the map remains usable.
// A fresh lazy component clears React's rejected promise. The bundler can keep
// the failed chunk cached, so a ChunkLoadError after an explicit retry reloads
// the document. The initial attempt never reloads, which prevents a reload loop.

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

// Some callers already own a Suspense boundary that shows the selected pub.
export const PARENT_SUSPENSE = Symbol("parent Suspense");

export const SEARCH_CHUNK_RELOAD_KEY = "pubmax:search-chunk-reload";

export const MAP_CONTROLS_CHUNK_RELOAD_KEY = "pubmax:map-controls-chunk-reload";

type BoundaryProps = { fallback: () => ReactNode; onFailed: (error: Error) => void; children: ReactNode };
type BoundaryState = { failed: boolean };

class PanelBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[lazy panel]", error, info.componentStack);
    this.props.onFailed(error);
  }

  render() {
    return this.state.failed ? this.props.fallback() : this.props.children;
  }
}

export function lazyPanel<P extends object>(
  load: Loader<P>,
  failure: string | ((props: P, retry: () => void) => ReactNode),
  loading: ReactNode | typeof PARENT_SUSPENSE = null,
  reloadKey?: string,
): ComponentType<P> & { preload: () => Promise<unknown> } {
  let loaded: ComponentType<P> | null = null;
  const loadPanel: Loader<P> = () => load().then((panel) => {
    loaded = panel.default;
    if (reloadKey) {
      try { sessionStorage.removeItem(reloadKey); } catch { /* Storage may be unavailable. */ }
    }
    return panel;
  });
  let current = lazy(loadPanel);
  const reload = () => {
    current = lazy(loadPanel);
  };
  // Code that already arrived draws in the opening commit, with no wait. The
  // choice holds for one attempt, so a mounted panel never remounts when its
  // code lands.
  function PanelSlot({ panelProps }: { panelProps: P }) {
    const [Panel] = useState(() => loaded ?? current);
    return <Panel {...panelProps} />;
  }
  function LazyPanel(props: P) {
    // Each attempt owns its own boundary (the key), so a retry starts from a
    // clean error state and renders the lazy component the failure swapped in.
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt((count) => count + 1), []);
    const panel = <PanelSlot panelProps={props} />;
    return (
      <PanelBoundary
        key={attempt}
        onFailed={(error) => {
          reload();
          // Offline, a reload would lose the map too.
          if (attempt === 0 || error.name !== "ChunkLoadError" || navigator.onLine === false) return;
          if (reloadKey) {
            try { sessionStorage.setItem(reloadKey, location.href); } catch {}
          }
          location.reload();
        }}
        fallback={() => typeof failure === "function" ? failure(props, retry) : (
          <div className="lazyPanelFailed" role="alert">
            <span className="lazyPanelFailedCopy">{failure}</span>
            <Button type="button" variant="secondary" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
      >
        {loading === PARENT_SUSPENSE ? panel : <Suspense fallback={loading}>{panel}</Suspense>}
      </PanelBoundary>
    );
  }
  LazyPanel.displayName = "LazyPanel";
  return Object.assign(LazyPanel, { preload: loadPanel });
}

/** The failure for a panel that floats over the map, which has no place of its own to hold one. */
export function floatingFailure(copy: string) {
  return function failed({ onClose }: { onClose?: () => void }, retry: () => void): ReactNode {
    return (
    <div className="lazyPanelFailed lazyPanelFailed--floating" role="alert">
      <span className="lazyPanelFailedCopy">{copy}</span>
      <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
      {onClose ? <Button type="button" variant="ghost" onClick={onClose}>Close</Button> : null}
    </div>
    );
  };
}
