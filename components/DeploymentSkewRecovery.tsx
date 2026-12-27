"use client";

import { useCallback, useEffect, useRef } from "react";

import {
  askHeldPageReplaced,
  DEPLOYMENT_SKEW_CHECK_EVENT,
  fetchCurrentDeploymentId,
  getClientDeploymentId,
  getSessionStorage,
  hasUnsavedUserInput,
  recoverDeploymentSkew,
  watchForFirstAct,
} from "@/lib/deploymentSkewRecovery";
import { useReconnectRecovery } from "@/lib/useReconnectRecovery";

const DEPLOYMENT_RECOVERY_EVENTS = ["visible", "pageshow"] as const;

export default function DeploymentSkewRecovery(): null {
  const checkingRef = useRef(false);
  const check = useCallback((isDirty: () => boolean) => {
    if (checkingRef.current) return;
    const clientDeploymentId = getClientDeploymentId();
    if (!clientDeploymentId) return;

    checkingRef.current = true;
    void fetchCurrentDeploymentId().then((currentDeploymentId) => {
      recoverDeploymentSkew({
        clientDeploymentId,
        currentDeploymentId,
        storage: getSessionStorage(),
        isDirty,
        reload: () => window.location.reload(),
      });
    }).finally(() => {
      checkingRef.current = false;
    });
  }, []);
  const checkDeployment = useCallback(() => check(() => hasUnsavedUserInput(document)), [check]);

  // The service worker opened this page from its held copy, and the network
  // has since returned another build. Nobody asked for this reload, so it runs
  // only while the person has not touched the page. After that the page waits
  // for the next wake.
  useEffect(() => {
    const person = watchForFirstAct(window);
    const stopAsking = askHeldPageReplaced(() => check(() => person.acted() || hasUnsavedUserInput(document)));
    return () => {
      person.stop();
      stopAsking();
    };
  }, [check]);

  useReconnectRecovery(true, checkDeployment, {
    debounceMs: 0,
    events: DEPLOYMENT_RECOVERY_EVENTS,
  });

  // A failed lazy chunk asks for the same check without waiting for a wake
  // (lib/deploymentSkewRecovery.ts). The guards below it are unchanged: one
  // reload per deployment id, and never over unsaved input.
  useEffect(() => {
    const onCheck = () => checkDeployment();
    window.addEventListener(DEPLOYMENT_SKEW_CHECK_EVENT, onCheck);
    return () => window.removeEventListener(DEPLOYMENT_SKEW_CHECK_EVENT, onCheck);
  }, [checkDeployment]);

  return null;
}
