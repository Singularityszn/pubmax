"use client";

import { Button } from "@/components/ui/button";

import "./planDraftBack.css";

/** A builder reopened on a kept draft says so once, with a way to start over. */
export default function PlanDraftBack({ onStartOver }: { onStartOver: () => void }) {
  return (
    <p className="planDraftBack" role="status">
      Your draft is back.
      <Button type="button" variant="ghost" onClick={onStartOver}>Start over</Button>
    </p>
  );
}
