"use client";

import { useCallback } from "react";
import { useAuth } from "@/components/auth/authContext";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { trackEvent } from "@/lib/analytics";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { openPlanSignIn } from "@/lib/planSignIn";
import { preparePubSave } from "@/lib/pubSaveIntent";
import { safeLocalStorage } from "@/lib/safeStorage";

export function usePubSaveAccount(venueId: string, name: string | undefined, onBlocked: (message: string) => void) {
  const requireAccount = usePlanActionAccount(onBlocked);
  const { configured, user, identityResolved, handle } = useAuth();
  return useCallback((list: string, adding = true) => {
    if (!adding) return requireAccount();
    trackEvent("pub_save_requested");
    const storage = safeLocalStorage();
    const choice = { venueId, venueName: name ?? "", listType: list, owner: user?.id ?? null };
    if (user && configured && identityResolved && !handle) {
      const from = deviceAccountOwner(storage) === user.id && preparePubSave(storage, window.location, choice);
      if (from) openPlanSignIn(`${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(from)}`);
      else {
        trackEvent("pub_save_failed");
        onBlocked("Choose your handle in your profile first, then try again.");
      }
      return false;
    }
    return requireAccount(() => {
      const from = preparePubSave(storage, window.location, choice);
      if (from) trackEvent("pub_save_sign_in_required");
      else trackEvent("pub_save_failed");
      return from;
    });
  }, [configured, handle, identityResolved, name, onBlocked, requireAccount, user, venueId]);
}

export function reportPubSave(saved: boolean) {
  if (saved) trackEvent("pub_save_confirmed");
  else trackEvent("pub_save_failed");
}
