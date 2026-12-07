"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export default function PlanQuickAskBar({ disabled, onAsk }: { disabled: boolean; onAsk: (query: string) => void }) {
  const [query, setQuery] = useState("");
  return <section className="planQuickAsk">
    <label htmlFor="plan-quick-ask">What&apos;s the plan?</label>
    <div className="planQuickAsk__row">
      <input id="plan-quick-ask" value={query} maxLength={500} placeholder="Four of us in Soho, under £25" disabled={disabled} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (query.trim()) onAsk(query.trim()); } }} />
      <Button type="button" variant="secondary" shape="pill" disabled={disabled || !query.trim()} onClick={() => onAsk(query.trim())}>Fill it in</Button>
    </div>
  </section>;
}
