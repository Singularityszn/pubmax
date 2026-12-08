"use client";

import type { ReactNode } from "react";

export default function DesktopMapSidebarFeatures({
  tonight,
}: {
  tonight: ReactNode;
}) {
  return <div className="desktopTonightLaneSlot">{tonight}</div>;
}
