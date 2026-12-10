"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export default function PlanQuickAskBar({ disabled, onAsk }: { disabled: boolean; onAsk: (query: string) => void }) {
  const [query, setQuery] = useState("");
  return <section className="planQuickAsk">
    <label className="planQuickAsk__label" htmlFor="plan-quick-ask">What&apos;s the plan?</label>
    <div className="planQuickAsk__row">
      <Sparkles size={19} aria-hidden="true" />
      <input id="plan-quick-ask" value={query} maxLength={500} placeholder="What’s the plan?" disabled={disabled} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (query.trim()) onAsk(query.trim()); } }} />
      <Button type="button" variant="secondary" shape="pill" disabledTone="legible" disabled={disabled || !query.trim()} onClick={() => onAsk(query.trim())}>Fill it in</Button>
    </div>
  </section>;
}
