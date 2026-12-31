"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { Suspense, useEffect, useRef, useState } from "react";

import "./planPubComparison.css";

const PubComparisonForm = dynamic(() => import("@/components/tools/PubComparisonForm"));

export default function PlanPubComparison() {
  const comparison = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    const revealLinkedComparison = () => {
      const panel = comparison.current;
      if (!panel || window.location.hash !== "#compare-pubs") return;
      for (let door: HTMLDetailsElement | null = panel; door; door = door.parentElement?.closest("details") ?? null) door.open = true;
      panel.scrollIntoView({ block: "start" });
    };
    revealLinkedComparison();
    window.addEventListener("hashchange", revealLinkedComparison);
    return () => window.removeEventListener("hashchange", revealLinkedComparison);
  }, []);

  return (
    <details
      id="compare-pubs"
      className="pubToolsPage"
      ref={comparison}
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>Compare pubs<ChevronDown size={ICON_SIZE.inline} aria-hidden="true" /></summary>
      {/* Its own boundary: the form's chunk must not suspend the planner around this door. */}
      {opened ? <Suspense fallback={null}>
        <PubComparisonForm />
        <p className="pubToolsMethod">If a price is missing, the total leaves it out. Walks start from the same place.</p>
      </Suspense> : null}
    </details>
  );
}
