"use client";

import { useCallback, useRef } from "react";

import { proposeWithTagsForDrop } from "@/components/map/composer/proposeWithTags";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { authedActionFetch } from "@/lib/authedFetch";
import type { PintDropDTO } from "@/lib/feed";
import {
  RETRY_DETAILS_GONE,
  buildOptimisticSpillRetryFormData,
  emitOptimisticSpillChange,
  failOptimisticSpill,
  markOptimisticSpillRetrying,
  newOptimisticSpillClientId,
  readOptimisticSpills,
  reconcileOptimisticSpill,
  rotateOptimisticSpillRetryKey,
  writeOptimisticSpills,
} from "@/lib/optimisticSpillPost";
import { takeBackPintDropDraft } from "@/lib/pintDropDraft";
import { canResendPintDrop, pintDropFailureFallback, PINT_DROP_UNCONFIRMED, startPintDropSubmission, transitionPintDropSubmission } from "@/lib/pintDropSubmission";
import { safeSessionStorage } from "@/lib/safeStorage";
import { venueMapUrl } from "@/lib/venueMapUrl";

export function useOptimisticSpillRetry() {
  const retriesInFlight = useRef(new Set<string>());
  return useCallback(async (clientRequestId: string) => {
    if (typeof window === "undefined") return;
    if (retriesInFlight.current.has(clientRequestId)) return;
    const writeLocalEntries = (entries: ReturnType<typeof readOptimisticSpills>) => {
      writeOptimisticSpills(window.localStorage, entries);
      emitOptimisticSpillChange();
    };
    const stored = readOptimisticSpills(window.localStorage);
    const entry = stored.find((candidate) => candidate.clientRequestId === clientRequestId);
    if (!entry?.retry) {
      writeLocalEntries(
        failOptimisticSpill(
          stored,
          clientRequestId,
          RETRY_DETAILS_GONE,
        ),
      );
      return;
    }

    const submittedAccountRevision = readProviderAccountRevision();
    let submission = startPintDropSubmission(clientRequestId, submittedAccountRevision);
    let keySpent = false;
    let canRetry = true;
    retriesInFlight.current.add(clientRequestId);

    try {
      writeLocalEntries(markOptimisticSpillRetrying(stored, clientRequestId));
      const body = await buildOptimisticSpillRetryFormData(entry.retry);
      if (submittedAccountRevision !== readProviderAccountRevision()) return;
      const response = await authedActionFetch("/api/pint-drops", { method: "POST", body }, { requiresIdentity: true });
      const data = (await response.json().catch(() => ({}))) as {
        drop?: PintDropDTO;
        error?: string;
        code?: string;
      };
      if (response.status === 409 && data.code === "IDEMPOTENCY_CONFLICT") {
        keySpent = true;
        throw new Error("This post was already saved with other details. Try again to post it as new.");
      }
      if (!response.ok || !data.drop) {
        canRetry = canResendPintDrop(data);
        throw new Error(errorMessageFrom(data, pintDropFailureFallback(response.status, "Couldn't save that post. Try again.")));
      }
      submission = transitionPintDropSubmission(submission, {
        type: "succeeded", requestId: clientRequestId,
        accountRevision: readProviderAccountRevision(), dropId: data.drop.id,
      });
      if (submission.phase !== "saved") return;
      const reconciledDrop: PintDropDTO = {
        ...data.drop,
        venueName: entry.retry.venueName,
        venueMapUrl: venueMapUrl(entry.retry.venueId),
      };
      writeLocalEntries(
        reconcileOptimisticSpill(
          readOptimisticSpills(window.localStorage),
          clientRequestId,
          reconciledDrop,
        ),
      );
      // The failure gave the typed details back to the composer. They are posted now.
      takeBackPintDropDraft(safeSessionStorage(), entry.retry.venueId, clientRequestId);
      window.localStorage.setItem("pubmax_handle", entry.retry.handle.trim());
      // The tags ride the retry: the first attempt never got a drop id to
      // tag, and proposing is idempotent on drop id plus handle.
      void proposeWithTagsForDrop(data.drop, entry.retry.withHandles ?? []);
    } catch (err) {
      const message =
        err instanceof Error && !(err instanceof TypeError) && err.message.trim()
          ? err.message
          : PINT_DROP_UNCONFIRMED;
      submission = transitionPintDropSubmission(submission, {
        type: "failed", requestId: clientRequestId,
        accountRevision: readProviderAccountRevision(), message, canRetry,
      });
      if (submission.phase !== "failed") return;
      const current = readOptimisticSpills(window.localStorage);
      writeLocalEntries(
        failOptimisticSpill(
          keySpent ? rotateOptimisticSpillRetryKey(current, clientRequestId, newOptimisticSpillClientId()) : current,
          clientRequestId,
          submission.message,
          submission.canRetry,
        ),
      );
    } finally {
      retriesInFlight.current.delete(clientRequestId);
    }
  }, []);
}
