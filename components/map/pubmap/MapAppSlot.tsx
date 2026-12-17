"use client";

import { createContext, useContext, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";

const Publish = createContext<((frame: ReactElement | null) => void) | null>(null);

// The controller and the frame are siblings. Both the opening frame and the
// published one have the same parent, element type and key. React therefore
// retains the WebGL canvas when the controller arrives or leaves.
export function MapAppSlot({ opening, children }: { opening: ReactElement; children: ReactNode }) {
  const [frame, publish] = useState<ReactElement | null>(null);
  return (
    <>
      <Publish.Provider value={publish}>{children}</Publish.Provider>
      {frame ?? opening}
    </>
  );
}

export function MapAppView({ children }: { children: ReactElement }) {
  const publish = useContext(Publish);
  useLayoutEffect(() => { publish?.(children); }, [publish, children]);
  useLayoutEffect(() => () => publish?.(null), [publish]);
  return null;
}
