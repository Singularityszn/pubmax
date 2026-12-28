"use client";

import { useCallback, useEffect, useRef } from "react";

import {
  askHeldPageReplaced,
  DEPLOYMENT_SKEW_CHECK_EVENT,
  expireHeldPage,
  fetchCurrentDeploymentId,
  getClientDeploymentId,
  getSessionStorage,
  hasUnsavedUserInput,
  recoverDeploymentSkew,
<<<<<<< HEAD
  returnDeploymentSkewAsk,
=======
>>>>>>> origin/main
  watchForFirstAct,
  watchForTypedText,
} from "@/lib/deploymentSkewRecovery";
import { useReconnectRecovery } from "@/lib/useReconnectRecovery";

const DEPLOYMENT_RECOVERY_EVENTS = ["visible", "pageshow"] as const;

export default function DeploymentSkewRecovery(): null {
  const checkingRef = useRef(false);
  const failedRef = useRef(false);
  const check = useCallback((isDirty: () => boolean) => {
    if (checkingRef.current) return;
    const clientDeploymentId = getClientDeploymentId();
    if (!clientDeploymentId) return;

    checkingRef.current = true;
    // The fetch never rejects. The flag clears in the same step as the answer
    // is used, so an ask that arrives next to it is either seen or runs again.
    void fetchCurrentDeploymentId().then((currentDeploymentId) => {
      checkingRef.current = false;
<<<<<<< HEAD
      const result = recoverDeploymentSkew({
=======
      recoverDeploymentSkew({
>>>>>>> origin/main
        clientDeploymentId,
        currentDeploymentId,
        storage: getSessionStorage(),
        isDirty,
<<<<<<< HEAD
        // The worker's held copy of this page is of the build it leaves.
        reload: () => void expireHeldPage().then(() => window.location.reload()),
      });
      if (result === "unavailable" || result === "deferred") returnDeploymentSkewAsk();
=======
        reload: () => window.location.reload(),
      });
>>>>>>> origin/main
    });
  }, []);
  const checkDeployment = useCallback(() => check(() => hasUnsavedUserInput(document)), [check]);
  useEffect(() => watchForTypedText(window), []);

  // The service worker opened this page from its held copy, and the network
  // has since returned another build. Nobody asked for this reload, so it runs
  // only while the person has not touched the page. After that the page waits
  // for the next wake, unless this build then fails to load something it asked
  // for. A touched page that cannot show its pins is worse than a reload.
  useEffect(() => {
    const person = watchForFirstAct(window);
    const stopAsking = askHeldPageReplaced(() =>
      check(() => (person.acted() && !failedRef.current) || hasUnsavedUserInput(document)));
    return () => {
      person.stop();
      stopAsking();
    };
  }, [check]);

  useReconnectRecovery(true, checkDeployment, {
    debounceMs: 0,
    events: DEPLOYMENT_RECOVERY_EVENTS,
  });

  // A failed lazy chunk or a refused map pack asks for the same check without
  // waiting for a wake (lib/deploymentSkewRecovery.ts). The guards below it are
  // unchanged: one reload per deployment id, and never over unsaved input. The
  // mark also reaches a check that is already in flight for the held page.
  useEffect(() => {
    const onCheck = () => {
      failedRef.current = true;
      checkDeployment();
    };
    window.addEventListener(DEPLOYMENT_SKEW_CHECK_EVENT, onCheck);
    return () => window.removeEventListener(DEPLOYMENT_SKEW_CHECK_EVENT, onCheck);
  }, [checkDeployment]);

  return null;
}
