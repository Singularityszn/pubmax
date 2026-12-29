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
      <summary>Compare pub prices and walks<ChevronDown size={ICON_SIZE.inline} aria-hidden="true" /></summary>
      {/* Its own boundary: the form's chunk must not suspend the planner around this door. */}
      {opened ? <Suspense fallback={null}>
        <PubComparisonForm />
        <section className="pubToolsMethod" aria-labelledby="pub-tools-method">
          <h2 id="pub-tools-method">How the comparison works</h2>
          <p>Each price shows the drink, serving and branch.</p>
          <p>If a price is missing, you will see a subtotal for the drinks with listed prices.</p>
          <p>Walking times use the same public meeting point for each pub.</p>
        </section>
      </Suspense> : null}
    </details>
  );
}
