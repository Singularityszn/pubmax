import type { ReactNode } from "react";

import { MapPagePaintHold } from "@/components/map/MapPagePaintHold";

export default function MapLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MapPagePaintHold />
      {children}
    </>
  );
}
