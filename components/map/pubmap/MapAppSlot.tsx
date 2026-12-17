"use client";

import { Component, createContext, useContext, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

const Publish = createContext<((frame: ReactElement | null) => void) | null>(null);
const Failed = createContext<() => void>(() => {});

export function ControlsFailure({ retry }: { retry?: () => void }) {
  return (
    <aside className="mapControlFailure" role="alert">
      Map controls could not load.
      <Button variant="secondary" onClick={retry ?? (() => window.location.reload())}>
        {retry ? "Retry controls" : "Reload controls"}
      </Button>
    </aside>
  );
}

// Controls render both in the controller and in the slots around the map.
// A bad toolbar or overlay must not trip the WebGL recovery boundary.
export class ControlRegion extends Component<{ children: ReactNode }, { failed: boolean }> {
  static contextType = Failed;
  declare context: React.ContextType<typeof Failed>;
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.context(); }
  render() { return this.state.failed ? null : this.props.children; }
}

// The controller and the frame are siblings. Both the opening frame and the
// published one have the same parent, type and key. React keeps the canvas.
export function MapAppSlot({ opening, children }: { opening: ReactElement; children: ReactNode }) {
  const [frame, publish] = useState<ReactElement | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <Failed.Provider value={() => setFailed(true)}>
      <Publish.Provider value={publish}>
        {failed ? <ControlsFailure /> : <ControlRegion>{children}</ControlRegion>}
      </Publish.Provider>
      {failed ? opening : frame ?? opening}
    </Failed.Provider>
  );
}

export function MapAppView({ children }: { children: ReactElement }) {
  const publish = useContext(Publish);
  useLayoutEffect(() => { publish?.(children); }, [publish, children]);
  useLayoutEffect(() => () => publish?.(null), [publish]);
  return null;
}
