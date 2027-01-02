"use client";

import { ChevronDown, Route } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { stampPlace } from "@/lib/passportStamps";
import "./passportTrails.css";

const TrailChoice = dynamic(() => import("./PassportTrailChoice"), {
  loading: () => <p role="status">Loading trails…</p>,
});

export default function PassportTrails({ visited }: { visited: readonly string[] }) {
  const [open, setOpen] = useState(false);
  if (!visited.some(id => stampPlace(id)?.code === "LDN")) return null;
  return <details className="passportTrails" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <Route size={ICON_SIZE.control} aria-hidden="true" />
      London trails
      <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
    </summary>
    {open && <TrailChoice visited={visited} />}
  </details>;
}
