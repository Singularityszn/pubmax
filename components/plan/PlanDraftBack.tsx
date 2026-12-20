"use client";

import { Button } from "@/components/ui/button";
import { clearPersistedPlanDrafts, composerAcceptanceStorage, type ComposerRequestOwner } from "@/lib/planComposerHandoff";
import { clearPlanIntakeDraft } from "@/lib/planIntake";
import { settlePlanningIntent } from "@/lib/planningIntent";
import { planRouteAndIntakeStorage } from "@/lib/planDraftStorage";
import { safeSessionStorage } from "@/lib/safeStorage";

import "./planDraftBack.css";

/** A builder reopened on a kept draft says so once. Start over clears the draft, then the builder starts fresh. */
export default function PlanDraftBack({ owner, onStartOver }: { owner: ComposerRequestOwner | null; onStartOver: () => void }) {
  function startOver() {
    clearPersistedPlanDrafts({
      planDraft: composerAcceptanceStorage(safeSessionStorage(), owner, "session"),
      routeDraft: composerAcceptanceStorage(planRouteAndIntakeStorage(), owner, "local"),
    });
    try { clearPlanIntakeDraft(composerAcceptanceStorage(planRouteAndIntakeStorage(), owner, "local")); } catch {}
    try { settlePlanningIntent("dismissed", { storage: composerAcceptanceStorage(safeSessionStorage(), owner, "session") }); } catch {}
    onStartOver();
  }
  return (
    <p className="planDraftBack" role="status">
      Your draft is back.
      <Button type="button" variant="ghost" onClick={startOver}>Start over</Button>
    </p>
  );
}
