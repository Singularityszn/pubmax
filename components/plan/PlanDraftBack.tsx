"use client";

import { Button } from "@/components/ui/button";
import { clearPersistedPlanDrafts, composerAcceptanceStorage, type ComposerRequestOwner } from "@/lib/planComposerHandoff";
import { clearPlanIntakeDraft } from "@/lib/planIntake";
import { settlePlanningIntent } from "@/lib/planningIntent";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

import "./planDraftBack.css";

/** A builder reopened on a kept draft says so once. Start over clears the draft, then the builder starts fresh. */
export default function PlanDraftBack({ owner, onStartOver, disabled, manual }: {
  owner: ComposerRequestOwner | null; onStartOver: () => void; disabled: boolean; manual: boolean;
}) {
  function startOver() {
    clearPersistedPlanDrafts({
      planDraft: composerAcceptanceStorage(safeSessionStorage(), owner, "session"),
      routeDraft: composerAcceptanceStorage(safeLocalStorage(), owner, "local"),
    });
    try { clearPlanIntakeDraft(composerAcceptanceStorage(safeLocalStorage(), owner, "local")); } catch {}
    try { settlePlanningIntent("dismissed", { storage: composerAcceptanceStorage(safeSessionStorage(), owner, "session") }); } catch {}
    onStartOver();
  }
  return (
    <p className="planDraftBack" role="status">
      {manual ? "Private draft" : "Your draft is back."}
      <Button type="button" variant="ghost" disabled={disabled} onClick={startOver}>Start over</Button>
    </p>
  );
}
